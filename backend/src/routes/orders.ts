import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { extractBearerUser } from '../lib/auth.js';
import {
  createCheckoutOrder,
  releaseSessionReservations,
  reserveCartItems,
} from '../services/order-service.js';

const cartItemSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().positive().max(100),
});

const reserveSchema = z.object({
  cartSessionId: z.string().min(4).max(120),
  items: z.array(cartItemSchema).min(1).max(50),
});

const checkoutSchema = z.object({
  cartSessionId: z.string().min(4).max(120),
  buyerEmail: z.string().email().optional().nullable(),
  buyerName: z.string().min(2).max(120),
  buyerPhone: z.string().min(6).max(32),
  shippingAddress: z.object({
    city: z.string().min(2).max(100),
    address: z.string().min(3).max(250),
    country: z.string().length(2).optional(),
  }),
  paymentMethod: z.enum(['STRIPE', 'MOBILE_MONEY', 'COD']),
  items: z.array(cartItemSchema).min(1).max(50),
});

export function registerOrderRoutes(app: FastifyInstance, prisma: PrismaClient, config: AppConfig) {
  app.post('/api/reservations', async (req, reply) => {
    const body = reserveSchema.parse(req.body);
    const result = await reserveCartItems(
      prisma,
      body.cartSessionId,
      body.items,
      config.RESERVATION_TTL_MINUTES
    );
    return reply.code(201).send(result);
  });

  app.delete<{ Params: { cartSessionId: string } }>(
    '/api/reservations/:cartSessionId',
    async (req, reply) => {
      const releasedCount = await releaseSessionReservations(prisma, req.params.cartSessionId);
      return reply.send({ releasedCount });
    }
  );

  app.post('/api/checkout', async (req, reply) => {
    const body = checkoutSchema.parse(req.body);
    const authUser = extractBearerUser(req, config.AUTH_SECRET);
    const idempotencyKey =
      typeof req.headers['idempotency-key'] === 'string'
        ? req.headers['idempotency-key']
        : undefined;

    const result = await createCheckoutOrder(prisma, config, {
      ...body,
      buyerId: authUser?.sub ?? null,
      idempotencyKey,
    });

    return reply.code(201).send({
      order: {
        id: result.order.id,
        orderNumber: result.order.orderNumber,
        status: result.order.status,
        currency: result.order.currency,
        subtotalCents: result.order.subtotalCents,
        shippingCents: result.order.shippingCents,
        totalCents: result.order.totalCents,
        paymentMethod: result.order.paymentMethod,
        subOrders: result.order.subOrders.map((so) => ({
          id: so.id,
          shopSlug: so.shop.slug,
          shopName: so.shop.name,
          subtotalCents: so.subtotalCents,
          shippingCents: so.shippingCents,
          fulfillmentStatus: so.fulfillmentStatus,
          items: so.items,
        })),
      },
      stripeClientSecret: result.stripeClientSecret,
      syncResults: result.syncResults,
    });
  });

  app.get<{ Params: { orderNumber: string } }>(
    '/api/orders/:orderNumber',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (req, reply) => {
    const order = await prisma.order.findUnique({
      where: { orderNumber: req.params.orderNumber },
      include: {
        subOrders: {
          include: {
            items: true,
            shop: { select: { slug: true, name: true } },
          },
        },
      },
    });
    if (!order) {
      return reply.code(404).send({ error: 'ORDER_NOT_FOUND', message: 'Commande introuvable.' });
    }

    return reply.send({
      order: {
        orderNumber: order.orderNumber,
        status: order.status,
        currency: order.currency,
        subtotalCents: order.subtotalCents,
        shippingCents: order.shippingCents,
        totalCents: order.totalCents,
        paymentMethod: order.paymentMethod,
        createdAt: order.createdAt,
        subOrders: order.subOrders.map((so) => ({
          id: so.id,
          shop: so.shop,
          fulfillmentStatus: so.fulfillmentStatus,
          trackingNumber: so.trackingNumber,
          subtotalCents: so.subtotalCents,
          shippingCents: so.shippingCents,
          items: so.items,
        })),
      },
    });
  });
}
