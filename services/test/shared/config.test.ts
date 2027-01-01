import { describe, expect, it } from 'vitest';
import { parseSettings, REPO_ROOT, requireAlpaca } from '../../src/shared/config.ts';

describe('parseSettings', () => {
    it('fills in defaults', () => {
        const s = parseSettings({});

        expect(s).toMatchObject({
            alpaca: null,
            alpacaFeed: 'sip',
            cryptoExchange: 'coinbase',
        });

        expect(s.lakeDir.startsWith(REPO_ROOT)).toBe(true);
    });

    it('treats an empty value as unset', () => {
        expect(
            parseSettings({ ALPACA_API_KEY: '', ALPACA_API_SECRET: ' ' }).alpaca,
        ).toBeNull();
    });

    it('names the bad value', () => {
        expect(() => parseSettings({ ALPACA_FEED: 'sipp' })).toThrow(/ALPACA_FEED/);
    });

    it('refuses a key without its secret', () => {
        expect(() => parseSettings({ ALPACA_API_KEY: 'abc' })).toThrow(/both/);
    });

    it('explains how to add missing keys', () => {
        expect(() => requireAlpaca(parseSettings({}))).toThrow(/\.env\.example/);
    });
});
