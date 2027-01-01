/**
 * Print live minute bars, and with --save write them to the lake once a minute.
 *
 *   npm run stream-bars -- --feed test   (Alpaca's practice stream, works any time)
 *   npm run stream-bars -- --symbols AAPL,MSFT --save     (real IEX bars, during market hours)
 *
 * Stop with Ctrl+C; unsaved bars are written before the program exits.
 */
import { parseArgs } from 'node:util';
import type { Bar } from '../market-data/bar.ts';
import { loadDotEnv, parseSettings, requireAlpaca } from '../shared/config.ts';
import { Lake } from '../market-data/lake-writer.ts';
import { AlpacaBarStream } from '../market-data/alpaca-stream.ts';

const { values } = parseArgs({
    options: {
        symbols: { type: 'string' },
        // Free accounts get real-time data from IEX only; sip needs a paid plan.
        feed: { type: 'string', default: 'iex' },
        save: { type: 'boolean', default: false },
    },
});

async function main(): Promise<void> {
    loadDotEnv();
    const settings = parseSettings(process.env);
    const feed = values.feed;

    if (feed !== 'iex' && feed !== 'sip' && feed !== 'test')
        throw new Error(`--feed must be iex, sip or test, got "${feed}"`);

    const symbols = (values.symbols ?? (feed === 'test' ? 'FAKEPACA' : ''))
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

    if (symbols.length === 0)
        throw new Error('Pass --symbols, for example --symbols AAPL,MSFT');

    const lake = values.save ? await Lake.open(settings.lakeDir) : null;
    const pending: Bar[] = [];
    // Writes run one after another: two at once would share one DuckDB connection and
    // trip over each other.
    let writing = Promise.resolve();

    const flush = () => {
        writing = writing.then(async () => {
            if (!lake || pending.length === 0) return;

            const batch = pending.splice(0);
            await lake.write(batch);
            console.log(`Saved ${batch.length} bars to the lake`);
        });

        return writing;
    };

    const stream = new AlpacaBarStream({
        ...requireAlpaca(settings),
        feed,
        symbols,
        onBar: (bar) => {
            console.log(
                `${bar.ts.toISOString()} ${bar.symbol.padEnd(8)} ` +
                    `O ${bar.open} H ${bar.high} L ${bar.low} C ${bar.close} V ${bar.volume}`,
            );

            if (lake) pending.push(bar);
        },
    });

    const timer = setInterval(flush, 60_000);

    process.once('SIGINT', () => {
        console.log('Stopping...');
        stream.stop();
    });

    try {
        await stream.run();
    } finally {
        clearInterval(timer);
        await flush();
        lake?.close();
    }
}

main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
});
