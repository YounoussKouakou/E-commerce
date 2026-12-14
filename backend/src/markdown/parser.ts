import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkFrontmatter from 'remark-frontmatter';
import { toString as mdastToString } from 'mdast-util-to-string';
import YAML from 'yaml';
import { z } from 'zod';
import { renderSafeMarkdown, validateSellerImageRef } from '../lib/security.js';
import type {
  ParsedProduct,
  ParsedReadmeResult,
  ProductStatus,
  ShopFrontmatter,
  ValidationDiagnostic,
} from './types.js';

const ZERO_DECIMAL_CURRENCIES = new Set(['XOF', 'XAF']);

const frontmatterSchema = z.object({
  schema_version: z.literal(1),
  shop_id: z.string().regex(/^[a-z0-9-]{3,50}$/, 'Format attendu : 3 à 50 caractères minuscules, chiffres ou tirets'),
  name: z.string().min(2).max(80),
  slug: z.string().regex(/^[a-z0-9-]{3,50}$/, 'Format attendu : 3 à 50 caractères minuscules, chiffres ou tirets'),
  currency: z.enum(['EUR', 'USD', 'CHF', 'CAD', 'GBP', 'XOF', 'XAF']),
  contact: z.string().email(),
  shipping: z.object({
    flat_rate: z.number().min(0),
    free_over: z.number().positive().nullable().optional(),
    zone_rates: z
      .array(
        z.object({
          zones: z.array(z.string().min(2).max(60)).min(1).max(30),
          rate: z.number().min(0),
        })
      )
      .max(20)
      .optional(),
    countries: z.array(z.string().regex(/^[A-Z]{2}$/, 'Code pays ISO 3166-1 alpha-2 attendu')).min(1).max(60),
  }),
});

const SKU_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,47}$/;

type ColumnKey = 'sku' | 'title' | 'variant' | 'price' | 'stock' | 'status' | 'image';

const HEADER_ALIASES: Record<string, ColumnKey> = {
  sku: 'sku',
  ref: 'sku',
  reference: 'sku',
  produit: 'title',
  nom: 'title',
  title: 'title',
  article: 'title',
  variante: 'variant',
  option: 'variant',
  variant: 'variant',
  prix: 'price',
  price: 'price',
  stock: 'stock',
  qte: 'stock',
  quantite: 'stock',
  qty: 'stock',
  statut: 'status',
  status: 'status',
  image: 'image',
  photo: 'image',
};

function normalizeHeader(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function amountToMinorUnits(amount: number, currency: string): number {
  if (ZERO_DECIMAL_CURRENCIES.has(currency)) {
    return Math.round(amount);
  }
  return Math.round(amount * 100);
}

function parsePriceToMinorUnits(raw: string, currency: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  return amountToMinorUnits(value, currency);
}

function parseStatus(raw: string): { status: ProductStatus; unknown: boolean } {
  const norm = normalizeHeader(raw);
  if (!norm || norm === 'actif' || norm === 'active') return { status: 'ACTIVE', unknown: false };
  if (norm === 'brouillon' || norm === 'draft') return { status: 'DRAFT', unknown: false };
  if (norm === 'archive' || norm === 'archived') return { status: 'ARCHIVED', unknown: false };
  return { status: 'DRAFT', unknown: true };
}

export interface ParseOptions {
  maxBytes?: number;
  maxSkus?: number;
}

export async function parseSellerReadme(
  markdown: string,
  options: ParseOptions = {}
): Promise<ParsedReadmeResult> {
  const maxBytes = options.maxBytes ?? 524_288;
  const maxSkus = options.maxSkus ?? 2000;
  const diagnostics: ValidationDiagnostic[] = [];

  const byteSize = Buffer.byteLength(markdown, 'utf8');
  if (byteSize > maxBytes) {
    diagnostics.push({
      line: 1,
      severity: 'ERROR',
      code: 'ERR_FILE_TOO_LARGE',
      message: `Le fichier README.md dépasse la taille maximale autorisée (${byteSize} o > ${maxBytes} o).`,
      suggestion: 'Réduisez la taille du fichier ou hébergez les médias externes séparément.',
    });
    return {
      valid: false,
      frontmatter: null,
      descriptionMarkdown: '',
      descriptionHtml: '',
      products: [],
      diagnostics,
    };
  }

  const tree: any = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkFrontmatter, ['yaml'])
    .parse(markdown);

  const children: any[] = Array.isArray(tree.children) ? tree.children : [];

  // 1. Frontmatter YAML
  let frontmatter: ShopFrontmatter | null = null;
  const yamlNode = children[0]?.type === 'yaml' ? children[0] : null;
  if (!yamlNode) {
    diagnostics.push({
      line: 1,
      severity: 'ERROR',
      code: 'ERR_FRONTMATTER_MISSING',
      message: 'Le frontmatter YAML en début de fichier (délimité par ---) est manquant.',
      suggestion: 'Ajoutez un bloc frontmatter YAML avec schema_version, shop_id, name, slug, currency, contact et shipping.',
    });
  } else {
    try {
      const parsedYaml = YAML.parse(yamlNode.value);
      const result = frontmatterSchema.safeParse(parsedYaml);
      if (!result.success) {
        for (const issue of result.error.issues) {
          diagnostics.push({
            line: yamlNode.position?.start?.line ?? 1,
            severity: 'ERROR',
            code: 'ERR_FRONTMATTER_INVALID',
            message: `Frontmatter invalide (${issue.path.join('.') || 'racine'}) : ${issue.message}`,
          });
        }
      } else {
        frontmatter = result.data;
      }
    } catch (err) {
      diagnostics.push({
        line: yamlNode.position?.start?.line ?? 1,
        severity: 'ERROR',
        code: 'ERR_FRONTMATTER_INVALID',
        message: `Erreur de syntaxe YAML : ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  const currency = frontmatter?.currency ?? 'EUR';

  // 2. Walk top-level AST sections
  let mode: 'INTRO' | 'CATALOG' | 'DETAILS' | 'OTHER' = 'INTRO';
  let foundCatalogSection = false;
  let currentCategory = 'Général';
  let currentDetailSku: string | null = null;

  const introChunks: string[] = [];
  const detailChunksBySku = new Map<string, { line: number; chunks: string[] }>();
  const seenSkuLines = new Map<string, number>();
  const products: ParsedProduct[] = [];

  for (const node of children) {
    if (node.type === 'yaml') continue;

    if (node.type === 'heading') {
      const headingText = mdastToString(node).trim();
      const normHeading = normalizeHeader(headingText);

      if (node.depth === 2) {
        currentDetailSku = null;
        if (normHeading === 'catalogue' || normHeading === 'stock') {
          mode = 'CATALOG';
          foundCatalogSection = true;
          currentCategory = 'Général';
        } else if (normHeading === 'fiches detaillees' || normHeading === 'produits') {
          mode = 'DETAILS';
        } else if (mode === 'INTRO') {
          mode = 'OTHER';
        } else {
          mode = 'OTHER';
        }
        continue;
      }

      if (node.depth === 3 && mode === 'CATALOG') {
        currentCategory = headingText || 'Général';
        continue;
      }

      if (node.depth === 4 && mode === 'DETAILS') {
        const skuKey = headingText.toUpperCase().trim();
        currentDetailSku = skuKey;
        if (!detailChunksBySku.has(skuKey)) {
          detailChunksBySku.set(skuKey, {
            line: node.position?.start?.line ?? 1,
            chunks: [],
          });
        }
        continue;
      }
    }

    // Collect intro presentation Markdown
    if (mode === 'INTRO' && node.position?.start?.offset != null && node.position?.end?.offset != null) {
      introChunks.push(markdown.slice(node.position.start.offset, node.position.end.offset));
      continue;
    }

    // Collect detailed product Markdown blocks
    if (
      mode === 'DETAILS' &&
      currentDetailSku &&
      node.position?.start?.offset != null &&
      node.position?.end?.offset != null
    ) {
      detailChunksBySku
        .get(currentDetailSku)
        ?.chunks.push(markdown.slice(node.position.start.offset, node.position.end.offset));
      continue;
    }

    // Parse GFM tables inside ## Catalogue / ## Stock
    if (mode === 'CATALOG' && node.type === 'table') {
      const rows: any[] = Array.isArray(node.children) ? node.children : [];
      if (rows.length === 0) continue;

      const headerRow = rows[0];
      const headerCells: any[] = headerRow.children ?? [];
      const colIndex = new Map<ColumnKey, number>();

      headerCells.forEach((cell: any, idx: number) => {
        const mapped = HEADER_ALIASES[normalizeHeader(mdastToString(cell))];
        if (mapped && !colIndex.has(mapped)) {
          colIndex.set(mapped, idx);
        }
      });

      const missingRequired = (['sku', 'title', 'price', 'stock'] as ColumnKey[]).filter(
        (key) => !colIndex.has(key)
      );

      if (missingRequired.length > 0) {
        diagnostics.push({
          line: headerRow.position?.start?.line ?? node.position?.start?.line ?? 1,
          severity: 'ERROR',
          code: 'ERR_TABLE_HEADERS_MISSING',
          message: `Colonnes obligatoires manquantes dans le tableau : ${missingRequired.join(', ')}.`,
          suggestion: 'Ajoutez les colonnes SKU, Produit, Prix et Stock dans l’en-tête du tableau.',
        });
        continue;
      }

      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        const cells: any[] = row.children ?? [];
        const rowLine = row.position?.start?.line ?? 1;

        const cellText = (key: ColumnKey): string => {
          const idx = colIndex.get(key);
          if (idx == null || idx >= cells.length) return '';
          return mdastToString(cells[idx]).trim();
        };

        const rawSku = cellText('sku').toUpperCase();
        const rawTitle = cellText('title');
        const rawVariant = cellText('variant');
        const rawPrice = cellText('price');
        const rawStock = cellText('stock');
        const rawStatus = cellText('status');
        const rawImage = cellText('image');

        let rowValid = true;

        if (!SKU_REGEX.test(rawSku)) {
          rowValid = false;
          diagnostics.push({
            line: rowLine,
            severity: 'ERROR',
            code: 'ERR_INVALID_SKU',
            message: `SKU invalide « ${rawSku} » (attendu : 2 à 48 caractères alphanumériques, - ou _).`,
            suggestion: 'Exemple valide : TASSE-GRES-01',
          });
        } else if (seenSkuLines.has(rawSku)) {
          rowValid = false;
          diagnostics.push({
            line: rowLine,
            severity: 'ERROR',
            code: 'ERR_DUPLICATE_SKU',
            message: `SKU dupliqué « ${rawSku} » (déjà déclaré ligne ${seenSkuLines.get(rawSku)}).`,
            suggestion: 'Attribuez un SKU unique par produit ou variante.',
          });
        } else {
          seenSkuLines.set(rawSku, rowLine);
        }

        if (rawTitle.length < 3 || rawTitle.length > 120) {
          rowValid = false;
          diagnostics.push({
            line: rowLine,
            severity: 'ERROR',
            code: 'ERR_FRONTMATTER_INVALID',
            message: `Nom de produit invalide pour ${rawSku || 'ligne ' + rowLine} (3 à 120 caractères requis).`,
          });
        }

        const priceCents = parsePriceToMinorUnits(rawPrice, currency);
        if (priceCents === null) {
          rowValid = false;
          diagnostics.push({
            line: rowLine,
            severity: 'ERROR',
            code: 'ERR_INVALID_PRICE',
            message: `Prix invalide « ${rawPrice} » pour ${rawSku || 'ligne ' + rowLine}.`,
            suggestion: 'Saisissez un nombre positif avec au maximum 2 décimales (ex: 24.50 ou 5000).',
          });
        }

        if (!/^\d+$/.test(rawStock)) {
          rowValid = false;
          diagnostics.push({
            line: rowLine,
            severity: 'ERROR',
            code: 'ERR_INVALID_STOCK',
            message: `Stock invalide « ${rawStock} » pour ${rawSku || 'ligne ' + rowLine} (entier >= 0 attendu).`,
          });
        }
        const stockVal = Number(rawStock);
        if (rowValid && (!Number.isSafeInteger(stockVal) || stockVal < 0 || stockVal > 999_999)) {
          rowValid = false;
          diagnostics.push({
            line: rowLine,
            severity: 'ERROR',
            code: 'ERR_INVALID_STOCK',
            message: `Stock hors limites (${rawStock}) pour ${rawSku}.`,
          });
        }

        const imageCheck = validateSellerImageRef(rawImage);
        if (!imageCheck.ok) {
          rowValid = false;
          diagnostics.push({
            line: rowLine,
            severity: 'ERROR',
            code: 'ERR_UNSAFE_IMAGE_URL',
            message: `Image rejetée pour ${rawSku || 'ligne ' + rowLine} : ${imageCheck.reason}`,
          });
        }

        const parsedStatus = parseStatus(rawStatus);
        if (parsedStatus.unknown) {
          diagnostics.push({
            line: rowLine,
            severity: 'WARNING',
            code: 'WARN_UNKNOWN_STATUS',
            message: `Statut inconnu « ${rawStatus} » pour ${rawSku} — basculé en brouillon par sécurité.`,
            suggestion: 'Utilisez : actif, brouillon ou archive.',
          });
        }

        const stockCellIdx = colIndex.get('stock')!;
        const stockCell = cells[stockCellIdx];
        const startOffset = stockCell?.position?.start?.offset;
        const endOffset = stockCell?.position?.end?.offset;

        if (rowValid && priceCents !== null && startOffset != null && endOffset != null) {
          products.push({
            sku: rawSku,
            title: rawTitle,
            variant: rawVariant && rawVariant !== '-' ? rawVariant : null,
            category: currentCategory,
            priceCents,
            stock: stockVal,
            status: parsedStatus.status,
            imageUrl: imageCheck.ok && imageCheck.normalized ? imageCheck.normalized : null,
            descriptionMarkdown: '',
            descriptionHtml: '',
            sourceLine: rowLine,
            stockCellSpan: { startOffset, endOffset },
          });
        }
      }
    }
  }

  if (!foundCatalogSection) {
    diagnostics.push({
      line: 1,
      severity: 'ERROR',
      code: 'ERR_CATALOG_SECTION_MISSING',
      message: 'Aucune section « ## Catalogue » ou « ## Stock » détectée.',
      suggestion: 'Ajoutez un titre ## Catalogue suivi d’un tableau Markdown de produits.',
    });
  }

  if (products.length > maxSkus) {
    diagnostics.push({
      line: 1,
      severity: 'ERROR',
      code: 'ERR_TOO_MANY_SKUS',
      message: `Nombre de SKUs (${products.length}) supérieur à la limite autorisée (${maxSkus}).`,
    });
  }

  // 3. Attach detailed descriptions & warn on orphan sections
  const productBySku = new Map(products.map((p) => [p.sku, p]));
  for (const [sku, detail] of detailChunksBySku.entries()) {
    const product = productBySku.get(sku);
    if (!product) {
      diagnostics.push({
        line: detail.line,
        severity: 'WARNING',
        code: 'WARN_ORPHAN_DETAIL_SECTION',
        message: `Fiche détaillée « #### ${sku} » sans produit correspondant dans le tableau.`,
      });
      continue;
    }
    const md = detail.chunks.join('\n\n').trim();
    product.descriptionMarkdown = md;
    product.descriptionHtml = await renderSafeMarkdown(md);
  }

  const descriptionMarkdown = introChunks.join('\n\n').trim();
  const descriptionHtml = await renderSafeMarkdown(descriptionMarkdown);

  const hasErrors = diagnostics.some((d) => d.severity === 'ERROR');
  return {
    valid: !hasErrors && frontmatter !== null,
    frontmatter,
    descriptionMarkdown,
    descriptionHtml,
    products,
    diagnostics,
  };
}
