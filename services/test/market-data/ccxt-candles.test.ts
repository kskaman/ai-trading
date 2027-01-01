import { describe, expect, it, vi } from 'vitest';
import { CryptoBars, type OhlcvExchange } from '../../src/market-data/ccxt-candles.ts';

describe('CryptoBars', () => {
    const HOUR = 3_600_000;
    const t0 = Date.parse('2024-01-01T00:00:00Z');

    const candle = (i: number) => [t0 + i * HOUR, 100, 101, 99, 100.5, 0.25];

    it('pages forward in time until it reaches the end', async () => {
        const exchange: OhlcvExchange = {
            fetchOHLCV: vi.fn(async (_symbol, _tf, since = t0, limit = 2) => {
                const first = (since - t0) / HOUR;

                return Array.from({ length: limit }, (_, i) => candle(first + i)).filter(
                    (c) => c[0]! < t0 + 5 * HOUR,
                );
            }),
        };

        const bars = await new CryptoBars('kraken', exchange, 2).fetchBars(
            'BTC/USD',
            '1h',
            new Date(t0),
            new Date(t0 + 4 * HOUR),
        );

        expect(bars).toHaveLength(4); // the candle at the end time itself is excluded

        expect(bars[0]).toMatchObject({
            source: 'kraken',
            symbol: 'BTC/USD',
            volume: 0.25,
        });

        expect(exchange.fetchOHLCV).toHaveBeenCalledTimes(2);
    });

    it('stops when the exchange has nothing newer', async () => {
        const exchange: OhlcvExchange = { fetchOHLCV: vi.fn(async () => []) };

        await expect(
            new CryptoBars('kraken', exchange).fetchBars(
                'BTC/USD',
                '1h',
                new Date(t0),
                new Date(t0 + 10 * HOUR),
            ),
        ).resolves.toEqual([]);
    });
});
