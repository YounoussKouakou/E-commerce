import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: 'BUYER' | 'SELLER' | 'ADMIN';
  tv: number; // tokenVersion for instant server-side session revocation
  iat: number;
  exp: number;
}

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(plain, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signAuthToken(
  user: { id: string; email: string; role: 'BUYER' | 'SELLER' | 'ADMIN'; tokenVersion?: number },
  secret: string,
  ttlSeconds: number
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      role: user.role,
      tv: user.tokenVersion ?? 1,
      iat: now,
      exp: now + ttlSeconds,
    } satisfies AuthTokenPayload)
  );
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

export function verifyAuthToken(token: string, secret: string): AuthTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(base64UrlDecode(payload)) as AuthTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!decoded.sub || !decoded.exp || decoded.exp <= now) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function extractBearerUser(req: FastifyRequest, secret: string): AuthTokenPayload | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return verifyAuthToken(authHeader.slice(7).trim(), secret);
}

export function isRequestIpAllowedForAdmin(req: FastifyRequest, allowedIpsCsv: string): boolean {
  const raw = allowedIpsCsv.trim();
  if (!raw) return true;
  const allowed = new Set(
    raw
      .split(',')
      .map((ip) => ip.trim().replace(/^::ffff:/, ''))
      .filter(Boolean)
  );
  const clientIp = (req.ip || '').replace(/^::ffff:/, '');
  return allowed.has(clientIp);
}

export function isOwnerAdminEmail(email: string, ownerEmailConfig: string): boolean {
  const owner = ownerEmailConfig.trim().toLowerCase();
  if (!owner) return true;
  return email.trim().toLowerCase() === owner;
}

/**
 * Full server-side verification:
 * 1. Validates JWT signature + expiration
 * 2. Enforces optional ADMIN_ALLOWED_IPS
 * 3. Checks live User.tokenVersion in DB (instant revocation on logout or password change)
 * 4. When ADMIN_OWNER_EMAIL is configured, blocks EVERY user except the sole owner ADMIN
 */
export async function requireVerifiedUser(
  req: FastifyRequest,
  reply: FastifyReply,
  prisma: PrismaClient,
  config: AppConfig,
  opts: { requireAdminOwner?: boolean } = {}
): Promise<AuthTokenPayload | null> {
  const payload = extractBearerUser(req, config.AUTH_SECRET);
  if (!payload) {
    reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Authentification requise.' });
    return null;
  }

  const checkAdminOwner = opts.requireAdminOwner ?? Boolean(config.ADMIN_OWNER_EMAIL.trim());

  if (checkAdminOwner && !isRequestIpAllowedForAdmin(req, config.ADMIN_ALLOWED_IPS)) {
    reply.code(403).send({ error: 'IP_NOT_ALLOWED', message: 'Adresse IP non autorisée pour l’espace admin.' });
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, email: true, role: true, tokenVersion: true },
  });

  if (!user || user.tokenVersion !== (payload.tv ?? 1)) {
    reply.code(401).send({ error: 'SESSION_REVOKED', message: 'Session expirée ou révoquée. Veuillez vous reconnecter.' });
    return null;
  }

  if (checkAdminOwner) {
    if (user.role !== 'ADMIN' || !isOwnerAdminEmail(user.email, config.ADMIN_OWNER_EMAIL)) {
      reply.code(403).send({
        error: 'OWNER_ONLY',
        message: 'Accès refusé : cet espace admin est réservé exclusivement au propriétaire.',
      });
      return null;
    }
  }

  return {
    ...payload,
    email: user.email,
    role: user.role as 'BUYER' | 'SELLER' | 'ADMIN',
    tv: user.tokenVersion,
  };
}
