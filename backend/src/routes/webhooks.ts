import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type Stripe from 'stripe';
import type { AppConfig } from '../config.js';
import { verifyGitHubHmac } from '../lib/security.js';
import { buildGitProviderForShop } from '../services/git-provider.js';
import { syncInboundReadme } from '../services/sync-service.js';
import {
  cancelPendingOrder,
  createStripeClient,
  finalizeStripePaymentSucceeded,
} from '../services/order-service.js';

interface GitHubPushPayload {
  ref?: string;
  repository?: { full_name?: string };
  head_commit?: {
    id?: string;
    message?: string;
    added?: string[];
    modified?: string[];
  };
}

export function registerWebhookRoutes(app: FastifyInstance, prisma: PrismaClient, config: AppConfig) {
  // Capture exact raw Buffer for cryptographic HMAC / Stripe signature verification
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (req, body: Buffer, done) => {
      (req as unknown as { rawBody?: Buffer }).rawBody = body;
      try {
        done(null, body.length > 0 ? JSON.parse(body.toString('utf8')) : {});
      } catch (err) {
        done(err as Error, undefined);
      }
    }
  );

  // GitHub Push Webhook (inbound README.md -> DB)
  app.post('/api/webhooks/github', async (req, reply) => {
    const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody;
    const signature = req.headers['x-hub-signature-256'] as string | undefined;
    const deliveryId = req.headers['x-github-delivery'] as string | undefined;
    const eventType = req.headers['x-github-event'] as string | undefined;

    if (!config.GITHUB_WEBHOOK_SECRET) {
      return reply.code(503).send({
        error: 'WEBHOOK_NOT_CONFIGURED',
        message: 'GITHUB_WEBHOOK_SECRET non configuré.',
      });
    }

    if (!rawBody || !verifyGitHubHmac(rawBody, signature, config.GITHUB_WEBHOOK_SECRET)) {
      return reply.code(401).send({ error: 'INVALID_SIGNATURE', message: 'Signature GitHub invalide.' });
    }

    if (eventType !== 'push') {
      return reply.send({ ignored: true, reason: `Événement ${eventType ?? 'inconnu'} ignoré.` });
    }

    if (deliveryId) {
      const seen = await prisma.processedEvent.findUnique({
        where: { provider_eventId: { provider: 'GITHUB', eventId: deliveryId } },
      });
      if (seen) {
        return reply.send({ duplicate: true });
      }
      await prisma.processedEvent.create({
        data: { provider: 'GITHUB', eventId: deliveryId },
      });
    }

    const payload = req.body as GitHubPushPayload;
    const repoFullName = payload.repository?.full_name;
    const ref = payload.ref;
    const headCommit = payload.head_commit;

    if (!repoFullName || !ref || !headCommit?.id) {
      return reply.send({ ignored: true, reason: 'Payload push incomplet.' });
    }

    const shops = await prisma.shop.findMany({
      where: { gitProvider: 'GITHUB', repoFullName },
    });

    const results = [];
    for (const shop of shops) {
      if (ref !== `refs/heads/${shop.defaultBranch}`) continue;

      const changedFiles = [...(headCommit.added ?? []), ...(headCommit.modified ?? [])];
      if (!changedFiles.includes(shop.readmePath)) continue;

      // Anti-loop check before even calling GitHub API
      if (headCommit.message?.includes('[mara-sync]')) {
        results.push({ shopId: shop.id, skipped: true, reason: 'bot-commit-marker' });
        continue;
      }

      const provider = buildGitProviderForShop(shop, config);
      const snapshot = await provider.readReadme();
      const sync = await syncInboundReadme(prisma, config, shop.id, snapshot.content, {
        commitSha: headCommit.id,
        commitMessage: headCommit.message ?? null,
      });
      results.push({ shopId: shop.id, ...sync });
    }

    return reply.send({ processed: results.length, results });
  });

  // Stripe Webhook (idempotent payment confirmation / failure)
  app.post('/api/webhooks/stripe', async (req, reply) => {
    const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody;
    const sig = req.headers['stripe-signature'] as string | undefined;
    const stripe = createStripeClient(config);

    if (!stripe || !config.STRIPE_WEBHOOK_SECRET) {
      return reply.code(503).send({
        error: 'STRIPE_WEBHOOK_NOT_CONFIGURED',
        message: 'STRIPE_SECRET_KEY ou STRIPE_WEBHOOK_SECRET non configuré.',
      });
    }
    if (!rawBody || !sig) {
      return reply.code(400).send({ error: 'MISSING_SIGNATURE', message: 'Signature Stripe manquante.' });
    }

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(rawBody, sig, config.STRIPE_WEBHOOK_SECRET);
    } catch (err) {
      return reply.code(400).send({
        error: 'INVALID_STRIPE_SIGNATURE',
        message: err instanceof Error ? err.message : 'Signature Stripe invalide.',
      });
    }

    if (event.type === 'payment_intent.succeeded') {
      const pi = event.data.object as Stripe.PaymentIntent;
      const chargeId = typeof pi.latest_charge === 'string' ? pi.latest_charge : pi.latest_charge?.id ?? null;
      const result = await finalizeStripePaymentSucceeded(
        prisma,
        config,
        stripe,
        event.id,
        pi.id,
        chargeId
      );
      return reply.send({ received: true, ...result });
    }

    if (event.type === 'payment_intent.payment_failed' || event.type === 'payment_intent.canceled') {
      const pi = event.data.object as Stripe.PaymentIntent;
      const order = await prisma.order.findUnique({ where: { stripePaymentIntentId: pi.id } });
      if (order && order.status === 'PENDING') {
        await cancelPendingOrder(prisma, order.id);
      }
      return reply.send({ received: true, cancelled: Boolean(order) });
    }

    return reply.send({ received: true, ignored: event.type });
  });
}
