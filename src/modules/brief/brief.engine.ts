import { Decimal } from 'decimal.js';
import type {
  BriefFlag,
  FlagLevel,
  InstrumentInfo,
  PriceRecord,
  StockBriefCard,
} from './brief.types.js';

const LOOKBACK_DAYS = 20;

const SEVERITY_RANK: Record<FlagLevel | 'none', number> = {
  critical: 3,
  caution: 2,
  info: 1,
  none: 0,
};

const inrFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatInr(value: number): string {
  return `₹${inrFormatter.format(value)}`;
}

function roundForOutput(value: Decimal, decimals: number): number {
  return Number(value.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP).toFixed(decimals));
}

export function generateFactualSentence(params: {
  symbol: string;
  date: string;
  status: StockBriefCard['status'];
  close: Decimal | number | null;
  dayChangePct: Decimal | number | null;
  volumeRatio: Decimal | number | null;
}): string {
  const { symbol, date, status, close, dayChangePct, volumeRatio } = params;

  if (status === 'no_data' || close === null) {
    return `${symbol} had no trading data for ${date}.`;
  }

  const closeRounded =
    close instanceof Decimal ? roundForOutput(close, 2) : Number(close.toFixed(2));
  const parts: string[] = [`${symbol} closed at ${formatInr(closeRounded)}`];

  if (dayChangePct !== null) {
    const chgDec = dayChangePct instanceof Decimal ? dayChangePct : new Decimal(dayChangePct);
    const chgRounded = chgDec.abs().toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (chgDec.isZero()) {
      parts.push('unchanged');
    } else if (chgDec.gt(0)) {
      parts.push(chgRounded.isZero() ? 'up less than 0.01%' : `up ${chgRounded.toFixed(2)}%`);
    } else {
      parts.push(chgRounded.isZero() ? 'down less than 0.01%' : `down ${chgRounded.toFixed(2)}%`);
    }
  }

  if (volumeRatio !== null) {
    const volDec = volumeRatio instanceof Decimal ? volumeRatio : new Decimal(volumeRatio);
    parts.push(
      `on ${volDec.toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1)} times its 20-day average volume`
    );
  }

  const mainClause = parts.join(', ');
  if (status === 'insufficient_history') {
    return `${mainClause}; 20-day history is not yet available.`;
  }

  return `${mainClause}.`;
}

interface EvaluatedCard {
  card: StockBriefCard;
  absDayChange: Decimal | null;
}

function evaluateWithSortKey(
  instrument: InstrumentInfo,
  selectedDate: string,
  records: PriceRecord[]
): EvaluatedCard {
  const upToDate = records
    .filter((r) => r.date <= selectedDate)
    .sort((a, b) => a.date.localeCompare(b.date));

  const currentRecord = upToDate.find((r) => r.date === selectedDate);
  if (!currentRecord) {
    return {
      absDayChange: null,
      card: {
        symbol: instrument.symbol,
        name: instrument.name,
        sector: instrument.sector,
        date: selectedDate,
        status: 'no_data',
        statusMessage: 'No trading data for this date',
        close: null,
        dayChangePct: null,
        volumeRatio: null,
        prev20High: null,
        prev20Low: null,
        flags: [],
        sentence: generateFactualSentence({
          symbol: instrument.symbol,
          date: selectedDate,
          status: 'no_data',
          close: null,
          dayChangePct: null,
          volumeRatio: null,
        }),
      },
    };
  }

  const previousAll = upToDate.filter((r) => r.date < selectedDate);
  const currentCloseDec = new Decimal(currentRecord.close);
  const currentCloseOut = roundForOutput(currentCloseDec, 2);

  let dayChangeDec: Decimal | null = null;
  let dayChangeOut: number | null = null;
  const immediatePrevious = previousAll[previousAll.length - 1];
  if (immediatePrevious) {
    const prevCloseDec = new Decimal(immediatePrevious.close);
    if (!prevCloseDec.isZero()) {
      dayChangeDec = currentCloseDec.minus(prevCloseDec).div(prevCloseDec).times(100);
      dayChangeOut = roundForOutput(dayChangeDec, 2);
    }
  }

  const absDayChange = dayChangeDec !== null ? dayChangeDec.abs() : null;

  if (previousAll.length < LOOKBACK_DAYS) {
    return {
      absDayChange,
      card: {
        symbol: instrument.symbol,
        name: instrument.name,
        sector: instrument.sector,
        date: selectedDate,
        status: 'insufficient_history',
        statusMessage: 'Not enough history',
        close: currentCloseOut,
        dayChangePct: dayChangeOut,
        volumeRatio: null,
        prev20High: null,
        prev20Low: null,
        flags: [],
        sentence: generateFactualSentence({
          symbol: instrument.symbol,
          date: selectedDate,
          status: 'insufficient_history',
          close: currentCloseDec,
          dayChangePct: dayChangeDec,
          volumeRatio: null,
        }),
      },
    };
  }

  const prev20 = previousAll.slice(-LOOKBACK_DAYS);
  let volumeSum = new Decimal(0);
  let prev20HighDec = new Decimal(prev20[0]!.close);
  let prev20LowDec = new Decimal(prev20[0]!.close);

  for (const rec of prev20) {
    const c = new Decimal(rec.close);
    if (c.gt(prev20HighDec)) {
      prev20HighDec = c;
    }
    if (c.lt(prev20LowDec)) {
      prev20LowDec = c;
    }
    volumeSum = volumeSum.plus(rec.volume);
  }

  const avgVolumeDec = volumeSum.div(LOOKBACK_DAYS);
  let volumeRatioDec: Decimal | null = null;
  let volumeRatioOut: number | null = null;
  if (!avgVolumeDec.isZero()) {
    volumeRatioDec = new Decimal(currentRecord.volume).div(avgVolumeDec);
    volumeRatioOut = roundForOutput(volumeRatioDec, 2);
  }

  const flags: BriefFlag[] = [];
  if (absDayChange !== null) {
    if (absDayChange.gte(5)) {
      flags.push({ code: 'LARGE_MOVE', label: 'Large move', level: 'critical' });
    } else if (absDayChange.gte(2)) {
      flags.push({ code: 'NOTABLE_MOVE', label: 'Notable move', level: 'caution' });
    }
  }

  if (volumeRatioDec !== null && volumeRatioDec.gte(2)) {
    flags.push({ code: 'VOLUME_SPIKE', label: 'Volume spike', level: 'caution' });
  }

  if (currentCloseDec.gt(prev20HighDec)) {
    flags.push({ code: 'NEW_20D_HIGH', label: 'New 20-day high', level: 'info' });
  }

  if (currentCloseDec.lt(prev20LowDec)) {
    flags.push({ code: 'NEW_20D_LOW', label: 'New 20-day low', level: 'info' });
  }

  return {
    absDayChange,
    card: {
      symbol: instrument.symbol,
      name: instrument.name,
      sector: instrument.sector,
      date: selectedDate,
      status: 'ok',
      statusMessage: null,
      close: currentCloseOut,
      dayChangePct: dayChangeOut,
      volumeRatio: volumeRatioOut,
      prev20High: roundForOutput(prev20HighDec, 2),
      prev20Low: roundForOutput(prev20LowDec, 2),
      flags,
      sentence: generateFactualSentence({
        symbol: instrument.symbol,
        date: selectedDate,
        status: 'ok',
        close: currentCloseDec,
        dayChangePct: dayChangeDec,
        volumeRatio: volumeRatioDec,
      }),
    },
  };
}

export function evaluateStockBrief(
  instrument: InstrumentInfo,
  selectedDate: string,
  records: PriceRecord[]
): StockBriefCard {
  return evaluateWithSortKey(instrument, selectedDate, records).card;
}

function getHighestSeverityRank(flags: BriefFlag[]): number {
  let maxRank = SEVERITY_RANK.none;
  for (const flag of flags) {
    const rank = SEVERITY_RANK[flag.level];
    if (rank > maxRank) {
      maxRank = rank;
    }
  }
  return maxRank;
}

function compareEvaluatedCards(a: EvaluatedCard, b: EvaluatedCard): number {
  const rankDiff = getHighestSeverityRank(b.card.flags) - getHighestSeverityRank(a.card.flags);
  if (rankDiff !== 0) {
    return rankDiff;
  }

  if (a.absDayChange !== null && b.absDayChange !== null) {
    const cmp = b.absDayChange.comparedTo(a.absDayChange);
    if (cmp !== 0) {
      return cmp;
    }
  } else if (a.absDayChange !== null) {
    return -1;
  } else if (b.absDayChange !== null) {
    return 1;
  }

  return a.card.symbol.localeCompare(b.card.symbol);
}

export function sortBriefCards(cards: readonly StockBriefCard[]): StockBriefCard[] {
  return cards
    .map((card) => ({
      card,
      absDayChange: card.dayChangePct !== null ? new Decimal(card.dayChangePct).abs() : null,
    }))
    .sort(compareEvaluatedCards)
    .map((entry) => entry.card);
}

export function buildSortedBriefCards(
  entries: readonly { instrument: InstrumentInfo; records: PriceRecord[] }[],
  selectedDate: string
): StockBriefCard[] {
  return entries
    .map((entry) => evaluateWithSortKey(entry.instrument, selectedDate, entry.records))
    .sort(compareEvaluatedCards)
    .map((entry) => entry.card);
}
