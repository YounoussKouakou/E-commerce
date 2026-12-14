import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';

const STRICT_SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: [
    'p',
    'br',
    'strong',
    'em',
    'del',
    'code',
    'pre',
    'blockquote',
    'ul',
    'ol',
    'li',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'hr',
    'a',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
  ],
  protocols: {
    href: ['https', 'mailto'],
  },
  attributes: {
    '*': [],
    a: ['href', 'title'],
    code: ['className'],
  },
};

/**
 * Converts untrusted seller Markdown to strictly sanitized HTML (zero XSS).
 * Raw HTML embedded in Markdown is ignored because allowDangerousHtml is false.
 */
export async function renderSafeMarkdown(markdown: string): Promise<string> {
  if (!markdown.trim()) return '';
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: false })
    .use(rehypeSanitize, STRICT_SANITIZE_SCHEMA)
    .use(rehypeStringify)
    .process(markdown);

  // Enforce safe link attributes on external anchors
  return String(file).replace(
    /<a href="(https:\/\/[^"]+)"/g,
    '<a href="$1" target="_blank" rel="noopener noreferrer nofollow"'
  );
}

/**
 * Checks whether an IP address (v4 or v6) belongs to loopback, private, link-local,
 * metadata or reserved ranges (SSRF protection).
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (normalized === 'localhost') return true;

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Cloud metadata / link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
    if (normalized.startsWith('fe80:')) return true; // Link-local
    const mappedV4 = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedV4) return isPrivateOrReservedIp(mappedV4[1]);
    return false;
  }

  return false;
}

const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif']);

/**
 * Validates an image reference from a seller README.md:
 * - Either a safe relative repository path (`./images/foo.jpg` without `..` or null bytes)
 * - Or an HTTPS URL pointing to a public host (no http:, javascript:, data:, or private/metadata IPs)
 * Rejects SVG files to prevent embedded script XSS.
 */
export function validateSellerImageRef(raw: string): { ok: true; normalized: string } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-') {
    return { ok: true, normalized: '' };
  }
  if (trimmed.includes('\0')) {
    return { ok: false, reason: 'Caractère nul interdit dans le chemin image' };
  }

  // Relative repository or backend-served image path
  if (trimmed.startsWith('./') || trimmed.startsWith('/images/') || trimmed.startsWith('/uploads/')) {
    const segments = trimmed.split('/');
    if (segments.some((s) => s === '..')) {
      return { ok: false, reason: 'Traversée de répertoire (..) interdite dans le chemin image' };
    }
    const lower = trimmed.toLowerCase();
    if (lower.endsWith('.svg')) {
      return { ok: false, reason: 'Les images SVG ne sont pas autorisées (risque XSS)' };
    }
    return { ok: true, normalized: trimmed };
  }

  // External URL must be strict HTTPS on a public hostname
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Chemin image invalide (utiliser https://... ou ./images/...)' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: `Protocole interdit (${parsed.protocol}) : utiliser uniquement https://` };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    isPrivateOrReservedIp(host)
  ) {
    return { ok: false, reason: 'Hôte interne ou adresse IP privée interdit (protection SSRF)' };
  }

  const pathname = parsed.pathname.toLowerCase();
  if (pathname.endsWith('.svg')) {
    return { ok: false, reason: 'Les images SVG ne sont pas autorisées (risque XSS)' };
  }
  const extMatch = pathname.match(/\.[a-z0-9]+$/);
  if (extMatch && !ALLOWED_IMAGE_EXTENSIONS.has(extMatch[0])) {
    return { ok: false, reason: `Extension image non supportée (${extMatch[0]})` };
  }

  return { ok: true, normalized: parsed.toString() };
}

/**
 * Constant-time verification of GitHub X-Hub-Signature-256 header.
 */
export function verifyGitHubHmac(rawBody: Buffer | string, signatureHeader: string | undefined, secret: string): boolean {
  if (!secret || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Verifies real binary image magic bytes (prevents disguised HTML/JS polyglot uploads).
 */
export function hasValidImageMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 12) return false;
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

/**
 * Confines LOCAL_FILE README.md paths strictly inside allowlisted directories (anti path-traversal).
 * Also rejects symlinks pointing outside allowlisted roots and non-Markdown files.
 */
export async function resolveSafeLocalReadmePath(
  inputPath: string,
  allowedRoots: string[]
): Promise<{ ok: true; resolvedPath: string } | { ok: false; reason: string }> {
  const trimmed = inputPath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return { ok: false, reason: 'Chemin de fichier invalide.' };
  }

  const candidate = path.resolve(trimmed);
  if (path.extname(candidate).toLowerCase() !== '.md') {
    return { ok: false, reason: 'Seuls les fichiers Markdown (.md) sont autorisés.' };
  }

  const normalizedRoots = await Promise.all(
    allowedRoots.map(async (root) => {
      const abs = path.resolve(root);
      try {
        return await fs.realpath(abs);
      } catch {
        return abs;
      }
    })
  );

  let realCandidate = candidate;
  try {
    realCandidate = await fs.realpath(candidate);
  } catch {
    return { ok: false, reason: 'Fichier README.md introuvable.' };
  }

  const isInsideAllowed = normalizedRoots.some((root) => {
    const rel = path.relative(root, realCandidate);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  });

  if (!isInsideAllowed) {
    return {
      ok: false,
      reason:
        'Accès refusé : le fichier README.md doit se trouver dans un dossier autorisé (shops/ ou templates/).',
    };
  }

  return { ok: true, resolvedPath: realCandidate };
}
