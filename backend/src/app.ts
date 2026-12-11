import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { PrismaClient } from '@prisma/client';
import { ZodError } from 'zod';
import { config as defaultConfig, type AppConfig } from './config.js';
import { getPrisma } from './lib/prisma.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerShopRoutes } from './routes/shops.js';
import { registerOrderRoutes } from './routes/orders.js';
import { registerWebhookRoutes } from './routes/webhooks.js';
import {
  DomainError,
  InsufficientStockError,
  releaseExpiredReservations,
} from './services/order-service.js';

export interface BuildAppOptions {
  prisma?: PrismaClient;
  config?: AppConfig;
  enableReservationSweeper?: boolean;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const appConfig = options.config ?? defaultConfig;
  const prisma = options.prisma ?? getPrisma();

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: Math.max(1_048_576, appConfig.MAX_README_BYTES * 2),
  });

  await app.register(cors, {
    origin: appConfig.CORS_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
  });

  await app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute',
  });

  // Strict HTTP security headers on every response
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    if (appConfig.NODE_ENV === 'production') {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });

  // Centralized domain & validation error handler
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Données d’entrée invalides.',
        issues: err.issues,
      });
    }
    if (err instanceof InsufficientStockError) {
      return reply.code(409).send({
        error: 'INSUFFICIENT_STOCK',
        message: err.message,
        productId: err.productId,
        sku: err.sku,
        requested: err.requested,
        available: err.available,
      });
    }
    if (err instanceof DomainError) {
      return reply.code(err.statusCode).send({
        error: err.code,
        message: err.message,
      });
    }

    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    return reply.code(statusCode).send({
      error: 'INTERNAL_ERROR',
      message: statusCode >= 500 ? 'Erreur interne du serveur.' : (err as Error).message,
    });
  });

  // Healthcheck (verifies real DB connectivity)
  app.get('/health', async (_req, reply) => {
    await prisma.$queryRaw`SELECT 1`;
    return reply.send({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Register webhooks inside an encapsulated plugin so rawBody parser applies cleanly
  await app.register(async (webhookScope) => {
    registerWebhookRoutes(webhookScope, prisma, appConfig);
  });

  registerAuthRoutes(app, prisma, appConfig);
  registerShopRoutes(app, prisma, appConfig);
  registerOrderRoutes(app, prisma, appConfig);

  // Periodic sweep of expired stock reservations
  if (options.enableReservationSweeper !== false) {
    const timer = setInterval(() => {
      releaseExpiredReservations(prisma).catch(() => {
        // Non-fatal; retried on next tick and on checkout
      });
    }, 60_000);
    timer.unref();
    app.addHook('onClose', async () => {
      clearInterval(timer);
    });
  }

  return app;
}
