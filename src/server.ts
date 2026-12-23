import { createApp } from './app.js';
import { getConfig } from './config/env.js';
import { createPrismaClient } from './database/prisma.js';

const config = getConfig();
const prisma = createPrismaClient();
const app = createApp({ prisma, corsOrigins: config.corsOrigins });

const server = app.listen(config.port, () => {
  console.log(`Mini Morning Brief API listening on port ${config.port}`);
});

async function shutdown(): Promise<void> {
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
