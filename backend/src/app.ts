import fs from 'node:fs/promises';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { PrismaClient } from '@prisma/client';
import { ZodError } from 'zod';
import { config as defaultConfig, type AppConfig } from './config.js';
import { getPrisma } from './lib/prisma.js';
import { registerAuthRoutes } from './routes/auth.js';
import { getUploadsDir, registerShopRoutes } from './routes/shops.js';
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

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const UPLOAD_MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const appConfig = options.config ?? defaultConfig;
  const prisma = options.prisma ?? getPrisma();

  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: appConfig.TRUST_PROXY,
    // 8 Mo allows up to 5 Mo uploaded images encoded in base64 JSON (~6.7 Mo)
    bodyLimit: Math.max(8 * 1024 * 1024, appConfig.MAX_README_BYTES * 2),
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
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.url.startsWith('/api/') || req.url === '/health') {
      reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    }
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
      error: statusCode === 413 ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL_ERROR',
      message:
        statusCode === 413
          ? 'Fichier ou requête trop volumineux (5 Mo maximum par image).'
          : statusCode >= 500
          ? 'Erreur interne du serveur.'
          : (err as Error).message,
    });
  });

  // Healthcheck (verifies real DB connectivity)
  app.get('/health', async (_req, reply) => {
    await prisma.$queryRaw`SELECT 1`;
    return reply.send({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Serve backend-managed uploaded product images safely (works in both dev and production!)
  const uploadsDir = getUploadsDir(appConfig);
  app.get<{ Params: { filename: string } }>('/uploads/:filename', async (req, reply) => {
    const filename = req.params.filename;
    if (!/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes('..')) {
      return reply.code(400).send({ error: 'INVALID_FILENAME', message: 'Nom de fichier invalide.' });
    }
    const ext = path.extname(filename).toLowerCase();
    const mime = UPLOAD_MIME_BY_EXT[ext];
    if (!mime) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Image introuvable.' });
    }

    const fullPath = path.join(uploadsDir, filename);
    try {
      const data = await fs.readFile(fullPath);
      reply.header('Content-Type', mime);
      reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
      return reply.send(data);
    } catch {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Image introuvable.' });
    }
  });

  // Register webhooks inside an encapsulated plugin so rawBody parser applies cleanly
  await app.register(async (webhookScope) => {
    registerWebhookRoutes(webhookScope, prisma, appConfig);
  });

  registerAuthRoutes(app, prisma, appConfig);
  registerShopRoutes(app, prisma, appConfig);
  registerOrderRoutes(app, prisma, appConfig);

  // Optional single-server production mode: serve built mara-react/dist SPA directly
  if (appConfig.SERVE_FRONTEND_DIST) {
    const frontendDist = path.resolve(process.cwd(), '..', 'mara-react', 'dist');
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/uploads/')) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Route introuvable.' });
      }
      const cleanPath = decodeURIComponent((req.url.split('?')[0] || '/').replace(/^\/+/, ''));
      const candidate = path.resolve(frontendDist, cleanPath);

      if (cleanPath && candidate.startsWith(frontendDist + path.sep)) {
        try {
          const stat = await fs.stat(candidate);
          if (stat.isFile()) {
            const ext = path.extname(candidate).toLowerCase();
            reply.header('Content-Type', MIME_BY_EXT[ext] || 'application/octet-stream');
            if (cleanPath.startsWith('assets/')) {
              reply.header('Cache-Control', 'public, max-age=31536000, immutable');
            }
            return reply.send(await fs.readFile(candidate));
          }
        } catch {
          // Fallback to index.html for SPA routes
        }
      }

      try {
        const indexHtml = await fs.readFile(path.join(frontendDist, 'index.html'));
        reply.header('Content-Type', 'text/html; charset=utf-8');
        reply.header('Cache-Control', 'no-cache');
        return reply.send(indexHtml);
      } catch {
        return reply.code(404).send({ error: 'FRONTEND_NOT_BUILT', message: 'Build frontend introuvable.' });
      }
    });
  }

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
