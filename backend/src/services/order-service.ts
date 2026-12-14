import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import Stripe from 'stripe';
import type { AppConfig } from '../config.js';
import type { GitProvider } from './git-provider.js';
import { syncOutboundStockToReadme } from './sync-service.js';

export class InsufficientStockError extends Error {
  constructor(
    public readonly productId: string,
    public readonly sku: string,
    public readonly requested: number,
    public readonly available: number
  ) {
    super(`Stock insuffisant pour ${sku} : demandé ${requested}, disponible ${available}.`);
    this.name = 'InsufficientStockError';
  }
}

export class DomainError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

// Serialize critical stock mutation transactions in-process (complements SQLite write locks / Postgres FOR UPDATE)
let stockMutationQueue: Promise<void> = Promise.resolve();

async function withStockTransactionLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = stockMutationQueue;
  let release!: () => void;
  stockMutationQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export async function releaseExpiredReservations(prisma: PrismaClient): Promise<number> {
  return withStockTransactionLock(async () => {
    const now = new Date();
    const expired = await prisma.stockReservation.findMany({
      where: { status: 'ACTIVE', expiresAt: { lte: now } },
    });
    if (expired.length === 0) return 0;

    await prisma.$transaction(async (tx) => {
      for (const res of expired) {
        const updated = await tx.stockReservation.updateMany({
          where: { id: res.id, status: 'ACTIVE' },
          data: { status: 'RELEASED' },
        });
        if (updated.count === 1) {
          const prod = await tx.product.findUnique({ where: { id: res.productId } });
          if (prod) {
            await tx.product.update({
              where: { id: prod.id },
              data: { stockReserved: Math.max(0, prod.stockReserved - res.quantity) },
            });
          }
        }
      }
    });

    return expired.length;
  });
}

export interface CartItemInput {
  productId: string;
  quantity: number;
}

export async function reserveCartItems(
  prisma: PrismaClient,
  cartSessionId: string,
  items: CartItemInput[],
  ttlMinutes: number
): Promise<{ reservationIds: string[]; expiresAt: Date }> {
  if (items.length === 0) {
    throw new DomainError(400, 'EMPTY_CART', 'Le panier ne contient aucun article.');
  }

  // Merge duplicate productIds and sort lexicographically to prevent deadlocks
  const qtyByProduct = new Map<string, number>();
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new DomainError(400, 'INVALID_QUANTITY', 'Quantité invalide.');
    }
    qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) ?? 0) + item.quantity);
  }
  const sortedIds = Array.from(qtyByProduct.keys()).sort();

  return withStockTransactionLock(async () => {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000);

    return prisma.$transaction(async (tx) => {
      // 1. Release any expired reservations on these products first
      const expired = await tx.stockReservation.findMany({
        where: {
          productId: { in: sortedIds },
          status: 'ACTIVE',
          expiresAt: { lte: now },
        },
      });
      for (const res of expired) {
        await tx.stockReservation.update({
          where: { id: res.id },
          data: { status: 'RELEASED' },
        });
        await tx.product.update({
          where: { id: res.productId },
          data: { stockReserved: { decrement: res.quantity } },
        });
      }

      // 2. Release previous active reservations for this same cartSessionId (idempotent re-reserve)
      const prevSessionRes = await tx.stockReservation.findMany({
        where: { cartSessionId, status: 'ACTIVE', orderId: null },
      });
      for (const res of prevSessionRes) {
        await tx.stockReservation.update({
          where: { id: res.id },
          data: { status: 'RELEASED' },
        });
        const prod = await tx.product.findUnique({ where: { id: res.productId } });
        if (prod) {
          await tx.product.update({
            where: { id: res.productId },
            data: { stockReserved: Math.max(0, prod.stockReserved - res.quantity) },
          });
        }
      }

      // 3. Validate availability & reserve atomically
      const reservationIds: string[] = [];
      for (const productId of sortedIds) {
        const requested = qtyByProduct.get(productId)!;
        const product = await tx.product.findUnique({
          where: { id: productId },
          include: { shop: true },
        });

        if (!product || product.status !== 'ACTIVE' || product.shop.status !== 'ACTIVE') {
          throw new DomainError(404, 'PRODUCT_UNAVAILABLE', `Produit indisponible (${productId}).`);
        }

        const sellable = product.stockAvailable - product.stockReserved;
        if (sellable < requested) {
          throw new InsufficientStockError(product.id, product.sku, requested, Math.max(0, sellable));
        }

        await tx.product.update({
          where: { id: product.id },
          data: { stockReserved: { increment: requested } },
        });

        const created = await tx.stockReservation.create({
          data: {
            productId: product.id,
            cartSessionId,
            quantity: requested,
            status: 'ACTIVE',
            expiresAt,
          },
        });
        reservationIds.push(created.id);
      }

      return { reservationIds, expiresAt };
    });
  });
}

export async function releaseSessionReservations(prisma: PrismaClient, cartSessionId: string): Promise<number> {
  return withStockTransactionLock(async () => {
    const active = await prisma.stockReservation.findMany({
      where: { cartSessionId, status: 'ACTIVE', orderId: null },
    });
    if (active.length === 0) return 0;

    await prisma.$transaction(async (tx) => {
      for (const res of active) {
        await tx.stockReservation.update({
          where: { id: res.id },
          data: { status: 'RELEASED' },
        });
        const prod = await tx.product.findUnique({ where: { id: res.productId } });
        if (prod) {
          await tx.product.update({
            where: { id: res.productId },
            data: { stockReserved: Math.max(0, prod.stockReserved - res.quantity) },
          });
        }
      }
    });
    return active.length;
  });
}

export interface CheckoutInput {
  cartSessionId: string;
  buyerId?: string | null;
  buyerEmail?: string | null;
  buyerName: string;
  buyerPhone: string;
  shippingAddress: {
    city: string;
    address: string;
    country?: string;
  };
  paymentMethod: 'STRIPE' | 'MOBILE_MONEY' | 'COD';
  items: CartItemInput[];
  idempotencyKey?: string;
}

function normalizeZoneName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeCompactZone(value: string): string {
  return normalizeZoneName(value).replace(/\s+/g, '');
}

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function cityMatchesZone(city: string, zone: string): boolean {
  const normCity = normalizeZoneName(city);
  const compactCity = normalizeCompactZone(city);
  const normZone = normalizeZoneName(zone);
  const compactZone = normalizeCompactZone(zone);
  if (!normCity || !normZone) return false;

  if (normCity.includes(normZone) || compactCity.includes(compactZone)) {
    return true;
  }

  // Typo-tolerant match on whole city string or individual tokens (e.g., "bergerville" -> "bingerville")
  const maxDist = compactZone.length >= 9 ? 2 : compactZone.length >= 6 ? 1 : 0;
  if (maxDist === 0) return false;

  if (editDistance(compactCity, compactZone) <= maxDist) {
    return true;
  }
  const tokens = normCity.split(' ').filter((t) => t.length >= 5);
  return tokens.some((tok) => editDistance(tok, compactZone) <= maxDist);
}

export function computeShopShippingCents(
  shop: {
    shippingFlatCents: number;
    shippingFreeOverCents: number | null;
    shippingZoneRatesJson?: string | null;
  },
  subtotalCents: number,
  city?: string | null
): number {
  if (shop.shippingFreeOverCents != null && subtotalCents >= shop.shippingFreeOverCents) {
    return 0;
  }

  if (city && city.trim() && shop.shippingZoneRatesJson) {
    try {
      const rules = JSON.parse(shop.shippingZoneRatesJson) as Array<{
        zones?: string[];
        rateCents?: number;
      }>;
      if (Array.isArray(rules)) {
        for (const rule of rules) {
          if (!Array.isArray(rule.zones) || typeof rule.rateCents !== 'number') continue;
          if (rule.zones.some((z) => cityMatchesZone(city, z))) {
            return rule.rateCents;
          }
        }
      }
    } catch {
      // Fallback to flat rate if malformed JSON
    }
  }

  return shop.shippingFlatCents;
}

function generateOrderNumber(): string {
  const year = new Date().getUTCFullYear();
  const suffix = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `MB-${year}-${suffix}`;
}

export function createStripeClient(config: AppConfig): Stripe | null {
  if (!config.STRIPE_SECRET_KEY) return null;
  return new Stripe(config.STRIPE_SECRET_KEY);
}

/**
 * Creates a multi-vendor Order split into per-shop SubOrders.
 * - For STRIPE: atomically reserves stock (TTL) and creates a real Stripe PaymentIntent.
 * - For COD / MOBILE_MONEY: atomically reserves & converts stock immediately and syncs README.md per shop.
 */
export async function createCheckoutOrder(
  prisma: PrismaClient,
  config: AppConfig,
  input: CheckoutInput,
  providerOverrideByShopId?: Map<string, GitProvider>
) {
  if (input.items.length === 0) {
    throw new DomainError(400, 'EMPTY_CART', 'Le panier est vide.');
  }

  const stripe = input.paymentMethod === 'STRIPE' ? createStripeClient(config) : null;
  if (input.paymentMethod === 'STRIPE' && !stripe) {
    throw new DomainError(
      503,
      'STRIPE_NOT_CONFIGURED',
      'Le paiement par carte Stripe n’est pas configuré sur ce serveur (STRIPE_SECRET_KEY manquant).'
    );
  }

  // Merge duplicate items and sort productIds deterministically
  const qtyByProduct = new Map<string, number>();
  for (const item of input.items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new DomainError(400, 'INVALID_QUANTITY', 'Quantité invalide.');
    }
    qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) ?? 0) + item.quantity);
  }
  const sortedIds = Array.from(qtyByProduct.keys()).sort();

  const created = await withStockTransactionLock(async () => {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + config.RESERVATION_TTL_MINUTES * 60_000);

    return prisma.$transaction(async (tx) => {
      // Release expired reservations for these products
      const expired = await tx.stockReservation.findMany({
        where: { productId: { in: sortedIds }, status: 'ACTIVE', expiresAt: { lte: now } },
      });
      for (const res of expired) {
        await tx.stockReservation.update({ where: { id: res.id }, data: { status: 'RELEASED' } });
        const p = await tx.product.findUnique({ where: { id: res.productId } });
        if (p) {
          await tx.product.update({
            where: { id: p.id },
            data: { stockReserved: Math.max(0, p.stockReserved - res.quantity) },
          });
        }
      }

      // Release prior uncommitted reservations held by this same cart session
      const sessionHeld = await tx.stockReservation.findMany({
        where: { cartSessionId: input.cartSessionId, status: 'ACTIVE', orderId: null },
      });
      for (const res of sessionHeld) {
        await tx.stockReservation.update({ where: { id: res.id }, data: { status: 'RELEASED' } });
        const p = await tx.product.findUnique({ where: { id: res.productId } });
        if (p) {
          await tx.product.update({
            where: { id: p.id },
            data: { stockReserved: Math.max(0, p.stockReserved - res.quantity) },
          });
        }
      }

      // Load products & group by shop
      const products = await tx.product.findMany({
        where: { id: { in: sortedIds } },
        include: { shop: true },
      });
      const productMap = new Map(products.map((p) => [p.id, p]));

      let checkoutCurrency: string | null = null;
      const itemsByShop = new Map<
        string,
        {
          shop: (typeof products)[number]['shop'];
          lines: Array<{ product: (typeof products)[number]; quantity: number }>;
        }
      >();

      for (const productId of sortedIds) {
        const product = productMap.get(productId);
        const qty = qtyByProduct.get(productId)!;

        if (!product || product.status !== 'ACTIVE' || product.shop.status !== 'ACTIVE') {
          throw new DomainError(404, 'PRODUCT_UNAVAILABLE', `Article indisponible (${productId}).`);
        }

        if (checkoutCurrency === null) {
          checkoutCurrency = product.shop.currency;
        } else if (checkoutCurrency !== product.shop.currency) {
          throw new DomainError(
            400,
            'MIXED_CURRENCIES',
            `Impossible de combiner plusieurs devises (${checkoutCurrency} et ${product.shop.currency}) dans une même commande.`
          );
        }

        const sellable = product.stockAvailable - product.stockReserved;
        if (sellable < qty) {
          throw new InsufficientStockError(product.id, product.sku, qty, Math.max(0, sellable));
        }

        if (!itemsByShop.has(product.shopId)) {
          itemsByShop.set(product.shopId, { shop: product.shop, lines: [] });
        }
        itemsByShop.get(product.shopId)!.lines.push({ product, quantity: qty });
      }

      const immediateConfirm = input.paymentMethod !== 'STRIPE';
      const orderNumber = generateOrderNumber();

      let orderSubtotal = 0;
      let orderShipping = 0;

      const subOrderDefs = Array.from(itemsByShop.values()).map(({ shop, lines }) => {
        const subtotalCents = lines.reduce(
          (sum, l) => sum + l.product.priceCents * l.quantity,
          0
        );
        const shippingCents = computeShopShippingCents(
          shop,
          subtotalCents,
          input.shippingAddress.city
        );
        const rate = shop.commissionRate ?? config.PLATFORM_COMMISSION_RATE;
        const platformFeeCents = Math.round(subtotalCents * rate);
        const sellerPayoutCents = subtotalCents + shippingCents - platformFeeCents;

        orderSubtotal += subtotalCents;
        orderShipping += shippingCents;

        return {
          shop,
          lines,
          subtotalCents,
          shippingCents,
          platformFeeCents,
          sellerPayoutCents,
        };
      });

      const totalCents = orderSubtotal + orderShipping;

      const order = await tx.order.create({
        data: {
          orderNumber,
          buyerId: input.buyerId ?? null,
          buyerEmail: input.buyerEmail ?? null,
          buyerName: input.buyerName,
          buyerPhone: input.buyerPhone,
          shippingAddressJson: JSON.stringify(input.shippingAddress),
          currency: checkoutCurrency!,
          subtotalCents: orderSubtotal,
          discountCents: 0,
          shippingCents: orderShipping,
          totalCents,
          paymentMethod: input.paymentMethod,
          status: 'PENDING',
          subOrders: {
            create: subOrderDefs.map((so) => ({
              shopId: so.shop.id,
              subtotalCents: so.subtotalCents,
              shippingCents: so.shippingCents,
              platformFeeCents: so.platformFeeCents,
              sellerPayoutCents: so.sellerPayoutCents,
              fulfillmentStatus: 'PENDING',
              items: {
                create: so.lines.map((l) => ({
                  productId: l.product.id,
                  skuSnapshot: l.product.sku,
                  titleSnapshot: l.product.title,
                  variantSnapshot: l.product.variant,
                  unitPriceCents: l.product.priceCents,
                  quantity: l.quantity,
                })),
              },
            })),
          },
        },
        include: {
          subOrders: { include: { items: true, shop: true } },
        },
      });

      // Mutate stock atomically
      for (const productId of sortedIds) {
        const qty = qtyByProduct.get(productId)!;
        if (immediateConfirm) {
          await tx.product.update({
            where: { id: productId },
            data: { stockAvailable: { decrement: qty } },
          });
          await tx.stockReservation.create({
            data: {
              productId,
              cartSessionId: input.cartSessionId,
              orderId: order.id,
              quantity: qty,
              status: 'CONVERTED',
              expiresAt,
            },
          });
        } else {
          await tx.product.update({
            where: { id: productId },
            data: { stockReserved: { increment: qty } },
          });
          await tx.stockReservation.create({
            data: {
              productId,
              cartSessionId: input.cartSessionId,
              orderId: order.id,
              quantity: qty,
              status: 'ACTIVE',
              expiresAt,
            },
          });
        }
      }

      return { order, immediateConfirm };
    });
  });

  // If STRIPE: create real PaymentIntent outside SQL transaction
  let stripeClientSecret: string | null = null;
  if (input.paymentMethod === 'STRIPE' && stripe) {
    try {
      const pi = await stripe.paymentIntents.create(
        {
          amount: created.order.totalCents,
          currency: created.order.currency.toLowerCase(),
          transfer_group: created.order.orderNumber,
          metadata: {
            orderId: created.order.id,
            orderNumber: created.order.orderNumber,
          },
        },
        input.idempotencyKey ? { idempotencyKey: `checkout:${input.idempotencyKey}` } : undefined
      );

      await prisma.order.update({
        where: { id: created.order.id },
        data: { stripePaymentIntentId: pi.id },
      });
      stripeClientSecret = pi.client_secret;
    } catch (err) {
      // Compensate: release active reservations and cancel order if Stripe creation fails
      await cancelPendingOrder(prisma, created.order.id);
      throw err;
    }
  }

  // If immediately confirmed (MOBILE_MONEY / COD), sync decremented stock back to each shop's README.md
  const syncResults: Array<{ shopId: string; status: string; commitSha?: string; error?: string }> = [];
  if (created.immediateConfirm) {
    for (const sub of created.order.subOrders) {
      const deltas = sub.items.map((it) => ({ sku: it.skuSnapshot, delta: -it.quantity }));
      try {
        const res = await syncOutboundStockToReadme(
          prisma,
          config,
          sub.shopId,
          created.order.orderNumber,
          deltas,
          providerOverrideByShopId?.get(sub.shopId)
        );
        syncResults.push({ shopId: sub.shopId, status: 'SYNCED', commitSha: res.commitSha });
      } catch (err) {
        // Order stays safely persisted in DB; sync conflict is logged in SyncLog for retry
        syncResults.push({
          shopId: sub.shopId,
          status: 'SYNC_FAILED',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return {
    order: created.order,
    stripeClientSecret,
    syncResults,
  };
}

export async function cancelPendingOrder(prisma: PrismaClient, orderId: string): Promise<void> {
  await withStockTransactionLock(async () => {
    await prisma.$transaction(async (tx) => {
      const reservations = await tx.stockReservation.findMany({
        where: { orderId, status: 'ACTIVE' },
      });
      for (const res of reservations) {
        await tx.stockReservation.update({ where: { id: res.id }, data: { status: 'RELEASED' } });
        const prod = await tx.product.findUnique({ where: { id: res.productId } });
        if (prod) {
          await tx.product.update({
            where: { id: prod.id },
            data: { stockReserved: Math.max(0, prod.stockReserved - res.quantity) },
          });
        }
      }
      await tx.order.update({
        where: { id: orderId },
        data: { status: 'CANCELLED' },
      });
      await tx.subOrder.updateMany({
        where: { orderId },
        data: { fulfillmentStatus: 'CANCELLED' },
      });
    });
  });
}

/**
 * Idempotent handler for Stripe `payment_intent.succeeded`.
 */
export async function finalizeStripePaymentSucceeded(
  prisma: PrismaClient,
  config: AppConfig,
  stripe: Stripe | null,
  eventId: string,
  paymentIntentId: string,
  latestChargeId?: string | null,
  providerOverrideByShopId?: Map<string, GitProvider>
): Promise<{ alreadyProcessed: boolean; orderId?: string }> {
  // Check idempotency first
  const existingEvt = await prisma.processedEvent.findUnique({
    where: { provider_eventId: { provider: 'STRIPE', eventId } },
  });
  if (existingEvt) {
    return { alreadyProcessed: true };
  }

  const order = await prisma.order.findUnique({
    where: { stripePaymentIntentId: paymentIntentId },
    include: { subOrders: { include: { items: true, shop: true } } },
  });
  if (!order) {
    throw new DomainError(404, 'ORDER_NOT_FOUND', `Aucune commande liée au PaymentIntent ${paymentIntentId}.`);
  }

  await withStockTransactionLock(async () => {
    await prisma.$transaction(async (tx) => {
      await tx.processedEvent.create({
        data: { provider: 'STRIPE', eventId },
      });

      if (order.status === 'PAID') return;

      const reservations = await tx.stockReservation.findMany({
        where: { orderId: order.id, status: 'ACTIVE' },
      });
      for (const res of reservations) {
        await tx.stockReservation.update({
          where: { id: res.id },
          data: { status: 'CONVERTED' },
        });
        await tx.product.update({
          where: { id: res.productId },
          data: {
            stockReserved: { decrement: res.quantity },
            stockAvailable: { decrement: res.quantity },
          },
        });
      }

      await tx.order.update({
        where: { id: order.id },
        data: { status: 'PAID' },
      });
      await tx.subOrder.updateMany({
        where: { orderId: order.id },
        data: { fulfillmentStatus: 'PAID' },
      });
    });
  });

  // Execute Stripe Connect transfers per shop (if connected account configured)
  if (stripe) {
    for (const sub of order.subOrders) {
      if (sub.shop.stripeAccountId && !sub.stripeTransferId && sub.sellerPayoutCents > 0) {
        const transfer = await stripe.transfers.create(
          {
            amount: sub.sellerPayoutCents,
            currency: order.currency.toLowerCase(),
            destination: sub.shop.stripeAccountId,
            transfer_group: order.orderNumber,
            ...(latestChargeId ? { source_transaction: latestChargeId } : {}),
          },
          { idempotencyKey: `transfer:${sub.id}` }
        );
        await prisma.subOrder.update({
          where: { id: sub.id },
          data: { stripeTransferId: transfer.id },
        });
      }
    }
  }

  // Push outbound stock decrements to each seller's README.md
  for (const sub of order.subOrders) {
    const deltas = sub.items.map((it) => ({ sku: it.skuSnapshot, delta: -it.quantity }));
    try {
      await syncOutboundStockToReadme(
        prisma,
        config,
        sub.shopId,
        order.orderNumber,
        deltas,
        providerOverrideByShopId?.get(sub.shopId)
      );
    } catch {
      // Logged in SyncLog by syncOutboundStockToReadme
    }
  }

  return { alreadyProcessed: false, orderId: order.id };
}

/**
 * Refunds a SubOrder (and optionally restocks DB + README.md).
 */
export async function refundSubOrder(
  prisma: PrismaClient,
  config: AppConfig,
  subOrderId: string,
  restock: boolean,
  providerOverride?: GitProvider
) {
  const sub = await prisma.subOrder.findUnique({
    where: { id: subOrderId },
    include: { items: true, order: true, shop: true },
  });
  if (!sub) {
    throw new DomainError(404, 'SUBORDER_NOT_FOUND', 'Sous-commande introuvable.');
  }
  if (sub.fulfillmentStatus === 'REFUNDED') {
    throw new DomainError(409, 'ALREADY_REFUNDED', 'Sous-commande déjà remboursée.');
  }

  const stripe = sub.order.paymentMethod === 'STRIPE' ? createStripeClient(config) : null;
  if (sub.order.paymentMethod === 'STRIPE' && sub.order.stripePaymentIntentId && stripe) {
    await stripe.refunds.create(
      {
        payment_intent: sub.order.stripePaymentIntentId,
        amount: sub.subtotalCents + sub.shippingCents,
      },
      { idempotencyKey: `refund:${sub.id}` }
    );
  }

  await withStockTransactionLock(async () => {
    await prisma.$transaction(async (tx) => {
      await tx.subOrder.update({
        where: { id: sub.id },
        data: { fulfillmentStatus: 'REFUNDED' },
      });

      if (restock) {
        for (const item of sub.items) {
          await tx.product.update({
            where: { id: item.productId },
            data: { stockAvailable: { increment: item.quantity } },
          });
        }
      }
    });
  });

  if (restock) {
    const deltas = sub.items.map((it) => ({ sku: it.skuSnapshot, delta: +it.quantity }));
    await syncOutboundStockToReadme(
      prisma,
      config,
      sub.shopId,
      sub.order.orderNumber,
      deltas,
      providerOverride
    );
  }

  return prisma.subOrder.findUnique({
    where: { id: sub.id },
    include: { items: true },
  });
}

/**
 * Deletes a SubOrder (and parent Order if it was the last SubOrder).
 * Optionally restores item stock in DB and syncs the positive delta back to README.md.
 */
export async function deleteSubOrder(
  prisma: PrismaClient,
  config: AppConfig,
  subOrderId: string,
  restock: boolean,
  providerOverride?: GitProvider
): Promise<{ deleted: true; orderNumber: string; restocked: boolean }> {
  const sub = await prisma.subOrder.findUnique({
    where: { id: subOrderId },
    include: { items: true, order: true },
  });
  if (!sub) {
    throw new DomainError(404, 'SUBORDER_NOT_FOUND', 'Commande introuvable.');
  }

  const shouldRestock = restock && sub.fulfillmentStatus !== 'REFUNDED';
  const deltas = sub.items.map((it) => ({ sku: it.skuSnapshot, delta: +it.quantity }));

  await withStockTransactionLock(async () => {
    await prisma.$transaction(async (tx) => {
      if (shouldRestock) {
        for (const item of sub.items) {
          await tx.product.update({
            where: { id: item.productId },
            data: { stockAvailable: { increment: item.quantity } },
          });
        }
      }

      // Release any active reservations still tied to this order if deleting
      const activeRes = await tx.stockReservation.findMany({
        where: { orderId: sub.orderId, status: 'ACTIVE' },
      });
      for (const res of activeRes) {
        await tx.stockReservation.update({ where: { id: res.id }, data: { status: 'RELEASED' } });
        const prod = await tx.product.findUnique({ where: { id: res.productId } });
        if (prod) {
          await tx.product.update({
            where: { id: prod.id },
            data: { stockReserved: Math.max(0, prod.stockReserved - res.quantity) },
          });
        }
      }

      await tx.subOrder.delete({ where: { id: sub.id } });

      const remaining = await tx.subOrder.count({ where: { orderId: sub.orderId } });
      if (remaining === 0) {
        await tx.stockReservation.deleteMany({ where: { orderId: sub.orderId } });
        await tx.order.delete({ where: { id: sub.orderId } });
      }
    });
  });

  if (shouldRestock && deltas.length > 0) {
    try {
      await syncOutboundStockToReadme(
        prisma,
        config,
        sub.shopId,
        sub.order.orderNumber,
        deltas,
        providerOverride
      );
    } catch {
      // Logged in SyncLog
    }
  }

  return { deleted: true, orderNumber: sub.order.orderNumber, restocked: shouldRestock };
}
