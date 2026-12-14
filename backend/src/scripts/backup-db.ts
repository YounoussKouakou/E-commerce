import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { getPrisma } from '../lib/prisma.js';

const MAX_BACKUPS_TO_KEEP = 14;

/**
 * Hot online SQLite backup using `VACUUM INTO` (WAL-safe, zero downtime)
 * + snapshot of shops/mara-store/README.md. Keeps the last 14 backups automatically.
 */
async function main() {
  if (!config.DATABASE_URL.startsWith('file:')) {
    console.log('DATABASE_URL non SQLite : utilisez pg_dump / le backup natif de votre hébergeur.');
    return;
  }

  const backupDir = path.resolve(process.cwd(), 'backups');
  await fs.mkdir(backupDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dbBackupPath = path.join(backupDir, `mara-${stamp}.db`);
  const readmeBackupPath = path.join(backupDir, `mara-readme-${stamp}.md`);

  const prisma = getPrisma();
  try {
    const escapedPath = dbBackupPath.replace(/'/g, "''");
    await prisma.$executeRawUnsafe(`VACUUM INTO '${escapedPath}';`);
    console.log(`✓ Backup SQLite créé : ${dbBackupPath}`);
  } finally {
    await prisma.$disconnect();
  }

  const sourceReadme = path.resolve(process.cwd(), '..', 'shops', 'mara-store', 'README.md');
  try {
    await fs.copyFile(sourceReadme, readmeBackupPath);
    console.log(`✓ Backup README.md créé : ${readmeBackupPath}`);
  } catch {
    // Non-fatal if README.md is hosted on GitHub instead of local disk
  }

  // Prune backups older than MAX_BACKUPS_TO_KEEP
  const entries = (await fs.readdir(backupDir)).filter((f) => f.startsWith('mara-') && f.endsWith('.db')).sort().reverse();
  for (const oldDb of entries.slice(MAX_BACKUPS_TO_KEEP)) {
    const oldStamp = oldDb.replace(/^mara-/, '').replace(/\.db$/, '');
    await fs.rm(path.join(backupDir, oldDb), { force: true });
    await fs.rm(path.join(backupDir, `mara-readme-${oldStamp}.md`), { force: true });
  }
}

main().catch((err) => {
  console.error('Échec backup :', err instanceof Error ? err.message : err);
  process.exit(1);
});
