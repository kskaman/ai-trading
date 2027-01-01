/**
 * Historical US stock bars from Alpaca's REST API.
 *
 * One request returns at most 10,000 bars plus a next_page_token. We keep
 * asking with that token until it comes back empty. That loop is pagination,
 * and almost every market data API works this way.
 */
import { z } from 'zod';
import type { Bar, BarSource, Interval } from './bar.ts';
import { CircuitBreaker } from '../shared/circuit-breaker.ts';
import { HttpError, withRetry, type RetryOptions } from '../shared/retry.ts';

const BASE_URL = 'https://data.alpaca.markets/v2/stocks';

const TIMEFRAME: Record<Interval, string> = {
    '1m': '1Min',
    '5m': '5Min',
    '15m': '15Min',
    '1h': '1Hour',
    '1d': '1Day',
};

/**
 * Free accounts may read SIP data only once it is 15 minutes old. Alpaca checks
 * against its own clock, and ours may differ by a few seconds, so asking for
 * exactly 15 minutes ago fails some of the time. Five extra minutes avoids that.
 */
const SIP_DELAY_MS = 20 * 60_000;

// What Alpaca sends back. Parsing with zod means a changed API fails loudly here, not
// deep inside our code.
const AlpacaBar = z.object({
    t: z.string(),
    o: z.number(),
    h: z.number(),
    l: z.number(),
    c: z.number(),
    v: z.number(),
});

const AlpacaPage = z.object({
    bars: z.array(AlpacaBar).nullable(),
    next_page_token: z.string().nullable().optional(),
});

export interface AlpacaOptions {
    key: string;
    secret: string;
    feed: 'iex' | 'sip';
    fetch?: typeof fetch;
    breaker?: CircuitBreaker;
    retry?: RetryOptions;
    now?: () => Date;
}

export class AlpacaBars implements BarSource {
    readonly source: string;
    private readonly fetch: typeof fetch;
    private readonly breaker: CircuitBreaker;
    private readonly now: () => Date;

    constructor(private readonly options: AlpacaOptions) {
        // The feed is part of the source name: IEX volume is a small slice of SIP volume,
        // so the two must never mix.
        this.source = `alpaca-${options.feed}`;
        this.fetch = options.fetch ?? globalThis.fetch;
        this.breaker = options.breaker ?? new CircuitBreaker();
        this.now = options.now ?? (() => new Date());
    }

    async fetchBars(
        symbol: string,
        interval: Interval,
        start: Date,
        end: Date,
    ): Promise<Bar[]> {
        const latest =
            this.options.feed === 'sip'
                ? this.now().getTime() - SIP_DELAY_MS
                : this.now().getTime();

        const until = new Date(Math.min(end.getTime(), latest));
        const bars: Bar[] = [];
        let pageToken: string | undefined;

        do {
            const url = new URL(`${BASE_URL}/${encodeURIComponent(symbol)}/bars`);

            url.search = new URLSearchParams({
                timeframe: TIMEFRAME[interval],
                start: start.toISOString(),
                end: until.toISOString(),
                limit: '10000',
                // past prices are divided by later splits, so a 4-for-1 split isn't a 75%
                // "crash"
                adjustment: 'split',
                feed: this.options.feed,
                ...(pageToken ? { page_token: pageToken } : {}),
            }).toString();

            const page = AlpacaPage.parse(
                await this.breaker.call(() =>
                    withRetry(() => this.get(url), this.options.retry),
                ),
            );

            for (const b of page.bars ?? []) {
                bars.push({
                    source: this.source,
                    symbol,
                    interval,
                    ts: new Date(b.t),
                    open: b.o,
                    high: b.h,
                    low: b.l,
                    close: b.c,
                    volume: b.v,
                });
            }

            pageToken = page.next_page_token ?? undefined;
        } while (pageToken);

        return bars;
    }

    private async get(url: URL): Promise<unknown> {
        const response = await this.fetch(url, {
            headers: {
                'APCA-API-KEY-ID': this.options.key,
                'APCA-API-SECRET-KEY': this.options.secret,
            },
            signal: AbortSignal.timeout(30_000),
        });

        if (!response.ok)
            throw new HttpError(
                response.status,
                `Alpaca ${response.status}: ${await response.text()}`,
            );

        return response.json();
    }
}
