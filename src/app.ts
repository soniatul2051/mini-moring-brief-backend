import type { PrismaClient } from '@prisma/client';
import cors from 'cors';
import express, { type Express } from 'express';
import { getConfig } from './config/env.js';
import { createPrismaClient } from './database/prisma.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createBriefRouter } from './modules/brief/brief.routes.js';
import { createInstrumentsRouter } from './modules/instruments/instruments.routes.js';
import { createWatchlistRouter } from './modules/watchlist/watchlist.routes.js';

export interface CreateAppOptions {
  prisma: PrismaClient;
  corsOrigins?: string[];
}

export function createApp({ prisma, corsOrigins = ['http://localhost:3000'] }: CreateAppOptions): Express {
  const app = express();

  app.use(
    cors({
      origin: corsOrigins,
    })
  );
  app.use(express.json());

  app.get('/health', async (_req, res, next) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'ok' });
    } catch (err) {
      next(err);
    }
  });

  app.use('/instruments', createInstrumentsRouter(prisma));
  app.use('/watchlist', createWatchlistRouter(prisma));
  app.use('/brief', createBriefRouter(prisma));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const defaultConfig = getConfig();
const defaultPrisma = createPrismaClient();
const app = createApp({
  prisma: defaultPrisma,
  corsOrigins: defaultConfig.corsOrigins,
});

export default app;
