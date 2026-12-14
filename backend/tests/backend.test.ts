import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPrismaClient } from '../src/lib/prisma.js';
import { parseSellerReadme } from '../src/markdown/parser.js';
import { applySurgicalStockUpdates } from '../src/markdown/serializer.js';
import { computeShopShippingCents } from '../src/services/order-service.js';
import { buildOutboundCommitMessage, syncOutboundStockToReadme } from '../src/services/sync-service.js';

const SAMPLE_README = `---
schema_version: 1
shop_id: mara-test-atelier
name: Mara Test Atelier
slug: mara-test-atelier
currency: XOF
contact: atelier@mara-test.example
shipping:
  flat_rate: 1500
  free_over: 50000
  countries:
    - CI
    - SN
---

# Mara Test Atelier

<!-- commentaire vendeur a preserver -->
Bienvenue chez **Mara Test Atelier**.

## Catalogue

### Montres

| SKU | Produit | Variante | Prix | Stock | Statut | Image |
| --- | --- | --- | ---: | ---: | --- | --- |
| MONTRE-01 | Montre Slim Noire | Noir | 5000 | 10 | actif | ./images/montre-slim.jpg |
| MONTRE-LAST | Montre Collector | Or | 15000 | 1 | actif | https://cdn.example.com/collector.jpg |

## Fiches détaillées

#### MONTRE-01

Montre fine livrée avec câble magnétique.
`;

async function createIsolatedEnv() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mara-backend-test-'));
  const dbFile = path.join(tmpDir, 'test.db');
  const dbUrl = `file:${dbFile.replace(/\\/g, '/')}`;
  const readmeFile = path.join(tmpDir, 'README.md');
  await fs.writeFile(readmeFile, SAMPLE_README, 'utf8');

  // Push real Prisma schema to isolated SQLite database
  execFileSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['prisma', 'db', 'push', '--skip-generate'],
    {
      cwd: path.resolve(process.cwd()),
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: 'pipe',
      shell: process.platform === 'win32',
    }
  );

  const config = loadConfig({
    ...process.env,
    DATABASE_URL: dbUrl,
    ALLOWED_LOCAL_SHOPS_DIR: tmpDir,
    UPLOADS_DIR: path.join(tmpDir, 'uploads'),
    ALLOW_PUBLIC_REGISTRATION: 'true',
    ADMIN_OWNER_EMAIL: '',
    AUTH_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    GITHUB_WEBHOOK_SECRET: 'test-github-webhook-secret',
    STRIPE_SECRET_KEY: '',
    STRIPE_WEBHOOK_SECRET: '',
  });
  const prisma = createPrismaClient(dbUrl);
  const app = await buildApp({ prisma, config, enableReservationSweeper: false });

  return {
    tmpDir,
    readmeFile,
    prisma,
    config,
    app,
    cleanup: async () => {
      await app.close();
      await prisma.$disconnect();
      await fs.rm(tmpDir, { recursive: true, force: true });
    },
  };
}

test('Shipping zone rates: Bingerville, Port-Bouët, Anyama/Ayaman = 2000 FCFA, others = 1500 FCFA, free >= 50000', () => {
  const shop = {
    shippingFlatCents: 1500,
    shippingFreeOverCents: 50000,
    shippingZoneRatesJson: JSON.stringify([
      { zones: ['Bingerville', 'Port-Bouët', 'Port Bouet', 'Anyama', 'Ayaman'], rateCents: 2000 },
    ]),
  };

  assert.equal(computeShopShippingCents(shop, 10000, 'Bingerville'), 2000);
  assert.equal(computeShopShippingCents(shop, 10000, 'bergerville'), 2000);
  assert.equal(computeShopShippingCents(shop, 10000, 'bingervile'), 2000);
  assert.equal(computeShopShippingCents(shop, 10000, 'Port-Bouët, Abidjan'), 2000);
  assert.equal(computeShopShippingCents(shop, 10000, 'port boue'), 2000);
  assert.equal(computeShopShippingCents(shop, 10000, 'Anyama'), 2000);
  assert.equal(computeShopShippingCents(shop, 10000, 'aniama'), 2000);
  assert.equal(computeShopShippingCents(shop, 10000, 'ayaman'), 2000);
  assert.equal(computeShopShippingCents(shop, 10000, 'Cocody, Abidjan'), 1500);
  assert.equal(computeShopShippingCents(shop, 10000, 'Adjamé'), 1500);
  assert.equal(computeShopShippingCents(shop, 10000, 'Treichville'), 1500);
  assert.equal(computeShopShippingCents(shop, 50000, 'Bingerville'), 0);
});

test('Markdown AST parser: sanitizes XSS, blocks SSRF/traversal images, and reports exact error codes', async () => {
  const malicious = `---
schema_version: 1
shop_id: bad-shop
name: Bad Shop
slug: bad-shop
currency: EUR
contact: sec@example.com
shipping:
  flat_rate: 5
  countries: [FR]
---

# Présentation

<script>alert("xss")</script>

<img src="x" onerror="alert(1)" />

[Lien malveillant](javascript:alert(1)) et [Lien sûr](https://example.com)

## Catalogue

| SKU | Produit | Prix | Stock | Image |
| --- | --- | ---: | ---: | --- |
| SKU-01 | Produit A | 10.50 | 5 | https://169.254.169.254/latest/meta-data |
| SKU-01 | Doublon | -5 | -2 | ../../../etc/passwd |
`;

  const parsed = await parseSellerReadme(malicious);
  assert.equal(parsed.valid, false);
  assert.ok(!parsed.descriptionHtml.includes('<script'));
  assert.ok(!parsed.descriptionHtml.includes('onerror'));
  assert.ok(!parsed.descriptionHtml.includes('javascript:'));
  assert.ok(parsed.descriptionHtml.includes('rel="noopener noreferrer nofollow"'));

  const codes = new Set(parsed.diagnostics.map((d) => d.code));
  assert.ok(codes.has('ERR_UNSAFE_IMAGE_URL'));
  assert.ok(codes.has('ERR_DUPLICATE_SKU'));
  assert.ok(codes.has('ERR_INVALID_PRICE'));
  assert.ok(codes.has('ERR_INVALID_STOCK'));
});

test('Surgical AST serializer updates only Stock cells while preserving formatting and comments', async () => {
  const result = await applySurgicalStockUpdates(SAMPLE_README, {
    'MONTRE-01': 7,
    'MONTRE-LAST': 0,
  });

  assert.deepEqual(result.appliedSkus, ['MONTRE-01', 'MONTRE-LAST']);
  assert.ok(result.updatedMarkdown.includes('<!-- commentaire vendeur a preserver -->'));
  assert.ok(result.updatedMarkdown.includes('| MONTRE-01 | Montre Slim Noire | Noir | 5000 | 7 | actif |'));
  assert.ok(result.updatedMarkdown.includes('| MONTRE-LAST | Montre Collector | Or | 15000 | 0 | actif |'));

  const reparsed = await parseSellerReadme(result.updatedMarkdown);
  assert.equal(reparsed.valid, true);
  assert.equal(reparsed.products.find((p) => p.sku === 'MONTRE-01')?.stock, 7);
  assert.equal(reparsed.products.find((p) => p.sku === 'MONTRE-LAST')?.stock, 0);
});

test('End-to-end: seller onboarding, concurrent checkout (zero overselling), 3-way delta merge, refund restock, and GitHub webhook HMAC', async () => {
  const env = await createIsolatedEnv();
  try {
    // 1. Register seller
    const regRes = await env.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        email: 'vendeur@mara.example',
        name: 'Vendeur Mara',
        password: 'SuperPassword2026!',
        role: 'SELLER',
      },
    });
    assert.equal(regRes.statusCode, 201);
    const { token } = regRes.json();
    assert.ok(token);

    // 2. Connect real README.md on disk -> syncs into DB (zero mock data!)
    const shopRes = await env.app.inject({
      method: 'POST',
      url: '/api/shops',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        gitProvider: 'LOCAL_FILE',
        localReadmePath: env.readmeFile,
      },
    });
    assert.equal(shopRes.statusCode, 201);
    const { shop } = shopRes.json();
    assert.equal(shop.slug, 'mara-test-atelier');

    // Verify products appear in public storefront API
    const prodRes = await env.app.inject({ method: 'GET', url: '/api/products' });
    assert.equal(prodRes.statusCode, 200);
    const { products } = prodRes.json();
    assert.equal(products.length, 2);

    const lastItem = products.find((p: any) => p.sku === 'MONTRE-LAST');
    const regularItem = products.find((p: any) => p.sku === 'MONTRE-01');
    assert.equal(lastItem.sellableStock, 1);
    assert.equal(regularItem.sellableStock, 10);

    // 3. Concurrency test: 5 buyers simultaneously attempt to purchase the last MONTRE-LAST
    const attempts = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        env.app.inject({
          method: 'POST',
          url: '/api/checkout',
          payload: {
            cartSessionId: `session-race-${idx}`,
            buyerName: `Client ${idx}`,
            buyerPhone: '+2250700000000',
            shippingAddress: { city: 'Abidjan', address: 'Cocody' },
            paymentMethod: 'COD',
            items: [{ productId: lastItem.id, quantity: 1 }],
          },
        })
      )
    );

    const successes = attempts.filter((r) => r.statusCode === 201);
    const conflicts = attempts.filter((r) => r.statusCode === 409);
    assert.equal(successes.length, 1, 'Exactly one concurrent buyer may win the last item');
    assert.equal(conflicts.length, 4, 'All other 4 buyers must receive 409 INSUFFICIENT_STOCK');

    // Non-COD payment methods must be rejected with 400
    const badPayRes = await env.app.inject({
      method: 'POST',
      url: '/api/checkout',
      payload: {
        cartSessionId: 'session-bad-pay',
        buyerName: 'Test Client',
        buyerPhone: '+2250700000000',
        shippingAddress: { city: 'Abidjan', address: 'Cocody' },
        paymentMethod: 'MOBILE_MONEY',
        items: [{ productId: regularItem.id, quantity: 1 }],
      },
    });
    assert.equal(badPayRes.statusCode, 400);

    // Verify README.md on disk was surgically updated to stock = 0
    const readmeAfterRace = await fs.readFile(env.readmeFile, 'utf8');
    const parsedAfterRace = await parseSellerReadme(readmeAfterRace);
    assert.equal(parsedAfterRace.products.find((p) => p.sku === 'MONTRE-LAST')?.stock, 0);
    assert.ok(readmeAfterRace.includes('<!-- commentaire vendeur a preserver -->'));

    // 4. 3-way delta reconciliation:
    // Currently MONTRE-01 = 10 in DB and README.md.
    // Simulate: order takes 2 units in DB (10 -> 8), while seller simultaneously restocks +5 in README.md (10 -> 15).
    await env.prisma.product.update({
      where: { id: regularItem.id },
      data: { stockAvailable: 8 },
    });
    const sellerEditedReadme = (await fs.readFile(env.readmeFile, 'utf8')).replace(
      '| MONTRE-01 | Montre Slim Noire | Noir | 5000 | 10 |',
      '| MONTRE-01 | Montre Slim Noire | Noir | 5000 | 15 |'
    );
    await fs.writeFile(env.readmeFile, sellerEditedReadme, 'utf8');

    const outboundRes = await syncOutboundStockToReadme(
      env.prisma,
      env.config,
      shop.id,
      'MB-2026-DELTA1',
      [{ sku: 'MONTRE-01', delta: -2 }]
    );
    assert.deepEqual(outboundRes.appliedSkus, ['MONTRE-01']);

    const dbAfterMerge = await env.prisma.product.findUnique({ where: { id: regularItem.id } });
    assert.equal(dbAfterMerge?.stockAvailable, 13, 'DB stock must be 10 + 5 (seller) - 2 (order) = 13');

    const readmeAfterMerge = await fs.readFile(env.readmeFile, 'utf8');
    const parsedAfterMerge = await parseSellerReadme(readmeAfterMerge);
    assert.equal(
      parsedAfterMerge.products.find((p) => p.sku === 'MONTRE-01')?.stock,
      13,
      'README.md stock must also converge to 13'
    );

    // Verify commit message has zero buyer PII
    const commitMsg = buildOutboundCommitMessage('MB-2026-DELTA1', [{ sku: 'MONTRE-01', delta: -2 }]);
    assert.equal(commitMsg, 'chore(stock): commande #MB-2026-DELTA1 (-2 MONTRE-01) [mara-sync]');

    // 5. Admin order workflow: confirm -> mark paid -> mark delivered, then delete with restock
    const winningSubOrderId = successes[0].json().order.subOrders[0].id;
    const confirmRes = await env.app.inject({
      method: 'PATCH',
      url: `/api/shops/${shop.slug}/orders/${winningSubOrderId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { fulfillmentStatus: 'CONFIRMED' },
    });
    assert.equal(confirmRes.statusCode, 200);
    assert.equal(confirmRes.json().subOrder.fulfillmentStatus, 'CONFIRMED');

    const paidRes = await env.app.inject({
      method: 'PATCH',
      url: `/api/shops/${shop.slug}/orders/${winningSubOrderId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { paymentStatus: 'PAID' },
    });
    assert.equal(paidRes.statusCode, 200);
    assert.equal(paidRes.json().subOrder.order.status, 'PAID');

    const deliveredRes = await env.app.inject({
      method: 'PATCH',
      url: `/api/shops/${shop.slug}/orders/${winningSubOrderId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { fulfillmentStatus: 'DELIVERED' },
    });
    assert.equal(deliveredRes.statusCode, 200);
    assert.equal(deliveredRes.json().subOrder.fulfillmentStatus, 'DELIVERED');

    // Refund with automatic restock on MONTRE-LAST -> DB & README.md both return to 1
    const refundRes = await env.app.inject({
      method: 'POST',
      url: `/api/shops/${shop.slug}/orders/${winningSubOrderId}/refund`,
      headers: { authorization: `Bearer ${token}` },
      payload: { restock: true },
    });
    assert.equal(refundRes.statusCode, 200);
    assert.equal(refundRes.json().subOrder.fulfillmentStatus, 'REFUNDED');

    const readmeAfterRefund = await fs.readFile(env.readmeFile, 'utf8');
    const parsedAfterRefund = await parseSellerReadme(readmeAfterRefund);
    assert.equal(parsedAfterRefund.products.find((p) => p.sku === 'MONTRE-LAST')?.stock, 1);

    // Delete order (already refunded -> stock must stay 1, not double-restocked)
    const delOrderRes = await env.app.inject({
      method: 'DELETE',
      url: `/api/shops/${shop.slug}/orders/${winningSubOrderId}?restock=true`,
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(delOrderRes.statusCode, 200);
    assert.equal(delOrderRes.json().deleted, true);
    assert.equal(delOrderRes.json().restocked, false);
    const remainingOrders = await env.prisma.subOrder.count({ where: { shopId: shop.id } });
    assert.equal(remainingOrders, 0);

    // 6. GitHub webhook HMAC verification + anti-loop + delivery idempotency
    const webhookBody = JSON.stringify({
      ref: 'refs/heads/main',
      repository: { full_name: 'mara/demo' },
      head_commit: {
        id: 'abc123',
        message: 'chore(stock): commande #MB-2026-0001 (-1 MONTRE-01) [mara-sync]',
        modified: ['README.md'],
      },
    });

    const badSigRes = await env.app.inject({
      method: 'POST',
      url: '/api/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'push',
        'x-github-delivery': 'deliv-1',
        'x-hub-signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000',
      },
      payload: webhookBody,
    });
    assert.equal(badSigRes.statusCode, 401);

    const validSig =
      'sha256=' +
      crypto
        .createHmac('sha256', env.config.GITHUB_WEBHOOK_SECRET)
        .update(webhookBody)
        .digest('hex');

    const okWebhookRes = await env.app.inject({
      method: 'POST',
      url: '/api/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'push',
        'x-github-delivery': 'deliv-2',
        'x-hub-signature-256': validSig,
      },
      payload: webhookBody,
    });
    assert.equal(okWebhookRes.statusCode, 200);

    // Replay same delivery ID -> must be treated as duplicate
    const replayRes = await env.app.inject({
      method: 'POST',
      url: '/api/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'push',
        'x-github-delivery': 'deliv-2',
        'x-hub-signature-256': validSig,
      },
      payload: webhookBody,
    });
    assert.equal(replayRes.statusCode, 200);
    assert.equal(replayRes.json().duplicate, true);
  } finally {
    await env.cleanup();
  }
});

test('Security hardening: path traversal confinement, image magic bytes, HTTP headers, brute-force rate limit, and prod secret guard', async () => {
  // 1. Production guard refuses default AUTH_SECRET
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'production',
        AUTH_SECRET: 'change-me-with-a-32-bytes-random-secret-key',
      }),
    /AUTH_SECRET/
  );

  const env = await createIsolatedEnv();
  try {
    // 2. HTTP security headers on /health
    const healthRes = await env.app.inject({ method: 'GET', url: '/health' });
    assert.equal(healthRes.statusCode, 200);
    assert.equal(healthRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(healthRes.headers['x-frame-options'], 'DENY');
    assert.equal(healthRes.headers['referrer-policy'], 'strict-origin-when-cross-origin');
    assert.ok(String(healthRes.headers['content-security-policy']).includes("default-src 'none'"));

    // Register seller & connect valid shop inside tmpDir
    const reg = await env.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        email: 'sec-test@mara.example',
        name: 'Sec Tester',
        password: 'StrongPassword2026!',
        role: 'SELLER',
      },
    });
    const { token } = reg.json();

    // 3. Path traversal outside ALLOWED_LOCAL_SHOPS_DIR must be rejected with 403
    const traversalRes = await env.app.inject({
      method: 'POST',
      url: '/api/shops',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        gitProvider: 'LOCAL_FILE',
        localReadmePath: path.resolve(process.cwd(), 'README.md'),
      },
    });
    assert.equal(traversalRes.statusCode, 403);
    assert.equal(traversalRes.json().error, 'UNSAFE_LOCAL_PATH');

    // Connect allowed shop for upload test
    const okShop = await env.app.inject({
      method: 'POST',
      url: '/api/shops',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        gitProvider: 'LOCAL_FILE',
        localReadmePath: env.readmeFile,
      },
    });
    assert.equal(okShop.statusCode, 201);

    // 4. Disguised HTML uploaded as data:image/jpeg must fail magic-bytes validation with 400
    const fakeJpg = `data:image/jpeg;base64,${Buffer.from('<html><script>alert(1)</script></html>').toString('base64')}`;
    const badUpload = await env.app.inject({
      method: 'POST',
      url: '/api/shops/mara-test-atelier/products',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        title: 'Fake Image Test',
        category: 'Tech',
        price: 1000,
        stock: 5,
        imageDataUrl: fakeJpg,
      },
    });
    assert.equal(badUpload.statusCode, 400);
    assert.equal(badUpload.json().error, 'INVALID_IMAGE_SIGNATURE');

    // 4b. Valid PNG upload succeeds, stores in /uploads/, and is served back safely by GET /uploads/:filename
    const validPngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    const validPngDataUrl = `data:image/png;base64,${validPngBytes.toString('base64')}`;
    const goodUpload = await env.app.inject({
      method: 'POST',
      url: '/api/shops/mara-test-atelier/products',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        title: 'Produit Avec Photo PNG',
        category: 'Tech',
        price: 2500,
        stock: 3,
        imageDataUrl: validPngDataUrl,
      },
    });
    assert.equal(goodUpload.statusCode, 201);
    const uploadedUrl: string = goodUpload.json().product.imageUrl;
    assert.ok(uploadedUrl.startsWith('/uploads/'));

    const servedImg = await env.app.inject({ method: 'GET', url: uploadedUrl });
    assert.equal(servedImg.statusCode, 200);
    assert.equal(servedImg.headers['content-type'], 'image/png');
    assert.equal(servedImg.headers['x-content-type-options'], 'nosniff');

    const badUploadPath = await env.app.inject({ method: 'GET', url: '/uploads/..%2F.env' });
    assert.ok(badUploadPath.statusCode === 400 || badUploadPath.statusCode === 404);

    // 5. Legacy single-code endpoint must be disabled (410) and rate-limited (429 on 6th call)
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await env.app.inject({
        method: 'POST',
        url: '/api/auth/admin-code',
        payload: { code: `WRONG-${i}` },
      });
      statuses.push(r.statusCode);
    }
    assert.deepEqual(statuses.slice(0, 5), [410, 410, 410, 410, 410]);
    assert.equal(statuses[5], 429);

    // 6. Server-side logout revokes JWT immediately via tokenVersion increment
    const meBefore = await env.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(meBefore.statusCode, 200);

    const logoutRes = await env.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(logoutRes.statusCode, 200);

    const meAfter = await env.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(meAfter.statusCode, 401);
    assert.equal(meAfter.json().error, 'SESSION_REVOKED');
  } finally {
    await env.cleanup();
  }
});

test('Exclusive owner admin lock: disables public registration and blocks non-owner logins', async () => {
  const env = await createIsolatedEnv();
  try {
    // Rebuild app with strict owner-only configuration
    await env.app.close();
    const strictConfig = loadConfig({
      ...process.env,
      DATABASE_URL: env.config.DATABASE_URL,
      ALLOWED_LOCAL_SHOPS_DIR: env.tmpDir,
      ALLOW_PUBLIC_REGISTRATION: 'false',
      ADMIN_OWNER_EMAIL: 'owner@mara.example',
      AUTH_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    });
    const strictApp = await buildApp({
      prisma: env.prisma,
      config: strictConfig,
      enableReservationSweeper: false,
    });
    try {
      // Public registration must be rejected with 403
      const regAttempt = await strictApp.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          email: 'intruder@example.com',
          name: 'Intruder',
          password: 'IntruderPassword2026!',
        },
      });
      assert.equal(regAttempt.statusCode, 403);
      assert.equal(regAttempt.json().error, 'REGISTRATION_DISABLED');

      // Non-owner admin login attempt must fail with 401
      const badLogin = await strictApp.inject({
        method: 'POST',
        url: '/api/auth/admin-login',
        payload: {
          email: 'intruder@example.com',
          password: 'IntruderPassword2026!',
        },
      });
      assert.equal(badLogin.statusCode, 401);
    } finally {
      await strictApp.close();
    }
  } finally {
    await env.prisma.$disconnect();
    await fs.rm(env.tmpDir, { recursive: true, force: true });
  }
});
