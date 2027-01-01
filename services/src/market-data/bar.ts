/**
 * The Bar type and the checks every bar must pass before it is stored.
 *
 * These checks catch bars that cannot be true (a negative price, a high below
 * the low). Bars that are possible but suspicious, like a 30% jump, are kept
 * and flagged later by the Python cleaning step.
 */

export const INTERVALS = ['1m', '5m', '15m', '1h', '1d'] as const;
export type Interval = (typeof INTERVALS)[number];

const MINUTE = 60_000;
export const INTERVAL_MS: Record<Interval, number> = {
    '1m': MINUTE,
    '5m': 5 * MINUTE,
    '15m': 15 * MINUTE,
    '1h': 60 * MINUTE,
    '1d': 24 * 60 * MINUTE,
};

export function isInterval(value: string): value is Interval {
    return (INTERVALS as readonly string[]).includes(value);
}

export interface Bar {
    source: string;
    symbol: string;
    interval: Interval;
    /** When the bar opened, in UTC. */
    ts: Date;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}

/** Why a bar is impossible, or null when it passes. */
export function problemWith(bar: Bar): string | null {
    const prices = [bar.open, bar.high, bar.low, bar.close];

    if (Number.isNaN(bar.ts.getTime())) return 'timestamp is not a date';

    // Number.isFinite rejects NaN and Infinity.
    // Infinity would otherwise pass every "high >= x" check.
    if (![...prices, bar.volume].every(Number.isFinite))
        return 'a value is not a finite number';

    if (prices.some((p) => p <= 0)) return 'a price is zero or negative';

    if (bar.volume < 0) return 'volume is negative';

    if (bar.high < Math.max(bar.open, bar.close, bar.low))
        return 'high is below another price';

    if (bar.low > Math.min(bar.open, bar.close, bar.high))
        return 'low is above another price';

    return null;
}

/**
 * True once the bar's time window has ended. A bar for the current minute or
 * day is still changing; storing it would save a price that later moves.
 */
export function isClosed(bar: Bar, now: Date): boolean {
    return bar.ts.getTime() + INTERVAL_MS[bar.interval] <= now.getTime();
}

/**
 * A source of historical bars. Alpaca and ccxt each implement it, so the CLI doesn't care
 * which one it has.
 */
export interface BarSource {
    /** Name stored in the lake, e.g. "alpaca-sip" or "coinbase". */
    readonly source: string;
    fetchBars(symbol: string, interval: Interval, start: Date, end: Date): Promise<Bar[]>;
}
