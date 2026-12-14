export type DiagnosticSeverity = 'ERROR' | 'WARNING';

export type DiagnosticCode =
  | 'ERR_FILE_TOO_LARGE'
  | 'ERR_FRONTMATTER_MISSING'
  | 'ERR_FRONTMATTER_INVALID'
  | 'ERR_CATALOG_SECTION_MISSING'
  | 'ERR_TABLE_HEADERS_MISSING'
  | 'ERR_DUPLICATE_SKU'
  | 'ERR_INVALID_SKU'
  | 'ERR_INVALID_PRICE'
  | 'ERR_INVALID_STOCK'
  | 'ERR_UNSAFE_IMAGE_URL'
  | 'ERR_TOO_MANY_SKUS'
  | 'WARN_UNKNOWN_STATUS'
  | 'WARN_ORPHAN_DETAIL_SECTION';

export interface ValidationDiagnostic {
  line: number;
  column?: number;
  severity: DiagnosticSeverity;
  code: DiagnosticCode;
  message: string;
  suggestion?: string;
}

export interface ShippingZoneRate {
  zones: string[];
  rate: number;
}

export interface ShopFrontmatter {
  schema_version: 1;
  shop_id: string;
  name: string;
  slug: string;
  currency: 'EUR' | 'USD' | 'CHF' | 'CAD' | 'GBP' | 'XOF' | 'XAF';
  contact: string;
  shipping: {
    flat_rate: number;
    free_over?: number | null;
    zone_rates?: ShippingZoneRate[];
    countries: string[];
  };
}

export type ProductStatus = 'ACTIVE' | 'DRAFT' | 'ARCHIVED';

export interface CellSpan {
  startOffset: number;
  endOffset: number;
}

export interface ParsedProduct {
  sku: string;
  title: string;
  variant: string | null;
  category: string;
  priceCents: number;
  stock: number;
  status: ProductStatus;
  imageUrl: string | null;
  descriptionMarkdown: string;
  descriptionHtml: string;
  sourceLine: number;
  stockCellSpan: CellSpan;
}

export interface ParsedReadmeResult {
  valid: boolean;
  frontmatter: ShopFrontmatter | null;
  descriptionMarkdown: string;
  descriptionHtml: string;
  products: ParsedProduct[];
  diagnostics: ValidationDiagnostic[];
}
