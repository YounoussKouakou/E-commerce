import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import {
  hashPassword,
  isOwnerAdminEmail,
  isRequestIpAllowedForAdmin,
  requireVerifiedUser,
  signAuthToken,
  verifyPassword,
} from '../lib/auth.js';

const registerSchema = z.object({
  email: z.string().email(),
  name: z.string().min(2).max(80),
  password: z.string().min(8).max(128),
  role: z.enum(['BUYER', 'SELLER']).optional().default('SELLER'),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const changePasswordSchema = z.object({
  currentCode: z.string().min(1),
  newCode: z.string().min(8, 'Le nouveau mot de passe doit contenir au moins 8 caractères.').max(128),
});

const WEAK_CODES = new Set([
  '0000',
  '1234',
  '123456',
  '12345678',
  'password',
  'password123',
  'admin123',
  'mara2026',
  'qwerty123',
  'azerty123',
]);

// Account-level progressive lockout (5 failed attempts -> 15 min cooldown)
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60_000;
const failedLoginTracker = new Map<string, { count: number; lockedUntil: number }>();

function checkAccountLockout(key: string): { locked: boolean; retryAfterSec: number } {
  const entry = failedLoginTracker.get(key);
  if (!entry) return { locked: false, retryAfterSec: 0 };
  const now = Date.now();
  if (entry.lockedUntil > now) {
    return { locked: true, retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000) };
  }
  if (entry.lockedUntil > 0 && entry.lockedUntil <= now) {
    failedLoginTracker.delete(key);
  }
  return { locked: false, retryAfterSec: 0 };
}

function recordFailedLogin(key: string) {
  const current = failedLoginTracker.get(key) ?? { count: 0, lockedUntil: 0 };
  const nextCount = current.count + 1;
  failedLoginTracker.set(key, {
    count: nextCount,
    lockedUntil: nextCount >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : 0,
  });
}

function clearFailedLogin(key: string) {
  failedLoginTracker.delete(key);
}

export function registerAuthRoutes(app: FastifyInstance, prisma: PrismaClient, config: AppConfig) {
  app.post(
    '/api/auth/register',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      if (!config.ALLOW_PUBLIC_REGISTRATION) {
        return reply.code(403).send({
          error: 'REGISTRATION_DISABLED',
          message: 'Les inscriptions publiques sont désactivées sur cette boutique.',
        });
      }

      const body = registerSchema.parse(req.body);
      const email = body.email.toLowerCase().trim();

      const exists = await prisma.user.findUnique({ where: { email } });
      if (exists) {
        return reply.code(409).send({ error: 'EMAIL_EXISTS', message: 'Un compte existe déjà avec cet email.' });
      }

      const user = await prisma.user.create({
        data: {
          email,
          name: body.name.trim(),
          passwordHash: hashPassword(body.password),
          role: body.role,
          tokenVersion: 1,
        },
        select: { id: true, email: true, name: true, role: true, tokenVersion: true, createdAt: true },
      });

      const token = signAuthToken(
        {
          id: user.id,
          email: user.email,
          role: user.role as 'BUYER' | 'SELLER' | 'ADMIN',
          tokenVersion: user.tokenVersion,
        },
        config.AUTH_SECRET,
        config.AUTH_TOKEN_TTL_SECONDS
      );

      return reply.code(201).send({
        user: { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt },
        token,
      });
    }
  );

  // Strict owner-only login (requires BOTH owner email + personal password)
  const handleLogin = async (
    req: FastifyRequest,
    reply: FastifyReply,
    requireAdminOnly: boolean
  ) => {
    if (requireAdminOnly && !isRequestIpAllowedForAdmin(req, config.ADMIN_ALLOWED_IPS)) {
      return reply.code(403).send({
        error: 'IP_NOT_ALLOWED',
        message: 'Adresse IP non autorisée pour l’espace admin.',
      });
    }

    const body = loginSchema.parse(req.body);
    const email = body.email.toLowerCase().trim();

    const lock = checkAccountLockout(email);
    if (lock.locked) {
      return reply.code(429).send({
        error: 'ACCOUNT_LOCKED',
        message: `Trop de tentatives échouées. Réessayez dans ${Math.ceil(lock.retryAfterSec / 60)} minute(s).`,
      });
    }

    if (requireAdminOnly && !isOwnerAdminEmail(email, config.ADMIN_OWNER_EMAIL)) {
      recordFailedLogin(email);
      return reply.code(401).send({
        error: 'INVALID_CREDENTIALS',
        message: 'Identifiants invalides ou accès réservé au propriétaire.',
      });
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (
      !user ||
      (requireAdminOnly && user.role !== 'ADMIN') ||
      !verifyPassword(body.password, user.passwordHash)
    ) {
      recordFailedLogin(email);
      return reply.code(401).send({
        error: 'INVALID_CREDENTIALS',
        message: 'Email ou mot de passe incorrect.',
      });
    }

    clearFailedLogin(email);

    const token = signAuthToken(
      {
        id: user.id,
        email: user.email,
        role: user.role as 'BUYER' | 'SELLER' | 'ADMIN',
        tokenVersion: user.tokenVersion,
      },
      config.AUTH_SECRET,
      config.AUTH_TOKEN_TTL_SECONDS
    );

    return reply.send({
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      token,
    });
  };

  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req, reply) => handleLogin(req, reply, Boolean(config.ADMIN_OWNER_EMAIL.trim()))
  );

  app.post(
    '/api/auth/admin-login',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req, reply) => handleLogin(req, reply, true)
  );

  // Legacy single-code endpoint disabled so nobody can unlock admin without owner email + password
  app.post(
    '/api/auth/admin-code',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (_req, reply) => {
      return reply.code(410).send({
        error: 'ADMIN_CODE_DISABLED',
        message: 'La connexion par code seul est désactivée. Connectez-vous avec votre email propriétaire et votre mot de passe.',
      });
    }
  );

  app.get('/api/auth/me', async (req, reply) => {
    const payload = await requireVerifiedUser(req, reply, prisma, config, {
      requireAdminOwner: Boolean(config.ADMIN_OWNER_EMAIL.trim()),
    });
    if (!payload) return;

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, name: true, role: true, createdAt: true },
    });
    if (!user) {
      return reply.code(404).send({ error: 'USER_NOT_FOUND', message: 'Utilisateur introuvable.' });
    }
    return reply.send({ user });
  });

  // Server-side logout: increments tokenVersion to immediately revoke ALL active sessions/JWTs
  app.post('/api/auth/logout', async (req, reply) => {
    const payload = await requireVerifiedUser(req, reply, prisma, config, {
      requireAdminOwner: false,
    });
    if (!payload) return;

    await prisma.user.update({
      where: { id: payload.sub },
      data: { tokenVersion: { increment: 1 } },
    });

    return reply.send({ ok: true, revoked: true });
  });

  // Change password: requires >= 8 chars, blocks weak passwords, revokes all other sessions
  app.post(
    '/api/auth/change-password',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const payload = await requireVerifiedUser(req, reply, prisma, config, {
        requireAdminOwner: Boolean(config.ADMIN_OWNER_EMAIL.trim()),
      });
      if (!payload) return;

      const body = changePasswordSchema.parse(req.body);
      if (WEAK_CODES.has(body.newCode.trim().toLowerCase())) {
        return reply.code(400).send({
          error: 'WEAK_PASSWORD',
          message: 'Ce mot de passe est trop prévisible. Choisissez un mot de passe robuste (>= 8 caractères).',
        });
      }

      const user = await prisma.user.findUnique({ where: { id: payload.sub } });
      if (!user || !verifyPassword(body.currentCode.trim(), user.passwordHash)) {
        return reply.code(401).send({
          error: 'INVALID_CURRENT_CODE',
          message: 'Le mot de passe actuel est incorrect.',
        });
      }

      const updated = await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash: hashPassword(body.newCode.trim()),
          tokenVersion: { increment: 1 },
        },
      });

      const freshToken = signAuthToken(
        {
          id: updated.id,
          email: updated.email,
          role: updated.role as 'BUYER' | 'SELLER' | 'ADMIN',
          tokenVersion: updated.tokenVersion,
        },
        config.AUTH_SECRET,
        config.AUTH_TOKEN_TTL_SECONDS
      );

      return reply.send({ ok: true, token: freshToken });
    }
  );
}
