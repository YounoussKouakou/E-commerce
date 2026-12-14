import type { PrismaClient } from '@prisma/client';
import type { AppConfig } from '../config.js';
import { amountToMinorUnits, parseSellerReadme } from '../markdown/parser.js';
import { applySurgicalStockUpdates } from '../markdown/serializer.js';
import type { ValidationDiagnostic } from '../markdown/types.js';
import { buildGitProviderForShop, GitConflictError, type GitProvider } from './git-provider.js';

// In-process per-shop async mutex to serialize concurrent sync operations
const shopLocks = new Map<string, Promise<void>>();

export async function withShopLock<T>(shopId: string, fn: () => Promise<T>): Promise<T> {
  const previous = shopLocks.get(shopId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  shopLocks.set(shopId, tail);

  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (shopLocks.get(shopId) === tail) {
      shopLocks.delete(shopId);
    }
  }
}

export interface InboundSyncResult {
  skipped: boolean;
  reason?: string;
  status: 'SUCCESS' | 'WARNING' | 'FAILED' | 'CONFLICT';
  productCount: number;
  diagnostics: ValidationDiagnostic[];
}

/**
 * Reconciles an incoming README.md snapshot into PostgreSQL/SQLite.
 * - Never alters live products if README.md has blocking validation errors.
 * - Applies 3-way seller delta on stock (`stockAvailable += newStock - baseStock`)
 *   so orders placed since `lastSyncedReadme` are never overwritten!
 */
export async function syncInboundReadme(
  prisma: PrismaClient,
  config: Pick<AppConfig, 'MAX_README_BYTES' | 'MAX_SKUS_PER_SHOP'>,
  shopId: string,
  markdown: string,
  opts: {
    commitSha?: string | null;
    commitMessage?: string | null;
    skipLock?: boolean;
  } = {}
): Promise<InboundSyncResult> {
  const run = async (): Promise<InboundSyncResult> => {
    const shop = await prisma.shop.findUnique({ where: { id: shopId } });
    if (!shop) {
      throw new Error(`Boutique introuvable : ${shopId}`);
    }

    // Anti-loop protection: ignore outbound bot commits
    if (opts.commitMessage && opts.commitMessage.includes('[mara-sync]')) {
      return {
        skipped: true,
        reason: 'Commit généré par le bot [mara-sync] ignoré (anti-boucle).',
        status: 'SUCCESS',
        productCount: 0,
        diagnostics: [],
      };
    }

    if (opts.commitSha) {
      const outboundHit = await prisma.syncLog.findFirst({
        where: { shopId, direction: 'OUTBOUND', commitSha: opts.commitSha },
      });
      if (outboundHit) {
        return {
          skipped: true,
          reason: `SHA ${opts.commitSha} déjà émis en sortie par Mara Boutique (anti-boucle).`,
          status: 'SUCCESS',
          productCount: 0,
          diagnostics: [],
        };
      }
    }

    const parsed = await parseSellerReadme(markdown, {
      maxBytes: config.MAX_README_BYTES,
      maxSkus: config.MAX_SKUS_PER_SHOP,
    });

    if (!parsed.valid || !parsed.frontmatter) {
      await prisma.$transaction([
        prisma.shop.update({
          where: { id: shopId },
          data: { syncStatus: 'ERROR' },
        }),
        prisma.syncLog.create({
          data: {
            shopId,
            direction: 'INBOUND',
            commitSha: opts.commitSha ?? null,
            status: 'FAILED',
            summary: `Validation échouée (${parsed.diagnostics.filter((d) => d.severity === 'ERROR').length} erreur(s))`,
            diagnosticsJson: JSON.stringify(parsed.diagnostics),
          },
        }),
      ]);

      return {
        skipped: false,
        status: 'FAILED',
        productCount: 0,
        diagnostics: parsed.diagnostics,
      };
    }

    // Parse previous synced README.md snapshot (if any) to calculate 3-way seller deltas
    const baseStockBySku = new Map<string, number>();
    if (shop.lastSyncedReadme) {
      const baseParsed = await parseSellerReadme(shop.lastSyncedReadme, {
        maxBytes: config.MAX_README_BYTES,
        maxSkus: config.MAX_SKUS_PER_SHOP,
      });
      if (baseParsed.valid) {
        for (const p of baseParsed.products) {
          baseStockBySku.set(p.sku, p.stock);
        }
      }
    }

    const fm = parsed.frontmatter;
    const flatCents = amountToMinorUnits(fm.shipping.flat_rate, fm.currency);
    const freeOverCents =
      fm.shipping.free_over != null ? amountToMinorUnits(fm.shipping.free_over, fm.currency) : null;
    const zoneRatesCents = (fm.shipping.zone_rates ?? []).map((zr) => ({
      zones: zr.zones,
      rateCents: amountToMinorUnits(zr.rate, fm.currency),
    }));

    let hasConflict = false;
    const conflictDiagnostics: ValidationDiagnostic[] = [...parsed.diagnostics];

    await prisma.$transaction(async (tx) => {
      const existingProducts = await tx.product.findMany({ where: { shopId } });
      const existingBySku = new Map(existingProducts.map((p) => [p.sku, p]));
      const incomingSkus = new Set(parsed.products.map((p) => p.sku));

      for (const item of parsed.products) {
        const existing = existingBySku.get(item.sku);
        let computedStock = item.stock;
        let conflictFlag = false;

        if (existing && baseStockBySku.has(item.sku)) {
          // 3-way merge: apply seller delta on top of current DB stock
          const baseStock = baseStockBySku.get(item.sku)!;
          const sellerDelta = item.stock - baseStock;
          computedStock = existing.stockAvailable + sellerDelta;

          if (computedStock < existing.stockReserved) {
            hasConflict = true;
            conflictFlag = true;
            conflictDiagnostics.push({
              line: item.sourceLine,
              severity: 'WARNING',
              code: 'ERR_INVALID_STOCK',
              message: `Conflit de stock sur ${item.sku} : stock calculé (${computedStock}) inférieur aux réservations actives (${existing.stockReserved}).`,
            });
            computedStock = Math.max(0, computedStock);
          }
        }

        if (existing) {
          await tx.product.update({
            where: { id: existing.id },
            data: {
              title: item.title,
              variant: item.variant,
              category: item.category,
              priceCents: item.priceCents,
              stockAvailable: computedStock,
              status: item.status,
              imageUrl: item.imageUrl,
              descriptionMarkdown: item.descriptionMarkdown,
              descriptionHtml: item.descriptionHtml,
              sourceLine: item.sourceLine,
              conflictFlag,
            },
          });
        } else {
          await tx.product.create({
            data: {
              shopId,
              sku: item.sku,
              title: item.title,
              variant: item.variant,
              category: item.category,
              priceCents: item.priceCents,
              stockAvailable: computedStock,
              stockReserved: 0,
              status: item.status,
              imageUrl: item.imageUrl,
              descriptionMarkdown: item.descriptionMarkdown,
              descriptionHtml: item.descriptionHtml,
              sourceLine: item.sourceLine,
              conflictFlag,
            },
          });
        }
      }

      // Archive products removed from README.md (preserves historical SubOrderItem FK integrity)
      for (const existing of existingProducts) {
        if (!incomingSkus.has(existing.sku) && existing.status !== 'ARCHIVED') {
          await tx.product.update({
            where: { id: existing.id },
            data: { status: 'ARCHIVED', stockAvailable: 0 },
          });
        }
      }

      const finalStatus: 'SUCCESS' | 'WARNING' | 'CONFLICT' = hasConflict
        ? 'CONFLICT'
        : conflictDiagnostics.some((d) => d.severity === 'WARNING')
        ? 'WARNING'
        : 'SUCCESS';

      await tx.shop.update({
        where: { id: shopId },
        data: {
          name: fm.name,
          currency: fm.currency,
          contactEmail: fm.contact,
          descriptionMarkdown: parsed.descriptionMarkdown,
          descriptionHtml: parsed.descriptionHtml,
          shippingFlatCents: flatCents,
          shippingFreeOverCents: freeOverCents,
          shippingZoneRatesJson: JSON.stringify(zoneRatesCents),
          shippingCountriesJson: JSON.stringify(fm.shipping.countries),
          lastSyncedSha: opts.commitSha ?? shop.lastSyncedSha,
          lastSyncedReadme: markdown,
          syncStatus: hasConflict ? 'CONFLICT' : 'SYNCED',
          lastSyncedAt: new Date(),
        },
      });

      await tx.syncLog.create({
        data: {
          shopId,
          direction: 'INBOUND',
          commitSha: opts.commitSha ?? null,
          status: finalStatus,
          summary: `Catalogue synchronisé (${parsed.products.length} produit(s))`,
          diagnosticsJson: JSON.stringify(conflictDiagnostics),
        },
      });
    });

    const resultStatus = hasConflict
      ? 'CONFLICT'
      : conflictDiagnostics.some((d) => d.severity === 'WARNING')
      ? 'WARNING'
      : 'SUCCESS';

    return {
      skipped: false,
      status: resultStatus,
      productCount: parsed.products.length,
      diagnostics: conflictDiagnostics,
    };
  };

  return opts.skipLock ? run() : withShopLock(shopId, run);
}

/**
 * Formats a strictly PII-free Git commit message for outbound stock syncs.
 */
export function buildOutboundCommitMessage(
  orderNumber: string,
  deltas: Array<{ sku: string; delta: number }>
): string {
  const parts = deltas.map(({ sku, delta }) => `${delta > 0 ? '+' : ''}${delta} ${sku}`);
  return `chore(stock): commande #${orderNumber} (${parts.join(', ')}) [mara-sync]`;
}

/**
 * Pushes authoritative DB stock levels back to the seller's README.md using surgical AST edits.
 * If the seller edited README.md concurrently, performs 3-way delta reconciliation FIRST so
 * seller restocks and customer orders both survive cleanly.
 */
export async function syncOutboundStockToReadme(
  prisma: PrismaClient,
  config: AppConfig,
  shopId: string,
  orderNumber: string,
  deltas: Array<{ sku: string; delta: number }>,
  providerOverride?: GitProvider
): Promise<{ commitSha: string; appliedSkus: string[] }> {
  return withShopLock(shopId, async () => {
    const maxAttempts = 5;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const shop = await prisma.shop.findUnique({ where: { id: shopId } });
      if (!shop) {
        throw new Error(`Boutique introuvable : ${shopId}`);
      }

      const provider = providerOverride ?? buildGitProviderForShop(shop, config);
      const remote = await provider.readReadme();

      // If seller modified README.md since last sync, reconcile inbound deltas first!
      if (shop.lastSyncedReadme && remote.content !== shop.lastSyncedReadme) {
        const reconciled = await syncInboundReadme(prisma, config, shopId, remote.content, {
          commitSha: remote.sha,
          skipLock: true,
        });
        if (reconciled.status === 'FAILED') {
          await prisma.syncLog.create({
            data: {
              shopId,
              direction: 'OUTBOUND',
              commitSha: remote.sha,
              status: 'CONFLICT',
              summary: `Sync sortante bloquée (#${orderNumber}) : README.md courant invalide.`,
              diagnosticsJson: JSON.stringify(reconciled.diagnostics),
            },
          });
          throw new Error('Impossible de répercuter le stock : le README.md vendeur contient des erreurs.');
        }
      }

      // Fetch latest authoritative DB stocks for the affected SKUs (including any just-reconciled seller delta!)
      const affectedSkus = deltas.map((d) => d.sku.toUpperCase());
      const products = await prisma.product.findMany({
        where: { shopId, sku: { in: affectedSkus } },
      });

      const targetStocks: Record<string, number> = {};
      for (const p of products) {
        targetStocks[p.sku] = p.stockAvailable;
      }

      const patched = await applySurgicalStockUpdates(remote.content, targetStocks);
      const commitMessage = buildOutboundCommitMessage(orderNumber, deltas);

      try {
        const committed = await provider.writeReadme({
          content: patched.updatedMarkdown,
          expectedSha: remote.sha,
          commitMessage,
        });

        await prisma.$transaction([
          prisma.shop.update({
            where: { id: shopId },
            data: {
              lastSyncedSha: committed.commitSha,
              lastSyncedReadme: patched.updatedMarkdown,
              syncStatus: 'SYNCED',
              lastSyncedAt: new Date(),
            },
          }),
          prisma.syncLog.create({
            data: {
              shopId,
              direction: 'OUTBOUND',
              commitSha: committed.commitSha,
              status: 'SUCCESS',
              summary: commitMessage,
              diagnosticsJson: JSON.stringify([]),
            },
          }),
        ]);

        return { commitSha: committed.commitSha, appliedSkus: patched.appliedSkus };
      } catch (err) {
        if (err instanceof GitConflictError && attempt < maxAttempts) {
          const delayMs = 150 * 2 ** (attempt - 1) + Math.floor(Math.random() * 50);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }

        await prisma.syncLog.create({
          data: {
            shopId,
            direction: 'OUTBOUND',
            status: 'CONFLICT',
            summary: `Échec sync sortante (#${orderNumber}) après ${attempt} tentative(s) : ${err instanceof Error ? err.message : String(err)}`,
            diagnosticsJson: JSON.stringify([]),
          },
        });
        throw err;
      }
    }

    throw new Error('Nombre maximal de tentatives de synchronisation sortante atteint.');
  });
}
