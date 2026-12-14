import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1).default('file:./data/mara.db'),
  AUTH_SECRET: z.string().min(32).default('dev-insecure-change-me-in-production-32bytes'),
  AUTH_TOKEN_TTL_SECONDS: z.coerce.number().int().min(300).max(60 * 60 * 24 * 30).default(60 * 60 * 24 * 7),
  ADMIN_OWNER_EMAIL: z.string().optional().default(''),
  ADMIN_ALLOWED_IPS: z.string().optional().default(''),
  ALLOW_PUBLIC_REGISTRATION: z
    .string()
    .optional()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true'),
  ALLOWED_LOCAL_SHOPS_DIR: z.string().optional().default(''),
  UPLOADS_DIR: z.string().optional().default(''),
  SERVE_FRONTEND_DIST: z
    .string()
    .optional()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true'),
  TRUST_PROXY: z
    .string()
    .optional()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false'),
  RESERVATION_TTL_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
  PLATFORM_COMMISSION_RATE: z.coerce.number().min(0).max(0.5).default(0.05),
  MAX_README_BYTES: z.coerce.number().int().min(1024).default(524_288),
  MAX_SKUS_PER_SHOP: z.coerce.number().int().min(1).default(2000),
  GITHUB_TOKEN: z.string().optional().default(''),
  GITHUB_WEBHOOK_SECRET: z.string().optional().default(''),
  GITHUB_BOT_COMMITTER_NAME: z.string().default('Mara Boutique Bot'),
  GITHUB_BOT_COMMITTER_EMAIL: z.string().default('bot@mara-boutique.local'),
  STRIPE_SECRET_KEY: z.string().optional().default(''),
  STRIPE_WEBHOOK_SECRET: z.string().optional().default(''),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  if (
    parsed.NODE_ENV === 'production' &&
    (parsed.AUTH_SECRET.includes('change-me') || parsed.AUTH_SECRET.includes('dev-insecure'))
  ) {
    throw new Error(
      'SECURITE : AUTH_SECRET doit être défini avec un secret aléatoire fort (>= 32 caractères) en production.'
    );
  }
  return parsed;
}

export const config = loadConfig();
