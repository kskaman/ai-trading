/**
 * Live one-minute bars from Alpaca over a WebSocket.
 *
 * REST is "ask, get an answer". A WebSocket stays open and the server pushes
 * a message whenever something happens. A session goes:
 *
 *   connect -> server says "connected" -> we send keys -> "authenticated"
 *   -> we subscribe to symbols -> "subscription" -> bars arrive every minute
 *
 * Connections drop (Wi-Fi, server restarts, deploys), so run() reconnects
 * with a growing pause. Some errors, like bad keys, won't get better by
 * reconnecting; those stop the stream.
 */
import { z } from 'zod';
import { problemWith, type Bar } from './bar.ts';
import { sleep } from '../shared/retry.ts';

/** The three things we need from a socket. Real code wraps WebSocket; tests pass a fake server. */
export type Connect = (
    url: string,
    on: { message(text: string): void; close(code: number, reason: string): void },
) => { send(text: string): void; close(): void };

export const connectWebSocket: Connect = (url, on) => {
    const ws = new WebSocket(url);
    ws.onmessage = (event) => on.message(String(event.data));
    ws.onclose = (event) => on.close(event.code, event.reason);
    ws.onerror = () => {}; // a close event always follows, and handles it

    return { send: (text) => ws.send(text), close: () => ws.close() };
};

/**
 * Error codes that reconnecting cannot fix: bad request, bad keys, too many symbols, no
 * subscription.
 */
const FATAL_CODES = new Set([400, 402, 405, 409]);

const Message = z.looseObject({
    T: z.string(),
    msg: z.string().optional(),
    code: z.number().optional(),
});

const StreamBar = z.object({
    S: z.string(),
    t: z.string(),
    o: z.number(),
    h: z.number(),
    l: z.number(),
    c: z.number(),
    v: z.number(),
});

export interface StreamOptions {
    key: string;
    secret: string;
    /** "test" is Alpaca's practice stream: fake symbol FAKEPACA, open around the clock. */
    feed: 'iex' | 'sip' | 'test';
    symbols: string[];
    onBar: (bar: Bar) => void;
    connect?: Connect;
    sleep?: (ms: number) => Promise<void>;
    /** Failed sessions in a row before giving up. */
    maxFailures?: number;
    log?: (line: string) => void;
}

export class AlpacaBarStream {
    readonly source: string;
    private stopped = false;
    private socket: { close(): void } | null = null;

    constructor(private readonly options: StreamOptions) {
        this.source = `alpaca-${options.feed}`;
    }

    private log(line: string): void {
        (this.options.log ?? console.log)(line);
    }

    /**
     * Stream until stop() is called. Rejects on a fatal error or after too many failed
     * sessions.
     */
    async run(): Promise<void> {
        const { maxFailures = 8, sleep: wait = sleep } = this.options;
        let failures = 0;

        while (!this.stopped) {
            const { subscribed } = await this.session();

            if (this.stopped) return;

            // A session that got as far as subscribing was healthy, so the count starts over.
            failures = subscribed ? 0 : failures + 1;

            if (failures >= maxFailures)
                throw new Error(`Gave up after ${failures} failed connections in a row`);

            const delayMs = Math.min(1000 * 2 ** failures, 60_000);
            this.log(`Disconnected. Reconnecting in ${delayMs / 1000}s...`);
            await wait(delayMs);
        }
    }

    stop(): void {
        this.stopped = true;
        this.socket?.close();
    }

    /** One connection, from open to close. */
    private session(): Promise<{ subscribed: boolean }> {
        const { key, secret, feed, symbols, connect = connectWebSocket } = this.options;

        return new Promise((resolve, reject) => {
            let subscribed = false;
            let fatal: Error | null = null;

            const socket = connect(`wss://stream.data.alpaca.markets/v2/${feed}`, {
                message: (text) => {
                    // A throw here would escape the socket's event handler and crash the
                    // process, so bad input is logged and skipped.
                    let messages: unknown;

                    try {
                        messages = JSON.parse(text);
                    } catch {
                        return this.log(
                            `Skipped a message that is not JSON: ${text.slice(0, 200)}`,
                        );
                    }

                    for (const raw of Array.isArray(messages) ? messages : [messages]) {
                        const parsed = Message.safeParse(raw);

                        if (!parsed.success) continue;

                        const msg = parsed.data;

                        if (msg.T === 'success' && msg.msg === 'connected') {
                            socket.send(JSON.stringify({ action: 'auth', key, secret }));
                        } else if (msg.T === 'success' && msg.msg === 'authenticated') {
                            socket.send(
                                JSON.stringify({ action: 'subscribe', bars: symbols }),
                            );
                        } else if (msg.T === 'subscription') {
                            subscribed = true;

                            this.log(
                                `Subscribed to minute bars for ${symbols.join(', ')}`,
                            );
                        } else if (msg.T === 'b') {
                            this.deliver(raw);
                        } else if (msg.T === 'error') {
                            this.log(`Alpaca stream error ${msg.code}: ${msg.msg}`);

                            if (FATAL_CODES.has(msg.code ?? 0)) {
                                fatal = new Error(
                                    `Alpaca stream refused us (${msg.code} ${msg.msg})`,
                                );

                                socket.close();
                            }
                        }
                    }
                },
                close: () => (fatal ? reject(fatal) : resolve({ subscribed })),
            });

            this.socket = socket;
        });
    }

    private deliver(raw: unknown): void {
        const parsed = StreamBar.safeParse(raw);

        if (!parsed.success)
            return this.log(`Skipped a bar we could not read: ${JSON.stringify(raw)}`);

        const b = parsed.data;

        const bar: Bar = {
            source: this.source,
            symbol: b.S,
            interval: '1m',
            ts: new Date(b.t),
            open: b.o,
            high: b.h,
            low: b.l,
            close: b.c,
            volume: b.v,
        };

        const problem = problemWith(bar);

        if (problem)
            return this.log(
                `Skipped impossible bar for ${bar.symbol} at ${b.t}: ${problem}`,
            );

        try {
            this.options.onBar(bar);
        } catch (err) {
            // One broken handler must not take the whole stream down.
            this.log(`onBar failed: ${String(err)}`);
        }
    }
}
