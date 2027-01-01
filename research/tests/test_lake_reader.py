import pandas as pd
import pytest

from research.market_data.lake_reader import (
    RAW_COLUMNS,
    market_of,
    read_bars,
    stored_symbols,
    symbol_dir,
)
from tests.conftest import make_bars


def test_contract_lists_the_columns_both_sides_use():
    assert RAW_COLUMNS == [
        'source',
        'symbol',
        'interval',
        'ts',
        'open',
        'high',
        'low',
        'close',
        'volume',
        'ingested_at',
    ]


def test_symbol_dir_matches_the_typescript_rule():
    # Same expectation as services/test/market-data/lake-writer.test.ts
    assert symbol_dir('BTC/USD') == 'BTC-USD'
    assert symbol_dir('BRK.B') == 'BRK.B'


def test_reads_every_year_file_in_order_with_utc_times(write_raw):
    days = pd.bdate_range('2023-12-20', '2024-01-10', tz='America/New_York').tz_convert(
        'UTC'
    )

    lake = write_raw(make_bars(days))

    bars = read_bars('alpaca-sip', 'AAPL', '1d', lake)

    assert list(bars.columns) == ['open', 'high', 'low', 'close', 'volume']
    assert bars.index.is_monotonic_increasing
    assert str(bars.index.tz) == 'UTC'
    assert bars.index[0] == days[0]
    assert len(bars) == len(days)
    assert bars.attrs == {'source': 'alpaca-sip', 'symbol': 'AAPL', 'interval': '1d'}


def test_missing_data_says_how_to_fetch_it(tmp_path):
    with pytest.raises(FileNotFoundError, match='npm run fetch-bars'):
        read_bars('alpaca-sip', 'NOPE', '1d', tmp_path)


def test_lists_stored_symbols_by_their_real_name(write_raw):
    hours = pd.date_range('2024-01-01', periods=3, freq='h', tz='UTC')
    write_raw(make_bars(hours), source='kraken', symbol='BTC/USD', interval='1h')
    lake = write_raw(make_bars(hours), source='kraken', symbol='ETH/USD', interval='1h')
    assert stored_symbols('kraken', '1h', lake) == ['BTC/USD', 'ETH/USD']


def test_market_of():
    assert market_of('alpaca-sip') == 'equity'
    assert market_of('kraken') == 'crypto'
