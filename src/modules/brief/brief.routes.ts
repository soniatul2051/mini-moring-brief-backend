import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { AppError } from '../../middleware/error-handler.js';
import { buildSortedBriefCards } from './brief.engine.js';
import type { PriceRecord } from './brief.types.js';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseStrictUtcDate(rawDate: string): Date {
  if (!DATE_REGEX.test(rawDate)) {
    throw new AppError(400, 'INVALID_DATE', `Invalid date format '${rawDate}'. Expected YYYY-MM-DD.`);
  }

  const parts = rawDate.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() + 1 !== month ||
    utcDate.getUTCDate() !== day
  ) {
    throw new AppError(400, 'INVALID_DATE', `Invalid calendar date '${rawDate}'.`);
  }

  return utcDate;
}

function toIsoDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function createBriefRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      if (Array.isArray(req.query.date)) {
        throw new AppError(400, 'INVALID_DATE', 'Duplicate date query parameter is not allowed.');
      }
      const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : undefined;

      const distinctDatesRows = await prisma.dailyPrice.findMany({
        distinct: ['date'],
        orderBy: { date: 'desc' },
        select: { date: true },
      });

      const availableDates = distinctDatesRows.map((row) => toIsoDateString(row.date));

      if (availableDates.length === 0) {
        throw new AppError(404, 'NO_MARKET_DATA', 'No market data is available.');
      }

      let selectedDateStr: string;
      let selectedDateObj: Date;

      if (rawDate !== undefined) {
        if (rawDate === '') {
          throw new AppError(400, 'INVALID_DATE', 'Date query parameter cannot be empty.');
        }
        selectedDateObj = parseStrictUtcDate(rawDate);
        selectedDateStr = rawDate;

        const hasDataOnDate = availableDates.includes(selectedDateStr);
        if (!hasDataOnDate) {
          throw new AppError(
            404,
            'DATE_NOT_FOUND',
            `No market data found for ${selectedDateStr}.`
          );
        }
      } else {
        selectedDateStr = availableDates[0]!;
        selectedDateObj = parseStrictUtcDate(selectedDateStr);
      }

      const watchlistEntries = await prisma.watchlist.findMany({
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

      if (watchlistEntries.length === 0) {
        res.json({
          date: selectedDateStr,
          watchlistCount: 0,
          availableDates,
          cards: [],
        });
        return;
      }

      const symbols = watchlistEntries.map((entry) => entry.symbol);
      const priceRows = await prisma.dailyPrice.findMany({
        where: {
          symbol: { in: symbols },
          date: { lte: selectedDateObj },
        },
        orderBy: [{ symbol: 'asc' }, { date: 'asc' }],
        select: {
          symbol: true,
          date: true,
          close: true,
          volume: true,
        },
      });

      const recordsBySymbol = new Map<string, PriceRecord[]>();
      for (const symbol of symbols) {
        recordsBySymbol.set(symbol, []);
      }
      for (const row of priceRows) {
        const list = recordsBySymbol.get(row.symbol);
        if (list) {
          list.push({
            date: toIsoDateString(row.date),
            close: row.close.toString(),
            volume: row.volume,
          });
        }
      }

      const cards = buildSortedBriefCards(
        watchlistEntries.map((entry) => ({
          instrument: entry.instrument,
          records: recordsBySymbol.get(entry.symbol) ?? [],
        })),
        selectedDateStr
      );

      res.json({
        date: selectedDateStr,
        watchlistCount: watchlistEntries.length,
        availableDates,
        cards,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
