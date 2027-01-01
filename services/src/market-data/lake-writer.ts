/**
 * Writes bars into the raw zone of the data lake: plain Parquet files on disk.
 *
 *   data/lake/raw/{source}/{interval}/{symbol_dir}/{year}.parquet
 *
 * DuckDB runs inside this process (no server) and does the Parquet work.
 * Writing the same bars twice is harmless: each file is rebuilt with one row
 * per timestamp, keeping the newest copy. Readers never see a half-written
 * file, because we write to a temporary file and then rename it into place.
 */
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DuckDBInstance, timestampValue, type DuckDBConnection } from '@duckdb/node-api';
import contract from '../../../contracts/raw-bars.json' with { type: 'json' };
import type { Bar, Interval } from './bar.ts';

/**
 * Folder-safe symbol: "BTC/USD" becomes "BTC-USD". The real symbol is still stored inside
 * the file.
 */
export function symbolDir(symbol: string): string {
    return symbol.replace(/[^A-Za-z0-9._-]/g, '-');
}

export function partitionPath(
    lakeDir: string,
    bar: Pick<Bar, 'source' | 'interval' | 'symbol' | 'ts'>,
): string {
    return join(
        lakeDir,
        'raw',
        bar.source,
        bar.interval,
        symbolDir(bar.symbol),
        `${bar.ts.getUTCFullYear()}.parquet`,
    );
}

/** DuckDB wants forward slashes and single quotes doubled inside a SQL string. */
const sqlPath = (path: string) => `'${path.replaceAll('\\', '/').replaceAll("'", "''")}'`;

const COLUMNS = contract.columns.map((c) => `${c.name} ${c.type}`).join(', ');

export class Lake {
    private constructor(
        readonly dir: string,
        private readonly instance: DuckDBInstance,
        private readonly db: DuckDBConnection,
    ) {}

    static async open(dir: string): Promise<Lake> {
        const instance = await DuckDBInstance.create(':memory:');

        return new Lake(dir, instance, await instance.connect());
    }

    /** Store bars; returns how many files were rewritten. */
    async write(bars: Bar[]): Promise<number> {
        const groups = Map.groupBy(bars, (bar) => partitionPath(this.dir, bar));

        for (const [path, group] of groups) await this.upsertFile(path, group);

        return groups.size;
    }

    /** Open time of the newest stored bar, or null if we have none. */
    async lastTimestamp(
        source: string,
        symbol: string,
        interval: Interval,
    ): Promise<Date | null> {
        const folder = dirname(
            partitionPath(this.dir, { source, symbol, interval, ts: new Date(0) }),
        );

        if (
            !existsSync(folder) ||
            !readdirSync(folder).some((f) => f.endsWith('.parquet'))
        )
            return null;

        const reader = await this.db.runAndReadAll(
            `SELECT epoch_ms(max(ts)) AS ms ` +
                `FROM read_parquet(${sqlPath(join(folder, '*.parquet'))})`,
        );

        const ms = reader.getRowObjectsJS()[0]?.ms;

        return ms == null ? null : new Date(Number(ms));
    }

    close(): void {
        this.db.closeSync();
        this.instance.closeSync();
    }

    private async upsertFile(path: string, bars: Bar[]): Promise<void> {
        await this.db.run(`CREATE OR REPLACE TEMP TABLE incoming (${COLUMNS})`);
        const appender = await this.db.createAppender('incoming');
        const ingestedAt = timestampValue(BigInt(Date.now()) * 1000n);

        for (const bar of bars) {
            appender.appendVarchar(bar.source);
            appender.appendVarchar(bar.symbol);
            appender.appendVarchar(bar.interval);
            // DuckDB counts microseconds
            appender.appendTimestamp(timestampValue(BigInt(bar.ts.getTime()) * 1000n));
            appender.appendDouble(bar.open);
            appender.appendDouble(bar.high);
            appender.appendDouble(bar.low);
            appender.appendDouble(bar.close);
            appender.appendDouble(bar.volume);
            appender.appendTimestamp(ingestedAt);
            appender.endRow();
        }

        appender.closeSync();

        const existing = existsSync(path)
            ? `UNION ALL BY NAME SELECT * FROM read_parquet(${sqlPath(path)})`
            : '';

        const temp = `${path}.tmp`;
        mkdirSync(dirname(path), { recursive: true });

        await this.db.run(`
      COPY (
        SELECT * FROM (SELECT * FROM incoming ${existing})
        QUALIFY row_number() OVER (PARTITION BY ts ORDER BY ingested_at DESC) = 1
        ORDER BY ts
      ) TO ${sqlPath(temp)} (FORMAT parquet, COMPRESSION zstd)`);

        // Atomic on the same disk: readers see the old file or the new one,
        // never half of one.
        renameSync(temp, path);
    }
}
