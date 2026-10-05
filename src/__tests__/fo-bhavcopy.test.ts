import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchFoBhavcopy, parseFoBhavcopy, parseFoOptions } from '../fo-bhavcopy';
import { configureNseArchive } from '../nse-archive';
import { bytesResponse, fixture, makeZip } from './helpers/nse-mock';

// Real NSE F&O UDiFF bhavcopy of 01-10-2026, trimmed to 38 lines: 18 IDF rows
// (incl. FINNIFTY / MIDCPNIFTY / NIFTYNXT50 / NIFTYFPI), 15 IDO (10 NIFTY +
// 5 BANKNIFTY, Phase 2), 2 STF, 2 STO.
const REAL_CSV = fixture('fo-bhavcopy-20261001.csv');
const DATE = '2026-10-01';

describe('F&O bhavcopy parsing (real fixture)', () => {
  const rows = parseFoBhavcopy(REAL_CSV, DATE);

  it('keeps exactly the NIFTY and BANKNIFTY futures rows', () => {
    expect(rows).toHaveLength(6);
    expect(rows.filter((r) => r.underlying === 'NIFTY')).toHaveLength(3);
    expect(rows.filter((r) => r.underlying === 'BANKNIFTY')).toHaveLength(3);
    // IDO/STF/STO rows and the other index-futures underlyings are excluded.
    const underlyings = new Set(rows.map((r) => r.underlying));
    for (const u of ['FINNIFTY', 'MIDCPNIFTY', 'NIFTYFPI', 'NIFTYNXT50', 'ABCAPITAL']) {
      expect(underlyings.has(u)).toBe(false);
    }
  });

  it('maps the UDiFF columns by header name', () => {
    const near = rows.find((r) => r.underlying === 'NIFTY' && r.expiryDate === '2026-10-27');
    expect(near).toEqual({
      tradeDate: DATE,
      underlying: 'NIFTY',
      expiryDate: '2026-10-27',
      open: 22630,
      high: 22702.4,
      low: 22321,
      close: 22530.3,
      settlementPrice: 22530.3,
      volume: 89334,
      turnover: 130664618181.5,
      openInterest: 19155955,
      oiChange: 1140880,
      lotSize: 65,
      underlyingPrice: 22421.95,
    });
    const bank = rows.find((r) => r.underlying === 'BANKNIFTY');
    expect(bank?.lotSize).toBe(30);
  });

  it('keeps a negative ChngInOpnIntrst', () => {
    const oct = rows.find((r) => r.underlying === 'BANKNIFTY' && r.expiryDate === '2026-10-27');
    expect(oct?.oiChange).toBe(-48780);
  });

  it('throws naming the missing consumed column(s)', () => {
    const doctored = REAL_CSV.replace('SttlmPric', 'SettlePric');
    expect(() => parseFoBhavcopy(doctored, DATE)).toThrow(/missing column\(s\) SttlmPric/);
  });

  it('throws when a data row is for a different date', () => {
    expect(() => parseFoBhavcopy(REAL_CSV, '2026-10-02')).toThrow(/TradDt 2026-10-01/);
  });

  it('throws when an underlying has fewer than 3 rows', () => {
    const lines = REAL_CSV.split('\n');
    const trimmed = [lines[0], ...lines.slice(1).filter((l) => !l.includes(',NIFTY,'))];
    expect(() => parseFoBhavcopy(trimmed.join('\n'), DATE)).toThrow(/only 0 NIFTY futures/);
  });
});

describe('parseFoOptions (real fixture)', () => {
  const rows = parseFoOptions(REAL_CSV, DATE);

  it('keeps exactly the NIFTY and BANKNIFTY IDO rows', () => {
    expect(rows).toHaveLength(15);
    expect(rows.filter((r) => r.underlying === 'NIFTY')).toHaveLength(10);
    expect(rows.filter((r) => r.underlying === 'BANKNIFTY')).toHaveLength(5);
    // IDF/STF/STO rows are excluded.
    const underlyings = new Set(rows.map((r) => r.underlying));
    expect(underlyings).toEqual(new Set(['NIFTY', 'BANKNIFTY']));
  });

  it('maps the UDiFF columns by header name, strike and option type included', () => {
    const atm = rows.find(
      (r) => r.underlying === 'NIFTY' && r.strike === 22400 && r.optionType === 'CE',
    );
    expect(atm).toEqual({
      tradeDate: DATE,
      underlying: 'NIFTY',
      expiryDate: '2026-10-19',
      strike: 22400,
      optionType: 'CE',
      close: 339.8,
      settlementPrice: 339.8,
      volume: 2000,
      openInterest: 15000,
      oiChange: 2500,
      underlyingPrice: 22421.95,
    });
    const pe = rows.find(
      (r) => r.underlying === 'NIFTY' && r.strike === 23050 && r.optionType === 'PE',
    );
    expect(pe?.oiChange).toBe(-650); // negative ChngInOpnIntrst survives
    expect(pe?.settlementPrice).toBe(604.1);
  });

  it('throws naming the missing consumed column(s)', () => {
    const doctored = REAL_CSV.replace('StrkPric', 'StrikePric');
    expect(() => parseFoOptions(doctored, DATE)).toThrow(/missing column\(s\) StrkPric/);
  });

  it('throws when a data row is for a different date', () => {
    expect(() => parseFoOptions(REAL_CSV, '2026-10-02')).toThrow(/TradDt 2026-10-01/);
  });

  it('throws on zero index-option rows in a file that still has futures rows', () => {
    const lines = REAL_CSV.split('\n');
    const noIdo = [lines[0], ...lines.slice(1).filter((l) => !l.includes(',IDO,'))];
    expect(() => parseFoOptions(noIdo.join('\n'), DATE)).toThrow(/format break/);
  });

  it('does not throw on an empty file (no futures rows either)', () => {
    expect(parseFoOptions(`${REAL_CSV.split('\n')[0] ?? ''}\n`, DATE)).toEqual([]);
  });
});

describe('fetchFoBhavcopy', () => {
  let dir: string;
  let calls: string[];
  let status: number;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nse-fo-bhav-'));
    calls = [];
    status = 200;
    configureNseArchive({ minIntervalMs: 0, retryDelaysMs: [] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        return status === 200
          ? bytesResponse(200, makeZip('fo.csv', REAL_CSV))
          : bytesResponse(status, 'nf');
      }),
    );
  });
  afterEach(() => {
    configureNseArchive();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  });

  it('fetches the zip, caches the raw CSV, and serves the second read from cache', async () => {
    const first = await fetchFoBhavcopy(DATE, dir);
    const second = await fetchFoBhavcopy(DATE, dir);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('content/fo/BhavCopy_NSE_FO_0_0_0_20261001_F_0000.csv.zip');
    expect(first?.cached).toBe(false);
    expect(second?.cached).toBe(true);
    expect(second?.data).toEqual(first?.data);
    // The raw CSV rides along so the options pass can re-parse the same read.
    expect(second?.csv).toBe(first?.csv);
    expect(parseFoOptions(second?.csv ?? '', DATE)).toHaveLength(15);
    expect(existsSync(join(dir, 'fo_20261001.csv.gz'))).toBe(true);
  });

  it('remembers an old 404 as a holiday and never re-requests it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-20T12:00:00Z')); // > 7 days after DATE
    status = 404;
    expect(await fetchFoBhavcopy(DATE, dir)).toBeNull();
    expect(existsSync(join(dir, 'fo_20261001.csv.gz.404'))).toBe(true);
    expect(await fetchFoBhavcopy(DATE, dir)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('does not remember a recent 404 — the file may still be published', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-01T12:00:00Z'));
    status = 404;
    expect(await fetchFoBhavcopy(DATE, dir)).toBeNull();
    expect(existsSync(join(dir, 'fo_20261001.csv.gz.404'))).toBe(false);
  });
});
