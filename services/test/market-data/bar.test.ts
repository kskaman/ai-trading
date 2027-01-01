import { describe, expect, it } from 'vitest';
import { isClosed, problemWith, type Bar } from '../../src/market-data/bar.ts';

const bar = (overrides: Partial<Bar> = {}): Bar => ({
    source: 'test',
    symbol: 'AAPL',
    interval: '1d',
    ts: new Date('2024-01-02T05:00:00Z'),
    open: 100,
    high: 105,
    low: 99,
    close: 104,
    volume: 1_000,
    ...overrides,
});

describe('problemWith', () => {
    it('accepts a normal bar', () => {
        expect(problemWith(bar())).toBeNull();
    });

    it.each([
        ['high below close', { high: 103 }, 'high is below another price'],
        ['low above open', { low: 101 }, 'low is above another price'],
        ['zero price', { low: 0 }, 'a price is zero or negative'],
        ['negative volume', { volume: -1 }, 'volume is negative'],
        ['NaN', { close: Number.NaN }, 'a value is not a finite number'],
        // Infinity is larger than everything, so without the finite check it would pass
        // every high/low comparison.
        [
            'Infinity',
            { open: Infinity, high: Infinity, low: Infinity, close: Infinity },
            'a value is not a finite number',
        ],
        ['bad date', { ts: new Date('nope') }, 'timestamp is not a date'],
    ])('rejects %s', (_name, overrides, expected) => {
        expect(problemWith(bar(overrides))).toBe(expected);
    });
});

describe('isClosed', () => {
    it('treats a bar as closed once its window has passed', () => {
        const minute = bar({ interval: '1m', ts: new Date('2024-01-02T15:30:00Z') });
        expect(isClosed(minute, new Date('2024-01-02T15:30:59Z'))).toBe(false);
        expect(isClosed(minute, new Date('2024-01-02T15:31:00Z'))).toBe(true);
    });

    it("keeps today's daily bar out until the day is over", () => {
        expect(isClosed(bar(), new Date('2024-01-02T20:00:00Z'))).toBe(false);
        expect(isClosed(bar(), new Date('2024-01-03T05:00:00Z'))).toBe(true);
    });
});
