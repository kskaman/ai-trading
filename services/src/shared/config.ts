/**
 * Typed settings, read once from environment variables.
 *
 * Every knob lives here so the rest of the code never touches process.env.
 * A wrong value (say ALPACA_FEED=sipp) stops the program at startup with a
 * clear message, rather than failing halfway through a download.
 */
import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';

/** The repository root: three levels up from services/src/shared. */
export const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..');

const EnvSchema = z.object({
    ALPACA_API_KEY: z.string().optional(),
    ALPACA_API_SECRET: z.string().optional(),
    /**
     * sip = every US exchange (free for data older than 15 minutes); iex = one exchange,
     * free in real time.
     */
    ALPACA_FEED: z.enum(['iex', 'sip']).default('sip'),
    CRYPTO_EXCHANGE: z.string().min(1).default('coinbase'),
    LAKE_DIR: z.string().min(1).default('data/lake'),
});

export interface Settings {
    alpaca: { key: string; secret: string } | null;
    alpacaFeed: 'iex' | 'sip';
    cryptoExchange: string;
    /** Absolute path of the data lake folder. */
    lakeDir: string;
}

/**
 * Load the repo's .env file into process.env, if it exists. Values already set in the
 * shell win.
 */
export function loadDotEnv(path = resolve(REPO_ROOT, '.env')): void {
    if (existsSync(path)) process.loadEnvFile(path);
}

/**
 * Turn raw environment variables into checked settings, or throw an error that names
 * every bad value.
 */
export function parseSettings(env: Record<string, string | undefined>): Settings {
    // An empty line like `ALPACA_API_KEY=` in .env means "not set".
    const cleaned = Object.fromEntries(
        Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ''),
    );

    const result = EnvSchema.safeParse(cleaned);

    if (!result.success)
        throw new Error(`Invalid settings:\n${z.prettifyError(result.error)}`);

    const e = result.data;

    if (Boolean(e.ALPACA_API_KEY) !== Boolean(e.ALPACA_API_SECRET)) {
        throw new Error(
            'Invalid settings: set both ALPACA_API_KEY and ALPACA_API_SECRET, or neither.',
        );
    }

    return {
        alpaca:
            e.ALPACA_API_KEY && e.ALPACA_API_SECRET
                ? { key: e.ALPACA_API_KEY, secret: e.ALPACA_API_SECRET }
                : null,
        alpacaFeed: e.ALPACA_FEED,
        cryptoExchange: e.CRYPTO_EXCHANGE,
        lakeDir: isAbsolute(e.LAKE_DIR) ? e.LAKE_DIR : resolve(REPO_ROOT, e.LAKE_DIR),
    };
}

/** The Alpaca keys, or an error telling the user how to add them. */
export function requireAlpaca(settings: Settings): { key: string; secret: string } {
    if (!settings.alpaca) {
        throw new Error(
            'Alpaca keys are missing. Copy .env.example to .env ' +
                'and fill in ALPACA_API_KEY and ALPACA_API_SECRET.',
        );
    }

    return settings.alpaca;
}
