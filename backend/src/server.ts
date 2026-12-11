import { buildApp } from './app.js';
import { config } from './config.js';
import { getPrisma } from './lib/prisma.js';

async function main() {
  const prisma = getPrisma();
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
