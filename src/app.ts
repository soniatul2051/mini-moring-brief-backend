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

  app.disable('x-powered-by');
  app.use(
    cors({
      origin: corsOrigins,
    })
  );
  app.use(express.json());

  app.get('/', (_req, res) => {
    res.json({
      name: 'Mini Morning Brief API',
      status: 'running',
      version: '1.0.0',
      description:
        'Daily watchlist market brief API with 20-trading-day metrics and deterministic move flags.',
      endpoints: [
        { method: 'GET', path: '/health', description: 'Check API and database health' },
        { method: 'GET', path: '/instruments', description: 'List available stock instruments' },
        { method: 'GET', path: '/watchlist', description: 'List selected watchlist stocks' },
        { method: 'POST', path: '/watchlist', description: 'Add a stock symbol to the watchlist' },
        {
          method: 'DELETE',
          path: '/watchlist/:symbol',
          description: 'Remove a stock symbol from the watchlist',
        },
        { method: 'GET', path: '/brief', description: 'Get Morning Brief for the latest trading date' },
        {
          method: 'GET',
          path: '/brief?date=YYYY-MM-DD',
          description: 'Get Morning Brief for a specific trading date',
        },
      ],
    });
  });

  app.get(['/favicon.ico', '/favicon.png'], (_req, res) => {
    res.status(204).end();
  });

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
