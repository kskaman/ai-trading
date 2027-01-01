import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DuckDBInstance } from '@duckdb/node-api';
import contract from '../../../contracts/raw-bars.json' with { type: 'json' };
import type { Bar } from '../../src/market-data/bar.ts';
import { Lake, partitionPath, symbolDir } from '../../src/market-data/lake-writer.ts';

const bar = (day: string, close: number, overrides: Partial<Bar> = {}): Bar => ({
    source: 'alpaca-sip',
    symbol: 'AAPL',
    interval: '1d',
    ts: new Date(`${day}T05:00:00Z`),
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 100,
    ...overrides,
});

async function readFile(path: string) {
    const db = await (await DuckDBInstance.create(':memory:')).connect();

    const rows = (
        await db.runAndReadAll(
            `SELECT * FROM read_parquet('${path.replaceAll('\\', '/')}') ORDER BY ts`,
        )
    ).getRowObjectsJS();

    const schema = (
        await db.runAndReadAll(
            `DESCRIBE SELECT * FROM read_parquet('${path.replaceAll('\\', '/')}')`,
        )
    ).getRowObjectsJS();

    db.closeSync();

    return { rows, schema };
}

describe('Lake', () => {
    let dir: string;
    let lake: Lake;

    beforeEach(async () => {
        dir = mkdtempSync(join(tmpdir(), 'lake-'));
        lake = await Lake.open(dir);
    });

    afterEach(() => {
        lake.close();
        rmSync(dir, { recursive: true, force: true });
    });

    it('writes one file per source, interval, symbol and year', async () => {
        const files = await lake.write([
            bar('2023-12-29', 190),
            bar('2024-01-02', 185),
            bar('2024-01-03', 184),
        ]);

        expect(files).toBe(2);

        expect(readdirSync(join(dir, 'raw', 'alpaca-sip', '1d', 'AAPL')).sort()).toEqual([
            '2023.parquet',
            '2024.parquet',
        ]);
    });

    it('stores exactly the columns in contracts/raw_bars.json', async () => {
        await lake.write([bar('2024-01-02', 185)]);
        const { schema } = await readFile(partitionPath(dir, bar('2024-01-02', 185)));

        expect(schema.map((c) => [c.column_name, c.column_type])).toEqual(
            contract.columns.map((c) => [c.name, c.type]),
        );
    });

    it('can write the same bars twice without duplicates, and the newer copy wins', async () => {
        await lake.write([bar('2024-01-02', 185), bar('2024-01-03', 184)]);
        await lake.write([bar('2024-01-03', 999), bar('2024-01-04', 183)]);

        const { rows } = await readFile(partitionPath(dir, bar('2024-01-02', 0)));
        expect(rows.map((r) => r.close)).toEqual([185, 999, 183]);
    });

    it('reports the newest stored bar so a refresh can continue from there', async () => {
        expect(await lake.lastTimestamp('alpaca-sip', 'AAPL', '1d')).toBeNull();
        await lake.write([bar('2023-12-29', 190), bar('2024-01-03', 184)]);

        expect(await lake.lastTimestamp('alpaca-sip', 'AAPL', '1d')).toEqual(
            new Date('2024-01-03T05:00:00Z'),
        );
    });

    it('keeps crypto symbols with a slash usable as folder names', async () => {
        expect(symbolDir('BTC/USD')).toBe('BTC-USD');

        const btc = bar('2024-01-02', 42_000, {
            source: 'kraken',
            symbol: 'BTC/USD',
            volume: 0.125,
        });

        await lake.write([btc]);
        const { rows } = await readFile(partitionPath(dir, btc));
        expect(rows[0]).toMatchObject({ symbol: 'BTC/USD', volume: 0.125 });
    });
});
