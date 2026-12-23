export type FlagLevel = 'critical' | 'caution' | 'info';

export type FlagCode =
  | 'LARGE_MOVE'
  | 'NOTABLE_MOVE'
  | 'VOLUME_SPIKE'
  | 'NEW_20D_HIGH'
  | 'NEW_20D_LOW';

export interface BriefFlag {
  code: FlagCode;
  label: string;
  level: FlagLevel;
}

export type StockBriefStatus = 'ok' | 'insufficient_history' | 'no_data';

export interface InstrumentInfo {
  symbol: string;
  name: string;
  sector: string;
}

export interface PriceRecord {
  date: string;
  close: string | number;
  volume: number;
}

export interface StockBriefCard {
  symbol: string;
  name: string;
  sector: string;
  date: string;
  status: StockBriefStatus;
  statusMessage: string | null;
  close: number | null;
  dayChangePct: number | null;
  volumeRatio: number | null;
  prev20High: number | null;
  prev20Low: number | null;
  flags: BriefFlag[];
  sentence: string;
}
