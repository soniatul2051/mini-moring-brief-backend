import datetime
from decimal import Decimal
from pathlib import Path

import pytest

from import_data import (
    FatalImportError,
    import_csv,
    parse_positive_decimal,
    parse_strict_date,
    parse_volume,
    validate_row,
)


def _valid_raw_row(**overrides: str) -> dict[str, str]:
    base = {
        "date": "2026-10-09",
        "symbol": " alphaeng ",
        "name": "Alpha Engineering Ltd",
        "sector": "Capital Goods",
        "open": "100.50",
        "high": "105.00",
        "low": "99.00",
        "close": "102.25",
        "volume": "150000",
    }
    base.update(overrides)
    return base


def test_validate_row_normalizes_symbol_and_parses_values() -> None:
    row = validate_row(_valid_raw_row(), line_number=2)
    assert row.symbol == "ALPHAENG"
    assert row.date == datetime.date(2026, 10, 9)
    assert row.open == Decimal("100.50")
    assert row.close == Decimal("102.25")
    assert row.volume == 150000


@pytest.mark.parametrize("bad_date", ["2026-13-01", "2026-02-30", "2026-1-5", "not-a-date", ""])
def test_parse_strict_date_rejects_invalid_dates(bad_date: str) -> None:
    with pytest.raises(ValueError):
        parse_strict_date(bad_date)


@pytest.mark.parametrize("bad_price", ["0", "-5", "NaN", "Infinity", "-Infinity", "abc", ""])
def test_parse_positive_decimal_rejects_invalid_prices(bad_price: str) -> None:
    with pytest.raises(ValueError):
        parse_positive_decimal(bad_price, "close")


@pytest.mark.parametrize("bad_vol", ["-1", "10.5", "abc", "", "9999999999999"])
def test_parse_volume_rejects_invalid_volumes(bad_vol: str) -> None:
    with pytest.raises(ValueError):
        parse_volume(bad_vol)


def test_validate_row_rejects_ohlc_violations() -> None:
    with pytest.raises(ValueError, match="OHLC violation"):
        validate_row(_valid_raw_row(low="110.00", high="105.00"), line_number=3)

    with pytest.raises(ValueError, match="OHLC violation"):
        validate_row(_valid_raw_row(open="106.00", high="105.00"), line_number=4)

    with pytest.raises(ValueError, match="OHLC violation"):
        validate_row(_valid_raw_row(close="98.00", low="99.00"), line_number=5)


def test_validate_row_rejects_empty_text_fields() -> None:
    with pytest.raises(ValueError, match="missing symbol"):
        validate_row(_valid_raw_row(symbol="   "), line_number=2)
    with pytest.raises(ValueError, match="missing name"):
        validate_row(_valid_raw_row(name=""), line_number=2)
    with pytest.raises(ValueError, match="missing sector"):
        validate_row(_valid_raw_row(sector=" "), line_number=2)


def test_import_csv_missing_file_raises_fatal_error(tmp_path: Path) -> None:
    missing = tmp_path / "does_not_exist.csv"
    with pytest.raises(FatalImportError, match="not found"):
        import_csv(missing, "postgresql://postgres:postgres@localhost:5432/postgres")


def test_import_csv_missing_columns_raises_fatal_error(tmp_path: Path) -> None:
    bad_csv = tmp_path / "bad.csv"
    bad_csv.write_text("date,symbol,close\n2026-10-01,ALPHAENG,100\n", encoding="utf-8")
    with pytest.raises(FatalImportError, match="missing required columns"):
        import_csv(bad_csv, "postgresql://postgres:postgres@localhost:5432/postgres")
