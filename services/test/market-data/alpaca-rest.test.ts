import { describe, expect, it, vi } from 'vitest';
import { AlpacaBars } from '../../src/market-data/alpaca-rest.ts';

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status });

const alpacaBar = (t: string, c = 100) => ({
    t,
    o: c,
    h: c + 1,
    l: c - 1,
    c,
    v: 1000,
    n: 10,
    vw: c,
});

describe('AlpacaBars', () => {
    const make = (fetch: typeof globalThis.fetch, feed: 'iex' | 'sip' = 'iex') =>
        new AlpacaBars({
            key: 'k',
            secret: 's',
            feed,
            fetch,
            retry: { sleep: async () => {} },
            now: () => new Date('2024-06-01T00:00:00Z'),
        });

    it('follows next_page_token until the last page', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(
                json({
                    bars: [alpacaBar('2024-01-02T05:00:00Z')],
                    next_page_token: 'page2',
                }),
            )
            .mockResolvedValueOnce(
                json({
                    bars: [alpacaBar('2024-01-03T05:00:00Z')],
                    next_page_token: null,
                }),
            );

        const bars = await make(fetch).fetchBars(
            'AAPL',
            '1d',
            new Date('2024-01-01'),
            new Date('2024-01-31'),
        );

        expect(bars.map((b) => b.ts.toISOString())).toEqual([
            '2024-01-02T05:00:00.000Z',
            '2024-01-03T05:00:00.000Z',
        ]);

        expect(bars[0]).toMatchObject({
            source: 'alpaca-iex',
            symbol: 'AAPL',
            interval: '1d',
            close: 100,
        });

        const secondUrl = new URL(fetch.mock.calls[1]![0]);
        expect(secondUrl.searchParams.get('page_token')).toBe('page2');
        expect(secondUrl.searchParams.get('timeframe')).toBe('1Day');
        expect(secondUrl.searchParams.get('adjustment')).toBe('split');
    });

    it('sends the keys as headers, never in the URL', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValue(json({ bars: [], next_page_token: null }));

        await make(fetch).fetchBars(
            'AAPL',
            '1d',
            new Date('2024-01-01'),
            new Date('2024-01-31'),
        );

        const [url, init] = fetch.mock.calls[0]!;
        expect(String(url)).not.toContain('k&');

        expect(init.headers).toEqual({
            'APCA-API-KEY-ID': 'k',
            'APCA-API-SECRET-KEY': 's',
        });
    });

    it('stops 20 minutes short of now on SIP (15 required, 5 for clock drift)', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValue(json({ bars: null, next_page_token: null }));

        await make(fetch, 'sip').fetchBars(
            'AAPL',
            '1m',
            new Date('2024-05-31'),
            new Date('2024-06-02'),
        );

        expect(new URL(fetch.mock.calls[0]![0]).searchParams.get('end')).toBe(
            '2024-05-31T23:40:00.000Z',
        );
    });

    it('retries a server error and gives up at once on a bad key', async () => {
        const flaky = vi
            .fn()
            .mockResolvedValueOnce(json({}, 503))
            .mockResolvedValue(json({ bars: [], next_page_token: null }));

        await make(flaky).fetchBars(
            'AAPL',
            '1d',
            new Date('2024-01-01'),
            new Date('2024-01-31'),
        );

        expect(flaky).toHaveBeenCalledTimes(2);

        const forbidden = vi.fn().mockResolvedValue(json({ message: 'forbidden' }, 403));

        await expect(
            make(forbidden).fetchBars(
                'AAPL',
                '1d',
                new Date('2024-01-01'),
                new Date('2024-01-31'),
            ),
        ).rejects.toThrow('Alpaca 403');

        expect(forbidden).toHaveBeenCalledTimes(1);
    });

    it('fails loudly if the response shape changes', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValue(json({ bars: [{ t: '2024-01-02', close: 1 }] }));

        await expect(
            make(fetch).fetchBars(
                'AAPL',
                '1d',
                new Date('2024-01-01'),
                new Date('2024-01-31'),
            ),
        ).rejects.toThrow();
    });
});
