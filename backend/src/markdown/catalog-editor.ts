import YAML from 'yaml';
import { parseSellerReadme } from './parser.js';
import type { ProductStatus, ShopFrontmatter } from './types.js';

export interface UpsertProductPayload {
  sku?: string;
  title: string;
  category: string;
  variant?: string | null;
  price: number; // In display units (e.g., 5000 for XOF, 24.5 for EUR)
  stock: number;
  status?: ProductStatus;
  imageUrl?: string | null;
  description?: string;
}

const ZERO_DECIMAL_CURRENCIES = new Set(['XOF', 'XAF']);

function minorToDisplayPrice(priceCents: number, currency: string): string {
  if (ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase())) {
    return String(Math.round(priceCents));
  }
  return (priceCents / 100).toFixed(2);
}

function displayPriceString(price: number, currency: string): string {
  if (ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase())) {
    return String(Math.max(0, Math.round(price)));
  }
  return Math.max(0, price).toFixed(2);
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function statusToFrench(status: ProductStatus): string {
  if (status === 'DRAFT') return 'brouillon';
  if (status === 'ARCHIVED') return 'archive';
  return 'actif';
}

export function generateSkuFromTitle(title: string, existingSkus: Set<string>): string {
  const base = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24) || 'ARTICLE';

  for (let i = 1; i <= 999; i++) {
    const candidate = `${base}-${String(i).padStart(2, '0')}`;
    if (!existingSkus.has(candidate)) return candidate;
  }
  return `${base}-${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

interface EditableRow {
  sku: string;
  title: string;
  variant: string | null;
  category: string;
  priceStr: string;
  stock: number;
  status: ProductStatus;
  imageUrl: string | null;
  descriptionMarkdown: string;
}

function renderCatalogReadme(
  frontmatter: ShopFrontmatter,
  descriptionMarkdown: string,
  rows: EditableRow[]
): string {
  const yamlBlock = YAML.stringify(frontmatter).trimEnd();
  const lines: string[] = ['---', yamlBlock, '---', ''];

  if (descriptionMarkdown.trim()) {
    lines.push(descriptionMarkdown.trim(), '');
  } else {
    lines.push(`# ${frontmatter.name}`, '');
  }

  lines.push('## Catalogue', '');

  // Group rows by category preserving order
  const byCategory = new Map<string, EditableRow[]>();
  for (const row of rows) {
    const cat = row.category.trim() || 'Général';
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat)!.push(row);
  }

  for (const [category, items] of byCategory.entries()) {
    lines.push(`### ${category}`, '');
    lines.push('| SKU | Produit | Variante | Prix | Stock | Statut | Image |');
    lines.push('| --- | --- | --- | ---: | ---: | --- | --- |');
    for (const it of items) {
      lines.push(
        `| ${escapeCell(it.sku)} | ${escapeCell(it.title)} | ${escapeCell(it.variant || '-')} | ${it.priceStr} | ${Math.max(0, Math.floor(it.stock))} | ${statusToFrench(it.status)} | ${escapeCell(it.imageUrl || '-')} |`
      );
    }
    lines.push('');
  }

  const withDetails = rows.filter((r) => r.descriptionMarkdown.trim().length > 0);
  if (withDetails.length > 0) {
    lines.push('## Fiches détaillées', '');
    for (const it of withDetails) {
      lines.push(`#### ${it.sku}`, '', it.descriptionMarkdown.trim(), '');
    }
  }

  return lines.join('\n').trimEnd() + '\n';
}

export async function upsertProductInReadme(
  currentMarkdown: string,
  payload: UpsertProductPayload,
  targetSku?: string
): Promise<{ updatedMarkdown: string; sku: string }> {
  const parsed = await parseSellerReadme(currentMarkdown);
  if (!parsed.valid || !parsed.frontmatter) {
    throw new Error('Le README.md actuel est invalide et ne peut pas être modifié automatiquement.');
  }

  const currency = parsed.frontmatter.currency;
  const rows: EditableRow[] = parsed.products.map((p) => ({
    sku: p.sku,
    title: p.title,
    variant: p.variant,
    category: p.category,
    priceStr: minorToDisplayPrice(p.priceCents, currency),
    stock: p.stock,
    status: p.status,
    imageUrl: p.imageUrl,
    descriptionMarkdown: p.descriptionMarkdown,
  }));

  const existingSkus = new Set(rows.map((r) => r.sku));
  const normalizedTarget = targetSku?.toUpperCase();

  if (normalizedTarget) {
    const idx = rows.findIndex((r) => r.sku === normalizedTarget);
    if (idx === -1) {
      throw new Error(`SKU ${normalizedTarget} introuvable dans README.md.`);
    }
    rows[idx] = {
      sku: normalizedTarget,
      title: payload.title.trim(),
      variant: payload.variant?.trim() || null,
      category: payload.category.trim() || 'Général',
      priceStr: displayPriceString(payload.price, currency),
      stock: Math.max(0, Math.floor(payload.stock)),
      status: payload.status ?? rows[idx].status,
      imageUrl: payload.imageUrl !== undefined ? payload.imageUrl : rows[idx].imageUrl,
      descriptionMarkdown:
        payload.description !== undefined
          ? payload.description.trim()
          : rows[idx].descriptionMarkdown,
    };
    return {
      updatedMarkdown: renderCatalogReadme(parsed.frontmatter, parsed.descriptionMarkdown, rows),
      sku: normalizedTarget,
    };
  }

  const finalSku = payload.sku
    ? payload.sku.toUpperCase().trim()
    : generateSkuFromTitle(payload.title, existingSkus);

  if (existingSkus.has(finalSku)) {
    throw new Error(`Le SKU ${finalSku} existe déjà dans le catalogue.`);
  }

  rows.unshift({
    sku: finalSku,
    title: payload.title.trim(),
    variant: payload.variant?.trim() || null,
    category: payload.category.trim() || 'Général',
    priceStr: displayPriceString(payload.price, currency),
    stock: Math.max(0, Math.floor(payload.stock)),
    status: payload.status ?? 'ACTIVE',
    imageUrl: payload.imageUrl || '/images/montre-paearofero.jpg',
    descriptionMarkdown: payload.description?.trim() || '',
  });

  return {
    updatedMarkdown: renderCatalogReadme(parsed.frontmatter, parsed.descriptionMarkdown, rows),
    sku: finalSku,
  };
}

export async function removeProductFromReadme(
  currentMarkdown: string,
  targetSku: string
): Promise<string> {
  const parsed = await parseSellerReadme(currentMarkdown);
  if (!parsed.valid || !parsed.frontmatter) {
    throw new Error('Le README.md actuel est invalide.');
  }

  const currency = parsed.frontmatter.currency;
  const normalizedTarget = targetSku.toUpperCase();
  const rows: EditableRow[] = parsed.products
    .filter((p) => p.sku !== normalizedTarget)
    .map((p) => ({
      sku: p.sku,
      title: p.title,
      variant: p.variant,
      category: p.category,
      priceStr: minorToDisplayPrice(p.priceCents, currency),
      stock: p.stock,
      status: p.status,
      imageUrl: p.imageUrl,
      descriptionMarkdown: p.descriptionMarkdown,
    }));

  if (rows.length === parsed.products.length) {
    throw new Error(`SKU ${normalizedTarget} introuvable dans README.md.`);
  }

  return renderCatalogReadme(parsed.frontmatter, parsed.descriptionMarkdown, rows);
}
