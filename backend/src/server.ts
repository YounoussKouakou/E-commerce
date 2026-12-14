import { buildApp } from './app.js';
import { config } from './config.js';
import { getPrisma } from './lib/prisma.js';

async function configureSqlitePragmas(prisma: ReturnType<typeof getPrisma>) {
  if (!config.DATABASE_URL.startsWith('file:')) return;
  // Enable WAL mode + busy_timeout so concurrent production requests never hit SQLITE_BUSY
  await prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
  await prisma.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
  await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 5000;');
  await prisma.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
}

async function main() {
  const prisma = getPrisma();
  await configureSqlitePragmas(prisma);

  const app = await buildApp({ prisma, config, logger: true });

  const shutdown = async () => {
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port: config.PORT, host: config.HOST });
}

main().catch((err) => {
  console.error('Échec du démarrage du serveur Mara Boutique:', err);
  process.exit(1);
});
