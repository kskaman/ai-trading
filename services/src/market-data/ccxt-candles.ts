/**
 * Historical crypto bars ("candles") from any exchange ccxt supports.
 *
 * ccxt gives a hundred-plus exchanges the same method, fetchOHLCV, and
 * already waits between calls to respect each exchange's rate limit.
 * Exchanges return a few hundred candles per call, so we page forward by time.
 */
import ccxt from 'ccxt';
import { INTERVAL_MS, type Bar, type BarSource, type Interval } from './bar.ts';
import { CircuitBreaker } from '../shared/circuit-breaker.ts';
import { withRetry } from '../shared/retry.ts';

/** The one ccxt method we use. Tests pass a fake with the same shape. */
export interface OhlcvExchange {
    fetchOHLCV(
        symbol: string,
        timeframe: string,
        since?: number,
        limit?: number,
    ): Promise<(number | undefined)[][]>;
}

/**
 * ccxt.NetworkError covers timeouts, rate limits and outages;
 * ExchangeError (bad symbol,
 * bad key) won't heal.
 */
const isNetworkError = (err: unknown) => err instanceof ccxt.NetworkError;

export class CryptoBars implements BarSource {
    private readonly breaker = new CircuitBreaker({ isFailure: isNetworkError });

    constructor(
        readonly source: string,
        private readonly exchange: OhlcvExchange = makeExchange(source),
        private readonly pageSize = 500,
    ) {}

    async fetchBars(
        symbol: string,
        interval: Interval,
        start: Date,
        end: Date,
    ): Promise<Bar[]> {
        const bars: Bar[] = [];
        let since = start.getTime();

        while (since < end.getTime()) {
            const rows = await this.breaker.call(() =>
                withRetry(
                    () =>
                        this.exchange.fetchOHLCV(symbol, interval, since, this.pageSize),
                    { isRetryable: isNetworkError },
                ),
            );

            // Each row is [time in ms, open, high, low, close, volume].
            const fresh = rows.filter(
                (r) => (r[0] ?? 0) >= since && (r[0] ?? 0) < end.getTime(),
            );

            if (fresh.length === 0) break;

            for (const [t, o, h, l, c, v] of fresh) {
                bars.push({
                    source: this.source,
                    symbol,
                    interval,
                    ts: new Date(t!),
                    open: o!,
                    high: h!,
                    low: l!,
                    close: c!,
                    volume: v ?? 0,
                });
            }

            since = fresh[fresh.length - 1]![0]! + INTERVAL_MS[interval];
        }

        return bars;
    }
}

function makeExchange(id: string): OhlcvExchange {
    const Exchange = (
        ccxt as unknown as Record<string, new (config: object) => OhlcvExchange>
    )[id];

    if (typeof Exchange !== 'function')
        throw new Error(`ccxt has no exchange called "${id}". Try coinbase or bitstamp.`);

    return new Exchange({ enableRateLimit: true });
}
