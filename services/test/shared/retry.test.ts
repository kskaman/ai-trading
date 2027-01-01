import { describe, expect, it, vi } from 'vitest';
import { HttpError, isTransient, withRetry } from '../../src/shared/retry.ts';

const noSleep = async () => {};

describe('isTransient', () => {
    it('retries rate limits, server errors and network failures, not client errors', () => {
        expect(isTransient(new HttpError(429, ''))).toBe(true);
        expect(isTransient(new HttpError(503, ''))).toBe(true);
        expect(isTransient(new TypeError('fetch failed'))).toBe(true);
        expect(isTransient(new HttpError(401, ''))).toBe(false);
        expect(isTransient(new HttpError(404, ''))).toBe(false);
    });
});

describe('withRetry', () => {
    it('returns as soon as an attempt succeeds', async () => {
        const fn = vi
            .fn()
            .mockRejectedValueOnce(new HttpError(503, 'busy'))
            .mockResolvedValue('ok');

        await expect(withRetry(fn, { sleep: noSleep })).resolves.toBe('ok');
        expect(fn).toHaveBeenCalledTimes(2);
    });

    it('waits longer after each failure', async () => {
        const delays: number[] = [];
        const fn = vi.fn().mockRejectedValue(new HttpError(500, 'down'));

        await expect(
            withRetry(fn, {
                retries: 3,
                baseDelayMs: 100,
                sleep: async (ms) => void delays.push(ms),
            }),
        ).rejects.toThrow('down');

        expect(fn).toHaveBeenCalledTimes(4);
        // 100, 200, 400 plus up to 25% jitter each
        expect(delays[0]).toBeGreaterThanOrEqual(100);
        expect(delays[0]).toBeLessThanOrEqual(125);
        expect(delays[1]).toBeGreaterThanOrEqual(200);
        expect(delays[2]).toBeGreaterThanOrEqual(400);
    });

    it('gives up at once on an error that will not go away', async () => {
        const fn = vi.fn().mockRejectedValue(new HttpError(401, 'bad key'));
        await expect(withRetry(fn, { sleep: noSleep })).rejects.toThrow('bad key');
        expect(fn).toHaveBeenCalledTimes(1);
    });
});
