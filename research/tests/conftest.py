import numpy as np
import pandas as pd
import pytest

from research.market_data.lake_reader import CONTRACT, symbol_dir


def make_bars(index: pd.DatetimeIndex, seed: int = 0) -> pd.DataFrame:
    """A random walk that obeys high >= open, close >= low."""
    rng = np.random.default_rng(seed)
    close = 100 * np.exp(np.cumsum(rng.normal(0, 0.01, len(index))))
    open_ = np.r_[close[0], close[:-1]]

    return pd.DataFrame(
        {
            'open': open_,
            'high': np.maximum(open_, close) * 1.002,
            'low': np.minimum(open_, close) * 0.998,
            'close': close,
            'volume': rng.integers(1_000, 5_000, len(index)).astype(float),
        },
        index=index.rename('ts'),
    )


@pytest.fixture
def write_raw(tmp_path):
    """
    Write bars the way services/ does: one Parquet file per year, contract columns in
    contract order.
    """

    def write(bars: pd.DataFrame, source='alpaca-sip', symbol='AAPL', interval='1d'):
        folder = tmp_path / 'raw' / source / interval / symbol_dir(symbol)
        folder.mkdir(parents=True, exist_ok=True)

        rows = bars.reset_index().assign(
            source=source,
            symbol=symbol,
            interval=interval,
            ingested_at=pd.Timestamp('2024-06-01'),
        )

        rows['ts'] = (
            rows['ts'].dt.tz_convert('UTC').dt.tz_localize(None)
        )  # the contract stores naive UTC

        for year, part in rows.groupby(rows['ts'].dt.year):
            part[[c['name'] for c in CONTRACT['columns']]].to_parquet(
                folder / f'{year}.parquet', index=False
            )

        return tmp_path

    return write
