// Derivatives tool surface + market-brief block (Lane C). No live network —
// fetch is stubbed with the Lane A fixtures; reads run against a seeded store.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Tool } from '@ethosagent/types';
import type { Database as DatabaseType } from 'node-sqlite3-wasm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OptionSummary } from '../derivatives';
import type { FoFuturesRow } from '../fo-bhavcopy';
import { configureNseArchive } from '../nse-archive';
import type { ParticipantOiRow } from '../participant-oi';
import { MarketDataStore } from '../store';
import { createNseMarketDataTools, formatDerivativesSyncResult } from '../tools';
import { bytesResponse, fixture, makeZip } from './helpers/nse-mock';

function tool(name: string): Tool<Record<string, unknown>> {
  const t = createNseMarketDataTools().find((x) => x.name === name);
  if (!t) throw new Error(`${name} not registered`);
  return t as Tool<Record<string, unknown>>;
}

const ctx = { emit: () => {} } as unknown as Parameters<
  Tool<Record<string, unknown>>['execute']
>[1];

function fut(o: {
  tradeDate: string;
  expiryDate: string;
  close: number;
  openInterest: number;
  oiChange: number;
  underlying?: string;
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
    underlyingPrice: 22000,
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

/** Execute a write statement through the store's own handle (':memory:'-style tests). */
function dbRun(store: MarketDataStore, sql: string): void {
  const db = (store as unknown as { db: DatabaseType }).db;
  const stmt = db.prepare(sql);
  stmt.run();
  stmt.finalize();
}

/** Reach the private option-summary writer (same pattern as the store tests). */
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

const E1 = '2026-02-24';
const E2 = '2026-03-31';

/** 3 trading days; the last (02-18) is inside the expiry week of E1. */
function seedDerivatives(store: MarketDataStore): void {
  store.upsertDerivativesFutures([
    fut({ tradeDate: '2026-02-16', expiryDate: E1, close: 100, openInterest: 10000, oiChange: 0 }),
    fut({ tradeDate: '2026-02-16', expiryDate: E2, close: 104, openInterest: 5000, oiChange: 0 }),
    fut({
      tradeDate: '2026-02-17',
      expiryDate: E1,
      close: 102,
      openInterest: 10500,
      oiChange: 500,
    }),
    fut({ tradeDate: '2026-02-17', expiryDate: E2, close: 104, openInterest: 5100, oiChange: 100 }),
    fut({
      tradeDate: '2026-02-18',
      expiryDate: E1,
      close: 101,
      openInterest: 10000,
      oiChange: -500,
    }),
    fut({ tradeDate: '2026-02-18', expiryDate: E2, close: 104, openInterest: 5600, oiChange: 500 }),
    fut({
      tradeDate: '2026-02-17',
      expiryDate: E1,
      close: 200,
      openInterest: 1000,
      oiChange: 0,
      underlying: 'BANKNIFTY',
    }),
    fut({
      tradeDate: '2026-02-18',
      expiryDate: E1,
      close: 204,
      openInterest: 1100,
      oiChange: 100,
      underlying: 'BANKNIFTY',
    }),
  ]);
  const participants: ParticipantOiRow[] = [];
  for (const [i, d] of ['2026-02-16', '2026-02-17', '2026-02-18'].entries()) {
    participants.push(
      poi(d, 'FII', 'INDEX_FUTURES', 100_000 + 100 * i, 50_000),
      poi(d, 'FII', 'INDEX_CALLS', 2000, 1000),
      poi(d, 'FII', 'INDEX_PUTS', 500, 800),
      poi(d, 'CLIENT', 'INDEX_FUTURES', 300, 100),
      poi(d, 'PRO', 'INDEX_FUTURES', 50, 20),
    );
  }
  store.upsertParticipantOi(participants);
  const result = store.computeDerivativesSummaries({ from: '2026-02-16', to: '2026-02-18' });
  expect(result).toEqual({ marketRows: 5, participantRows: 3 });
}

describe('nse_get_derivatives', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nse-deriv-'));
    process.env.NSE_MARKET_DATA_DB = join(dir, 'market.db');
  });
  afterEach(() => {
    delete process.env.NSE_MARKET_DATA_DB;
    rmSync(dir, { recursive: true, force: true });
  });

  it('formats the positioning read from seeded data', async () => {
    const store = new MarketDataStore(join(dir, 'market.db'));
    seedDerivatives(store);
    store.close();

    const result = await tool('nse_get_derivatives').execute({ days: 10 }, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Per-underlying futures read with near-contract OI and close.
    expect(result.value).toContain('NIFTY futures (2026-02-18)');
    expect(result.value).toContain('BANKNIFTY futures (2026-02-18)');
    expect(result.value).toContain('state: neutral (near+next combined)');
    expect(result.value).toContain('days to expiry: 6');
    expect(result.value).toContain('near OI: 10,000 (chg -500)');
    expect(result.value).toContain(`expiry: ${E1}`);
    // Expiry-week caveat (02-18 is 6 calendar days before E1).
    expect(result.value).toContain('[expiry week — discount futures OI signals (rollover noise)]');

    // Institutional positioning: FII net, changes, percentile, contrarian line.
    expect(result.value).toContain('Institutional positioning (2026-02-18)');
    expect(result.value).toContain('FII index-futures net: +50,200 contracts');
    expect(result.value).toContain('chg 1d +100 | 5d - | 20d -');
    expect(result.value).toContain(
      '1-y percentile: - | bias: neutral | squeeze risk: none | confidence: low',
    );
    expect(result.value).toContain(
      'Client (retail) net index futures: +200 (net long; contrarian at extremes)',
    );

    // Positioning-state history table (columns: Date, BANKNIFTY, NIFTY).
    expect(result.value).toContain('Positioning history (3 day(s))');
    expect(result.value).toMatch(/2026-02-17 {2}neutral {9}long_buildup/);
    expect(result.value).toMatch(/2026-02-18 {2}long_buildup {4}neutral/);

    // No option columns, no firing divergence, no series_days → those
    // sections are absent, not rendered empty.
    expect(result.value).not.toContain('options:');
    expect(result.value).not.toContain('Divergences');
    expect(result.value).not.toContain('continuous futures');
  });

  it('renders the options-context block and the expiry-week rollover line', async () => {
    const store = new MarketDataStore(join(dir, 'market.db'));
    seedDerivatives(store);
    writeOptionSummary(store, '2026-02-17', 'NIFTY', { atmIv: 0.14 });
    writeOptionSummary(store, '2026-02-18', 'NIFTY', {
      pcrOiNear: 0.58,
      pcrOiAll: 0.9,
      pcrVolume: 0.75,
      atmIv: 0.15,
      highestCallOiStrike: 24950,
      highestPutOiStrike: 22350,
      largestFreshCallOiStrike: 22400,
      largestFreshPutOiStrike: 22350,
      callUnwindingAboveSpot: 3000,
      putUnwindingBelowSpot: 400,
      maxPain: 22400,
    });
    dbRun(
      store,
      `UPDATE derivatives_market_summary_daily SET atm_iv_pctile_1y = 72
       WHERE trade_date = '2026-02-18' AND underlying = 'NIFTY'`,
    );
    store.close();

    const result = await tool('nse_get_derivatives').execute({}, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toContain(
      'options: PCR OI near 0.58 / all 0.90 | ATM IV 15.0% (chg +1.0pp | 1y pctile 72)',
    );
    expect(result.value).toContain(
      'resistance (max call OI): 24,950 | support (max put OI): 22,350',
    );
    expect(result.value).toContain(
      'fresh OI: calls at 22,400, puts at 22,350 | unwinding: calls above spot 3,000, puts below spot 400',
    );
    expect(result.value).toContain('max pain: 22,400 (expiry reference only)');
    // Expiry-week rollover share: NIFTY 02-18 near 10000 of 15600 total.
    expect(result.value).toContain('rollover: 64.1% of total OI still in the near contract');
  });

  it('surfaces divergences computed from ohlcv, participant and summary data', async () => {
    const store = new MarketDataStore(join(dir, 'market.db'));
    const dates = [
      '2026-02-09',
      '2026-02-10',
      '2026-02-11',
      '2026-02-12',
      '2026-02-13',
      '2026-02-16',
      '2026-02-17',
      '2026-02-18',
    ];
    store.upsertDerivativesFutures([
      fut({
        tradeDate: '2026-02-18',
        expiryDate: '2026-03-31',
        close: 100,
        openInterest: 10000,
        oiChange: 0,
      }),
    ]);
    // FII net index-futures falls 1000/day → chg_5d < 0 at 02-18.
    store.upsertParticipantOi(
      dates.map((d, i) => poi(d, 'FII', 'INDEX_FUTURES', 100_000 - 1000 * i, 50_000)),
    );
    // ^NSEI rises 100/day → +2.25% over the trailing 5 sessions.
    store.insertOhlcv(
      dates.map((d, i) => ({
        symbol: '^NSEI',
        date: d,
        open: 22000 + 100 * i,
        high: 22050 + 100 * i,
        low: 21950 + 100 * i,
        close: 22000 + 100 * i,
        volume: 0,
        adjClose: null,
      })),
    );
    store.computeDerivativesSummaries({ from: '2026-02-09', to: '2026-02-18' });
    store.close();

    const result = await tool('nse_get_derivatives').execute({}, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toContain('Divergences');
    expect(result.value).toContain(
      '- price rising without FII participation — index up 2.3% over 5 sessions while FII index-futures net fell',
    );
  });

  it('series_days appends a roll-adjusted continuous-futures table per underlying', async () => {
    const store = new MarketDataStore(join(dir, 'market.db'));
    seedDerivatives(store);
    store.close();

    const result = await tool('nse_get_derivatives').execute({ series_days: 10 }, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toContain('NIFTY continuous futures (3 session(s), roll-adjusted');
    expect(result.value).toContain('BANKNIFTY continuous futures (2 session(s), roll-adjusted');
    expect(result.value).toMatch(/Date\s+Close\s+Adjusted/);
    expect(result.value).toMatch(/2026-02-18\s+101\.00\s+101\.00/);
    // No near-expiry change inside this window → no roll markers.
    expect(result.value).not.toContain('<- roll');
  });

  it('no derivatives data → graceful not_available with the sync hint', async () => {
    const result = await tool('nse_get_derivatives').execute({}, ctx);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('not_available');
    expect(result.error).toContain('nse_sync_derivatives');
  });
});

describe('nse_sync_derivatives', () => {
  const FO_CSV = fixture('fo-bhavcopy-20261001.csv');
  const POI_CSV = fixture('fao-participant-oi-20261001.csv');
  let dir: string;
  let foStatus: number;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nse-deriv-sync-'));
    process.env.NSE_MARKET_DATA_DB = join(dir, 'market.db');
    foStatus = 200;
    configureNseArchive({ minIntervalMs: 0, retryDelaysMs: [] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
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
    delete process.env.NSE_MARKET_DATA_DB;
    rmSync(dir, { recursive: true, force: true });
  });

  it('reports per-source counts and summary rows', async () => {
    const result = await tool('nse_sync_derivatives').execute(
      { from: '2026-09-30', to: '2026-10-02' },
      ctx,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toContain('F&O bhavcopy');
    expect(result.value).toContain('Participant OI');
    const counts = result.value.match(/1 day\(s\) ingested, 2 missing/g);
    expect(counts).toHaveLength(2);
    expect(result.value).toContain('Options');
    expect(result.value).toContain('1 day(s) processed');
    expect(result.value).toContain('2 market row(s), 1 participant row(s) recomputed');
    expect(result.value).not.toContain('STOPPED');
  });

  it('formatDerivativesSyncResult prints a loud options stop line (CLI exits nonzero on it)', () => {
    const text = formatDerivativesSyncResult({
      futures: { daysIngested: 0, daysMissing: 0 },
      participantOi: { daysIngested: 0, daysMissing: 0 },
      summaries: { marketRows: 0, participantRows: 0 },
      options: { daysProcessed: 3, stoppedAt: '2026-10-01', stopReason: 'format break' },
    });
    expect(text).toContain('3 day(s) processed');
    expect(text).toContain(
      '!! Options STOPPED at 2026-10-01 — format break. Later days were not processed; re-run sync-derivatives to resume.',
    );
  });

  it('a hard failure surfaces a loud per-source stop line', async () => {
    foStatus = 500;
    const result = await tool('nse_sync_derivatives').execute(
      { from: '2026-10-01', to: '2026-10-02' },
      ctx,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toContain('!! F&O bhavcopy STOPPED at 2026-10-01');
    expect(result.value).toContain('HTTP 500');
    expect(result.value).toContain('re-run sync-derivatives to resume');
  });
});

describe('getMarketBrief derivatives block', () => {
  let store: MarketDataStore;
  beforeEach(() => {
    store = new MarketDataStore(':memory:');
  });
  afterEach(() => store.close());

  it('absent — not even a key — when there is no derivatives data', () => {
    const brief = store.getMarketBrief();
    expect(Object.keys(brief)).not.toContain('derivatives');
    expect(JSON.stringify(brief)).not.toContain('derivatives');
  });

  it('present with futures states and the FII read when summaries exist', () => {
    seedDerivatives(store);
    const brief = store.getMarketBrief();
    expect(brief.derivatives).toBeDefined();
    expect(brief.derivatives?.as_of).toBe('2026-02-18');
    expect(brief.derivatives?.futures).toEqual([
      {
        underlying: 'BANKNIFTY',
        positioning_state: 'long_buildup',
        positioning_state_basis: 'single',
        basis_pct: expect.any(Number),
        days_to_expiry: 6,
        expiry_week: 1,
        pcr_oi_near: null,
        atm_iv: null,
        highest_call_oi_strike: null,
        highest_put_oi_strike: null,
        note: 'expiry week — discount futures OI signals (rollover noise)',
      },
      {
        underlying: 'NIFTY',
        positioning_state: 'neutral',
        positioning_state_basis: 'combined',
        basis_pct: expect.any(Number),
        days_to_expiry: 6,
        expiry_week: 1,
        pcr_oi_near: null,
        atm_iv: null,
        highest_call_oi_strike: null,
        highest_put_oi_strike: null,
        note: 'expiry week — discount futures OI signals (rollover noise)',
      },
    ]);
    expect(brief.derivatives?.divergences).toEqual([]);
    expect(brief.derivatives?.fii_index_futures).toEqual({
      net_contracts: 50_200,
      net_chg_5d: null,
      pctile_1y: null,
      positioning_bias: 'neutral',
      squeeze_risk: 'none',
    });
  });

  it('a brief dated before the first derivatives row omits the block', () => {
    seedDerivatives(store);
    const brief = store.getMarketBrief('2026-01-05');
    expect(Object.keys(brief)).not.toContain('derivatives');
  });

  it('surfaces stored option columns on the futures entries (Phase 3 surfacing)', () => {
    seedDerivatives(store);
    writeOptionSummary(store, '2026-02-18', 'NIFTY', {
      pcrOiNear: 0.58,
      atmIv: 0.15,
      highestCallOiStrike: 24950,
      highestPutOiStrike: 22350,
    });
    const brief = store.getMarketBrief();
    const nifty = brief.derivatives?.futures.find((f) => f.underlying === 'NIFTY');
    expect(nifty?.pcr_oi_near).toBe(0.58);
    expect(nifty?.atm_iv).toBe(0.15);
    expect(nifty?.highest_call_oi_strike).toBe(24950);
    expect(nifty?.highest_put_oi_strike).toBe(22350);
    expect(brief.derivatives?.divergences).toEqual([]);
  });
});
