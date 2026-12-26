"""Chapter 3 experiments. Run from the repository root with
uv run --project research python book/03-market-data/lab.py

All prices are invented. The experiments run in memory.
"""

from math import isclose

import pandas as pd

from research.market_data.features import build_features, build_targets, periods_per_year
from research.market_data.quality import check


def make_hours():
    """60 hourly crypto bars. The row number starts at zero."""
    times = pd.date_range("2024-01-01", periods=60, freq="h", tz="UTC", name="ts")
    cycle = [100.0, 101, 103, 100, 99, 101, 100, 97, 98, 100]
    close = pd.Series(cycle * 6, index=times)
    close.iloc[50:53] = [100, 110, 99]
    opening = close.shift(1, fill_value=100)
    ends = pd.concat([opening, close], axis=1)
    return pd.DataFrame({
        "open": opening, "high": ends.max(axis=1) + 1, "low": ends.min(axis=1) - 1,
        "close": close, "volume": 10.0,
    })


def build(bars):
    """Follow build_one up to the point where it would save a file."""
    flagged, report = check(bars, "1h", "crypto")
    periods = periods_per_year(bars, "1h", "crypto")
    features = build_features(bars, periods)
    table = pd.concat([flagged, features, build_targets(bars)], axis=1)
    return table, report


def inspect_window(bars):
    table, report = build(bars)
    print("1. Follow three closes")
    print(report.summary())
    print(table[["close", "return_1", "target_return_next_1"]].iloc[50:53].round(4))
    ready = build_features(bars, 8760).notna().all(axis=1)
    labelled = table["target_return_next_5"].notna()
    print(f"Complete inputs = {ready.sum()}, also have a five-bar answer = {(ready & labelled).sum()}")
    assert ready.sum() == 11 and (ready & labelled).sum() == 6


def lose_one_hour(bars):
    print("\n2. Remove the middle hour")
    start, missing, end = bars.index[50:53]
    broken = bars.drop(missing)
    table, report = build(broken)
    print("Missing", report.missing[0])
    naive = table["target_return_next_1"]
    print(f"Next observed return at {start} = {naive.loc[start]:+.2%}")

    # A strict one-hour answer needs the next row exactly one hour later.
    times = broken.index.to_series()
    on_time = times.shift(-1) - times == pd.Timedelta(hours=1)
    strict = naive.where(on_time)
    print("One-hour answer at that same point =", strict.loc[start])
    assert list(report.missing) == [missing]
    assert isclose(naive.loc[start], -0.01) and pd.isna(strict.loc[start])
    assert isclose(table.loc[end, "return_1"], -0.01)


def investigate_flags(bars):
    print("\n3. Change a price and remove volume")
    damaged = bars.copy()
    damaged.loc[bars.index[32], ["high", "close"]] = [151, 150]
    damaged.loc[bars.index[40], "volume"] = 0
    table, report = build(damaged)
    print(report.summary())
    print(table[["close", "volume", "is_outlier", "is_stale"]].iloc[[32, 33, 40]])
    assert table["is_outlier"].iloc[[32, 33]].all()
    assert table["is_stale"].iloc[40] and len(table) == len(bars)


def change_the_future(bars):
    print("\n4. Change the first unseen close")
    cut = bars.index[50]
    changed = bars.copy()
    changed.loc[bars.index[51], ["high", "close"]] = [121, 120]
    before, after = build_features(bars, 8760), build_features(changed, 8760)
    pd.testing.assert_frame_equal(before.loc[:cut], after.loc[:cut])
    print(f"All {len(before.columns)} features agree through {cut}")
    target = "target_return_next_1"
    old = build_targets(bars).loc[cut, target]
    new = build_targets(changed).loc[cut, target]
    print(f"The one-bar answer changes from {old:+.2%} to {new:+.2%}")
    assert isclose(old, 0.10) and isclose(new, 0.20)


if __name__ == "__main__":
    hours = make_hours()
    inspect_window(hours)
    lose_one_hour(hours)
    investigate_flags(hours)
    change_the_future(hours)
