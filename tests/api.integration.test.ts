import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createPrismaClient } from '../src/database/prisma.js';

const testDbUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:postgres@localhost:5434/mini_morning_brief_test';

describe('API integration tests', () => {
  let prisma: PrismaClient;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    prisma = createPrismaClient(testDbUrl);
    app = createApp({ prisma });

    await prisma.watchlist.deleteMany();
    await prisma.dailyPrice.deleteMany();
    await prisma.instrument.deleteMany();

    await prisma.instrument.createMany({
      data: [
        { symbol: 'ALPHAENG', name: 'Alpha Engineering Ltd', sector: 'Capital Goods' },
        { symbol: 'GANGAPHARMA', name: 'Ganga Pharma Ltd', sector: 'Pharma' },
        { symbol: 'HORIZONAUTO', name: 'Horizon Auto Ltd', sector: 'Auto' },
      ],
    });

    // Seed 22 trading days for ALPHAENG (2026-11-01 .. 2026-11-22)
    // Seed 21 trading days for GANGAPHARMA (missing 2026-11-22 to test missing trading date)
    // Seed 5 trading days for HORIZONAUTO (to test insufficient history)
    const priceRows: Array<{
      symbol: string;
      date: Date;
      open: string;
      high: string;
      low: string;
      close: string;
      volume: number;
    }> = [];

    for (let day = 1; day <= 22; day++) {
      const date = new Date(Date.UTC(2026, 10, day));
      const isLastDay = day === 22;
      priceRows.push({
        symbol: 'ALPHAENG',
        date,
        open: '100.00',
        high: isLastDay ? '106.00' : '102.00',
        low: '99.00',
        close: isLastDay ? '106.00' : '100.00',
        volume: isLastDay ? 2500 : 1000,
      });

      if (!isLastDay) {
        priceRows.push({
          symbol: 'GANGAPHARMA',
          date,
          open: '200.00',
          high: '205.00',
          low: '198.00',
          close: '200.00',
          volume: 500,
        });
      }

      if (day >= 18) {
        priceRows.push({
          symbol: 'HORIZONAUTO',
          date,
          open: '500.00',
          high: '510.00',
          low: '495.00',
          close: '505.00',
          volume: 300,
        });
      }
    }

    await prisma.dailyPrice.createMany({ data: priceRows });
  });

  beforeEach(async () => {
    await prisma.watchlist.deleteMany();
  });

  afterAll(async () => {
    await prisma.watchlist.deleteMany();
    await prisma.dailyPrice.deleteMany();
    await prisma.instrument.deleteMany();
    await prisma.$disconnect();
  });

  it('GET / returns API metadata, disables x-powered-by, and handles favicons with 204', async () => {
    const rootRes = await request(app).get('/');
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers['x-powered-by']).toBeUndefined();
    expect(rootRes.body).toMatchObject({
      name: 'Mini Morning Brief API',
      status: 'running',
      version: '1.0.0',
    });
    expect(rootRes.body.endpoints.map((e: { path: string }) => e.path)).toEqual([
      '/health',
      '/instruments',
      '/watchlist',
      '/watchlist',
      '/watchlist/:symbol',
      '/brief',
      '/brief?date=YYYY-MM-DD',
    ]);

    const icoRes = await request(app).get('/favicon.ico');
    expect(icoRes.status).toBe(204);

    const pngRes = await request(app).get('/favicon.png');
    expect(pngRes.status).toBe(204);

    const unknownRes = await request(app).get('/does-not-exist');
    expect(unknownRes.status).toBe(404);
    expect(unknownRes.body.error.code).toBe('NOT_FOUND');
  });

  it('GET /health returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('GET /instruments returns all instruments sorted by symbol', async () => {
    const res = await request(app).get('/instruments');
    expect(res.status).toBe(200);
    expect(res.body.instruments.map((i: { symbol: string }) => i.symbol)).toEqual([
      'ALPHAENG',
      'GANGAPHARMA',
      'HORIZONAUTO',
    ]);
  });

  it('POST /watchlist adds a stock (201) and handles duplicate (200) and concurrent adds', async () => {
    const createRes = await request(app)
      .post('/watchlist')
      .send({ symbol: 'alphaeng' });
    expect(createRes.status).toBe(201);
    expect(createRes.body.added).toBe(true);
    expect(createRes.body.item.symbol).toBe('ALPHAENG');

    const dupRes = await request(app)
      .post('/watchlist')
      .send({ symbol: 'ALPHAENG' });
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.added).toBe(false);

    const [r1, r2] = await Promise.all([
      request(app).post('/watchlist').send({ symbol: 'GANGAPHARMA' }),
      request(app).post('/watchlist').send({ symbol: 'GANGAPHARMA' }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 201]);

    const listRes = await request(app).get('/watchlist');
    expect(listRes.status).toBe(200);
    expect(listRes.body.watchlist).toHaveLength(2);
  });

  it('POST /watchlist returns 404 for unknown symbol and 400 for invalid bodies', async () => {
    const unknownRes = await request(app)
      .post('/watchlist')
      .send({ symbol: 'UNKNOWN' });
    expect(unknownRes.status).toBe(404);
    expect(unknownRes.body.error.code).toBe('INSTRUMENT_NOT_FOUND');

    const emptyRes = await request(app)
      .post('/watchlist')
      .send({ symbol: '   ' });
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body.error.code).toBe('VALIDATION_ERROR');

    const missingRes = await request(app).post('/watchlist').send({});
    expect(missingRes.status).toBe(400);
  });

  it('DELETE /watchlist/:symbol removes stock and is idempotent on repeat delete', async () => {
    await request(app).post('/watchlist').send({ symbol: 'ALPHAENG' });

    const del1 = await request(app).delete('/watchlist/alphaeng');
    expect(del1.status).toBe(200);
    expect(del1.body).toEqual({ symbol: 'ALPHAENG', removed: true });

    const del2 = await request(app).delete('/watchlist/ALPHAENG');
    expect(del2.status).toBe(200);
    expect(del2.body).toEqual({ symbol: 'ALPHAENG', removed: false });
  });

  it('GET /brief returns empty list when watchlist is empty', async () => {
    const res = await request(app).get('/brief');
    expect(res.status).toBe(200);
    expect(res.body.date).toBe('2026-11-22');
    expect(res.body.watchlistCount).toBe(0);
    expect(res.body.cards).toEqual([]);
  });

  it('GET /brief returns sorted cards for latest date including no-data and insufficient history', async () => {
    await request(app).post('/watchlist').send({ symbol: 'HORIZONAUTO' });
    await request(app).post('/watchlist').send({ symbol: 'GANGAPHARMA' });
    await request(app).post('/watchlist').send({ symbol: 'ALPHAENG' });

    const res = await request(app).get('/brief');
    expect(res.status).toBe(200);
    expect(res.body.date).toBe('2026-11-22');
    expect(res.body.watchlistCount).toBe(3);

    const cards = res.body.cards;
    expect(cards.map((c: { symbol: string }) => c.symbol)).toEqual([
      'ALPHAENG',    // critical + caution + info flags
      'HORIZONAUTO', // no flags, dayChangePct = 0
      'GANGAPHARMA', // no flags, no_data (dayChangePct = null sorts after known dayChangePct)
    ]);

    expect(cards[0].status).toBe('ok');
    expect(cards[0].flags).toHaveLength(3);
    expect(cards[1].status).toBe('insufficient_history');
    expect(cards[1].statusMessage).toBe('Not enough history');
    expect(cards[2].status).toBe('no_data');
    expect(cards[2].statusMessage).toBe('No trading data for this date');
  });

  it('GET /brief?date=YYYY-MM-DD returns historical brief, 400 for invalid dates, 404 for missing dates', async () => {
    await request(app).post('/watchlist').send({ symbol: 'ALPHAENG' });

    const histRes = await request(app).get('/brief?date=2026-11-21');
    expect(histRes.status).toBe(200);
    expect(histRes.body.date).toBe('2026-11-21');
    expect(histRes.body.cards[0].close).toBe(100);
    expect(histRes.body.cards[0].flags).toEqual([]);

    const badCalendarRes = await request(app).get('/brief?date=2026-02-30');
    expect(badCalendarRes.status).toBe(400);
    expect(badCalendarRes.body.error.code).toBe('INVALID_DATE');

    const badFormatRes = await request(app).get('/brief?date=11-21-2026');
    expect(badFormatRes.status).toBe(400);

    const dupDateRes = await request(app).get('/brief?date=2026-11-22&date=2026-11-21');
    expect(dupDateRes.status).toBe(400);
    expect(dupDateRes.body.error.code).toBe('INVALID_DATE');

    const missingDateRes = await request(app).get('/brief?date=2026-12-25');
    expect(missingDateRes.status).toBe(404);
    expect(missingDateRes.body.error.code).toBe('DATE_NOT_FOUND');
  });
});
