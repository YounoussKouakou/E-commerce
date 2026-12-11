import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { hashPassword, requireAuth, signAuthToken, verifyPassword } from '../lib/auth.js';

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

const adminCodeSchema = z.object({
  code: z.string().min(1),
});

const changePasswordSchema = z.object({
  currentCode: z.string().min(1),
  newCode: z.string().min(4).max(128),
});

const WEAK_CODES = new Set(['0000', '1234', '123456', 'password', 'admin', 'qwerty', 'azerty']);

export function registerAuthRoutes(app: FastifyInstance, prisma: PrismaClient, config: AppConfig) {
  app.post(
    '/api/auth/register',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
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
        },
        select: { id: true, email: true, name: true, role: true, createdAt: true },
      });

      const token = signAuthToken(
        { id: user.id, email: user.email, role: user.role as 'BUYER' | 'SELLER' | 'ADMIN' },
        config.AUTH_SECRET,
        config.AUTH_TOKEN_TTL_SECONDS
      );

      return reply.code(201).send({ user, token });
    }
  );

  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = loginSchema.parse(req.body);
      const email = body.email.toLowerCase().trim();

      const user = await prisma.user.findUnique({ where: { email } });
      if (!user || !verifyPassword(body.password, user.passwordHash)) {
        return reply.code(401).send({ error: 'INVALID_CREDENTIALS', message: 'Email ou mot de passe incorrect.' });
      }

      const token = signAuthToken(
        { id: user.id, email: user.email, role: user.role as 'BUYER' | 'SELLER' | 'ADMIN' },
        config.AUTH_SECRET,
        config.AUTH_TOKEN_TTL_SECONDS
      );

      return reply.send({
        user: { id: user.id, email: user.email, name: user.name, role: user.role },
        token,
      });
    }
  );

  app.get('/api/auth/me', async (req, reply) => {
    const payload = requireAuth(req, reply, config.AUTH_SECRET);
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

  // Unlock admin space using access code: strict brute-force limit + bounded ADMIN lookup (anti CPU DoS)
  app.post(
    '/api/auth/admin-code',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = adminCodeSchema.parse(req.body);
      const admins = await prisma.user.findMany({
        where: { role: 'ADMIN' },
        orderBy: { createdAt: 'asc' },
        take: 5,
      });

      const matched = admins.find((u) => verifyPassword(body.code.trim(), u.passwordHash));
      if (!matched) {
        return reply.code(401).send({
          error: 'INVALID_ADMIN_CODE',
          message: 'Code incorrect. Veuillez réessayer.',
        });
      }

      const token = signAuthToken(
        { id: matched.id, email: matched.email, role: matched.role as 'BUYER' | 'SELLER' | 'ADMIN' },
        config.AUTH_SECRET,
        config.AUTH_TOKEN_TTL_SECONDS
      );

      return reply.send({
        user: { id: matched.id, email: matched.email, name: matched.name, role: matched.role },
        token,
      });
    }
  );

  // Change seller access code / password (authenticated + anti-brute-force + weak-code block)
  app.post(
    '/api/auth/change-password',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const payload = requireAuth(req, reply, config.AUTH_SECRET);
      if (!payload) return;

      const body = changePasswordSchema.parse(req.body);
      if (WEAK_CODES.has(body.newCode.trim().toLowerCase())) {
        return reply.code(400).send({
          error: 'WEAK_PASSWORD',
          message: 'Ce code est trop prévisible. Choisissez un code plus robuste.',
        });
      }

      const user = await prisma.user.findUnique({ where: { id: payload.sub } });
      if (!user || !verifyPassword(body.currentCode.trim(), user.passwordHash)) {
        return reply.code(401).send({
          error: 'INVALID_CURRENT_CODE',
          message: 'Le code actuel est incorrect.',
        });
      }

      await prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: hashPassword(body.newCode.trim()) },
      });

      return reply.send({ ok: true });
    }
  );
}
