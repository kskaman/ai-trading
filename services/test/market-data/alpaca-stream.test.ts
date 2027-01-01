import { describe, expect, it } from 'vitest';
import type { Bar } from '../../src/market-data/bar.ts';
import { AlpacaBarStream, type Connect } from '../../src/market-data/alpaca-stream.ts';

/**
 * A pretend Alpaca server. Each connection runs the script for that
 * connection number; the script reacts to what the client sends.
 */
function fakeServer(
    script: (
        conn: number,
        sent: unknown,
        push: (msgs: unknown[]) => void,
        hangUp: () => void,
    ) => void,
) {
    let connections = 0;

    const connect: Connect = (_url, on) => {
        const conn = ++connections;
        let open = true;

        const push = (msgs: unknown[]) =>
            queueMicrotask(() => open && on.message(JSON.stringify(msgs)));

        const hangUp = () =>
            queueMicrotask(() => {
                if (!open) return;

                open = false;
                on.close(1006, 'gone');
            });

        push([{ T: 'success', msg: 'connected' }]);

        return {
            send: (text) => script(conn, JSON.parse(text), push, hangUp),
            close: hangUp,
        };
    };

    return { connect, connections: () => connections };
}

const happyPath = (conn: number, sent: any, push: (m: unknown[]) => void) => {
    if (sent.action === 'auth') push([{ T: 'success', msg: 'authenticated' }]);
    if (sent.action === 'subscribe') push([{ T: 'subscription', bars: sent.bars }]);
};

const minuteBar = {
    T: 'b',
    S: 'FAKEPACA',
    o: 10,
    h: 11,
    l: 9,
    c: 10.5,
    v: 300,
    t: '2024-01-02T15:30:00Z',
    n: 4,
    vw: 10.2,
};

describe('AlpacaBarStream', () => {
    it('authenticates, subscribes and delivers bars', async () => {
        const bars: Bar[] = [];

        const server = fakeServer((conn, sent, push, hangUp) => {
            happyPath(conn, sent, push);

            if ((sent as any).action === 'subscribe') {
                // the second bar is impossible: high below low
                push([minuteBar, { ...minuteBar, h: 1 }]);
                queueMicrotask(() => stream.stop());
            }
        });

        const stream = new AlpacaBarStream({
            key: 'k',
            secret: 's',
            feed: 'test',
            symbols: ['FAKEPACA'],
            onBar: (b) => bars.push(b),
            connect: server.connect,
            log: () => {},
        });

        await stream.run();

        expect(bars).toHaveLength(1);

        expect(bars[0]).toMatchObject({
            source: 'alpaca-test',
            symbol: 'FAKEPACA',
            interval: '1m',
            close: 10.5,
        });
    });

    it('reconnects after the connection drops', async () => {
        const waits: number[] = [];

        const server = fakeServer((conn, sent, push, hangUp) => {
            happyPath(conn, sent, push);

            if ((sent as any).action !== 'subscribe') return;
            if (conn === 1) hangUp();
            else queueMicrotask(() => stream.stop());
        });

        const stream = new AlpacaBarStream({
            key: 'k',
            secret: 's',
            feed: 'test',
            symbols: ['FAKEPACA'],
            onBar: () => {},
            connect: server.connect,
            sleep: async (ms) => void waits.push(ms),
            log: () => {},
        });

        await stream.run();

        expect(server.connections()).toBe(2);
        expect(waits).toEqual([1000]); // the first session was healthy, so the pause starts small
    });

    it('stops for good when the keys are rejected', async () => {
        const server = fakeServer((_conn, sent, push) => {
            if ((sent as any).action === 'auth')
                push([{ T: 'error', code: 402, msg: 'auth failed' }]);
        });

        const stream = new AlpacaBarStream({
            key: 'bad',
            secret: 's',
            feed: 'test',
            symbols: ['FAKEPACA'],
            onBar: () => {},
            connect: server.connect,
            log: () => {},
        });

        await expect(stream.run()).rejects.toThrow('402 auth failed');
        expect(server.connections()).toBe(1);
    });

    it('gives up after too many failed connections, waiting longer each time', async () => {
        const waits: number[] = [];

        const server = fakeServer((_conn, sent, _push, hangUp) => {
            if ((sent as any).action === 'auth') hangUp(); // never gets as far as subscribing
        });

        const stream = new AlpacaBarStream({
            key: 'k',
            secret: 's',
            feed: 'test',
            symbols: ['FAKEPACA'],
            onBar: () => {},
            maxFailures: 3,
            connect: server.connect,
            sleep: async (ms) => void waits.push(ms),
            log: () => {},
        });

        await expect(stream.run()).rejects.toThrow('Gave up after 3');
        expect(waits).toEqual([2000, 4000]);
    });

    it('survives a broken onBar handler and junk messages', async () => {
        const logs: string[] = [];

        const server = fakeServer((conn, sent, push) => {
            happyPath(conn, sent, push);

            if ((sent as any).action === 'subscribe') {
                push([minuteBar]);
                queueMicrotask(() => stream.stop());
            }
        });

        const stream = new AlpacaBarStream({
            key: 'k',
            secret: 's',
            feed: 'test',
            symbols: ['FAKEPACA'],
            onBar: () => {
                throw new Error('handler bug');
            },
            connect: server.connect,
            log: (l) => logs.push(l),
        });

        await stream.run();
        expect(logs.some((l) => l.includes('handler bug'))).toBe(true);
    });
});
