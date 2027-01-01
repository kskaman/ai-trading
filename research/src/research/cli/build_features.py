"""
Check stored bars and write a feature table per symbol.

    uv run python -m research.cli.build_features --source alpaca-sip --interval 1d
    uv run python -m research.cli.build_features --source coinbase --interval 1h --symbols BTC/USD

Reads   data/lake/raw/{source}/{interval}/{symbol}/*.parquet
Writes  data/lake/features/{source}/{interval}/{symbol}.parquet
        (the bars, their quality flags, the features and the targets, one row per bar)
"""

import argparse
import os
import sys

import pandas as pd

from research.config import REPO_ROOT, lake_dir
from research.market_data.features import build_features, build_targets, periods_per_year
from research.market_data.lake_reader import (
    market_of,
    read_bars,
    stored_symbols,
    symbol_dir,
)
from research.market_data.quality import NEW_YORK, check


def build_one(source: str, symbol: str, interval: str) -> str:
    bars = read_bars(source, symbol, interval)
    market = market_of(source)
    flagged, report = check(bars, interval, market)

    table = pd.concat(
        [
            flagged,
            build_features(bars, periods_per_year(bars, interval, market)),
            build_targets(bars),
        ],
        axis=1,
    )

    path = lake_dir() / 'features' / source / interval / f'{symbol_dir(symbol)}.parquet'
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.parquet.tmp')
    table.to_parquet(temp)

    os.replace(
        temp, path
    )  # swap the finished file in, so a reader never sees half of one

    def when(ts: pd.Timestamp) -> str:
        # Stocks read best in New York time (a daily bar is just a date); crypto has no
        # home time zone, so UTC.
        if market == 'equity':
            local = ts.tz_convert(NEW_YORK)

            return (
                f'{local:%Y-%m-%d}'
                if interval == '1d'
                else f'{local:%Y-%m-%d %H:%M} New York'
            )

        return f'{ts:%Y-%m-%d %H:%M} UTC'

    lines = [
        f'{symbol} {interval}: {report.summary()} -> {path.relative_to(REPO_ROOT).as_posix()}'
    ]

    if len(report.missing):
        shown = ', '.join(when(t) for t in report.missing[:5])
        lines.append(f'  missing: {shown}{" ..." if len(report.missing) > 5 else ""}')

    for ts, row in report.outliers.head(5).iterrows():
        lines.append(f'  outlier: {when(ts)}, close {row["close"]:.2f} ({row["move"]})')

    if len(report.outliers) > 5:
        lines.append(
            f'  ... and {len(report.outliers) - 5} more. '
            'Each one is real news, a split, or a bad price: look it up.'
        )
    elif len(report.outliers):
        lines.append('  Each outlier is real news, a split, or a bad price: look it up.')

    return '\n'.join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )

    parser.add_argument(
        '--source',
        default='alpaca-sip',
        help='alpaca-sip, alpaca-iex, or a ccxt exchange such as coinbase',
    )

    parser.add_argument(
        '--interval', default='1d', choices=['1m', '5m', '15m', '1h', '1d']
    )

    parser.add_argument(
        '--symbols',
        help='comma-separated; default: every symbol stored for this source and interval',
    )

    args = parser.parse_args()

    symbols = (
        args.symbols.split(',')
        if args.symbols
        else stored_symbols(args.source, args.interval)
    )

    if not symbols:
        print(
            f'No bars stored for {args.source} {args.interval}. '
            'Fetch some first with services/ (npm run fetch-bars).'
        )

        return 1

    failed = 0

    for symbol in symbols:
        try:
            print(build_one(args.source, symbol.strip(), args.interval))
        except Exception as err:  # one bad symbol shouldn't stop the rest
            failed += 1
            print(f'{symbol} {args.interval}: FAILED, {err}', file=sys.stderr)

    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
