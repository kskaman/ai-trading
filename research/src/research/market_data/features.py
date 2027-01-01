"""
Turn bars into features: numbers a strategy or model can learn from.

The one rule that matters most: the value in row t may use only bars up to
and including bar t. Row t is what you know when bar t closes, and that is
when you decide. Break the rule and a backtest "knows" the future, looks
brilliant, and loses money live. This mistake is called look-ahead bias.
tests/test_features.py checks the rule directly: it changes future bars and
asserts that no past feature moves.

The answer we want to predict (the next bar's return) is the one deliberate
exception, so it lives in its own function and its columns start with
"target_". Never feed a target_ column to a model as an input.
"""

import numpy as np
import pandas as pd

from research.market_data.quality import INTERVAL_MINUTES, NEW_YORK


def periods_per_year(bars: pd.DataFrame, interval: str, market: str) -> float:
    """
    How many bars make a year, for turning per-bar volatility into yearly volatility.

    Daily: 252 trading days for stocks, 365 for crypto. Intraday crypto: the
    clock never stops. Intraday stocks: counted from the data, because Alpaca's
    SIP bars include pre-market, after-hours and overnight trading, so a "day"
    holds far more than the 6.5 hours of regular trading.
    """
    if interval == '1d':
        return 252.0 if market == 'equity' else 365.0
    if market == 'crypto':
        return 365 * 24 * 60 / INTERVAL_MINUTES[interval]

    bars_per_day = bars.groupby(bars.index.tz_convert(NEW_YORK).date).size().median()

    return float(bars_per_day * 252)


def rsi(close: pd.Series, period: int = 14) -> pd.Series:
    """
    Relative Strength Index, 0-100: the share of recent movement that was upward (Wilder's
    smoothing).
    """
    change = close.diff()

    gain = (
        change.clip(lower=0)
        .ewm(alpha=1 / period, min_periods=period, adjust=False)
        .mean()
    )

    loss = (
        (-change.clip(upper=0))
        .ewm(alpha=1 / period, min_periods=period, adjust=False)
        .mean()
    )

    return 100 * gain / (gain + loss)


def build_features(bars: pd.DataFrame, periods: float) -> pd.DataFrame:
    """
    Price, trend, volatility and volume features, one row per bar. Early rows are NaN
    until a window fills.
    """
    close, high, low, volume = bars['close'], bars['high'], bars['low'], bars['volume']
    log_return = np.log(close).diff()
    f = pd.DataFrame(index=bars.index)

    # Returns: how much the price moved over the last 1, 5 and 20 bars.
    for n in (1, 5, 20):
        f[f'return_{n}'] = close.pct_change(n)

    # Volatility: how jumpy the price has been, scaled to a year so different intervals compare.
    f['volatility_20'] = log_return.rolling(20).std() * np.sqrt(periods)

    # Trend: distance above or below the 50-bar average, and RSI.
    f['price_vs_sma_50'] = close / close.rolling(50).mean() - 1
    f['rsi_14'] = rsi(close, 14)

    # Volume: today's activity compared with usual activity.
    f['volume_ratio_20'] = volume / volume.rolling(20).mean()

    # Shape of the bar: how wide it was, and whether it closed near its high (1) or its low (0).
    f['range_pct'] = (high - low) / close
    f['close_position'] = ((close - low) / (high - low)).where(high > low)

    return f


def build_targets(bars: pd.DataFrame, horizons: tuple[int, ...] = (1, 5)) -> pd.DataFrame:
    """
    What happens next: the return over the following n bars. Uses the future on purpose;
    never an input.
    """
    close = bars['close']

    return pd.DataFrame(
        {f'target_return_next_{n}': close.shift(-n) / close - 1 for n in horizons},
        index=bars.index,
    )
