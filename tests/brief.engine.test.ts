import { describe, expect, it } from 'vitest';
import {
  buildSortedBriefCards,
  evaluateStockBrief,
  generateFactualSentence,
  sortBriefCards,
} from '../src/modules/brief/brief.engine.js';
import type {
  InstrumentInfo,
  PriceRecord,
  StockBriefCard,
} from '../src/modules/brief/brief.types.js';

const BASE_INSTRUMENT: InstrumentInfo = {
  symbol: 'ALPHAENG',
  name: 'Alpha Engineering Ltd',
  sector: 'Capital Goods',
};

function makeSequentialRecords(
  count: number,
  options?: {
    startDay?: number;
    close?: number;
    volume?: number;
    overrides?: Record<number, Partial<PriceRecord>>;
  }
): PriceRecord[] {
  const startDay = options?.startDay ?? 1;
  const defaultClose = options?.close ?? 100;
  const defaultVolume = options?.volume ?? 1000;
  const records: PriceRecord[] = [];

  for (let i = 0; i < count; i++) {
    const dayNum = startDay + i;
    const month = dayNum <= 30 ? '10' : '11';
    const day = dayNum <= 30 ? dayNum : dayNum - 30;
    const date = `2026-${month}-${String(day).padStart(2, '0')}`;
    const base: PriceRecord = {
      date,
      close: defaultClose,
      volume: defaultVolume,
    };
    const override = options?.overrides?.[i];
    records.push(override ? { ...base, ...override } : base);
  }
  return records;
}

describe('brief.engine', () => {
  it('1. calculates positive day change', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      overrides: { 20: { close: 101.5 } },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.close).toBe(101.5);
    expect(card.dayChangePct).toBe(1.5);
    expect(card.flags).toEqual([{ code: 'NEW_20D_HIGH', label: 'New 20-day high', level: 'info' }]);
  });

  it('2. calculates negative day change', () => {
    const records = makeSequentialRecords(21, {
      close: 200,
      overrides: { 20: { close: 197 } },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.close).toBe(197);
    expect(card.dayChangePct).toBe(-1.5);
    expect(card.flags).toEqual([{ code: 'NEW_20D_LOW', label: 'New 20-day low', level: 'info' }]);
  });

  it('3. calculates unchanged price', () => {
    const records = makeSequentialRecords(21, { close: 150 });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.close).toBe(150);
    expect(card.dayChangePct).toBe(0);
    expect(card.flags).toEqual([]);
  });

  it('4. calculates previous 20-day average volume', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      volume: 1000,
      overrides: {
        0: { volume: 2000 },
        1: { volume: 2000 },
        20: { volume: 1650 },
      },
    });
    // Previous 20 avg = (2*2000 + 18*1000) / 20 = 22000 / 20 = 1100
    // Ratio = 1650 / 1100 = 1.5
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.volumeRatio).toBe(1.5);
  });

  it('5 & 6. calculates previous 20-day highest and lowest close', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      overrides: {
        3: { close: 125.75 },
        12: { close: 84.25 },
        20: { close: 100 },
      },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.prev20High).toBe(125.75);
    expect(card.prev20Low).toBe(84.25);
  });

  it('7. triggers Large move at exactly +5%', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      overrides: { 20: { close: 105 } },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.flags.some((f) => f.code === 'LARGE_MOVE' && f.level === 'critical')).toBe(true);
    expect(card.flags.some((f) => f.code === 'NOTABLE_MOVE')).toBe(false);
  });

  it('8. triggers Large move at exactly -5%', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      overrides: { 20: { close: 95 } },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.flags.some((f) => f.code === 'LARGE_MOVE' && f.level === 'critical')).toBe(true);
    expect(card.flags.some((f) => f.code === 'NOTABLE_MOVE')).toBe(false);
  });

  it('9. triggers Notable move at exactly +2%', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      overrides: { 20: { close: 102 } },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.flags.some((f) => f.code === 'NOTABLE_MOVE' && f.level === 'caution')).toBe(true);
    expect(card.flags.some((f) => f.code === 'LARGE_MOVE')).toBe(false);
  });

  it('10. triggers Notable move at exactly -2%', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      overrides: { 20: { close: 98 } },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.flags.some((f) => f.code === 'NOTABLE_MOVE' && f.level === 'caution')).toBe(true);
    expect(card.flags.some((f) => f.code === 'LARGE_MOVE')).toBe(false);
  });

  it('11. evaluates thresholds before rounding (values immediately below thresholds)', () => {
    // +4.996% -> rounds to 5.00 for display, but exact is < 5, so must be Notable move, NOT Large move
    const belowFive = makeSequentialRecords(21, {
      close: 1000,
      overrides: { 20: { close: 1049.96 } },
    });
    const cardBelowFive = evaluateStockBrief(BASE_INSTRUMENT, belowFive[20]!.date, belowFive);
    expect(cardBelowFive.flags.some((f) => f.code === 'NOTABLE_MOVE')).toBe(true);
    expect(cardBelowFive.flags.some((f) => f.code === 'LARGE_MOVE')).toBe(false);

    // +1.996% -> rounds to 2.00 for display, but exact is < 2, so must NOT trigger Notable move
    const belowTwo = makeSequentialRecords(21, {
      close: 1000,
      overrides: { 20: { close: 1019.96 } },
    });
    const cardBelowTwo = evaluateStockBrief(BASE_INSTRUMENT, belowTwo[20]!.date, belowTwo);
    expect(cardBelowTwo.flags.some((f) => f.code === 'NOTABLE_MOVE')).toBe(false);
  });

  it('12. triggers Volume spike at exactly 2.0', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      volume: 1000,
      overrides: { 20: { volume: 2000 } },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.volumeRatio).toBe(2);
    expect(card.flags).toEqual([{ code: 'VOLUME_SPIKE', label: 'Volume spike', level: 'caution' }]);
  });

  it('13. does not trigger Volume spike below 2.0', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      volume: 1000,
      overrides: { 20: { volume: 1999 } },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.flags.some((f) => f.code === 'VOLUME_SPIKE')).toBe(false);
  });

  it('14 & 15. triggers New 20-day high and New 20-day low', () => {
    const highRecords = makeSequentialRecords(21, {
      close: 100,
      overrides: { 19: { close: 100 }, 20: { close: 100.5 } },
    });
    const highCard = evaluateStockBrief(BASE_INSTRUMENT, highRecords[20]!.date, highRecords);
    expect(highCard.flags).toEqual([{ code: 'NEW_20D_HIGH', label: 'New 20-day high', level: 'info' }]);

    const lowRecords = makeSequentialRecords(21, {
      close: 100,
      overrides: { 19: { close: 100 }, 20: { close: 99.5 } },
    });
    const lowCard = evaluateStockBrief(BASE_INSTRUMENT, lowRecords[20]!.date, lowRecords);
    expect(lowCard.flags).toEqual([{ code: 'NEW_20D_LOW', label: 'New 20-day low', level: 'info' }]);
  });

  it('16 & 17. equal historical high or low does not trigger breakout flags', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      overrides: {
        5: { close: 120 },
        10: { close: 80 },
        19: { close: 120 },
        20: { close: 120 },
      },
    });
    const equalHighCard = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(equalHighCard.flags.some((f) => f.code === 'NEW_20D_HIGH')).toBe(false);

    const lowRecords = makeSequentialRecords(21, {
      close: 100,
      overrides: {
        5: { close: 120 },
        10: { close: 80 },
        19: { close: 80 },
        20: { close: 80 },
      },
    });
    const equalLowCard = evaluateStockBrief(BASE_INSTRUMENT, lowRecords[20]!.date, lowRecords);
    expect(equalLowCard.flags.some((f) => f.code === 'NEW_20D_LOW')).toBe(false);
  });

  it('18. handles insufficient history (< 21 records)', () => {
    const records = makeSequentialRecords(15, {
      close: 100,
      overrides: { 14: { close: 110, volume: 5000 } },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[14]!.date, records);
    expect(card.status).toBe('insufficient_history');
    expect(card.statusMessage).toBe('Not enough history');
    expect(card.close).toBe(110);
    expect(card.dayChangePct).toBe(10);
    expect(card.volumeRatio).toBeNull();
    expect(card.prev20High).toBeNull();
    expect(card.prev20Low).toBeNull();
    expect(card.flags).toEqual([]);
  });

  it('19. handles exactly 21 trading records', () => {
    const records = makeSequentialRecords(21, { close: 100 });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.status).toBe('ok');
    expect(card.prev20High).toBe(100);
    expect(card.prev20Low).toBe(100);
    expect(card.volumeRatio).toBe(1);
  });

  it('20. uses only the previous 20 records when more than 21 records exist', () => {
    const records = makeSequentialRecords(25, {
      close: 100,
      volume: 1000,
      overrides: {
        0: { close: 500, volume: 999999 }, // index 0-3 are outside the 20-day window before index 24
        3: { close: 50, volume: 999999 },
        24: { close: 101, volume: 1000 },
      },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[24]!.date, records);
    expect(card.prev20High).toBe(100);
    expect(card.prev20Low).toBe(100);
    expect(card.volumeRatio).toBe(1);
  });

  it('21. handles missing trading dates (gaps) using trading records count, not calendar days', () => {
    // 21 records spread over 42 calendar days (every 2 days)
    const records: PriceRecord[] = [];
    const baseDate = new Date('2026-09-01T00:00:00Z');
    for (let i = 0; i < 21; i++) {
      const d = new Date(baseDate.getTime() + i * 2 * 86400000);
      records.push({
        date: d.toISOString().slice(0, 10),
        close: 100,
        volume: 1000,
      });
    }
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.status).toBe('ok');
    expect(card.prev20High).toBe(100);
  });

  it('22. excludes future records from calculations', () => {
    const records = makeSequentialRecords(25, {
      close: 100,
      volume: 1000,
      overrides: {
        22: { close: 999, volume: 999999 },
      },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.prev20High).toBe(100);
    expect(card.volumeRatio).toBe(1);
  });

  it('23. supports multiple simultaneous flags in consistent order', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      volume: 1000,
      overrides: {
        20: { close: 106, volume: 2500 },
      },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.flags).toEqual([
      { code: 'LARGE_MOVE', label: 'Large move', level: 'critical' },
      { code: 'VOLUME_SPIKE', label: 'Volume spike', level: 'caution' },
      { code: 'NEW_20D_HIGH', label: 'New 20-day high', level: 'info' },
    ]);
  });

  it('24. handles zero average volume without Infinity or NaN and evaluates other flags', () => {
    const records = makeSequentialRecords(21, {
      close: 100,
      volume: 0,
      overrides: {
        20: { close: 106, volume: 500 },
      },
    });
    const card = evaluateStockBrief(BASE_INSTRUMENT, records[20]!.date, records);
    expect(card.volumeRatio).toBeNull();
    expect(card.flags).toEqual([
      { code: 'LARGE_MOVE', label: 'Large move', level: 'critical' },
      { code: 'NEW_20D_HIGH', label: 'New 20-day high', level: 'info' },
    ]);
  });

  it('25, 26 & 27. sorts by severity, absolute change descending, and symbol alphabetically without mutating input', () => {
    const base: Omit<StockBriefCard, 'symbol' | 'flags' | 'dayChangePct'> = {
      name: 'Test',
      sector: 'Test',
      date: '2026-12-17',
      status: 'ok',
      statusMessage: null,
      close: 100,
      volumeRatio: 1,
      prev20High: 100,
      prev20Low: 100,
      sentence: '',
    };

    const cards: StockBriefCard[] = [
      { ...base, symbol: 'ZETA', flags: [], dayChangePct: 1.0 },
      { ...base, symbol: 'DELTA', flags: [], dayChangePct: null },
      { ...base, symbol: 'ALPHA', flags: [{ code: 'NOTABLE_MOVE', label: 'Notable move', level: 'caution' }], dayChangePct: -3.0 },
      { ...base, symbol: 'BETA', flags: [{ code: 'LARGE_MOVE', label: 'Large move', level: 'critical' }], dayChangePct: 5.5 },
      { ...base, symbol: 'GAMMA', flags: [{ code: 'NEW_20D_HIGH', label: 'New 20-day high', level: 'info' }], dayChangePct: 1.5 },
      { ...base, symbol: 'EPSILON', flags: [{ code: 'NOTABLE_MOVE', label: 'Notable move', level: 'caution' }], dayChangePct: 3.0 },
    ];

    const originalOrder = cards.map((c) => c.symbol);
    const sorted = sortBriefCards(cards);

    expect(cards.map((c) => c.symbol)).toEqual(originalOrder);
    expect(sorted.map((c) => c.symbol)).toEqual([
      'BETA',    // critical
      'ALPHA',   // caution, |-3.0| = 3.0 (tie-broken alphabetically before EPSILON)
      'EPSILON', // caution, |3.0| = 3.0
      'GAMMA',   // info
      'ZETA',    // none, dayChangePct = 1.0
      'DELTA',   // none, dayChangePct = null (sorts after known dayChangePct)
    ]);
  });

  it('27b. sorts by unrounded absolute day change when rounded percentages tie', () => {
    const recordsA = makeSequentialRecords(21, {
      close: 1000,
      overrides: { 20: { close: 1012.31 } }, // +1.231% -> rounds to 1.23%
    });
    const recordsB = makeSequentialRecords(21, {
      close: 1000,
      overrides: { 20: { close: 1012.34 } }, // +1.234% -> rounds to 1.23%
    });

    const sorted = buildSortedBriefCards(
      [
        { instrument: { symbol: 'AAA', name: 'A Ltd', sector: 'IT' }, records: recordsA },
        { instrument: { symbol: 'ZZZ', name: 'Z Ltd', sector: 'IT' }, records: recordsB },
      ],
      recordsA[20]!.date
    );

    expect(sorted[0]!.dayChangePct).toBe(1.23);
    expect(sorted[1]!.dayChangePct).toBe(1.23);
    expect(sorted.map((c) => c.symbol)).toEqual(['ZZZ', 'AAA']);
  });

  it('29b. distinguishes exact unchanged from sub-0.01% price moves in sentences', () => {
    const tinyUp = makeSequentialRecords(21, {
      close: 100000,
      overrides: { 20: { close: 100001 } }, // +0.001% -> rounds to 0.00%
    });
    const tinyDown = makeSequentialRecords(21, {
      close: 100000,
      overrides: { 20: { close: 99999 } }, // -0.001% -> rounds to 0.00%
    });

    expect(evaluateStockBrief(BASE_INSTRUMENT, tinyUp[20]!.date, tinyUp).sentence).toContain(
      'up less than 0.01%'
    );
    expect(evaluateStockBrief(BASE_INSTRUMENT, tinyDown[20]!.date, tinyDown).sentence).toContain(
      'down less than 0.01%'
    );
  });

  it('28. handles missing trading data on selected date', () => {
    const records = makeSequentialRecords(20, { close: 100 });
    const card = evaluateStockBrief(BASE_INSTRUMENT, '2026-12-04', records);
    expect(card.status).toBe('no_data');
    expect(card.statusMessage).toBe('No trading data for this date');
    expect(card.close).toBeNull();
    expect(card.dayChangePct).toBeNull();
    expect(card.volumeRatio).toBeNull();
    expect(card.prev20High).toBeNull();
    expect(card.prev20Low).toBeNull();
    expect(card.flags).toEqual([]);
  });

  it('29. generates deterministic factual sentences for all cases', () => {
    expect(
      generateFactualSentence({
        symbol: 'ALPHAENG',
        date: '2026-12-17',
        status: 'ok',
        close: 1412.71,
        dayChangePct: 3.2,
        volumeRatio: 2.6,
      })
    ).toBe('ALPHAENG closed at ₹1,412.71, up 3.20%, on 2.6 times its 20-day average volume.');

    expect(
      generateFactualSentence({
        symbol: 'CORALBANK',
        date: '2026-12-17',
        status: 'ok',
        close: 735.26,
        dayChangePct: -2.15,
        volumeRatio: 1.1,
      })
    ).toBe('CORALBANK closed at ₹735.26, down 2.15%, on 1.1 times its 20-day average volume.');

    expect(
      generateFactualSentence({
        symbol: 'FALCONIT',
        date: '2026-12-17',
        status: 'ok',
        close: 1500,
        dayChangePct: 0,
        volumeRatio: null,
      })
    ).toBe('FALCONIT closed at ₹1,500.00, unchanged.');

    expect(
      generateFactualSentence({
        symbol: 'HORIZONAUTO',
        date: '2026-12-17',
        status: 'insufficient_history',
        close: 510,
        dayChangePct: null,
        volumeRatio: null,
      })
    ).toBe('HORIZONAUTO closed at ₹510.00; 20-day history is not yet available.');

    expect(
      generateFactualSentence({
        symbol: 'GANGAPHARMA',
        date: '2026-12-04',
        status: 'no_data',
        close: null,
        dayChangePct: null,
        volumeRatio: null,
      })
    ).toBe('GANGAPHARMA had no trading data for 2026-12-04.');
  });
});
