import 'dotenv/config';
import path from 'node:path';
import { config } from '../config.js';
import { hashPassword } from '../lib/auth.js';
import { getPrisma } from '../lib/prisma.js';
import { parseSellerReadme } from '../markdown/parser.js';
import { LocalFileGitProvider } from '../services/git-provider.js';
import { syncInboundReadme } from '../services/sync-service.js';

/**
 * Production bootstrap script (SQLite or PostgreSQL):
 * 1. Creates or verifies the sole owner ADMIN account (ADMIN_OWNER_EMAIL + ADMIN_INITIAL_PASSWORD)
 * 2. Connects shops/mara-store/README.md using a portable relative path (Linux & Windows safe)
 * 3. Synchronizes all catalog products, descriptions, stock, and delivery zones into DB
 *
 * Usage:
 *   ADMIN_INITIAL_PASSWORD="VotreMotDePasseFort!" npm run db:init
 */
async function main() {
  const ownerEmail = (process.env.ADMIN_OWNER_EMAIL || config.ADMIN_OWNER_EMAIL).trim().toLowerCase();
  const ownerName = (process.env.ADMIN_OWNER_NAME || 'Younouss Kouakou').trim();
  const initialPassword = (process.env.ADMIN_INITIAL_PASSWORD || '').trim();
  const portableReadmeRelPath = 'shops/mara-store/README.md';

  if (!ownerEmail) {
    throw new Error('Définissez ADMIN_OWNER_EMAIL dans backend/.env avant d’exécuter db:init.');
  }

  const prisma = getPrisma();
  try {
    if (config.DATABASE_URL.startsWith('file:')) {
      await prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
      await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 5000;');
    }

    let owner = await prisma.user.findUnique({ where: { email: ownerEmail } });
    if (!owner) {
      if (initialPassword.length < 8) {
        throw new Error(
          'Pour initialiser le compte propriétaire sur un nouveau serveur, définissez ADMIN_INITIAL_PASSWORD (>= 8 caractères).'
        );
      }
      owner = await prisma.user.create({
        data: {
          email: ownerEmail,
          name: ownerName,
          passwordHash: hashPassword(initialPassword),
          role: 'ADMIN',
          tokenVersion: 1,
        },
      });
      console.log(`✓ Compte propriétaire ADMIN créé : ${owner.email}`);
    } else {
      owner = await prisma.user.update({
        where: { id: owner.id },
        data: {
          role: 'ADMIN',
          ...(initialPassword.length >= 8
            ? { passwordHash: hashPassword(initialPassword), tokenVersion: { increment: 1 } }
            : {}),
        },
      });
      console.log(`✓ Compte propriétaire ADMIN vérifié : ${owner.email}`);
    }

    const provider = new LocalFileGitProvider(portableReadmeRelPath);
    const snapshot = await provider.readReadme();
    const parsed = await parseSellerReadme(snapshot.content);

    if (!parsed.valid || !parsed.frontmatter) {
      throw new Error(
        `README.md invalide (${path.resolve(process.cwd(), '..', portableReadmeRelPath)}) : ${JSON.stringify(parsed.diagnostics)}`
      );
    }

    const fm = parsed.frontmatter;
    let shop = await prisma.shop.findUnique({ where: { slug: fm.slug } });
    if (!shop) {
      shop = await prisma.shop.create({
        data: {
          ownerId: owner.id,
          shopKey: fm.shop_id,
          slug: fm.slug,
          name: fm.name,
          currency: fm.currency,
          contactEmail: fm.contact,
          gitProvider: 'LOCAL_FILE',
          localReadmePath: portableReadmeRelPath,
          defaultBranch: 'main',
          readmePath: 'README.md',
        },
      });
      console.log(`✓ Boutique initialisée : ${shop.slug}`);
    } else {
      shop = await prisma.shop.update({
        where: { id: shop.id },
        data: {
          ownerId: owner.id,
          localReadmePath: portableReadmeRelPath,
        },
      });
    }

    const sync = await syncInboundReadme(prisma, config, shop.id, snapshot.content, {
      commitSha: snapshot.sha,
    });
    console.log(
      `✓ Synchronisation ${shop.slug} : ${sync.status} (${sync.productCount} produit(s), chemin portable=${portableReadmeRelPath})`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Échec db:init :', err instanceof Error ? err.message : err);
  process.exit(1);
});
