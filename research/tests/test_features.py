import numpy as np
import pandas as pd
import pytest

from research.market_data.features import (
    build_features,
    build_targets,
    periods_per_year,
    rsi,
)
from tests.conftest import make_bars

BARS = make_bars(pd.date_range('2024-01-01', periods=300, freq='D', tz='UTC'), seed=7)


def test_features_never_look_ahead():
    """Change every bar after day 200. No feature on day 200 or earlier may change."""
    cut = 200
    future_changed = BARS.copy()
    future_changed.iloc[cut + 1 :] *= 3.0

    before = build_features(BARS, 365).iloc[: cut + 1]
    after = build_features(future_changed, 365).iloc[: cut + 1]

    pd.testing.assert_frame_equal(before, after)


def test_targets_do_look_ahead_and_are_named_so():
    targets = build_targets(BARS)
    assert all(c.startswith('target_') for c in targets.columns)

    assert targets['target_return_next_1'].iloc[0] == pytest.approx(
        BARS['close'].iloc[1] / BARS['close'].iloc[0] - 1
    )

    assert np.isnan(
        targets['target_return_next_1'].iloc[-1]
    )  # nobody knows the bar after the last one


def test_rsi_is_100_when_price_only_rises():
    rising = pd.Series(np.arange(1.0, 40.0))
    assert rsi(rising).iloc[-1] == pytest.approx(100)


def test_close_position_is_blank_for_a_flat_bar():
    flat = BARS.copy()
    flat.iloc[5, :4] = 50.0
    assert np.isnan(build_features(flat, 365)['close_position'].iloc[5])


def test_periods_per_year():
    assert periods_per_year(BARS, '1d', 'equity') == 252
    assert periods_per_year(BARS, '1d', 'crypto') == 365
    assert periods_per_year(BARS, '1h', 'crypto') == 365 * 24

    # Stocks intraday: measured from the data. Here, 16 hourly bars a day (04:00 to 20:00).
    hours = pd.date_range(
        '2024-01-03 04:00', '2024-01-03 19:00', freq='h', tz='America/New_York'
    ).tz_convert('UTC')

    assert periods_per_year(make_bars(hours), '1h', 'equity') == 16 * 252
