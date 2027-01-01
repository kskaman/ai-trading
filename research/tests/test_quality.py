import pandas as pd

from research.market_data.quality import check, flag_bars, missing_bars
from tests.conftest import make_bars


def nyse_days(start, end):
    """
    Alpaca-style daily stamps: midnight New York time, in UTC. Weekdays only, holidays
    included.
    """
    return pd.bdate_range(start, end, tz='America/New_York').tz_convert('UTC')


def spike(bars, i, factor):
    for col in ('close', 'high'):
        bars.iloc[i, bars.columns.get_loc(col)] *= factor


def test_flags_a_bad_print_but_not_ordinary_moves():
    bars = make_bars(pd.date_range('2024-01-01', periods=120, freq='h', tz='UTC'))
    spike(bars, 100, 1.5)  # a 50% spike in a series that moves about 1% a bar

    flagged = flag_bars(bars)

    # The jump up and the drop back are both abnormal returns; nothing else is.
    assert list(flagged.index[flagged['is_outlier']]) == list(bars.index[[100, 101]])


def test_one_bad_print_does_not_hide_the_next():
    # With mean and standard deviation, the first spike widens the yardstick for 50 bars
    # and the second slips through.
    bars = make_bars(pd.date_range('2024-01-01', periods=140, freq='h', tz='UTC'))
    spike(bars, 100, 1.5)
    spike(bars, 110, 1.3)
    assert flag_bars(bars)['is_outlier'].iloc[110]


def test_no_outlier_flags_until_there_is_enough_history():
    bars = make_bars(pd.date_range('2024-01-01', periods=15, freq='h', tz='UTC'))
    bars.iloc[10, bars.columns.get_loc('close')] *= 3
    assert not flag_bars(bars)['is_outlier'].any()


def test_zero_volume_is_stale():
    bars = make_bars(pd.date_range('2024-01-01', periods=5, freq='h', tz='UTC'))
    bars.iloc[2, bars.columns.get_loc('volume')] = 0
    assert flag_bars(bars)['is_stale'].tolist() == [False, False, True, False, False]


def test_crypto_expects_every_step():
    hours = pd.date_range('2024-01-01', periods=10, freq='h', tz='UTC')
    bars = make_bars(hours).drop(hours[[3, 4]])
    assert list(missing_bars(bars, '1h', 'crypto')) == list(hours[[3, 4]])


def test_stock_days_ignore_weekends_and_holidays():
    # Christmas 2023 (Mon 25 Dec) and New Year's Day 2024 (Mon 1 Jan) are NYSE holidays.
    days = nyse_days('2023-12-20', '2024-01-05')

    open_days = days[
        ~days.tz_convert('America/New_York').strftime('%m-%d').isin(['12-25', '01-01'])
    ]

    assert len(missing_bars(make_bars(open_days), '1d', 'equity')) == 0

    one_gone = make_bars(open_days.delete(3))  # drop Tue 26 Dec, a normal trading day
    missing = missing_bars(one_gone, '1d', 'equity')

    assert [t.tz_convert('America/New_York').strftime('%Y-%m-%d') for t in missing] == [
        '2023-12-26'
    ]


def test_intraday_stocks_count_only_regular_hours():
    # One full regular session in 15-minute bars: 09:30 to 15:45 New York, 26 bars, plus
    # one pre-market bar.
    session = pd.date_range(
        '2024-01-03 09:30', '2024-01-03 15:45', freq='15min', tz='America/New_York'
    )

    premarket = pd.DatetimeIndex(
        [pd.Timestamp('2024-01-03 08:00', tz='America/New_York')]
    )

    stamps = premarket.append(session).tz_convert('UTC')
    bars = make_bars(stamps)

    assert len(missing_bars(bars, '15m', 'equity')) == 0
    assert len(missing_bars(bars.drop(stamps[5]), '15m', 'equity')) == 1


def test_report_summarises():
    bars = make_bars(pd.date_range('2024-01-01', periods=48, freq='h', tz='UTC'))
    _, report = check(bars, '1h', 'crypto')

    assert (
        report.summary()
        == '48 bars 2024-01-01 to 2024-01-02 | 0 missing, 0 outliers, 0 stale'
    )
