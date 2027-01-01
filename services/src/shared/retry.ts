/**
 * Retry a call that may fail for a passing reason (a timeout, "too many
 * requests", a server error), pausing longer after each failure.
 *
 * Pair it with CircuitBreaker (circuit-breaker.ts):
 * breaker.call(() => withRetry(request)). One call that still fails after its
 * retries counts as one failure for the breaker.
 */

/** An HTTP response with an error status. */
export class HttpError extends Error {
    constructor(
        readonly status: number,
        message: string,
    ) {
        super(message);
        this.name = 'HttpError';
    }
}

/**
 * Worth retrying? 429 (rate limited) and 5xx (server trouble) can pass. Other
 * 4xx answers, like a bad key or an unknown symbol, will fail the same way
 * every time. Errors with no status (timeouts, dropped connections) are retried.
 */
export function isTransient(err: unknown): boolean {
    if (err instanceof HttpError) return err.status === 429 || err.status >= 500;

    return true;
}

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export interface RetryOptions {
    /** Extra attempts after the first one. */
    retries?: number;
    baseDelayMs?: number;
    isRetryable?: (err: unknown) => boolean;
    sleep?: (ms: number) => Promise<void>;
    onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
}

/**
 * Run fn; on a retryable error wait baseDelay * 2^attempt (plus up to 25% jitter) and try
 * again.
 */
export async function withRetry<T>(
    fn: () => Promise<T>,
    options: RetryOptions = {},
): Promise<T> {
    const {
        retries = 3,
        baseDelayMs = 500,
        isRetryable = isTransient,
        sleep: wait = sleep,
        onRetry,
    } = options;

    for (let attempt = 0; ; attempt++) {
        try {
            return await fn();
        } catch (err) {
            if (attempt >= retries || !isRetryable(err)) throw err;

            // Jitter spreads out clients that failed at the same moment, so they don't
            // all retry together.
            const delayMs = Math.round(
                baseDelayMs * 2 ** attempt * (1 + Math.random() * 0.25),
            );

            onRetry?.(err, attempt + 1, delayMs);
            await wait(delayMs);
        }
    }
}
