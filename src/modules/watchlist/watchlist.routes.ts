import { Prisma, type PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/error-handler.js';

const addWatchlistSchema = z.object({
  symbol: z
    .string()
    .trim()
    .min(1, 'symbol cannot be empty')
    .max(32, 'symbol is too long')
    .transform((val) => val.toUpperCase()),
});

export function createWatchlistRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/', async (_req, res, next) => {
    try {
      const entries = await prisma.watchlist.findMany({
        orderBy: { symbol: 'asc' },
        include: {
          instrument: {
            select: {
              symbol: true,
              name: true,
              sector: true,
            },
          },
        },
      });

      const watchlist = entries.map((entry) => ({
        symbol: entry.instrument.symbol,
        name: entry.instrument.name,
        sector: entry.instrument.sector,
        createdAt: entry.createdAt.toISOString(),
      }));

      res.json({ watchlist });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const { symbol } = addWatchlistSchema.parse(req.body);

      const instrument = await prisma.instrument.findUnique({
        where: { symbol },
        select: { symbol: true, name: true, sector: true },
      });

      if (!instrument) {
        throw new AppError(404, 'INSTRUMENT_NOT_FOUND', `Unknown stock symbol: ${symbol}`);
      }

      try {
        const created = await prisma.watchlist.create({
          data: { symbol },
        });
        res.status(201).json({
          added: true,
          item: {
            symbol: instrument.symbol,
            name: instrument.name,
            sector: instrument.sector,
            createdAt: created.createdAt.toISOString(),
          },
        });
      } catch (err) {
        // Unique constraint violation means concurrent or repeat add; return 200 idempotently.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          const existing = await prisma.watchlist.findUnique({
            where: { symbol },
          });
          res.status(200).json({
            added: false,
            item: {
              symbol: instrument.symbol,
              name: instrument.name,
              sector: instrument.sector,
              createdAt: existing ? existing.createdAt.toISOString() : new Date().toISOString(),
            },
          });
          return;
        }
        throw err;
      }
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:symbol', async (req, res, next) => {
    try {
      const symbol = req.params.symbol.trim().toUpperCase();
      if (!symbol) {
        throw new AppError(400, 'INVALID_SYMBOL', 'symbol parameter cannot be empty');
      }

      const result = await prisma.watchlist.deleteMany({
        where: { symbol },
      });

      res.json({
        symbol,
        removed: result.count > 0,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
