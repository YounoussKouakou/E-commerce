import { parseSellerReadme } from './parser.js';

export interface SurgicalStockPatchResult {
  updatedMarkdown: string;
  appliedSkus: string[];
  missingSkus: string[];
}

/**
 * Surgically updates ONLY the numeric Stock value inside each targeted SKU's table cell.
 * Applies replacements strictly from bottom to top (descending offset) so seller formatting,
 * alignment spaces, comments, prose and ordering remain 100% untouched.
 */
export async function applySurgicalStockUpdates(
  markdown: string,
  newStockBySku: Record<string, number>
): Promise<SurgicalStockPatchResult> {
  const parsed = await parseSellerReadme(markdown);
  if (!parsed.valid) {
    throw new Error('Impossible de patcher un README.md invalide.');
  }

  const normalizedTargets = new Map<string, number>();
  for (const [sku, qty] of Object.entries(newStockBySku)) {
    const cleanQty = Math.max(0, Math.floor(qty));
    normalizedTargets.set(sku.toUpperCase(), cleanQty);
  }

  const edits: Array<{ sku: string; start: number; end: number; replacement: string }> = [];
  const foundSkus = new Set<string>();

  for (const product of parsed.products) {
    const targetQty = normalizedTargets.get(product.sku);
    if (targetQty === undefined) continue;

    foundSkus.add(product.sku);
    const { startOffset, endOffset } = product.stockCellSpan;
    const rawCell = markdown.slice(startOffset, endOffset);

    // Replace only the integer token inside the cell, preserving outer pipes and padding
    const match = rawCell.match(/\d+/);
    if (!match || match.index === undefined) {
      throw new Error(`Cellule Stock introuvable pour le SKU ${product.sku}`);
    }

    const numStart = startOffset + match.index;
    const numEnd = numStart + match[0].length;
    edits.push({
      sku: product.sku,
      start: numStart,
      end: numEnd,
      replacement: String(targetQty),
    });
  }

  // Sort strictly descending by offset so earlier indices never shift
  edits.sort((a, b) => b.start - a.start);

  let updated = markdown;
  for (const edit of edits) {
    updated = updated.slice(0, edit.start) + edit.replacement + updated.slice(edit.end);
  }

  const missingSkus = Array.from(normalizedTargets.keys()).filter((sku) => !foundSkus.has(sku));
  return {
    updatedMarkdown: updated,
    appliedSkus: edits.map((e) => e.sku).reverse(),
    missingSkus,
  };
}
