import { describe, expect, it, vi } from 'vitest';
import { CircuitBreaker, CircuitOpenError } from '../../src/shared/circuit-breaker.ts';
import { HttpError } from '../../src/shared/retry.ts';

describe('CircuitBreaker', () => {
    const setup = () => {
        let clock = 0;

        const breaker = new CircuitBreaker({
            failureThreshold: 2,
            cooldownMs: 1_000,
            now: () => clock,
        });

        const down = () => Promise.reject(new HttpError(503, 'down'));

        return { breaker, down, advance: (ms: number) => (clock += ms) };
    };

    it('opens after enough failures in a row and then refuses calls without trying', async () => {
        const { breaker, down } = setup();
        await expect(breaker.call(down)).rejects.toThrow('down');
        await expect(breaker.call(down)).rejects.toThrow('down');
        expect(breaker.state).toBe('open');

        const fn = vi.fn().mockResolvedValue('ok');
        await expect(breaker.call(fn)).rejects.toBeInstanceOf(CircuitOpenError);
        expect(fn).not.toHaveBeenCalled();
    });

    it('lets one test call through after the cooldown and closes when it works', async () => {
        const { breaker, down, advance } = setup();
        await breaker.call(down).catch(() => {});
        await breaker.call(down).catch(() => {});
        advance(1_000);
        await expect(breaker.call(async () => 'ok')).resolves.toBe('ok');
        expect(breaker.state).toBe('closed');
    });

    it('opens again at once if the test call fails', async () => {
        const { breaker, down, advance } = setup();
        await breaker.call(down).catch(() => {});
        await breaker.call(down).catch(() => {});
        advance(1_000);
        await expect(breaker.call(down)).rejects.toThrow('down');
        expect(breaker.state).toBe('open');
    });

    it('allows only one test call while half-open', async () => {
        const { breaker, down, advance } = setup();
        await breaker.call(down).catch(() => {});
        await breaker.call(down).catch(() => {});
        advance(1_000);
        let finish!: () => void;

        const slowProbe = breaker.call(
            () => new Promise<void>((done) => (finish = done)),
        );

        await expect(breaker.call(async () => 'second')).rejects.toBeInstanceOf(
            CircuitOpenError,
        );

        finish();
        await slowProbe;
        expect(breaker.state).toBe('closed');
    });

    it('does not count client errors: the service answered, so it is up', async () => {
        const { breaker } = setup();

        const badRequest = () => Promise.reject(new HttpError(422, 'bad symbol'));

        for (let i = 0; i < 5; i++) await breaker.call(badRequest).catch(() => {});

        expect(breaker.state).toBe('closed');
    });
});
