/**
 * A circuit breaker: after several calls in a row fail, stop calling for a
 * while. A service that is down gets no traffic from us, and our program
 * fails fast instead of waiting on timeouts.
 *
 *   closed    -> calls go through; failures are counted
 *   open      -> calls are refused at once, until the cooldown ends
 *   half-open -> one test call goes through; success closes, failure re-opens
 */
import { isTransient } from './retry.ts';

export class CircuitOpenError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'CircuitOpenError';
    }
}

export type BreakerState = 'closed' | 'open' | 'half-open';

export interface BreakerOptions {
    /** Failed calls in a row that open the circuit. */
    failureThreshold?: number;
    /** How long to stay open before letting one test call through. */
    cooldownMs?: number;
    /** Which errors mean "the service is unhealthy". Others (a bad request) prove it answered. */
    isFailure?: (err: unknown) => boolean;
    now?: () => number;
}

export class CircuitBreaker {
    private failures = 0;
    private openedAt = 0;
    private probing = false;
    private readonly failureThreshold: number;
    private readonly cooldownMs: number;
    private readonly isFailure: (err: unknown) => boolean;
    private readonly now: () => number;
    state: BreakerState = 'closed';

    constructor(options: BreakerOptions = {}) {
        this.failureThreshold = options.failureThreshold ?? 5;
        this.cooldownMs = options.cooldownMs ?? 30_000;
        this.isFailure = options.isFailure ?? isTransient;
        this.now = options.now ?? Date.now;
    }

    async call<T>(fn: () => Promise<T>): Promise<T> {
        if (this.state === 'open') {
            const waited = this.now() - this.openedAt;

            if (waited < this.cooldownMs) {
                throw new CircuitOpenError(
                    `Circuit open: service failed ${this.failures} times in a row; ` +
                        `next try in ${Math.ceil((this.cooldownMs - waited) / 1000)}s`,
                );
            }

            this.state = 'half-open';
        }

        if (this.state === 'half-open') {
            // Exactly one test call; everyone else waits for its verdict.
            if (this.probing)
                throw new CircuitOpenError(
                    'Circuit half-open: a test call is already running',
                );

            this.probing = true;
        }

        try {
            const result = await fn();
            this.onHealthy();

            return result;
        } catch (err) {
            if (this.isFailure(err)) this.onFailure();
            else this.onHealthy();

            throw err;
        } finally {
            this.probing = false;
        }
    }

    private onHealthy(): void {
        this.failures = 0;
        this.state = 'closed';
    }

    private onFailure(): void {
        this.failures++;

        if (this.state === 'half-open' || this.failures >= this.failureThreshold) {
            this.state = 'open';
            this.openedAt = this.now();
        }
    }
}
