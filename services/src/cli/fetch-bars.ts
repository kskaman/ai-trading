/**
 * Download historical bars into the lake.
 *
 *   npm run fetch-bars -- --symbols AAPL,MSFT --start 2020-01-01
 *   npm run fetch-bars -- --symbols AAPL,MSFT                 (continue from the last stored bar)
 *   npm run fetch-bars -- --source crypto --symbols BTC/USD --interval 1h --start 2024-01-01
 */
import { parseArgs } from 'node:util';
import { relative } from 'node:path';
import {
    INTERVAL_MS,
    isClosed,
    isInterval,
    problemWith,
    type BarSource,
} from '../market-data/bar.ts';
import { loadDotEnv, parseSettings, REPO_ROOT, requireAlpaca } from '../shared/config.ts';
import { Lake, partitionPath } from '../market-data/lake-writer.ts';
import { AlpacaBars } from '../market-data/alpaca-rest.ts';
import { CryptoBars } from '../market-data/ccxt-candles.ts';

const { values } = parseArgs({
    options: {
        source: { type: 'string', default: 'alpaca' },
        symbols: { type: 'string' },
        interval: { type: 'string', default: '1d' },
        start: { type: 'string' },
        end: { type: 'string' },
    },
});

function parseDay(text: string, flag: string): Date {
    const date = new Date(text);

    if (!/^\d{4}-\d{2}-\d{2}/.test(text) || Number.isNaN(date.getTime()))
        throw new Error(`${flag} must look like 2024-01-31, got "${text}"`);

    return date;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

async function main(): Promise<number> {
    loadDotEnv();
    const settings = parseSettings(process.env);
    const { interval } = values;

    if (!isInterval(interval))
        throw new Error(
            `--interval must be one of 1m, 5m, 15m, 1h, 1d, got "${interval}"`,
        );

    const symbols = (values.symbols ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

    if (symbols.length === 0)
        throw new Error('Pass --symbols, for example --symbols AAPL,MSFT');

    let source: BarSource;

    if (values.source === 'alpaca')
        source = new AlpacaBars({
            ...requireAlpaca(settings),
            feed: settings.alpacaFeed,
        });
    else if (values.source === 'crypto') source = new CryptoBars(settings.cryptoExchange);
    else throw new Error(`--source must be alpaca or crypto, got "${values.source}"`);

    const now = new Date();
    const end = values.end ? parseDay(values.end, '--end') : now;
    const lake = await Lake.open(settings.lakeDir);
    let failed = 0;

    for (const symbol of symbols) {
        try {
            const last = await lake.lastTimestamp(source.source, symbol, interval);

            const start = values.start
                ? parseDay(values.start, '--start')
                : last && new Date(last.getTime() + INTERVAL_MS[interval]);

            if (!start) throw new Error('nothing stored yet, so pass --start YYYY-MM-DD');

            const fetched = await source.fetchBars(symbol, interval, start, end);
            const closed = fetched.filter((bar) => isClosed(bar, now));

            const good = closed.filter((bar) => {
                const problem = problemWith(bar);

                if (problem)
                    console.warn(
                        `  rejected ${symbol} ${bar.ts.toISOString()}: ${problem}`,
                    );

                return !problem;
            });

            await lake.write(good);

            const unfinished = fetched.length - closed.length;
            const rejected = closed.length - good.length;

            // A source may hold less history than we asked for (a young listing, or an
            // exchange that keeps only recent candles).
            const lateStart =
                good.length > 0 &&
                good[0]!.ts.getTime() - start.getTime() >
                    7 * INTERVAL_MS['1d'] + INTERVAL_MS[interval];

            const notes = [
                unfinished && `${unfinished} unfinished skipped`,
                rejected && `${rejected} impossible rejected`,
                lateStart && `nothing before ${day(good[0]!.ts)}`,
            ]
                .filter(Boolean)
                .join(', ');

            if (good.length === 0 && !last) {
                console.log(
                    `${symbol} ${interval}: no bars at all since ${day(start)}; ` +
                        `check the symbol${notes ? ` (${notes})` : ''}`,
                );
            } else if (good.length === 0) {
                console.log(
                    `${symbol} ${interval}: no new bars since ${day(start)}` +
                        `${notes ? ` (${notes})` : ''}`,
                );
            } else {
                const folder = relative(
                    REPO_ROOT,
                    partitionPath(settings.lakeDir, good[0]!),
                ).replace(/[\\/][^\\/]+$/, '');

                console.log(
                    `${symbol} ${interval}: ${good.length} bars, ` +
                        `${day(good[0]!.ts)} to ${day(good.at(-1)!.ts)}` +
                        `${notes ? ` (${notes})` : ''} -> ${folder}`,
                );
            }
        } catch (err) {
            failed++;

            console.error(
                `${symbol} ${interval}: FAILED, ` +
                    `${err instanceof Error ? err.message : String(err)}`,
            );
        }
    }

    lake.close();

    return failed === 0 ? 0 : 1;
}

main().then(
    (code) => (process.exitCode = code),
    (err) => {
        console.error(err instanceof Error ? err.message : err);
        process.exitCode = 2;
    },
);
