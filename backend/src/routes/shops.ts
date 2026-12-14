import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { requireVerifiedUser } from '../lib/auth.js';
import { hasValidImageMagicBytes, resolveSafeLocalReadmePath } from '../lib/security.js';
import {
  removeProductFromReadme,
  upsertProductInReadme,
} from '../markdown/catalog-editor.js';
import { parseSellerReadme } from '../markdown/parser.js';
import { buildGitProviderForShop } from '../services/git-provider.js';
import { syncInboundReadme } from '../services/sync-service.js';
import { deleteSubOrder, DomainError, refundSubOrder } from '../services/order-service.js';

const createShopSchema = z
  .object({
    gitProvider: z.enum(['LOCAL_FILE', 'GITHUB']),
    localReadmePath: z.string().min(1).optional(),
    repoFullName: z
      .string()
      .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
      .optional(),
    defaultBranch: z.string().min(1).default('main'),
    readmePath: z.string().min(1).default('README.md'),
    stripeAccountId: z.string().optional(),
  })
  .refine(
    (d) => (d.gitProvider === 'LOCAL_FILE' ? Boolean(d.localReadmePath) : Boolean(d.repoFullName)),
    { message: 'localReadmePath requis en mode LOCAL_FILE ; repoFullName requis en mode GITHUB.' }
  );

const updateReadmeSchema = z.object({
  markdown: z.string().min(1),
  commitMessage: z.string().min(3).max(160).optional(),
});

const validateReadmeSchema = z.object({
  markdown: z.string(),
});

const updateSubOrderSchema = z
  .object({
    fulfillmentStatus: z
      .enum(['PENDING', 'CONFIRMED', 'PAID', 'PREPARING', 'SHIPPED', 'DELIVERED', 'CANCELLED'])
      .optional(),
    paymentStatus: z.enum(['PENDING', 'PAID', 'CANCELLED', 'REFUNDED']).optional(),
    trackingNumber: z.string().max(120).optional(),
  })
  .refine(
    (d) =>
      d.fulfillmentStatus !== undefined ||
      d.paymentStatus !== undefined ||
      d.trackingNumber !== undefined,
    { message: 'Au moins un champ de mise à jour est requis.' }
  );

const refundSchema = z.object({
  restock: z.boolean().default(true),
});

const upsertProductSchema = z.object({
  sku: z.string().optional(),
  title: z.string().min(3).max(120),
  category: z.string().min(1).max(60),
  variant: z.string().max(120).nullable().optional(),
  price: z.number().min(0),
  stock: z.number().int().min(0).max(999_999),
  status: z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']).optional(),
  imageUrl: z.string().nullable().optional(),
  imageDataUrl: z.string().optional(),
  description: z.string().max(4000).optional(),
});

const DATA_URL_IMAGE_MAP: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export function getUploadsDir(config: AppConfig): string {
  if (config.UPLOADS_DIR) {
    return path.resolve(config.UPLOADS_DIR);
  }
  return path.resolve(process.cwd(), 'uploads');
}

async function persistUploadedImageIfNeeded(
  config: AppConfig,
  imageDataUrl?: string
): Promise<string | undefined> {
  if (!imageDataUrl) return undefined;
  const match = imageDataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new DomainError(400, 'INVALID_IMAGE_FORMAT', 'Format photo non supporté (JPG, PNG ou WebP requis).');
  }
  const mime = match[1];
  const ext = DATA_URL_IMAGE_MAP[mime];
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > 5 * 1024 * 1024) {
    throw new DomainError(400, 'IMAGE_TOO_LARGE', 'Image trop volumineuse (5 Mo maximum).');
  }
  if (!hasValidImageMagicBytes(buf, mime)) {
    throw new DomainError(
      400,
      'INVALID_IMAGE_SIGNATURE',
      'Le contenu binaire du fichier ne correspond pas à une image JPG, PNG ou WebP valide.'
    );
  }
  const filename = `upload-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const targetDir = getUploadsDir(config);
  await fs.mkdir(targetDir, { recursive: true });
  await fs.writeFile(path.join(targetDir, filename), buf);
  return `/uploads/${filename}`;
}

function getAllowedLocalRoots(config: AppConfig): string[] {
  if (config.ALLOWED_LOCAL_SHOPS_DIR) {
    return config.ALLOWED_LOCAL_SHOPS_DIR.split(',')
      .map((p) => p.trim())
      .filter(Boolean);
  }
  return [
    path.resolve(process.cwd(), '..', 'shops'),
    path.resolve(process.cwd(), '..', 'templates'),
  ];
}

export function registerShopRoutes(app: FastifyInstance, prisma: PrismaClient, config: AppConfig) {
  // Public: live README.md linter (read-only, zero DB mutation)
  app.post('/api/readme/validate', async (req, reply) => {
    const body = validateReadmeSchema.parse(req.body);
    const parsed = await parseSellerReadme(body.markdown, {
      maxBytes: config.MAX_README_BYTES,
      maxSkus: config.MAX_SKUS_PER_SHOP,
    });
    return reply.send({
      valid: parsed.valid,
      frontmatter: parsed.frontmatter,
      productCount: parsed.products.length,
      products: parsed.products.map(({ stockCellSpan: _span, ...rest }) => rest),
      diagnostics: parsed.diagnostics,
    });
  });

  // Public: list active shops
  app.get('/api/shops', async (_req, reply) => {
    const shops = await prisma.shop.findMany({
      where: { status: 'ACTIVE' },
      select: {
        id: true,
        slug: true,
        name: true,
        currency: true,
        descriptionHtml: true,
        shippingFlatCents: true,
        shippingFreeOverCents: true,
        shippingZoneRatesJson: true,
        shippingCountriesJson: true,
        syncStatus: true,
        lastSyncedAt: true,
        _count: { select: { products: { where: { status: 'ACTIVE' } } } },
      },
      orderBy: { name: 'asc' },
    });
    return reply.send({
      shops: shops.map((s) => ({
        ...s,
        shippingZoneRates: JSON.parse(s.shippingZoneRatesJson || '[]'),
        shippingCountries: JSON.parse(s.shippingCountriesJson),
        activeProductCount: s._count.products,
      })),
    });
  });

  // Seller: list authenticated seller's own shops
  app.get('/api/seller/shops', async (req, reply) => {
    const user = await requireVerifiedUser(req, reply, prisma, config);
    if (!user) return;

    const shops = await prisma.shop.findMany({
      where: user.role === 'ADMIN' ? {} : { ownerId: user.sub },
      include: {
        products: {
          orderBy: [{ category: 'asc' }, { title: 'asc' }],
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return reply.send({
      shops: shops.map((s) => ({
        id: s.id,
        shopKey: s.shopKey,
        slug: s.slug,
        name: s.name,
        currency: s.currency,
        contactEmail: s.contactEmail,
        gitProvider: s.gitProvider,
        localReadmePath: s.localReadmePath,
        repoFullName: s.repoFullName,
        defaultBranch: s.defaultBranch,
        readmePath: s.readmePath,
        syncStatus: s.syncStatus,
        lastSyncedSha: s.lastSyncedSha,
        lastSyncedAt: s.lastSyncedAt,
        shippingFlatCents: s.shippingFlatCents,
        shippingFreeOverCents: s.shippingFreeOverCents,
        status: s.status,
        products: s.products.map((p) => ({
          id: p.id,
          sku: p.sku,
          title: p.title,
          variant: p.variant,
          category: p.category,
          priceCents: p.priceCents,
          stockAvailable: p.stockAvailable,
          stockReserved: p.stockReserved,
          sellableStock: Math.max(0, p.stockAvailable - p.stockReserved),
          status: p.status,
          imageUrl: p.imageUrl,
          descriptionMarkdown: p.descriptionMarkdown,
          sourceLine: p.sourceLine,
          conflictFlag: p.conflictFlag,
        })),
      })),
    });
  });

  // Seller: read current raw README.md from connected source (or last synced snapshot)
  app.get<{ Params: { slug: string } }>('/api/shops/:slug/readme', async (req, reply) => {
    const user = await requireVerifiedUser(req, reply, prisma, config);
    if (!user) return;

    const shop = await prisma.shop.findUnique({ where: { slug: req.params.slug } });
    if (!shop) return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
    if (shop.ownerId !== user.sub && user.role !== 'ADMIN') {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Accès refusé.' });
    }

    try {
      const provider = buildGitProviderForShop(shop, config);
      const snapshot = await provider.readReadme();
      return reply.send({ markdown: snapshot.content, sha: snapshot.sha });
    } catch {
      return reply.send({
        markdown: shop.lastSyncedReadme ?? '',
        sha: shop.lastSyncedSha,
      });
    }
  });

  // Public: shop storefront page + active products
  app.get<{ Params: { slug: string } }>('/api/shops/:slug', async (req, reply) => {
    const shop = await prisma.shop.findUnique({
      where: { slug: req.params.slug },
      include: {
        products: {
          where: { status: 'ACTIVE' },
          orderBy: [{ category: 'asc' }, { title: 'asc' }],
        },
      },
    });
    if (!shop || shop.status !== 'ACTIVE') {
      return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
    }

    return reply.send({
      shop: {
        id: shop.id,
        slug: shop.slug,
        name: shop.name,
        currency: shop.currency,
        contactEmail: shop.contactEmail,
        descriptionHtml: shop.descriptionHtml,
        shippingFlatCents: shop.shippingFlatCents,
        shippingFreeOverCents: shop.shippingFreeOverCents,
        shippingZoneRates: JSON.parse(shop.shippingZoneRatesJson || '[]'),
        shippingCountries: JSON.parse(shop.shippingCountriesJson),
        lastSyncedAt: shop.lastSyncedAt,
      },
      products: shop.products.map((p) => ({
        id: p.id,
        sku: p.sku,
        title: p.title,
        variant: p.variant,
        category: p.category,
        priceCents: p.priceCents,
        sellableStock: Math.max(0, p.stockAvailable - p.stockReserved),
        imageUrl: p.imageUrl,
        descriptionHtml: p.descriptionHtml,
      })),
    });
  });

  // Public: cross-shop catalog search & filters
  app.get<{
    Querystring: {
      q?: string;
      category?: string;
      shopSlug?: string;
      inStock?: string;
      sort?: 'price_asc' | 'price_desc' | 'newest';
    };
  }>('/api/products', async (req, reply) => {
    const { q, category, shopSlug, inStock, sort } = req.query;

    const orderBy =
      sort === 'price_asc'
        ? ({ priceCents: 'asc' } as const)
        : sort === 'price_desc'
        ? ({ priceCents: 'desc' } as const)
        : ({ createdAt: 'desc' } as const);

    const products = await prisma.product.findMany({
      where: {
        status: 'ACTIVE',
        shop: {
          status: 'ACTIVE',
          ...(shopSlug ? { slug: shopSlug } : {}),
        },
        ...(category && category !== 'Tous' ? { category } : {}),
      },
      include: {
        shop: { select: { id: true, slug: true, name: true, currency: true } },
      },
      orderBy,
    });

    const queryNorm = q
      ? q
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim()
      : '';

    const filtered = products
      .map((p) => ({
        id: p.id,
        shopId: p.shopId,
        shop: p.shop,
        sku: p.sku,
        title: p.title,
        variant: p.variant,
        category: p.category,
        priceCents: p.priceCents,
        sellableStock: Math.max(0, p.stockAvailable - p.stockReserved),
        imageUrl: p.imageUrl,
        descriptionHtml: p.descriptionHtml,
      }))
      .filter((p) => {
        if (inStock === 'true' && p.sellableStock <= 0) return false;
        if (!queryNorm) return true;
        const hay = `${p.title} ${p.sku} ${p.category} ${p.variant ?? ''} ${p.shop.name}`
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        return hay.includes(queryNorm);
      });

    return reply.send({ products: filtered });
  });

  // Seller: connect a README.md source (LOCAL_FILE or GITHUB) and perform initial sync
  app.post('/api/shops', async (req, reply) => {
    const user = await requireVerifiedUser(req, reply, prisma, config);
    if (!user) return;
    if (user.role !== 'SELLER' && user.role !== 'ADMIN') {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Compte vendeur requis.' });
    }

    const body = createShopSchema.parse(req.body);
    let resolvedLocalPath: string | null = null;

    if (body.gitProvider === 'LOCAL_FILE') {
      if (config.NODE_ENV === 'production' && user.role !== 'ADMIN') {
        return reply.code(403).send({
          error: 'LOCAL_FILE_ADMIN_ONLY',
          message: 'En production, le mode fichier local est réservé aux administrateurs.',
        });
      }
      const pathCheck = await resolveSafeLocalReadmePath(
        body.localReadmePath!,
        getAllowedLocalRoots(config)
      );
      if (!pathCheck.ok) {
        return reply.code(403).send({
          error: 'UNSAFE_LOCAL_PATH',
          message: pathCheck.reason,
        });
      }
      resolvedLocalPath = pathCheck.resolvedPath;
    }

    const provider = buildGitProviderForShop(
      {
        gitProvider: body.gitProvider,
        localReadmePath: resolvedLocalPath,
        repoFullName: body.repoFullName ?? null,
        defaultBranch: body.defaultBranch,
        readmePath: body.readmePath,
      },
      config
    );

    const snapshot = await provider.readReadme();
    const parsed = await parseSellerReadme(snapshot.content, {
      maxBytes: config.MAX_README_BYTES,
      maxSkus: config.MAX_SKUS_PER_SHOP,
    });

    if (!parsed.valid || !parsed.frontmatter) {
      return reply.code(422).send({
        error: 'INVALID_README',
        message: 'Le fichier README.md contient des erreurs bloquantes.',
        diagnostics: parsed.diagnostics,
      });
    }

    const fm = parsed.frontmatter;
    const conflict = await prisma.shop.findFirst({
      where: { OR: [{ slug: fm.slug }, { shopKey: fm.shop_id }] },
    });
    if (conflict) {
      return reply.code(409).send({
        error: 'SHOP_EXISTS',
        message: `Une boutique existe déjà pour slug=${fm.slug} ou shop_id=${fm.shop_id}.`,
      });
    }

    const shop = await prisma.shop.create({
      data: {
        ownerId: user.sub,
        shopKey: fm.shop_id,
        slug: fm.slug,
        name: fm.name,
        currency: fm.currency,
        contactEmail: fm.contact,
        gitProvider: body.gitProvider,
        localReadmePath: resolvedLocalPath,
        repoFullName: body.repoFullName ?? null,
        defaultBranch: body.defaultBranch,
        readmePath: body.readmePath,
        stripeAccountId: body.stripeAccountId ?? null,
      },
    });

    const syncResult = await syncInboundReadme(prisma, config, shop.id, snapshot.content, {
      commitSha: snapshot.sha,
    });

    return reply.code(201).send({
      shop: await prisma.shop.findUnique({ where: { id: shop.id } }),
      sync: syncResult,
    });
  });

  // Seller: trigger inbound sync from connected README.md source
  app.post<{ Params: { slug: string } }>('/api/shops/:slug/sync', async (req, reply) => {
    const user = await requireVerifiedUser(req, reply, prisma, config);
    if (!user) return;

    const shop = await prisma.shop.findUnique({ where: { slug: req.params.slug } });
    if (!shop) return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
    if (shop.ownerId !== user.sub && user.role !== 'ADMIN') {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Accès refusé.' });
    }

    const provider = buildGitProviderForShop(shop, config);
    const snapshot = await provider.readReadme();
    const result = await syncInboundReadme(prisma, config, shop.id, snapshot.content, {
      commitSha: snapshot.sha,
    });

    return reply.code(result.status === 'FAILED' ? 422 : 200).send(result);
  });

  // Seller: edit README.md via integrated web editor -> validates, commits to source, syncs DB
  app.put<{ Params: { slug: string } }>('/api/shops/:slug/readme', async (req, reply) => {
    const user = await requireVerifiedUser(req, reply, prisma, config);
    if (!user) return;

    const shop = await prisma.shop.findUnique({ where: { slug: req.params.slug } });
    if (!shop) return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
    if (shop.ownerId !== user.sub && user.role !== 'ADMIN') {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Accès refusé.' });
    }

    const body = updateReadmeSchema.parse(req.body);
    const validation = await parseSellerReadme(body.markdown, {
      maxBytes: config.MAX_README_BYTES,
      maxSkus: config.MAX_SKUS_PER_SHOP,
    });
    if (!validation.valid) {
      return reply.code(422).send({
        error: 'INVALID_README',
        message: 'Le README.md modifié contient des erreurs bloquantes.',
        diagnostics: validation.diagnostics,
      });
    }

    const provider = buildGitProviderForShop(shop, config);
    const current = await provider.readReadme();
    const committed = await provider.writeReadme({
      content: body.markdown,
      expectedSha: current.sha,
      commitMessage: body.commitMessage ?? 'chore(catalog): mise à jour README.md via éditeur Mara',
    });

    const sync = await syncInboundReadme(prisma, config, shop.id, body.markdown, {
      commitSha: committed.commitSha,
    });
    return reply.send({ commitSha: committed.commitSha, sync });
  });

  // Seller: sync logs
  app.get<{ Params: { slug: string } }>('/api/shops/:slug/sync-logs', async (req, reply) => {
    const user = await requireVerifiedUser(req, reply, prisma, config);
    if (!user) return;

    const shop = await prisma.shop.findUnique({ where: { slug: req.params.slug } });
    if (!shop) return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
    if (shop.ownerId !== user.sub && user.role !== 'ADMIN') {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Accès refusé.' });
    }

    const logs = await prisma.syncLog.findMany({
      where: { shopId: shop.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return reply.send({
      logs: logs.map((l) => ({ ...l, diagnostics: JSON.parse(l.diagnosticsJson) })),
    });
  });

  // Seller: list sub-orders for their shop
  app.get<{ Params: { slug: string } }>('/api/shops/:slug/orders', async (req, reply) => {
    const user = await requireVerifiedUser(req, reply, prisma, config);
    if (!user) return;

    const shop = await prisma.shop.findUnique({ where: { slug: req.params.slug } });
    if (!shop) return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
    if (shop.ownerId !== user.sub && user.role !== 'ADMIN') {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Accès refusé.' });
    }

    const subOrders = await prisma.subOrder.findMany({
      where: { shopId: shop.id },
      include: {
        items: true,
        order: {
          select: {
            orderNumber: true,
            buyerName: true,
            buyerPhone: true,
            buyerEmail: true,
            shippingAddressJson: true,
            currency: true,
            paymentMethod: true,
            status: true,
            createdAt: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return reply.send({
      orders: subOrders.map((so) => ({
        ...so,
        order: {
          ...so.order,
          shippingAddress: JSON.parse(so.order.shippingAddressJson),
        },
      })),
    });
  });

  // Seller: update fulfillment status / tracking
  app.patch<{ Params: { slug: string; subOrderId: string } }>(
    '/api/shops/:slug/orders/:subOrderId',
    async (req, reply) => {
      const user = await requireVerifiedUser(req, reply, prisma, config);
      if (!user) return;

      const shop = await prisma.shop.findUnique({ where: { slug: req.params.slug } });
      if (!shop) return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
      if (shop.ownerId !== user.sub && user.role !== 'ADMIN') {
        return reply.code(403).send({ error: 'FORBIDDEN', message: 'Accès refusé.' });
      }

      const body = updateSubOrderSchema.parse(req.body);
      const sub = await prisma.subOrder.findFirst({
        where: { id: req.params.subOrderId, shopId: shop.id },
        include: { order: true },
      });
      if (!sub) {
        return reply.code(404).send({ error: 'SUBORDER_NOT_FOUND', message: 'Sous-commande introuvable.' });
      }

      const nextPaymentStatus =
        body.paymentStatus ?? (body.fulfillmentStatus === 'PAID' ? 'PAID' : undefined);
      const nextFulfillmentStatus =
        body.fulfillmentStatus ??
        (body.paymentStatus === 'PAID' && sub.fulfillmentStatus === 'PENDING'
          ? 'CONFIRMED'
          : undefined);

      const updated = await prisma.$transaction(async (tx) => {
        if (nextPaymentStatus) {
          await tx.order.update({
            where: { id: sub.orderId },
            data: { status: nextPaymentStatus },
          });
        }
        return tx.subOrder.update({
          where: { id: sub.id },
          data: {
            ...(nextFulfillmentStatus !== undefined
              ? { fulfillmentStatus: nextFulfillmentStatus }
              : {}),
            ...(body.trackingNumber !== undefined ? { trackingNumber: body.trackingNumber } : {}),
          },
          include: {
            items: true,
            order: {
              select: {
                orderNumber: true,
                status: true,
                paymentMethod: true,
                currency: true,
              },
            },
          },
        });
      });

      return reply.send({ subOrder: updated });
    }
  );

  // Seller: delete a sub-order (optionally restoring stock in DB + README.md)
  app.delete<{ Params: { slug: string; subOrderId: string }; Querystring: { restock?: string } }>(
    '/api/shops/:slug/orders/:subOrderId',
    async (req, reply) => {
      const user = await requireVerifiedUser(req, reply, prisma, config);
      if (!user) return;

      const shop = await prisma.shop.findUnique({ where: { slug: req.params.slug } });
      if (!shop) return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
      if (shop.ownerId !== user.sub && user.role !== 'ADMIN') {
        return reply.code(403).send({ error: 'FORBIDDEN', message: 'Accès refusé.' });
      }

      const sub = await prisma.subOrder.findFirst({
        where: { id: req.params.subOrderId, shopId: shop.id },
      });
      if (!sub) {
        return reply.code(404).send({ error: 'SUBORDER_NOT_FOUND', message: 'Sous-commande introuvable.' });
      }

      const restock = req.query.restock !== 'false';
      const result = await deleteSubOrder(prisma, config, sub.id, restock);
      return reply.send(result);
    }
  );

  // Seller: refund a sub-order (with optional automatic README.md restock)
  app.post<{ Params: { slug: string; subOrderId: string } }>(
    '/api/shops/:slug/orders/:subOrderId/refund',
    async (req, reply) => {
      const user = await requireVerifiedUser(req, reply, prisma, config);
      if (!user) return;

      const shop = await prisma.shop.findUnique({ where: { slug: req.params.slug } });
      if (!shop) return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
      if (shop.ownerId !== user.sub && user.role !== 'ADMIN') {
        return reply.code(403).send({ error: 'FORBIDDEN', message: 'Accès refusé.' });
      }

      const sub = await prisma.subOrder.findFirst({
        where: { id: req.params.subOrderId, shopId: shop.id },
      });
      if (!sub) {
        return reply.code(404).send({ error: 'SUBORDER_NOT_FOUND', message: 'Sous-commande introuvable.' });
      }

      const body = refundSchema.parse(req.body ?? {});
      const updated = await refundSubOrder(prisma, config, sub.id, body.restock);
      return reply.send({ subOrder: updated });
    }
  );

  // Seller: create product -> writes to shop README.md & syncs DB
  app.post<{ Params: { slug: string } }>('/api/shops/:slug/products', async (req, reply) => {
    const user = await requireVerifiedUser(req, reply, prisma, config);
    if (!user) return;

    const shop = await prisma.shop.findUnique({ where: { slug: req.params.slug } });
    if (!shop) return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
    if (shop.ownerId !== user.sub && user.role !== 'ADMIN') {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Accès refusé.' });
    }

    const body = upsertProductSchema.parse(req.body);
    const savedImagePath = await persistUploadedImageIfNeeded(config, body.imageDataUrl);

    const provider = buildGitProviderForShop(shop, config);
    const current = await provider.readReadme();
    const { updatedMarkdown, sku } = await upsertProductInReadme(current.content, {
      sku: body.sku,
      title: body.title,
      category: body.category,
      variant: body.variant,
      price: body.price,
      stock: body.stock,
      status: body.status ?? 'ACTIVE',
      imageUrl: savedImagePath ?? body.imageUrl ?? '/images/montre-paearofero.jpg',
      description: body.description,
    });

    const committed = await provider.writeReadme({
      content: updatedMarkdown,
      expectedSha: current.sha,
      commitMessage: `feat(catalog): ajout article ${sku}`,
    });

    const sync = await syncInboundReadme(prisma, config, shop.id, updatedMarkdown, {
      commitSha: committed.commitSha,
    });
    const product = await prisma.product.findUnique({
      where: { shopId_sku: { shopId: shop.id, sku } },
    });

    return reply.code(201).send({ product, sync });
  });

  // Seller: update product -> writes to shop README.md & syncs DB
  app.patch<{ Params: { slug: string; productId: string } }>(
    '/api/shops/:slug/products/:productId',
    async (req, reply) => {
      const user = await requireVerifiedUser(req, reply, prisma, config);
      if (!user) return;

      const shop = await prisma.shop.findUnique({ where: { slug: req.params.slug } });
      if (!shop) return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
      if (shop.ownerId !== user.sub && user.role !== 'ADMIN') {
        return reply.code(403).send({ error: 'FORBIDDEN', message: 'Accès refusé.' });
      }

      const existing = await prisma.product.findFirst({
        where: { id: req.params.productId, shopId: shop.id },
      });
      if (!existing) {
        return reply.code(404).send({ error: 'PRODUCT_NOT_FOUND', message: 'Article introuvable.' });
      }

      const body = upsertProductSchema.parse(req.body);
      const savedImagePath = await persistUploadedImageIfNeeded(config, body.imageDataUrl);

      const provider = buildGitProviderForShop(shop, config);
      const current = await provider.readReadme();
      const { updatedMarkdown } = await upsertProductInReadme(
        current.content,
        {
          title: body.title,
          category: body.category,
          variant: body.variant,
          price: body.price,
          stock: body.stock,
          status: body.status ?? 'ACTIVE',
          imageUrl: savedImagePath ?? (body.imageUrl !== undefined ? body.imageUrl : existing.imageUrl),
          description: body.description,
        },
        existing.sku
      );

      const committed = await provider.writeReadme({
        content: updatedMarkdown,
        expectedSha: current.sha,
        commitMessage: `chore(catalog): mise a jour article ${existing.sku}`,
      });

      const sync = await syncInboundReadme(prisma, config, shop.id, updatedMarkdown, {
        commitSha: committed.commitSha,
      });
      const product = await prisma.product.findUnique({ where: { id: existing.id } });

      return reply.send({ product, sync });
    }
  );

  // Seller: delete product -> removes from shop README.md & syncs DB
  app.delete<{ Params: { slug: string; productId: string } }>(
    '/api/shops/:slug/products/:productId',
    async (req, reply) => {
      const user = await requireVerifiedUser(req, reply, prisma, config);
      if (!user) return;

      const shop = await prisma.shop.findUnique({ where: { slug: req.params.slug } });
      if (!shop) return reply.code(404).send({ error: 'SHOP_NOT_FOUND', message: 'Boutique introuvable.' });
      if (shop.ownerId !== user.sub && user.role !== 'ADMIN') {
        return reply.code(403).send({ error: 'FORBIDDEN', message: 'Accès refusé.' });
      }

      const existing = await prisma.product.findFirst({
        where: { id: req.params.productId, shopId: shop.id },
      });
      if (!existing) {
        return reply.code(404).send({ error: 'PRODUCT_NOT_FOUND', message: 'Article introuvable.' });
      }

      const provider = buildGitProviderForShop(shop, config);
      const current = await provider.readReadme();
      const updatedMarkdown = await removeProductFromReadme(current.content, existing.sku);

      const committed = await provider.writeReadme({
        content: updatedMarkdown,
        expectedSha: current.sha,
        commitMessage: `chore(catalog): suppression article ${existing.sku}`,
      });

      const sync = await syncInboundReadme(prisma, config, shop.id, updatedMarkdown, {
        commitSha: committed.commitSha,
      });

      return reply.send({ deleted: true, sku: existing.sku, sync });
    }
  );
}
