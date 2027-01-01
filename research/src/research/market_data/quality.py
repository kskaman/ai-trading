"""
Data quality checks for bars that are possible but suspicious.

services/ already refused impossible bars (negative prices, high below low).
Here we flag bars that could be real but deserve a look. We never delete or
fill them in: a flag is a question for a human, and every later step can
decide what to do with flagged rows.

  is_outlier  the move is far bigger than this symbol's recent moves
  is_stale    nothing traded, so the price is just the last one repeated

missing_bars() finds bars that should exist but don't. "Should exist" needs
a trading calendar: a Saturday with no stock bar is normal, a Tuesday isn't.
"""

from dataclasses import dataclass, field
from functools import lru_cache

import exchange_calendars as xcals
import numpy as np
import pandas as pd

INTERVAL_MINUTES = {'1m': 1, '5m': 5, '15m': 15, '1h': 60, '1d': 1440}
NEW_YORK = 'America/New_York'


def flag_bars(bars: pd.DataFrame, window: int = 50, z_limit: float = 8.0) -> pd.DataFrame:
    """
    Add is_outlier and is_stale columns.

    A bar is an outlier when its log return is more than z_limit "robust
    standard deviations" from the median of the previous `window` returns.

    Two choices keep one bad price from hiding others:
    - The window stops at the bar before, so a huge move can't inflate the
      very spread it is compared with.
    - Median and MAD (median absolute deviation) replace mean and standard
      deviation. One extreme value drags a mean and a standard deviation for
      the next `window` bars; a median barely moves. 1.4826 * MAD equals the
      standard deviation for normally distributed data.
    """
    out = bars.copy()
    log_return = np.log(out['close']).diff()

    previous = log_return.shift(1).rolling(window, min_periods=20)
    center = previous.median()
    mad = previous.apply(lambda x: np.nanmedian(np.abs(x - np.nanmedian(x))), raw=True)

    z = (log_return - center) / (1.4826 * mad).replace(0, np.nan)

    out['is_outlier'] = z.abs() > z_limit
    out['is_stale'] = out['volume'] == 0

    return out


@lru_cache(maxsize=1)
def _nyse() -> xcals.ExchangeCalendar:
    return xcals.get_calendar('XNYS', start='2000-01-01')


def missing_bars(bars: pd.DataFrame, interval: str, market: str) -> pd.DatetimeIndex:
    """
    Times (UTC, bar open) where a bar should exist but doesn't.

    crypto:        markets never close, so every step on the grid should exist.
    equity, 1d:    one bar per NYSE trading day; weekends and holidays are expected gaps.
    equity, intra: one bar per step of regular hours (09:30-16:00 New York).
                   Bars outside those hours (pre-market, after-hours, overnight)
                   are extra, never missing: thin trading leaves holes there.
    """
    if bars.empty:
        return pd.DatetimeIndex([], tz='UTC')

    first, last = bars.index[0], bars.index[-1]
    step = pd.Timedelta(minutes=INTERVAL_MINUTES[interval])

    if market == 'crypto':
        expected = pd.date_range(first, last, freq=step)

        return expected.difference(bars.index)

    if interval == '1d':
        # Alpaca stamps a daily bar at midnight New York time, so compare New York dates.
        have = pd.DatetimeIndex(bars.index.tz_convert(NEW_YORK).date)
        sessions = _nyse().sessions_in_range(have[0], have[-1])
        gone = sessions.difference(have)

        return pd.DatetimeIndex(
            [pd.Timestamp(d).tz_localize(NEW_YORK).tz_convert('UTC') for d in gone],
            tz='UTC',
        )

    minutes = _nyse().minutes_in_range(first, last + step)
    expected = pd.DatetimeIndex(minutes.floor(step).unique())
    expected = expected[(expected >= first) & (expected <= last)]

    return expected.difference(bars.index)


@dataclass
class QualityReport:
    bars: int
    first: pd.Timestamp
    last: pd.Timestamp
    missing: pd.DatetimeIndex
    outliers: pd.DataFrame = field(repr=False)
    stale: int = 0

    def summary(self) -> str:
        return (
            f'{self.bars} bars {self.first:%Y-%m-%d} to {self.last:%Y-%m-%d} | '
            f'{len(self.missing)} missing, {len(self.outliers)} outliers, {self.stale} stale'
        )


def check(
    bars: pd.DataFrame, interval: str, market: str
) -> tuple[pd.DataFrame, QualityReport]:
    """Flag the bars and summarise what was found."""
    flagged = flag_bars(bars)

    outliers = flagged.loc[flagged['is_outlier'], ['close']].assign(
        move=np.log(flagged['close'])
        .diff()[flagged['is_outlier']]
        .map(lambda r: f'{np.expm1(r):+.1%}')
    )

    report = QualityReport(
        bars=len(bars),
        first=bars.index[0],
        last=bars.index[-1],
        missing=missing_bars(bars, interval, market),
        outliers=outliers,
        stale=int(flagged['is_stale'].sum()),
    )

    return flagged, report
