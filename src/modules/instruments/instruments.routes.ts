import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';

export function createInstrumentsRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/', async (_req, res, next) => {
    try {
      const instruments = await prisma.instrument.findMany({
        orderBy: { symbol: 'asc' },
        select: {
          symbol: true,
          name: true,
          sector: true,
        },
      });
      res.json({ instruments });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
