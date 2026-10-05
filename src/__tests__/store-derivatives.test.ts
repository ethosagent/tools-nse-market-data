// MarketDataStore derivatives methods (Lane B): raw upserts, derived summaries,
// catch-up sync. ':memory:' stores; no live network — fetch is stubbed with the
// Lane A fixtures.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Database as DatabaseType } from 'node-sqlite3-wasm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OptionSummary } from '../derivatives';
import type { FoFuturesRow } from '../fo-bhavcopy';
import { parseFoBhavcopy, parseFoOptions } from '../fo-bhavcopy';
import { configureNseArchive, weekdaysBetween } from '../nse-archive';
import type { ParticipantOiRow } from '../participant-oi';
import { parseParticipantOi } from '../participant-oi';
import type {
  DerivativesFuturesDbRow,
  DerivativesMarketSummaryDbRow,
  DerivativesOptionsDbRow,
  DerivativesParticipantSummaryDbRow,
} from '../schema';
import { MarketDataStore, OPTIONS_PARSER_VERSION } from '../store';
import { bytesResponse, fixture, makeZip } from './helpers/nse-mock';

const FO_CSV = fixture('fo-bhavcopy-20261001.csv');
const POI_CSV = fixture('fao-participant-oi-20261001.csv');
const FO_ROWS = parseFoBhavcopy(FO_CSV, '2026-10-01');
const POI_ROWS = parseParticipantOi(POI_CSV, '2026-10-01');
const OPT_ROWS = parseFoOptions(FO_CSV, '2026-10-01');

/** Read raw rows through the store's own handle (':memory:' has no second connection). */
function dbAll<T>(store: MarketDataStore, sql: string, params: Array<string | number> = []): T[] {
  const db = (store as unknown as { db: DatabaseType }).db;
  const stmt = db.prepare(sql);
  const rows = (params.length > 0 ? stmt.all(params) : stmt.all()) as unknown as T[];
  stmt.finalize();
  return rows;
}

/** Execute a write statement through the store's own handle. */
function dbRun(store: MarketDataStore, sql: string, params: Array<string | number> = []): void {
  const db = (store as unknown as { db: DatabaseType }).db;
  const stmt = db.prepare(sql);
  if (params.length > 0) stmt.run(params);
  else stmt.run();
  stmt.finalize();
}

/** Reach the private option-summary writer (same spirit as the db handle above). */
function writeOptionSummary(
  store: MarketDataStore,
  tradeDate: string,
  underlying: string,
  summary: Partial<OptionSummary>,
): void {
  const priv = store as unknown as {
    updateOptionSummaryColumns(d: string, u: string, s: OptionSummary): void;
  };
  priv.updateOptionSummaryColumns(tradeDate, underlying, {
    pcrOiNear: null,
    pcrOiAll: null,
    pcrVolume: null,
    atmIv: null,
    highestCallOiStrike: null,
    highestPutOiStrike: null,
    largestFreshCallOiStrike: null,
    largestFreshPutOiStrike: null,
    callUnwindingAboveSpot: null,
    putUnwindingBelowSpot: null,
    maxPain: null,
    ...summary,
  });
}

function fut(o: {
  tradeDate: string;
  expiryDate: string;
  close: number;
  openInterest: number;
  oiChange: number;
  underlying?: string;
  underlyingPrice?: number;
}): FoFuturesRow {
  return {
    tradeDate: o.tradeDate,
    underlying: o.underlying ?? 'NIFTY',
    expiryDate: o.expiryDate,
    open: o.close,
    high: o.close,
    low: o.close,
    close: o.close,
    settlementPrice: o.close,
    volume: 100,
    turnover: 1e9,
    openInterest: o.openInterest,
    oiChange: o.oiChange,
    lotSize: 65,
    underlyingPrice: o.underlyingPrice ?? 22000,
  };
}

function poi(
  tradeDate: string,
  participantType: ParticipantOiRow['participantType'],
  instrumentBucket: ParticipantOiRow['instrumentBucket'],
  longContracts: number,
  shortContracts: number,
): ParticipantOiRow {
  return { tradeDate, participantType, instrumentBucket, longContracts, shortContracts };
}

describe('upsertDerivativesFutures', () => {
  let store: MarketDataStore;
  beforeEach(() => {
    store = new MarketDataStore(':memory:');
  });
  afterEach(() => {
    vi.useRealTimers();
    store.close();
  });

  it('assigns near/next/far per trade_date + underlying group', () => {
    expect(store.upsertDerivativesFutures(FO_ROWS)).toBe(6);
    const rows = dbAll<{ underlying: string; expiry_date: string; contract_month: string }>(
      store,
      'SELECT underlying, expiry_date, contract_month FROM derivatives_futures_daily ORDER BY underlying, expiry_date',
    );
    expect(rows).toEqual([
      { underlying: 'BANKNIFTY', expiry_date: '2026-10-27', contract_month: 'near' },
      { underlying: 'BANKNIFTY', expiry_date: '2026-11-23', contract_month: 'next' },
      { underlying: 'BANKNIFTY', expiry_date: '2026-12-29', contract_month: 'far' },
      { underlying: 'NIFTY', expiry_date: '2026-10-27', contract_month: 'near' },
      { underlying: 'NIFTY', expiry_date: '2026-11-23', contract_month: 'next' },
      { underlying: 'NIFTY', expiry_date: '2026-12-29', contract_month: 'far' },
    ]);
  });

  it('joins spot from ohlcv_daily and falls back to UndrlygPric without one', () => {
    store.insertOhlcv([
      {
        symbol: '^NSEI',
        date: '2026-10-01',
        open: 22400,
        high: 22450,
        low: 22350,
        close: 22400,
        volume: 0,
        adjClose: null,
      },
    ]);
    store.upsertDerivativesFutures(FO_ROWS);
    const [nifty] = dbAll<DerivativesFuturesDbRow>(
      store,
      "SELECT * FROM derivatives_futures_daily WHERE underlying = 'NIFTY' AND contract_month = 'near'",
    );
    // settlement 22530.30 − seeded ^NSEI close 22400
    expect(nifty?.spot_close).toBe(22400);
    expect(nifty?.basis_points).toBeCloseTo(130.3, 6);
    expect(nifty?.basis_pct).toBeCloseTo((130.3 / 22400) * 100, 6);
    // No ^NSEBANK bar seeded → UndrlygPric fallback.
    const [bank] = dbAll<DerivativesFuturesDbRow>(
      store,
      "SELECT * FROM derivatives_futures_daily WHERE underlying = 'BANKNIFTY' AND contract_month = 'near'",
    );
    expect(bank?.spot_close).toBe(54450.75);
    expect(bank?.basis_points).toBeCloseTo(54794.8 - 54450.75, 6);
    expect(bank?.source).toBe('nse_fo_bhavcopy');
    expect(bank?.source_ref).toBe('BhavCopy_NSE_FO_0_0_0_20261001_F_0000.csv.zip');
    expect(bank?.quality_flag).toBe('final');
  });

  it('re-upsert is idempotent: row count stable, fetched_at refreshed', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-01T20:00:00Z'));
    store.upsertDerivativesFutures(FO_ROWS);
    vi.setSystemTime(new Date('2026-10-02T06:00:00Z'));
    expect(store.upsertDerivativesFutures(FO_ROWS)).toBe(6);
    const rows = dbAll<{ n: number }>(store, 'SELECT COUNT(*) AS n FROM derivatives_futures_daily');
    expect(rows[0]?.n).toBe(6);
    const [row] = dbAll<DerivativesFuturesDbRow>(
      store,
      'SELECT * FROM derivatives_futures_daily LIMIT 1',
    );
    expect(row?.fetched_at).toBe('2026-10-02T06:00:00.000Z');
  });
});

describe('upsertParticipantOi', () => {
  let store: MarketDataStore;
  beforeEach(() => {
    store = new MarketDataStore(':memory:');
  });
  afterEach(() => store.close());

  it('derives net_contracts and long_short_ratio per row', () => {
    expect(store.upsertParticipantOi(POI_ROWS)).toBe(24);
    const [fii] = dbAll<{
      net_contracts: number;
      long_short_ratio: number;
      source: string;
      source_ref: string;
    }>(
      store,
      `SELECT net_contracts, long_short_ratio, source, source_ref
       FROM derivatives_participant_oi_daily
       WHERE participant_type = 'FII' AND instrument_bucket = 'INDEX_FUTURES'`,
    );
    expect(fii?.net_contracts).toBe(29605 - 339779);
    expect(fii?.long_short_ratio).toBeCloseTo(29605 / 339779, 10);
    expect(fii?.source).toBe('nse_participant_oi');
    expect(fii?.source_ref).toBe('fao_participant_oi_01102026.csv');
  });

  it('stores a NULL ratio when short is 0', () => {
    store.upsertParticipantOi([poi('2026-10-01', 'DII', 'INDEX_CALLS', 5, 0)]);
    const [row] = dbAll<{ net_contracts: number; long_short_ratio: number | null }>(
      store,
      'SELECT net_contracts, long_short_ratio FROM derivatives_participant_oi_daily',
    );
    expect(row?.net_contracts).toBe(5);
    expect(row?.long_short_ratio).toBeNull();
  });
});

describe('upsertDerivativesOptions — retention + IV (Phase 2)', () => {
  let store: MarketDataStore;
  beforeEach(() => {
    store = new MarketDataStore(':memory:');
    store.upsertDerivativesFutures(FO_ROWS); // futures settlements feed the IV forward fallback
  });
  afterEach(() => store.close());

  it('retains only the nearest two expiries within ±10% of spot — 9 of 15 fixture rows', () => {
    expect(OPT_ROWS).toHaveLength(15);
    expect(store.upsertDerivativesOptions(OPT_ROWS)).toBe(9);
    const rows = dbAll<DerivativesOptionsDbRow>(
      store,
      'SELECT * FROM derivatives_options_daily ORDER BY underlying, expiry_date, strike, option_type',
    );
    expect(rows.map((r) => [r.underlying, r.expiry_date, r.strike, r.option_type])).toEqual([
      // BANKNIFTY spot 54450.75: band [49005.68, 59895.83], expiries 10-27 + 11-23.
      ['BANKNIFTY', '2026-10-27', 54500, 'CE'],
      ['BANKNIFTY', '2026-10-27', 54500, 'PE'],
      ['BANKNIFTY', '2026-11-23', 54000, 'PE'],
      // NIFTY spot 22421.95: band [20179.76, 24664.15], expiries 10-19 + 10-27.
      // Pruned: 24950 CE/PE (outside band), 12-29 CE/PE (third expiry), BN 60500 CE, BN 12-29 CE.
      ['NIFTY', '2026-10-19', 22350, 'CE'],
      ['NIFTY', '2026-10-19', 22350, 'PE'],
      ['NIFTY', '2026-10-19', 22400, 'CE'],
      ['NIFTY', '2026-10-19', 22400, 'PE'],
      ['NIFTY', '2026-10-19', 23050, 'PE'],
      ['NIFTY', '2026-10-27', 20750, 'PE'],
    ]);
  });

  it('stores a computed IV on every retained row, labeled with the parser version', () => {
    store.upsertDerivativesOptions(OPT_ROWS);
    const rows = dbAll<DerivativesOptionsDbRow>(store, 'SELECT * FROM derivatives_options_daily');
    for (const r of rows) {
      expect(r.parser_version).toBe(OPTIONS_PARSER_VERSION);
      expect(r.source).toBe('nse_fo_bhavcopy');
      expect(r.source_ref).toBe('BhavCopy_NSE_FO_0_0_0_20261001_F_0000.csv.zip');
      expect(r.quality_flag).toBe('final');
      expect(r.implied_volatility).not.toBeNull();
      expect(r.implied_volatility ?? 0).toBeGreaterThan(0.01);
      expect(r.implied_volatility ?? 9).toBeLessThan(1);
    }
    // ATM pair priced parity-consistently at ~15 vol (forward 22480 = 22400 + C − P).
    const [ce] = rows.filter((r) => r.strike === 22400 && r.option_type === 'CE');
    const [pe] = rows.filter((r) => r.strike === 22400 && r.option_type === 'PE');
    expect(ce?.implied_volatility ?? 0).toBeCloseTo(0.15, 2);
    expect(pe?.implied_volatility ?? 0).toBeCloseTo(0.15, 2);
  });

  it('re-upsert is idempotent: row count stable', () => {
    store.upsertDerivativesOptions(OPT_ROWS);
    expect(store.upsertDerivativesOptions(OPT_ROWS)).toBe(9);
    const n = dbAll<{ n: number }>(store, 'SELECT COUNT(*) AS n FROM derivatives_options_daily');
    expect(n[0]?.n).toBe(9);
  });
});

describe('updateOptionSummaryColumns (via options pass)', () => {
  let store: MarketDataStore;
  beforeEach(() => {
    store = new MarketDataStore(':memory:');
  });
  afterEach(() => store.close());

  it('inserts a minimal summary row when the futures pass has not created it', () => {
    writeOptionSummary(store, '2026-10-01', 'NIFTY', { atmIv: 0.15, maxPain: 22400 });
    const [row] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      'SELECT * FROM derivatives_market_summary_daily',
    );
    expect(row?.trade_date).toBe('2026-10-01');
    expect(row?.atm_iv).toBe(0.15);
    expect(row?.max_pain).toBe(22400);
    expect(row?.atm_iv_change).toBeNull(); // no previous day
    expect(row?.futures_positioning_state).toBeNull(); // futures columns untouched
  });

  it('atm_iv_change = today − previous stored atm_iv; null when either side is null', () => {
    writeOptionSummary(store, '2026-10-01', 'NIFTY', { atmIv: 0.15 });
    writeOptionSummary(store, '2026-10-02', 'NIFTY', { atmIv: 0.17 });
    writeOptionSummary(store, '2026-10-05', 'NIFTY', { atmIv: null });
    writeOptionSummary(store, '2026-10-06', 'NIFTY', { atmIv: 0.2 });
    const byDate = new Map(
      dbAll<DerivativesMarketSummaryDbRow>(
        store,
        'SELECT * FROM derivatives_market_summary_daily',
      ).map((r) => [r.trade_date, r]),
    );
    expect(byDate.get('2026-10-02')?.atm_iv_change).toBeCloseTo(0.02, 10);
    expect(byDate.get('2026-10-05')?.atm_iv_change).toBeNull(); // today null
    expect(byDate.get('2026-10-06')?.atm_iv_change).toBeNull(); // previous (10-05) null
  });

  it('keeps per-underlying IV histories separate', () => {
    writeOptionSummary(store, '2026-10-01', 'BANKNIFTY', { atmIv: 0.3 });
    writeOptionSummary(store, '2026-10-02', 'NIFTY', { atmIv: 0.15 });
    const [nifty] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'NIFTY'",
    );
    expect(nifty?.atm_iv_change).toBeNull(); // BANKNIFTY's 0.3 is not NIFTY history
  });
});

describe('computeDerivativesSummaries — market summary', () => {
  const E1 = '2026-02-24';
  const E2 = '2026-03-31';
  const E3 = '2026-04-28';
  let store: MarketDataStore;
  let byDate: Map<string, DerivativesMarketSummaryDbRow>;

  beforeEach(() => {
    store = new MarketDataStore(':memory:');
    store.upsertDerivativesFutures([
      // 8 days before expiry
      fut({
        tradeDate: '2026-02-16',
        expiryDate: E1,
        close: 100,
        openInterest: 10000,
        oiChange: 0,
      }),
      fut({ tradeDate: '2026-02-16', expiryDate: E2, close: 104, openInterest: 5000, oiChange: 0 }),
      fut({ tradeDate: '2026-02-16', expiryDate: E3, close: 102, openInterest: 1000, oiChange: 0 }),
      // 7 days: single-contract classification
      fut({
        tradeDate: '2026-02-17',
        expiryDate: E1,
        close: 102,
        openInterest: 10500,
        oiChange: 500,
      }),
      fut({
        tradeDate: '2026-02-17',
        expiryDate: E2,
        close: 104,
        openInterest: 5100,
        oiChange: 100,
      }),
      fut({ tradeDate: '2026-02-17', expiryDate: E3, close: 102, openInterest: 1000, oiChange: 0 }),
      // 6 days: expiry week begins — combined near+next rule
      fut({
        tradeDate: '2026-02-18',
        expiryDate: E1,
        close: 101,
        openInterest: 10000,
        oiChange: -500,
      }),
      fut({
        tradeDate: '2026-02-18',
        expiryDate: E2,
        close: 104,
        openInterest: 5600,
        oiChange: 500,
      }),
      fut({ tradeDate: '2026-02-18', expiryDate: E3, close: 102, openInterest: 1000, oiChange: 0 }),
      // rollover days
      fut({
        tradeDate: '2026-02-19',
        expiryDate: E1,
        close: 101,
        openInterest: 9000,
        oiChange: -1000,
      }),
      fut({
        tradeDate: '2026-02-19',
        expiryDate: E2,
        close: 104,
        openInterest: 6500,
        oiChange: 900,
      }),
      fut({
        tradeDate: '2026-02-20',
        expiryDate: E1,
        close: 100,
        openInterest: 8000,
        oiChange: -1000,
      }),
      fut({
        tradeDate: '2026-02-20',
        expiryDate: E2,
        close: 104,
        openInterest: 7400,
        oiChange: 900,
      }),
      fut({
        tradeDate: '2026-02-23',
        expiryDate: E1,
        close: 100,
        openInterest: 6000,
        oiChange: -2000,
      }),
      fut({
        tradeDate: '2026-02-23',
        expiryDate: E2,
        close: 104,
        openInterest: 9300,
        oiChange: 1900,
      }),
      // expiry day: E2's close is 104 here — the roll comparison anchor
      fut({
        tradeDate: '2026-02-24',
        expiryDate: E1,
        close: 100,
        openInterest: 3000,
        oiChange: -3000,
      }),
      fut({
        tradeDate: '2026-02-24',
        expiryDate: E2,
        close: 104,
        openInterest: 12200,
        oiChange: 2900,
      }),
      // day after expiry: near is now E2
      fut({
        tradeDate: '2026-02-25',
        expiryDate: E2,
        close: 106.08,
        openInterest: 12500,
        oiChange: 300,
      }),
      fut({
        tradeDate: '2026-02-25',
        expiryDate: E3,
        close: 106,
        openInterest: 1500,
        oiChange: 200,
      }),
      // BANKNIFTY: only one contract listed → combined rule falls back to single
      fut({
        tradeDate: '2026-02-17',
        expiryDate: E1,
        close: 200,
        openInterest: 1000,
        oiChange: 0,
        underlying: 'BANKNIFTY',
        underlyingPrice: 200,
      }),
      fut({
        tradeDate: '2026-02-18',
        expiryDate: E1,
        close: 204,
        openInterest: 1100,
        oiChange: 100,
        underlying: 'BANKNIFTY',
        underlyingPrice: 200,
      }),
    ]);
    const result = store.computeDerivativesSummaries({ from: '2026-02-16', to: '2026-02-25' });
    expect(result).toEqual({ marketRows: 10, participantRows: 0 });
    byDate = new Map(
      dbAll<DerivativesMarketSummaryDbRow>(
        store,
        "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'NIFTY'",
      ).map((r) => [r.trade_date, r]),
    );
  });
  afterEach(() => store.close());

  it('first day has no previous same-expiry close → NULL change, neutral', () => {
    const d = byDate.get('2026-02-16');
    expect(d?.futures_price_change_pct).toBeNull();
    expect(d?.futures_positioning_state).toBe('neutral');
    expect(d?.days_to_expiry).toBe(8);
    expect(d?.expiry_week).toBe(0);
  });

  it('outside expiry week: single-contract classification', () => {
    const d = byDate.get('2026-02-17');
    expect(d?.futures_price_change_pct).toBeCloseTo(2.0, 10); // 102 vs 100
    expect(d?.futures_oi_change_pct).toBeCloseTo(5.0, 10); // 500 / 10000
    expect(d?.futures_positioning_state).toBe('long_buildup');
    expect(d?.positioning_state_basis).toBe('single');
    expect(d?.days_to_expiry).toBe(7);
    expect(d?.expiry_week).toBe(0);
  });

  it('within 6 calendar days of expiry: combined near+next OI delta', () => {
    const d = byDate.get('2026-02-18');
    expect(d?.expiry_week).toBe(1);
    expect(d?.days_to_expiry).toBe(6);
    expect(d?.positioning_state_basis).toBe('combined');
    // Column keeps the near-only figure: −500 / (10000 − (−500)).
    expect(d?.futures_oi_change_pct).toBeCloseTo((-500 / 10500) * 100, 10);
    // Combined delta is −500 + 500 = 0 → below the OI noise threshold → neutral,
    // even though the near contract alone shed 4.8% of its OI.
    expect(d?.futures_positioning_state).toBe('neutral');
  });

  it('across the roll, price change compares the SAME expiry, not near-vs-near', () => {
    const d = byDate.get('2026-02-25');
    // E2 close 106.08 vs E2's 104 on 02-24 = +2.0% (near-vs-near would say +6.08%).
    expect(d?.futures_price_change_pct).toBeCloseTo(2.0, 10);
    expect(d?.positioning_state_basis).toBe('single');
    expect(d?.futures_positioning_state).toBe('long_buildup');
    expect(d?.days_to_expiry).toBe(34);
    expect(d?.expiry_week).toBe(0);
  });

  it('expiry week with no next contract falls back to the single basis', () => {
    const [bank] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'BANKNIFTY' AND trade_date = '2026-02-18'",
    );
    expect(bank?.expiry_week).toBe(1);
    expect(bank?.positioning_state_basis).toBe('single');
    expect(bank?.futures_positioning_state).toBe('long_buildup'); // +2% price, +10% OI
  });

  it('keeps every Phase 2 column NULL', () => {
    const d = byDate.get('2026-02-17');
    expect(d?.pcr_oi_near).toBeNull();
    expect(d?.atm_iv).toBeNull();
    expect(d?.max_pain).toBeNull();
    expect(d?.call_unwinding_above_spot).toBeNull();
    expect(d?.put_unwinding_below_spot).toBeNull();
    expect(d?.notes).toBeNull();
  });

  it("rollover_pct = near OI / total OI across that day's expiries × 100 (Phase 3)", () => {
    // 02-16: near 10000 of 10000 + 5000 + 1000.
    expect(byDate.get('2026-02-16')?.rollover_pct).toBeCloseTo(62.5, 10);
    // Expiry day 02-24: near 3000 of 3000 + 12200 — rollover nearly complete.
    expect(byDate.get('2026-02-24')?.rollover_pct).toBeCloseTo((3000 / 15200) * 100, 10);
    // Day after the roll: the new near (E2) holds 12500 of 14000.
    expect(byDate.get('2026-02-25')?.rollover_pct).toBeCloseTo((12500 / 14000) * 100, 10);
    // Single-contract BANKNIFTY day → 100.
    const [bank] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'BANKNIFTY' AND trade_date = '2026-02-17'",
    );
    expect(bank?.rollover_pct).toBe(100);
  });

  it('CRITICAL: a futures recompute preserves previously written option columns', () => {
    dbRun(
      store,
      `UPDATE derivatives_market_summary_daily
       SET pcr_oi_near = 0.58, pcr_oi_all = 0.9, pcr_volume = 0.75, atm_iv = 0.15,
           atm_iv_change = 0.01, highest_call_oi_strike = 24950, highest_put_oi_strike = 22350,
           largest_fresh_call_oi_strike = 22400, largest_fresh_put_oi_strike = 22350,
           max_pain = 22400, call_unwinding_above_spot = 3000, put_unwinding_below_spot = 400
       WHERE trade_date = '2026-02-17' AND underlying = 'NIFTY'`,
    );
    const result = store.computeDerivativesSummaries({ from: '2026-02-16', to: '2026-02-25' });
    expect(result.marketRows).toBe(10); // every group rewritten…
    const [d] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE trade_date = '2026-02-17' AND underlying = 'NIFTY'",
    );
    // …but the option columns survive untouched,
    expect(d?.pcr_oi_near).toBe(0.58);
    expect(d?.pcr_oi_all).toBe(0.9);
    expect(d?.pcr_volume).toBe(0.75);
    expect(d?.atm_iv).toBe(0.15);
    expect(d?.atm_iv_change).toBe(0.01);
    expect(d?.highest_call_oi_strike).toBe(24950);
    expect(d?.highest_put_oi_strike).toBe(22350);
    expect(d?.largest_fresh_call_oi_strike).toBe(22400);
    expect(d?.largest_fresh_put_oi_strike).toBe(22350);
    expect(d?.max_pain).toBe(22400);
    expect(d?.call_unwinding_above_spot).toBe(3000);
    expect(d?.put_unwinding_below_spot).toBe(400);
    // …while the futures columns were genuinely recomputed.
    expect(d?.futures_positioning_state).toBe('long_buildup');
    expect(d?.futures_price_change_pct).toBeCloseTo(2.0, 10);
  });
});

describe('computeDerivativesSummaries — participant summary', () => {
  // 65 trading days: FII index-futures net rises +100/day for 64 days, then
  // collapses on day 65. The NIFTY future is flat until day 64 (long_unwinding)
  // and day 65 (short covering), so both squeeze rules fire.
  const dates = weekdaysBetween('2026-01-01', '2026-04-30').slice(0, 65);
  const at = (i: number): string => dates[i] ?? '';
  let store: MarketDataStore;
  let byDate: Map<string, DerivativesParticipantSummaryDbRow>;

  beforeEach(() => {
    store = new MarketDataStore(':memory:');
    const futures: FoFuturesRow[] = [];
    const participants: ParticipantOiRow[] = [];
    for (let i = 0; i < 65; i++) {
      const d = at(i);
      const close = i === 63 ? 21780 : 22000;
      const oi = i === 63 ? 990_000 : i === 64 ? 980_100 : 1_000_000;
      const chg = i === 63 ? -10_000 : i === 64 ? -9_900 : 0;
      futures.push(
        fut({ tradeDate: d, expiryDate: '2026-12-29', close, openInterest: oi, oiChange: chg }),
      );
      const long = i < 64 ? 100_000 + 100 * i : 10_000;
      const short = i < 64 ? 50_000 : 500_000;
      participants.push(
        poi(d, 'FII', 'INDEX_FUTURES', long, short),
        poi(d, 'FII', 'INDEX_CALLS', 2000, 1000),
        poi(d, 'FII', 'INDEX_PUTS', 500, 800),
        poi(d, 'CLIENT', 'INDEX_FUTURES', 300, 100),
        poi(d, 'PRO', 'INDEX_FUTURES', 50, 20),
      );
    }
    store.upsertDerivativesFutures(futures);
    store.upsertParticipantOi(participants);
    const result = store.computeDerivativesSummaries({ from: at(0), to: at(64) });
    expect(result).toEqual({ marketRows: 65, participantRows: 65 });
    byDate = new Map(
      dbAll<DerivativesParticipantSummaryDbRow>(
        store,
        'SELECT * FROM derivatives_participant_summary_daily',
      ).map((r) => [r.trade_date, r]),
    );
  });
  afterEach(() => store.close());

  it('first day: no history → NULL changes, neutral bias, low confidence', () => {
    const d = byDate.get(at(0));
    expect(d?.fii_index_fut_net).toBe(50000);
    expect(d?.fii_index_fut_ls_ratio).toBe(2);
    expect(d?.fii_index_fut_net_chg_1d).toBeNull();
    expect(d?.fii_index_fut_net_chg_5d).toBeNull();
    expect(d?.fii_index_fut_net_chg_20d).toBeNull();
    expect(d?.positioning_bias).toBe('neutral');
    expect(d?.confidence).toBe('low');
    expect(d?.squeeze_risk).toBe('none');
    // 50000 × lot 65 × spot 22000 / 1e7 — lot-size-normalized notional (₹ cr).
    expect(d?.fii_net_notional_cr).toBeCloseTo(7150, 6);
    expect(d?.fii_index_opt_net_calls).toBe(1000);
    expect(d?.fii_index_opt_net_puts).toBe(-300);
    expect(d?.client_index_fut_net).toBe(200);
    expect(d?.pro_index_fut_net).toBe(30);
  });

  it('chg_1d/5d step back TRADING rows; 20d still NULL early on', () => {
    const d = byDate.get(at(10));
    expect(d?.fii_index_fut_net_chg_1d).toBe(100);
    expect(d?.fii_index_fut_net_chg_5d).toBe(500);
    expect(d?.fii_index_fut_net_chg_20d).toBeNull();
    expect(d?.positioning_bias).toBe('supportive'); // chg_5d > 0, chg_20d NULL
    expect(d?.confidence).toBe('low'); // chg_20d NULL
  });

  it('percentile needs 60 observations', () => {
    expect(byDate.get(at(58))?.fii_net_exposure_pctile_1y).toBeNull(); // 59 obs
    expect(byDate.get(at(59))?.fii_net_exposure_pctile_1y).toBe(100); // 60 obs, at the max
  });

  it('long squeeze: top-decile exposure + NIFTY long_unwinding', () => {
    const d = byDate.get(at(63));
    expect(d?.fii_index_fut_net_chg_5d).toBe(500);
    expect(d?.fii_index_fut_net_chg_20d).toBe(2000);
    expect(d?.positioning_bias).toBe('supportive');
    expect(d?.confidence).toBe('high'); // both changes positive
    expect(d?.fii_net_exposure_pctile_1y).toBe(100);
    const [state] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'NIFTY' AND trade_date = ?",
      [at(63)],
    );
    expect(state?.futures_positioning_state).toBe('long_unwinding');
    expect(d?.squeeze_risk).toBe('long_squeeze');
  });

  it('short squeeze: bottom-decile exposure + NIFTY short_covering', () => {
    const d = byDate.get(at(64));
    expect(d?.fii_index_fut_net).toBe(-490000);
    expect(d?.fii_index_fut_net_chg_1d).toBe(-490000 - 56300);
    expect(d?.fii_index_fut_net_chg_5d).toBe(-490000 - 55900);
    expect(d?.fii_index_fut_net_chg_20d).toBe(-490000 - 54400);
    expect(d?.positioning_bias).toBe('opposed');
    expect(d?.confidence).toBe('high'); // both changes negative
    expect(d?.fii_net_exposure_pctile_1y).toBe(0);
    expect(d?.squeeze_risk).toBe('short_squeeze');
  });
});

describe('syncDerivatives + getDerivativesRead', () => {
  let store: MarketDataStore;
  let calls: string[];
  let foStatus: number;
  beforeEach(() => {
    store = new MarketDataStore(':memory:'); // cacheDir null → fetchers skip the disk cache
    calls = [];
    foStatus = 200;
    configureNseArchive({ minIntervalMs: 0, retryDelaysMs: [] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.includes('BhavCopy_NSE_FO_0_0_0_20261001')) {
          return foStatus === 200
            ? bytesResponse(200, makeZip('fo.csv', FO_CSV))
            : bytesResponse(foStatus, 'err');
        }
        if (url.includes('fao_participant_oi_01102026')) return bytesResponse(200, POI_CSV);
        return bytesResponse(404, 'nf');
      }),
    );
  });
  afterEach(() => {
    configureNseArchive();
    vi.unstubAllGlobals();
    store.close();
  });

  it('ingests available days, records 404s as missing, continues past them', async () => {
    // Weekdays 09-30 (404), 10-01 (both files), 10-02 (404).
    const result = await store.syncDerivatives({ from: '2026-09-30', to: '2026-10-02' });
    expect(result.futures).toEqual({ daysIngested: 1, daysMissing: 2 });
    expect(result.participantOi).toEqual({ daysIngested: 1, daysMissing: 2 });
    expect(result.summaries).toEqual({ marketRows: 2, participantRows: 1 });
    expect(result.options).toEqual({ daysProcessed: 1 });

    const futN = dbAll<{ n: number }>(store, 'SELECT COUNT(*) AS n FROM derivatives_futures_daily');
    expect(futN[0]?.n).toBe(6);
    const poiN = dbAll<{ n: number }>(
      store,
      'SELECT COUNT(*) AS n FROM derivatives_participant_oi_daily',
    );
    expect(poiN[0]?.n).toBe(24);
    const optN = dbAll<{ n: number }>(store, 'SELECT COUNT(*) AS n FROM derivatives_options_daily');
    expect(optN[0]?.n).toBe(9); // retained subset (nearest 2 expiries, ±10% of spot)
    const [summary] = dbAll<DerivativesParticipantSummaryDbRow>(
      store,
      'SELECT * FROM derivatives_participant_summary_daily',
    );
    expect(summary?.fii_index_fut_net).toBe(-310174);

    const read = store.getDerivativesRead();
    expect(read.marketSummary.map((r) => r.underlying).sort()).toEqual(['BANKNIFTY', 'NIFTY']);
    expect(read.participantSummary).toHaveLength(1);
    expect(read.latestFutures).toHaveLength(2);
    for (const row of read.latestFutures) {
      expect(row.contract_month).toBe('near');
      expect(row.trade_date).toBe('2026-10-01');
    }

    // Option-summary columns landed on the market-summary rows AND surface in
    // the read. The summary is computed from the FULL chain, not the retained
    // subset: the highest call-OI strike (24950) was pruned from the DB.
    const nifty = read.marketSummary.find((r) => r.underlying === 'NIFTY');
    expect(nifty?.pcr_oi_near).toBeCloseTo(25120 / 43000, 10);
    expect(nifty?.pcr_oi_all).toBeCloseTo(0.9, 10);
    expect(nifty?.pcr_volume).toBeCloseTo(3384 / 4500, 10);
    expect(nifty?.highest_call_oi_strike).toBe(24950);
    expect(nifty?.highest_put_oi_strike).toBe(22350);
    expect(nifty?.largest_fresh_call_oi_strike).toBe(22400);
    expect(nifty?.largest_fresh_put_oi_strike).toBe(22350);
    expect(nifty?.call_unwinding_above_spot).toBe(3000);
    expect(nifty?.put_unwinding_below_spot).toBe(400);
    expect(nifty?.max_pain).toBe(22400);
    // ATM pair was priced parity-consistently at ~15 vol (F = 22400 + C − P = 22480).
    expect(nifty?.atm_iv ?? 0).toBeCloseTo(0.15, 2);
    expect(nifty?.atm_iv_change).toBeNull(); // first day with an IV

    const bank = read.marketSummary.find((r) => r.underlying === 'BANKNIFTY');
    expect(bank?.pcr_oi_near).toBe(0.5);
    expect(bank?.pcr_oi_all).toBeCloseTo(11000 / 15500, 10);
    expect(bank?.highest_call_oi_strike).toBe(60500);
    expect(bank?.largest_fresh_put_oi_strike).toBeNull(); // no positive PE oi_change
    expect(bank?.max_pain).toBe(54500);
    expect(bank?.atm_iv).not.toBeNull();
  });

  it('a second run skips already-ingested dates and recomputes nothing', async () => {
    await store.syncDerivatives({ from: '2026-10-01', to: '2026-10-01' });
    const requestsAfterFirst = calls.length;
    const again = await store.syncDerivatives({ from: '2026-10-01', to: '2026-10-01' });
    expect(again.futures).toEqual({ daysIngested: 0, daysMissing: 0 });
    expect(again.participantOi).toEqual({ daysIngested: 0, daysMissing: 0 });
    expect(again.summaries).toEqual({ marketRows: 0, participantRows: 0 });
    expect(again.options).toEqual({ daysProcessed: 0 }); // both underlyings already stored
    expect(calls.length).toBe(requestsAfterFirst); // no re-request for ingested days
  });

  it('a hard failure stops that source loudly; the other source still ingests', async () => {
    foStatus = 500;
    const result = await store.syncDerivatives({ from: '2026-10-01', to: '2026-10-02' });
    expect(result.futures.stoppedAt).toBe('2026-10-01');
    expect(result.futures.stopReason).toContain('HTTP 500');
    expect(result.futures.daysIngested).toBe(0);
    expect(result.participantOi).toEqual({ daysIngested: 1, daysMissing: 1 });
    // Summaries still run for the participant side (no futures → no market rows).
    expect(result.summaries).toEqual({ marketRows: 0, participantRows: 1 });
    // No futures dates ingested → nothing for the options pass to process.
    expect(result.options).toEqual({ daysProcessed: 0 });
  });

  it('percentile pass runs AFTER the options pass and ranks the value it stored', async () => {
    // 59 prior sessions of stored ATM IV / all-expiry PCR, all BELOW what the
    // fixture day's options pass will write (~0.15 IV, 0.90 PCR). The third
    // pass must therefore see the SAME-run options output to rank the fixture
    // day at 100 on exactly 60 observations.
    const prior = weekdaysBetween('2026-07-01', '2026-09-29').slice(-59);
    expect(prior).toHaveLength(59);
    prior.forEach((d, i) => {
      writeOptionSummary(store, d, 'NIFTY', {
        atmIv: 0.1 + i * 0.0001,
        pcrOiAll: 0.3 + i * 0.001,
      });
    });
    await store.syncDerivatives({ from: '2026-10-01', to: '2026-10-01' });
    const [row] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'NIFTY' AND trade_date = '2026-10-01'",
    );
    expect(row?.atm_iv ?? 0).toBeCloseTo(0.15, 2); // the options-pass value
    expect(row?.atm_iv_pctile_1y).toBe(100);
    expect(row?.pcr_oi_all_pctile_1y).toBe(100);
    // Prior days sit outside the affected window — untouched.
    const [first] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'NIFTY' AND trade_date = ?",
      [prior[0] ?? ''],
    );
    expect(first?.atm_iv_pctile_1y).toBeNull();
    // BANKNIFTY has a single observation → below the 60 floor → NULL.
    const [bank] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'BANKNIFTY' AND trade_date = '2026-10-01'",
    );
    expect(bank?.atm_iv).not.toBeNull();
    expect(bank?.atm_iv_pctile_1y).toBeNull();
  });
});

describe('syncDerivatives — options backfill from cache', () => {
  let dir: string;
  let calls: string[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nse-deriv-opt-'));
    calls = [];
    configureNseArchive({ minIntervalMs: 0, retryDelaysMs: [] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.includes('fao_participant_oi_01102026')) return bytesResponse(200, POI_CSV);
        return bytesResponse(404, 'nf');
      }),
    );
  });
  afterEach(() => {
    configureNseArchive();
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  });

  function cacheFoCsv(csv: string): void {
    mkdirSync(join(dir, 'nse-fo-bhavcopy'), { recursive: true });
    writeFileSync(join(dir, 'nse-fo-bhavcopy', 'fo_20261001.csv.gz'), gzipSync(csv));
  }

  it('a futures-only date is option-filled from the cached raw file, zero FO network', async () => {
    // Phase 1 state: futures ingested, raw file cached, no option rows yet.
    cacheFoCsv(FO_CSV);
    const store = new MarketDataStore(join(dir, 'market.db'));
    store.upsertDerivativesFutures(FO_ROWS);

    const result = await store.syncDerivatives({ from: '2026-10-01', to: '2026-10-01' });
    expect(result.options).toEqual({ daysProcessed: 1 });
    expect(calls.some((u) => u.includes('BhavCopy_NSE_FO'))).toBe(false); // served from cache

    const optN = dbAll<{ n: number }>(store, 'SELECT COUNT(*) AS n FROM derivatives_options_daily');
    expect(optN[0]?.n).toBe(9);
    const [nifty] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'NIFTY'",
    );
    expect(nifty?.pcr_oi_all).toBeCloseTo(0.9, 10);
    expect(nifty?.max_pain).toBe(22400);
    // The futures recompute ran in the same sync and did not wipe them.
    expect(nifty?.futures_oi_change_pct).not.toBeNull();
    store.close();
  });

  it('an options-pass failure is loud: stoppedAt + stopReason on the result', async () => {
    // Cache a doctored file whose IDO rows vanished — parseFoOptions throws.
    cacheFoCsv(
      FO_CSV.split('\n')
        .filter((l) => !l.includes(',IDO,'))
        .join('\n'),
    );
    const store = new MarketDataStore(join(dir, 'market.db'));
    store.upsertDerivativesFutures(FO_ROWS);

    const result = await store.syncDerivatives({ from: '2026-10-01', to: '2026-10-01' });
    expect(result.options.daysProcessed).toBe(0);
    expect(result.options.stoppedAt).toBe('2026-10-01');
    expect(result.options.stopReason).toContain('format break');
    store.close();
  });

  it('recompute: true rebuilds all derived summaries from cache — expiry-day IV included', async () => {
    // The cached chain additionally carries NIFTY contracts expiring TODAY
    // (2026-10-01), so the nearest expiry has tYears = 0 — the live-backfill
    // case where atm_iv used to come out NULL on every expiry date.
    const expiryDayRows = [
      '2026-10-01,2026-10-01,FO,NSE,IDO,51401,,NIFTY,,2026-10-01,2026-10-01,22400.00,CE,NIFTY26O0122400CE,20.00,35.00,5.00,21.95,21.95,55.00,22421.95,21.95,5000,-500,400,51122000.00,180,F1,65,,,,,',
      '2026-10-01,2026-10-01,FO,NSE,IDO,51402,,NIFTY,,2026-10-01,2026-10-01,22400.00,PE,NIFTY26O0122400PE,12.00,18.00,0.05,0.05,0.05,40.00,22421.95,0.00,6000,-800,350,32110000.00,160,F1,65,,,,,',
    ].join('\n');
    cacheFoCsv(`${FO_CSV}${expiryDayRows}\n`);
    const store = new MarketDataStore(join(dir, 'market.db'));
    store.upsertDerivativesFutures(FO_ROWS);

    // Normal sync: options + summaries land.
    const first = await store.syncDerivatives({ from: '2026-10-01', to: '2026-10-01' });
    expect(first.options).toEqual({ daysProcessed: 1 });

    // Simulate a pre-upgrade DB: a later-added futures column and the IV were
    // never computed for the stored history.
    dbRun(
      store,
      `UPDATE derivatives_market_summary_daily
       SET rollover_pct = NULL, atm_iv = NULL WHERE underlying = 'NIFTY'`,
    );

    // An incremental re-run has nothing to ingest and nothing options-pending,
    // so the NULLs stay — exactly the live 984-NULL-rollover_pct symptom.
    const incremental = await store.syncDerivatives({ from: '2026-10-01', to: '2026-10-01' });
    expect(incremental.options).toEqual({ daysProcessed: 0 });
    let [nifty] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'NIFTY'",
    );
    expect(nifty?.rollover_pct).toBeNull();
    expect(nifty?.atm_iv).toBeNull();

    // recompute: true rebuilds the full stored range from the cached raw file.
    const recomputed = await store.syncDerivatives({
      from: '2026-10-01',
      to: '2026-10-01',
      recompute: true,
    });
    expect(recomputed.options).toEqual({ daysProcessed: 1 });
    expect(recomputed.summaries.marketRows).toBe(2); // NIFTY + BANKNIFTY, full range
    expect(calls.some((u) => u.includes('BhavCopy_NSE_FO'))).toBe(false); // cache only

    [nifty] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'NIFTY'",
    );
    expect(nifty?.rollover_pct).not.toBeNull(); // futures pass repopulated it
    // Expiry-day IV: the nearest expiry (today) has no time value, so the IV
    // rolled to the 10-19 chain's parity pair (~15 vol).
    expect(nifty?.atm_iv ?? 0).toBeCloseTo(0.15, 2);
    // The walls stayed on the expiring nearest chain.
    expect(nifty?.max_pain).toBe(22400);
    expect(nifty?.pcr_oi_near).toBeCloseTo(6000 / 5000, 10);
    expect(nifty?.put_unwinding_below_spot).toBe(800); // PE 22400 < spot, shed 800

    // Option columns elsewhere were rewritten to the same correct values.
    const [bank] = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'BANKNIFTY'",
    );
    expect(bank?.pcr_oi_near).toBe(0.5);
    expect(bank?.largest_fresh_put_oi_strike).toBeNull();

    // Idempotent: a second recompute produces byte-identical summary rows.
    const before = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      'SELECT * FROM derivatives_market_summary_daily ORDER BY underlying, trade_date',
    );
    const again = await store.syncDerivatives({
      from: '2026-10-01',
      to: '2026-10-01',
      recompute: true,
    });
    expect(again.options).toEqual({ daysProcessed: 1 });
    const after = dbAll<DerivativesMarketSummaryDbRow>(
      store,
      'SELECT * FROM derivatives_market_summary_daily ORDER BY underlying, trade_date',
    );
    expect(after).toEqual(before);
    store.close();
  });
});

// ---------------------------------------------------------------------------
// Phase 3 — rollover, continuous series, percentile extensions
// ---------------------------------------------------------------------------

describe('getContinuousFuturesSeries (Phase 3)', () => {
  const E1 = '2026-02-24';
  const E2 = '2026-03-31';
  const E3 = '2026-04-28';
  let store: MarketDataStore;
  beforeEach(() => {
    store = new MarketDataStore(':memory:');
    store.upsertDerivativesFutures([
      fut({
        tradeDate: '2026-02-23',
        expiryDate: E1,
        close: 100,
        openInterest: 6000,
        oiChange: -2000,
      }),
      fut({
        tradeDate: '2026-02-23',
        expiryDate: E2,
        close: 104,
        openInterest: 9300,
        oiChange: 1900,
      }),
      fut({
        tradeDate: '2026-02-24',
        expiryDate: E1,
        close: 100,
        openInterest: 3000,
        oiChange: -3000,
      }),
      fut({
        tradeDate: '2026-02-24',
        expiryDate: E2,
        close: 104,
        openInterest: 12200,
        oiChange: 2900,
      }),
      fut({
        tradeDate: '2026-02-25',
        expiryDate: E2,
        close: 106.08,
        openInterest: 12500,
        oiChange: 300,
      }),
      fut({
        tradeDate: '2026-02-25',
        expiryDate: E3,
        close: 106,
        openInterest: 1500,
        oiChange: 200,
      }),
    ]);
  });
  afterEach(() => store.close());

  it('back-adjusts earlier closes by the exact ratio at the roll', () => {
    const series = store.getContinuousFuturesSeries('NIFTY');
    expect(series).toHaveLength(3);
    // Roll between 02-24 (near E1) and 02-25 (near E2); both anchor closes
    // come from 02-24: ratio = E2 close 104 ÷ E1 close 100 = 1.04 exactly.
    expect(series[2]).toEqual({
      date: '2026-02-25',
      close: 106.08,
      adjustedClose: 106.08,
      expiryDate: E2,
      rolled: true,
      totalOi: 14000,
    });
    expect(series[0]?.close).toBe(100); // the real print is untouched
    expect(series[0]?.adjustedClose).toBeCloseTo(104, 10);
    expect(series[0]?.rolled).toBe(false);
    expect(series[0]?.totalOi).toBe(15300);
    expect(series[1]?.adjustedClose).toBeCloseTo(104, 10);
    // Continuity: the adjusted series shows the true +2% move across the roll,
    // not the fake +6.08% jump the raw near-close series would show.
    const pct = ((series[2]?.adjustedClose ?? 0) / (series[1]?.adjustedClose ?? 1) - 1) * 100;
    expect(pct).toBeCloseTo(2.0, 8);
  });

  it('clamps days to 1–504 and keeps the LATEST sessions', () => {
    const two = store.getContinuousFuturesSeries('NIFTY', { days: 2 });
    expect(two.map((r) => r.date)).toEqual(['2026-02-24', '2026-02-25']);
    expect(two[0]?.adjustedClose).toBeCloseTo(104, 10); // adjustment still applied
    const one = store.getContinuousFuturesSeries('NIFTY', { days: 0 }); // clamped to 1
    expect(one.map((r) => r.date)).toEqual(['2026-02-25']);
    const all = store.getContinuousFuturesSeries('NIFTY', { days: 10_000 }); // clamped to 504
    expect(all).toHaveLength(3);
  });

  it('an underlying with no rows returns []', () => {
    expect(store.getContinuousFuturesSeries('BANKNIFTY')).toEqual([]);
  });
});

describe('fii_net_exposure_pctile_2y (Phase 3)', () => {
  it('needs 400 observations; a monotonic series ranks at 100 once active', () => {
    const store = new MarketDataStore(':memory:');
    const dates = weekdaysBetween('2024-01-01', '2025-12-31').slice(0, 401);
    expect(dates).toHaveLength(401);
    // One futures row seeds the lot/spot the notional proxy carries forward.
    store.upsertDerivativesFutures([
      fut({
        tradeDate: dates[0] ?? '',
        expiryDate: '2026-12-29',
        close: 22000,
        openInterest: 1_000_000,
        oiChange: 0,
      }),
    ]);
    store.upsertParticipantOi(
      dates.map((d, i) => poi(d, 'FII', 'INDEX_FUTURES', 100_000 + 100 * i, 50_000)),
    );
    store.computeDerivativesSummaries({ from: dates[0] ?? '', to: dates[400] ?? '' });
    const rows = dbAll<DerivativesParticipantSummaryDbRow>(
      store,
      'SELECT * FROM derivatives_participant_summary_daily ORDER BY trade_date ASC',
    );
    expect(rows).toHaveLength(401);
    expect(rows[398]?.fii_net_exposure_pctile_2y).toBeNull(); // 399 obs — below the 400 floor
    expect(rows[399]?.fii_net_exposure_pctile_2y).toBe(100); // 400 obs, at the max
    expect(rows[400]?.fii_net_exposure_pctile_2y).toBe(100);
    // The 1y percentile (same notional series, 60-obs floor) was long active.
    expect(rows[399]?.fii_net_exposure_pctile_1y).toBe(100);
    store.close();
  });
});

describe('computeDerivativesPercentiles (Phase 3)', () => {
  const run = (store: MarketDataStore, from: string, to: string): number =>
    (
      store as unknown as { computeDerivativesPercentiles(f: string, t: string): number }
    ).computeDerivativesPercentiles(from, to);
  const dates = weekdaysBetween('2026-01-01', '2026-06-30').slice(0, 61);
  let store: MarketDataStore;
  beforeEach(() => {
    store = new MarketDataStore(':memory:');
  });
  afterEach(() => store.close());

  function summaryRows(): DerivativesMarketSummaryDbRow[] {
    return dbAll<DerivativesMarketSummaryDbRow>(
      store,
      "SELECT * FROM derivatives_market_summary_daily WHERE underlying = 'NIFTY' ORDER BY trade_date ASC",
    );
  }

  it('ranks stored atm_iv and pcr_oi_all against trailing ≤252 observations', () => {
    dates.slice(0, 60).forEach((d, i) => {
      writeOptionSummary(store, d, 'NIFTY', { atmIv: 0.1 + i * 0.001, pcrOiAll: 0.5 + i * 0.01 });
    });
    expect(run(store, dates[0] ?? '', dates[59] ?? '')).toBe(60);
    const rows = summaryRows();
    expect(rows[58]?.atm_iv_pctile_1y).toBeNull(); // 59 obs — below the 60 floor
    expect(rows[59]?.atm_iv_pctile_1y).toBe(100); // monotonic series, at the max
    expect(rows[59]?.pcr_oi_all_pctile_1y).toBe(100);
    // Idempotent and window-scoped: a re-run over one date touches one row.
    expect(run(store, dates[59] ?? '', dates[59] ?? '')).toBe(1);
    expect(summaryRows()[59]?.atm_iv_pctile_1y).toBe(100);
  });

  it('a NULL stored value gets a NULL percentile; non-null history skips the gap', () => {
    dates.slice(0, 60).forEach((d, i) => {
      writeOptionSummary(store, d, 'NIFTY', { atmIv: 0.1 + i * 0.001 }); // pcr_oi_all stays NULL
    });
    writeOptionSummary(store, dates[60] ?? '', 'NIFTY', {}); // an all-NULL day
    run(store, dates[0] ?? '', dates[60] ?? '');
    const rows = summaryRows();
    expect(rows[59]?.atm_iv_pctile_1y).toBe(100);
    expect(rows[59]?.pcr_oi_all_pctile_1y).toBeNull(); // the series never had a PCR
    expect(rows[60]?.atm_iv_pctile_1y).toBeNull(); // current value NULL
  });
});
