#!/usr/bin/env python3
"""CSV market data importer for Mini Morning Brief."""

from __future__ import annotations

import argparse
import csv
import datetime
import logging
import os
import re
import sys
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path

import psycopg

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("import_data")

REQUIRED_COLUMNS = (
    "date",
    "symbol",
    "name",
    "sector",
    "open",
    "high",
    "low",
    "close",
    "volume",
)
DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")
INT32_MAX = 2_147_483_647


class FatalImportError(Exception):
    """Raised for infrastructure, file, or schema-level failures."""


@dataclass(frozen=True)
class ValidMarketRow:
    line_number: int
    date: datetime.date
    symbol: str
    name: str
    sector: str
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: int


@dataclass
class ImportSummary:
    total_rows_read: int = 0
    valid_rows: int = 0
    inserted_price_records: int = 0
    duplicate_records_skipped: int = 0
    invalid_records_skipped: int = 0
    conflicting_records_skipped: int = 0
    total_instruments: int = 0


def parse_strict_date(raw_value: str) -> datetime.date:
    value = raw_value.strip()
    if not DATE_PATTERN.match(value):
        raise ValueError(f"date '{value}' does not match YYYY-MM-DD")
    return datetime.date.fromisoformat(value)


def parse_positive_decimal(raw_value: str, field_name: str) -> Decimal:
    value = raw_value.strip()
    if not value:
        raise ValueError(f"missing {field_name}")
    try:
        dec = Decimal(value)
    except InvalidOperation as exc:
        raise ValueError(f"invalid decimal for {field_name}: '{value}'") from exc

    if not dec.is_finite():
        raise ValueError(f"non-finite {field_name}: '{value}'")
    if dec <= 0:
        raise ValueError(f"{field_name} must be > 0, got {dec}")
    return dec.quantize(Decimal("0.0001")) if dec.as_tuple().exponent < -4 else dec


def parse_volume(raw_value: str) -> int:
    value = raw_value.strip()
    if not value:
        raise ValueError("missing volume")
    if not re.fullmatch(r"-?\d+", value):
        raise ValueError(f"volume must be an integer, got '{value}'")
    vol = int(value)
    if vol < 0:
        raise ValueError(f"volume must be >= 0, got {vol}")
    if vol > INT32_MAX:
        raise ValueError(f"volume exceeds 32-bit integer limit: {vol}")
    return vol


def validate_row(raw_row: dict[str, str | None], line_number: int) -> ValidMarketRow:
    """Validate and normalize a single CSV row. Raises ValueError on invalid data."""
    date_val = parse_strict_date(raw_row.get("date") or "")
    symbol = (raw_row.get("symbol") or "").strip().upper()
    name = (raw_row.get("name") or "").strip()
    sector = (raw_row.get("sector") or "").strip()

    if not symbol:
        raise ValueError("missing symbol")
    if not name:
        raise ValueError("missing name")
    if not sector:
        raise ValueError("missing sector")

    open_p = parse_positive_decimal(raw_row.get("open") or "", "open")
    high_p = parse_positive_decimal(raw_row.get("high") or "", "high")
    low_p = parse_positive_decimal(raw_row.get("low") or "", "low")
    close_p = parse_positive_decimal(raw_row.get("close") or "", "close")
    volume = parse_volume(raw_row.get("volume") or "")

    if low_p > high_p:
        raise ValueError(f"OHLC violation: low ({low_p}) > high ({high_p})")
    if open_p < low_p or open_p > high_p:
        raise ValueError(f"OHLC violation: open ({open_p}) outside [{low_p}, {high_p}]")
    if close_p < low_p or close_p > high_p:
        raise ValueError(f"OHLC violation: close ({close_p}) outside [{low_p}, {high_p}]")

    return ValidMarketRow(
        line_number=line_number,
        date=date_val,
        symbol=symbol,
        name=name,
        sector=sector,
        open=open_p,
        high=high_p,
        low=low_p,
        close=close_p,
        volume=volume,
    )


def prices_match(existing: tuple[Decimal, Decimal, Decimal, Decimal, int], row: ValidMarketRow) -> bool:
    ex_open, ex_high, ex_low, ex_close, ex_vol = existing
    return (
        Decimal(ex_open) == row.open
        and Decimal(ex_high) == row.high
        and Decimal(ex_low) == row.low
        and Decimal(ex_close) == row.close
        and int(ex_vol) == row.volume
    )


def import_csv(csv_path: Path, database_url: str) -> ImportSummary:
    if not csv_path.is_file():
        raise FatalImportError(f"CSV file not found: {csv_path}")

    summary = ImportSummary()
    valid_rows: list[ValidMarketRow] = []

    try:
        with csv_path.open("r", encoding="utf-8", newline="") as handle:
            reader = csv.DictReader(handle)
            if reader.fieldnames is None:
                raise FatalImportError("CSV file is empty or missing header row")

            normalized_headers = [h.strip() for h in reader.fieldnames]
            missing_cols = [c for c in REQUIRED_COLUMNS if c not in normalized_headers]
            if missing_cols:
                raise FatalImportError(f"CSV missing required columns: {', '.join(missing_cols)}")

            for line_number, raw_row in enumerate(reader, start=2):
                summary.total_rows_read += 1
                try:
                    valid_rows.append(validate_row(raw_row, line_number))
                    summary.valid_rows += 1
                except ValueError as exc:
                    summary.invalid_records_skipped += 1
                    logger.warning("Line %d skipped (invalid data): %s", line_number, exc)
    except OSError as exc:
        raise FatalImportError(f"Failed to read CSV file: {exc}") from exc

    try:
        with psycopg.connect(database_url) as conn:
            with conn.cursor() as cur:
                # Track instruments already in DB so metadata conflicts are logged deterministically.
                cur.execute("SELECT symbol, name, sector FROM instruments")
                known_instruments: dict[str, tuple[str, str]] = {
                    sym: (nm, sec) for sym, nm, sec in cur.fetchall()
                }

                # Track prices already in DB for idempotency and conflict detection.
                cur.execute("SELECT symbol, date, open, high, low, close, volume FROM daily_prices")
                existing_prices: dict[tuple[str, datetime.date], tuple[Decimal, Decimal, Decimal, Decimal, int]] = {
                    (sym, dt): (op, hi, lo, cl, vol)
                    for sym, dt, op, hi, lo, cl, vol in cur.fetchall()
                }

                for row in valid_rows:
                    if row.symbol not in known_instruments:
                        cur.execute(
                            """
                            INSERT INTO instruments (symbol, name, sector)
                            VALUES (%s, %s, %s)
                            ON CONFLICT (symbol) DO NOTHING
                            """,
                            (row.symbol, row.name, row.sector),
                        )
                        known_instruments[row.symbol] = (row.name, row.sector)
                    else:
                        existing_name, existing_sector = known_instruments[row.symbol]
                        if (existing_name, existing_sector) != (row.name, row.sector):
                            logger.warning(
                                "Line %d metadata mismatch for %s: got (%s, %s), keeping (%s, %s)",
                                row.line_number,
                                row.symbol,
                                row.name,
                                row.sector,
                                existing_name,
                                existing_sector,
                            )

                    key = (row.symbol, row.date)
                    if key in existing_prices:
                        if prices_match(existing_prices[key], row):
                            summary.duplicate_records_skipped += 1
                            logger.info(
                                "Line %d skipped (exact duplicate): %s %s",
                                row.line_number,
                                row.symbol,
                                row.date.isoformat(),
                            )
                        else:
                            summary.conflicting_records_skipped += 1
                            logger.warning(
                                "Line %d skipped (conflicting duplicate): %s %s differs from existing record",
                                row.line_number,
                                row.symbol,
                                row.date.isoformat(),
                            )
                        continue

                    cur.execute(
                        """
                        INSERT INTO daily_prices (symbol, date, open, high, low, close, volume)
                        VALUES (%s, %s, %s, %s, %s, %s, %s)
                        """,
                        (row.symbol, row.date, row.open, row.high, row.low, row.close, row.volume),
                    )
                    existing_prices[key] = (row.open, row.high, row.low, row.close, row.volume)
                    summary.inserted_price_records += 1

                cur.execute("SELECT COUNT(*) FROM instruments")
                row_count = cur.fetchone()
                summary.total_instruments = int(row_count[0]) if row_count else 0

            conn.commit()
    except psycopg.Error as exc:
        raise FatalImportError(f"Database error during import: {exc}") from exc

    return summary


def print_summary(summary: ImportSummary) -> None:
    print("\n=== Import Summary ===")
    print(f"Total rows read:             {summary.total_rows_read}")
    print(f"Valid rows:                  {summary.valid_rows}")
    print(f"Inserted price records:      {summary.inserted_price_records}")
    print(f"Duplicate records skipped:   {summary.duplicate_records_skipped}")
    print(f"Invalid records skipped:     {summary.invalid_records_skipped}")
    print(f"Conflicting records skipped: {summary.conflicting_records_skipped}")
    print(f"Total instruments available: {summary.total_instruments}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Import market data CSV into PostgreSQL.")
    parser.add_argument("csv_path", type=Path, help="Path to the market data CSV file.")
    args = parser.parse_args()

    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        logger.error("DATABASE_URL environment variable is not set")
        return 1

    try:
        summary = import_csv(args.csv_path, database_url)
    except FatalImportError as exc:
        logger.error("Fatal import failure: %s", exc)
        return 1

    print_summary(summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
