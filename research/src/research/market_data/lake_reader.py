"""
Read bars that services/ wrote into data/lake/raw.

The file layout and columns are fixed in contracts/raw-bars.json. Both
languages test against that file, so a change on one side that the other
side doesn't know about fails a test instead of corrupting data.
"""

import json
import re
from pathlib import Path

import duckdb
import pandas as pd

from research.config import REPO_ROOT, lake_dir

CONTRACT = json.loads(
    (REPO_ROOT / 'contracts' / 'raw-bars.json').read_text(encoding='utf-8')
)
RAW_COLUMNS = [c['name'] for c in CONTRACT['columns']]
PRICE_COLUMNS = ['open', 'high', 'low', 'close', 'volume']


def symbol_dir(symbol: str) -> str:
    """
    Folder-safe symbol, same rule as services/src/market-data/lake-writer.ts: 'BTC/USD' ->
    'BTC-USD'.
    """
    return re.sub(r'[^A-Za-z0-9._-]', '-', symbol)


def market_of(source: str) -> str:
    """'equity' for US stocks (Alpaca), 'crypto' for everything fetched through ccxt."""
    return 'equity' if source.startswith('alpaca') else 'crypto'


def _sql_glob(folder: Path) -> str:
    return (folder / '*.parquet').as_posix()


def read_bars(
    source: str, symbol: str, interval: str, lake: Path | None = None
) -> pd.DataFrame:
    """
    One symbol's bars, oldest first, indexed by the bar's open time in UTC.

    Columns: open, high, low, close, volume. The source, symbol and interval
    are kept in df.attrs so later steps know what they are looking at.
    """
    folder = (lake or lake_dir()) / 'raw' / source / interval / symbol_dir(symbol)

    if not any(folder.glob('*.parquet')):
        raise FileNotFoundError(
            f'No bars stored for {symbol} {interval} from {source} (looked in {folder}). '
            f'Fetch them first: cd services && npm run fetch-bars -- '
            f'--symbols {symbol} --interval {interval} --start 2020-01-01'
        )

    with duckdb.connect() as con:
        df = con.execute(
            f'SELECT ts, {", ".join(PRICE_COLUMNS)} '
            'FROM read_parquet(?) WHERE symbol = ? ORDER BY ts',
            [_sql_glob(folder), symbol],
        ).df()

    # Parquet stores ts without a time zone; the contract says it is UTC, so say so explicitly.
    df['ts'] = pd.to_datetime(df['ts']).dt.tz_localize('UTC')
    df = df.set_index('ts')
    df.attrs.update(source=source, symbol=symbol, interval=interval)

    return df


def stored_symbols(source: str, interval: str, lake: Path | None = None) -> list[str]:
    """Every symbol we have bars for, from one source at one interval."""
    folder = (lake or lake_dir()) / 'raw' / source / interval

    if not any(folder.glob('*/*.parquet')):
        return []

    with duckdb.connect() as con:
        rows = con.execute(
            'SELECT DISTINCT symbol FROM read_parquet(?) ORDER BY symbol',
            [(folder / '*' / '*.parquet').as_posix()],
        ).fetchall()

    return [r[0] for r in rows]
