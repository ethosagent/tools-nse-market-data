import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Database as DatabaseType } from 'node-sqlite3-wasm';
import _pkg from 'node-sqlite3-wasm';

const { Database } = _pkg;

import {
  bhavKeyForYahoo,
  type CmBhavDay,
  fetchCmBhavcopyRange,
  isBhavcopySuffixed,
  lookupBhav,
  parseBhavKey,
} from './bhavcopy';
import type {
  AdHistoryRow,
  BreadthSnapshot,
  CapRotation,
  DashboardData,
  FiiDiiRow,
  IndexSummary,
  SectorRow,
  StageDist,
  TopStockRow,
} from './dashboard';
import {
  assignContractMonths,
  black76ImpliedVol,
  classifyPositioning,
  computeOptionSummary,
  daysToExpiry,
  detectPositioningDivergences,
  EXPIRY_WEEK_MAX_DAYS,
  forwardForExpiry,
  longShortRatio,
  netContracts,
  type OptionSummary,
  percentileRank,
} from './derivatives';
import { fetchOhlcv } from './fetcher';
import {
  type FoFuturesRow,
  type FoOptionRow,
  fetchFoBhavcopy,
  parseFoOptions,
} from './fo-bhavcopy';
import {
  aggregateToMonthly,
  aggregateToWeekly,
  computeAdr,
  computeAdx,
  computeAtr,
  computeBollingerBands,
  computeCci,
  computeClosePositionRatio,
  computeCompositeScore,
  computeDonchian,
  computeEma,
  computeEmaSlope,
  computeKeltnerChannels,
  computeMacd,
  computeMaStack,
  computeObv,
  computeObvSlope,
  computePsar,
  computeRoc,
  computeRsi,
  computeSetupType,
  computeSma,
  computeSniperScore,
  computeStage,
  computeStochastic,
  computeTfAlignmentScore,
  computeVwap,
  computeWilliamsR,
  detectCandlePatterns,
} from './indicators';
import type { ArchiveRange } from './nse-archive';
import { toDdMmYyyy, weekdaysBetween } from './nse-archive';
import {
  catalogueByName,
  catalogueBySymbol,
  deriveIndexKey,
  fetchConstituents,
  fetchIndexCloseRange,
  fetchLatestIndexClose,
  guessConstituentsSlug,
  INDEX_HISTORY_MIN_DATE,
  type IndexCloseDay,
  loadIndexCatalogue,
  normalizeIndexName,
  suggestIndexNames,
} from './nse-indices';
import { fetchParticipantOi, type ParticipantOiRow } from './participant-oi';
import { detectChartPattern } from './patterns';
import {
  emptySummary,
  type SourceCounts,
  type SourcePreference,
  type SourceSwitch,
  type SyncFailure,
  type SyncProgress,
  type SyncResult,
  type SyncSummary,
} from './progress';
import type {
  BulkBlockDealDbRow,
  CorporateActionDbRow,
  DerivativesFuturesDbRow,
  DerivativesMarketSummaryDbRow,
  DerivativesParticipantSummaryDbRow,
  FiiDiiDbRow,
  IndexConstituentSeedRow,
  InstrumentSeedRow,
  PriceSource,
  SavedScanRow,
} from './schema';
import { migrate } from './schema';
import { guardSelect, SqlGuardError } from './sql-guard';

/** Hard ceiling on rows returned by query(), whatever the caller asks for. */
export const MAX_QUERY_ROWS = 1000;
/**
 * Char budget for the accumulated JSON of a query() result. Deliberately below
 * nse_market_query's maxResultChars so our own truncation note is what the model
 * sees, rather than the tool registry's opaque [truncated] marker.
 */
export const MAX_QUERY_RESULT_CHARS = 30_000;

export interface QueryResultSet {
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  truncationReason: 'row_limit' | 'byte_budget' | null;
  elapsedMs: number;
}

export interface InstrumentRow {
  symbol: string;
  name: string;
  exchange: string;
  sector: string | null;
  isin: string | null;
  added_at: number;
  industry: string | null;
  market_cap_band: string | null;
  instrument_type: string;
  index_category: string | null;
  is_active: number;
  as_of_date: string | null;
  price_source: PriceSource | null;
  source_key: string | null;
}

export interface OhlcvRow {
  symbol: string;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  adjClose: number | null;
}

export type { SyncFailure, SyncProgress, SyncResult, SyncSummary } from './progress';

export interface ScreenerRow {
  symbol: string;
  close: number;
  volume: number;
  high52w: number;
  low52w: number;
  pctFrom52wHigh: number;
  avgVolume20d: number;
  volumeSurge: number;
}

export interface WatchlistEntry {
  symbol: string;
  notes: string | null;
  addedAt: number;
}

export interface IndicatorRow {
  symbol: string;
  date: string;
  ema_20: number | null;
  ema_50: number | null;
  ema_100: number | null;
  ema_200: number | null;
  sma_50: number | null;
  sma_200: number | null;
  ma_stack: number | null;
  ema_50_slope: number | null;
  rsi_14: number | null;
  macd: number | null;
  macd_signal: number | null;
  macd_hist: number | null;
  macd_hist_prev: number | null;
  adx: number | null;
  adx_di_plus: number | null;
  adx_di_minus: number | null;
  stoch_k: number | null;
  stoch_d: number | null;
  cci_20: number | null;
  williams_r: number | null;
  psar: number | null;
  psar_signal: number | null;
  psar_signal_prev: number | null;
  roc_5: number | null;
  return_1d: number | null;
  return_1w: number | null;
  return_1m: number | null;
  return_3m: number | null;
  return_6m: number | null;
  return_1y: number | null;
  return_ytd: number | null;
  rs_vs_segment: number | null;
  rs_vs_broad: number | null;
  rs_rank_in_segment: number | null;
  rs_rank_in_sector: number | null;
  atr_14: number | null;
  adr_pct: number | null;
  bb_upper: number | null;
  bb_lower: number | null;
  bb_middle: number | null;
  bb_width: number | null;
  keltner_upper: number | null;
  keltner_lower: number | null;
  donchian_upper_20: number | null;
  donchian_lower_20: number | null;
  rvol: number | null;
  vol_sma_20: number | null;
  avg_dollar_volume_20: number | null;
  delivery_pct: number | null;
  delivery_ma_20: number | null;
  obv: number | null;
  obv_slope_5d: number | null;
  close_position_ratio: number | null;
  vwap: number | null;
  closed_above_vwap: number | null;
  dist_52wk_high_pct: number | null;
  dist_52wk_low_pct: number | null;
  dist_ath_pct: number | null;
  pct_from_ema20: number | null;
  pct_from_ema50: number | null;
  pct_from_ema200: number | null;
  price_percentile_52w: number | null;
  candle_pattern: string | null;
  ema_20_weekly: number | null;
  ema_50_weekly: number | null;
  close_vs_ema20w: number | null;
  close_vs_ema50w: number | null;
  rsi_14_weekly: number | null;
  macd_hist_weekly: number | null;
  ema_10_monthly: number | null;
  close_vs_ema10m: number | null;
  tf_alignment_score: number | null;
  stage: number | null;
  sniper_score: number | null;
  sniper_verdict: string | null;
  composite_score: number | null;
  composite_grade: string | null;
  setup_type: string | null;
  setup_quality: number | null;
  base_pattern?: string | null;
  pivot_price?: number | null;
  buy_range_top?: number | null;
  base_start_date?: string | null;
  base_length_weeks?: number | null;
  base_depth_pct?: number | null;
  base_quality_score?: number | null;
  near_pivot?: number | null;
}

export interface MarketStateRow {
  date: string;
  nifty_close: number | null;
  nifty_vs_ema50: number | null;
  nifty_vs_ema200: number | null;
  nifty_ema50_slope: number | null;
  nifty_stage: number | null;
  nifty_sniper_score: number | null;
  advances: number | null;
  declines: number | null;
  unchanged_count: number | null;
  ad_ratio: number | null;
  pct_above_50ma: number | null;
  pct_above_200ma: number | null;
  new_highs: number | null;
  new_lows: number | null;
  up_volume: number | null;
  down_volume: number | null;
  pct_up_2: number | null;
  pct_down_2: number | null;
  pct_above_vwap: number | null;
  ema_stack_bull_pct: number | null;
  ema200_breadth_pct: number | null;
  ema50_breadth_pct: number | null;
  macd_breadth_pct: number | null;
  adx_trending_pct: number | null;
  avg_rsi: number | null;
  pct_oversold: number | null;
  pct_overbought: number | null;
  smart_money_acc_count: number | null;
  smart_money_dist_count: number | null;
  bull_divergence_count: number | null;
  bear_divergence_count: number | null;
  bb_squeeze_count: number | null;
  gap_ups_count: number | null;
  gap_downs_count: number | null;
  vol_surges_count: number | null;
  stage2_pct: number | null;
  stage4_pct: number | null;
  mood_score: number | null;
  india_vix: number | null;
}

export interface BacktestTrade {
  symbol: string;
  signal_date: string;
  entry_date: string;
  entry_price: number;
  exit_date: string;
  exit_price: number;
  exit_reason: 'stop' | 'time';
  pnl_pct: number;
  holding_days: number;
  setup_type: string | null;
  sniper_score: number | null;
  regime_stage: number | null;
}

export interface BacktestResult {
  trades: BacktestTrade[];
  summary: {
    total_trades: number;
    win_rate: number;
    avg_gain_wins: number;
    avg_loss: number;
    expectancy: number;
    max_drawdown: number;
    sharpe_approx: number;
    benchmark_return: number;
    screen_alpha: number;
    avg_hold: number;
  };
  by_regime: Record<string, { trades: number; win_rate: number; expectancy: number }>;
}

export interface WatchdogResult {
  matched: boolean;
  suppressed: boolean;
  current_values: {
    symbol: string;
    date: string;
    rvol: number | null;
    dist_52wk_high_pct: number | null;
    setup_type: string | null;
    sniper_score: number | null;
    stage: number | null;
    composite_score: number | null;
    rsi_14: number | null;
  } | null;
  last_alerted_date: string | null;
}

export interface SectorStateRow {
  date: string;
  sector: string;
  sector_index_symbol: string | null;
  sector_return_1d: number | null;
  sector_return_1w: number | null;
  sector_return_1m: number | null;
  sector_return_3m: number | null;
  sector_return_6m: number | null;
  sector_return_ytd: number | null;
  rs_rank: number | null;
  rs_rank_prev_week: number | null;
  rs_rank_delta_1w: number | null;
  pct_members_uptrend: number | null;
  pct_members_stage2: number | null;
  advances: number | null;
  declines: number | null;
  avg_member_rs: number | null;
  avg_member_composite: number | null;
  top_stock_symbol: string | null;
  top_stock_return_1d: number | null;
  breadth_pct: number | null;
}

function getPackageRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..');
}

function runTransaction<T>(db: DatabaseType, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/**
 * node-sqlite3-wasm locks with a `<db>.lock` DIRECTORY. A killed writer leaves it behind and
 * every later write fails with "database is locked" (plan nse-index-history R4/T9). Rethrow
 * naming the directory; keep the original text so callers matching on it still work.
 */
export function explainLockError(err: unknown, dbPath: string): unknown {
  if (!(err instanceof Error) || dbPath === ':memory:') return err;
  if (!/database is locked|sqlite_busy/i.test(err.message)) return err;
  const e = new Error(
    `${err.message} — another process holds ${dbPath}.lock. Wait for it to finish. Remove that directory only if no nse-market-data or ethos process is running (check: ps aux | grep -E "nse-market-data|ethos").`,
  );
  e.cause = err;
  return e;
}

/** Symbols whose price source a run resolves at most once (A2). */
interface Assignment {
  symbol: string;
  source: PriceSource | null;
  key: string | null;
  type: string | null;
  name: string | null;
  registered: boolean;
  lastDate: string | null;
  streak: number;
}

/** A7 migration rule — also what update applies to a symbol that still has no source. */
export function defaultPriceSource(
  symbol: string,
  instrumentType: string | null,
  name: string | null,
): { source: PriceSource; key: string } {
  if (instrumentType === 'index' || symbol.startsWith('^')) {
    return { source: 'nse_index', key: catalogueBySymbol(symbol)?.nse_name ?? name ?? symbol };
  }
  if (isBhavcopySuffixed(symbol)) {
    return { source: 'bhavcopy', key: bhavKeyForYahoo(symbol) ?? symbol };
  }
  return { source: 'yahoo', key: symbol };
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const worker = async () => {
    while (queue.length > 0) {
      const item = queue.shift() as T;
      await fn(item);
    }
  };
  const n = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: n }, () => worker()));
}

/** Thrown by addIndexByName for a name that is not in the latest NSE file (D16). */
export class IndexNotFoundError extends Error {
  constructor(
    readonly query: string,
    readonly suggestions: string[],
    readonly fileDate: string,
  ) {
    super(
      `"${query}" is not in the NSE index file of ${fileDate}.${
        suggestions.length > 0
          ? ` Closest names: ${suggestions.map((n) => `"${n}"`).join(', ')}.`
          : ''
      }`,
    );
    this.name = 'IndexNotFoundError';
  }
}

export interface ConstituentRefresh {
  symbol: string;
  status: 'replaced' | 'skipped' | 'failed';
  members: number;
  unknown: string[];
  reason: string | null;
}

/** Yahoo rows per write transaction during the Yahoo pass (D9/A5). */
const YAHOO_WRITE_BATCH = 100;
const PRICE_SOURCE_SCHEMA_VERSION = 37;

/**
 * Spot series for futures basis, from our own ohlcv_daily (plan
 * derivatives-data-capture.md: never a second source, so basis is internally
 * consistent). Rows whose date has no ohlcv bar fall back to the bhavcopy's
 * UndrlygPric.
 */
const DERIVATIVES_SPOT_SYMBOLS: Record<string, string> = {
  NIFTY: '^NSEI',
  BANKNIFTY: '^NSEBANK',
};

/** How far back syncDerivatives backfills on an empty table (plan Phase 1: ~2 years). */
const DERIVATIVES_BACKFILL_DAYS = 730;

/**
 * Recorded on every derivatives_options_daily row because implied_volatility is
 * COMPUTED by us, not reported by NSE: Black-76 on settlement price with r = 0
 * discounting (see src/derivatives.ts). Bump the suffix when the formula changes
 * so stale IVs are identifiable and recomputable from the cached raw files.
 */
export const OPTIONS_PARSER_VERSION = 'black76-r0/1';

/**
 * Options retention (plan "D. Option chain", decided): keep only the nearest
 * TWO expiries per underlying, strikes within ±10% of spot. Everything else is
 * summarized from the full in-memory chain at ingest time, then discarded —
 * reproducibility comes from the cached raw bhavcopy files, not from the DB.
 */
const OPTIONS_RETAINED_EXPIRIES = 2;
const OPTIONS_STRIKE_BAND_PCT = 10;

/**
 * Phase 3 percentile windows (trailing TRADING observations, window includes
 * the current one). 1y ≈ 252 sessions at the default 60-observation minimum;
 * the 2y FII window is ≤504 sessions and demands 400 observations before it
 * speaks — it activates as history grows past the current backfill depth.
 */
const SUMMARY_PCTILE_1Y_WINDOW = 252;
const FII_PCTILE_2Y_WINDOW = 504;
const FII_PCTILE_2Y_MIN_OBSERVATIONS = 400;

/** getContinuousFuturesSeries default and clamp bounds (sessions). */
const CONTINUOUS_SERIES_DEFAULT_DAYS = 120;
const CONTINUOUS_SERIES_MAX_DAYS = 504;

/**
 * One session of the roll-adjusted continuous near-contract futures series
 * (Phase 3 item 2b). `close` is the real near-contract print; `adjustedClose`
 * is the back-ratio-adjusted value for trend/indicator continuity across rolls
 * — NOT a traded price. On a roll, all EARLIER adjusted closes are multiplied
 * by (new near close ÷ old near close) on the last shared date.
 */
export interface ContinuousFuturesRow {
  date: string;
  close: number;
  adjustedClose: number;
  expiryDate: string;
  /** True on the first session whose near contract differs from the previous session's. */
  rolled: boolean;
  /** Total OI across all of that day's expiries; null when every row's OI is NULL. */
  totalOi: number | null;
}

/** One derivatives source's share of a syncDerivatives() run. */
export interface DerivativesSyncSourceResult {
  daysIngested: number;
  daysMissing: number;
  /** First date that failed after retries; the loop stopped here ("gap is loud"). */
  stoppedAt?: string;
  stopReason?: string;
}

/** The options pass's share of a syncDerivatives() run (Phase 2). */
export interface DerivativesSyncOptionsResult {
  /** Trade dates whose option chain was parsed, retained and summarized. */
  daysProcessed: number;
  /** First date that failed; the pass stopped here ("gap is loud"). */
  stoppedAt?: string;
  stopReason?: string;
}

export interface DerivativesSyncResult {
  futures: DerivativesSyncSourceResult;
  participantOi: DerivativesSyncSourceResult;
  /** Summary rows recomputed from the earliest newly-ingested date. */
  summaries: { marketRows: number; participantRows: number };
  /** Options catch-up over futures dates with no option rows yet (Phase 2). */
  options: DerivativesSyncOptionsResult;
}

/** Structured derivatives read for the tool/CLI layer (Lane C). */
export interface DerivativesRead {
  /** Latest N market-summary rows per underlying, chronological. */
  marketSummary: DerivativesMarketSummaryDbRow[];
  /** Latest N participant-summary rows, chronological. */
  participantSummary: DerivativesParticipantSummaryDbRow[];
  /** The latest trade date's near-contract futures rows, one per underlying. */
  latestFutures: DerivativesFuturesDbRow[];
  /**
   * Positioning-divergence sentences (Phase 3 item 4), computed on read from
   * the latest summaries plus ohlcv_daily (^NSEI) and market_state_daily.
   * Empty when nothing fires or there is no derivatives data.
   */
  divergences: string[];
}

export class MarketDataStore {
  private readonly db: DatabaseType;
  private readonly dbPath: string;
  private readonly cacheDir: string | null;
  private roDb: DatabaseType | null = null;

  /**
   * @param opts.cacheDir where NSE archive files are cached (`nse-index-close/`,
   *   `nse-bhavcopy/` below it). Defaults to the DB's directory; null (the default for
   *   ':memory:') disables the cache.
   */
  constructor(dbPath: string, opts: { cacheDir?: string | null } = {}) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.dbPath = dbPath;
    this.cacheDir =
      opts.cacheDir !== undefined ? opts.cacheDir : dbPath === ':memory:' ? null : dirname(dbPath);
    this.db = new Database(dbPath);
    try {
      migrate(this.db);
      this.migratePriceSources();
    } catch (err) {
      this.db.close();
      throw explainLockError(err, dbPath);
    }
    this.seedBuiltinScans();
  }

  /** runTransaction with the lock error explained (T9). */
  private tx<T>(fn: () => T): T {
    try {
      return runTransaction(this.db, fn);
    } catch (err) {
      throw explainLockError(err, this.dbPath);
    }
  }

  private indexCacheDir(): string | null {
    return this.cacheDir ? join(this.cacheDir, 'nse-index-close') : null;
  }

  private bhavCacheDir(): string | null {
    return this.cacheDir ? join(this.cacheDir, 'nse-bhavcopy') : null;
  }

  private foCacheDir(): string | null {
    return this.cacheDir ? join(this.cacheDir, 'nse-fo-bhavcopy') : null;
  }

  private participantOiCacheDir(): string | null {
    return this.cacheDir ? join(this.cacheDir, 'nse-participant-oi') : null;
  }

  /**
   * A7 first-install migration, once per DB (schema_version 37): route every existing
   * instrument, and register the catalogue indices a real install lacks.
   */
  private migratePriceSources(): void {
    const done = this.db.prepare('SELECT 1 AS x FROM schema_version WHERE version = ?');
    const applied = done.get([PRICE_SOURCE_SCHEMA_VERSION]) !== null;
    done.finalize();
    if (applied) return;

    runTransaction(this.db, () => {
      const sel = this.db.prepare(
        'SELECT symbol, instrument_type, name FROM instruments WHERE price_source IS NULL',
      );
      const rows = sel.all() as Array<{ symbol: string; instrument_type: string; name: string }>;
      sel.finalize();
      const upd = this.db.prepare(
        'UPDATE instruments SET price_source = ?, source_key = ? WHERE symbol = ?',
      );
      for (const r of rows) {
        const d = defaultPriceSource(r.symbol, r.instrument_type, r.name);
        upd.run([d.source, d.key, r.symbol]);
      }
      upd.finalize();

      const cnt = this.db.prepare(
        "SELECT COUNT(*) AS n FROM instruments WHERE instrument_type = 'index'",
      );
      const hasIndices = (cnt.get() as { n: number }).n > 0;
      cnt.finalize();
      if (hasIndices) {
        const ins = this.db.prepare(
          `INSERT OR IGNORE INTO instruments
             (symbol, name, exchange, added_at, instrument_type, index_category, is_active,
              as_of_date, price_source, source_key)
           VALUES (?, ?, 'NSE', ?, 'index', ?, 1, ?, 'nse_index', ?)`,
        );
        for (const e of loadIndexCatalogue()) {
          ins.run([e.symbol, e.nse_name, Date.now(), e.category, todayUtc(), e.nse_name]);
        }
        ins.finalize();
      }

      const mark = this.db.prepare(
        'INSERT INTO schema_version (version, applied_at, description) VALUES (?, ?, ?)',
      );
      mark.run([
        PRICE_SOURCE_SCHEMA_VERSION,
        new Date().toISOString(),
        'instruments.price_source/source_key filled; catalogue NSE indices registered',
      ]);
      mark.finalize();
    });
  }

  close(): void {
    if (this.roDb !== null) {
      this.roDb.close();
      this.roDb = null;
    }
    this.db.close();
  }

  /**
   * Lazily-opened read-only handle, used only by query(). Never used by a write
   * path: SQLite refuses writes on it at the engine, so a hole in the statement
   * guard still cannot corrupt data.
   *
   * Note: with ':memory:' this is a *different*, empty database — query() cannot
   * see fixtures written through this.db. Tests that exercise query() need a file.
   */
  private readOnlyDb(): DatabaseType {
    if (this.roDb === null) {
      this.roDb = new Database(this.dbPath, { readOnly: true });
      this.roDb.exec('PRAGMA query_only = 1');
    }
    return this.roDb;
  }

  private seedBuiltinScans(): void {
    const scansDir = join(getPackageRoot(), 'scans');
    try {
      const rows: SavedScanRow[] = [];
      for (const entry of readdirSync(scansDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        for (const file of readdirSync(join(scansDir, entry.name))) {
          if (!file.endsWith('.json')) continue;
          const raw = readFileSync(join(scansDir, entry.name, file), 'utf-8');
          const parsed = JSON.parse(raw) as {
            scan_id: string;
            name: string;
            category?: string;
            description?: string;
            sql_template: string;
            tags?: string[];
          };
          rows.push({
            scan_id: parsed.scan_id,
            name: parsed.name,
            category: parsed.category ?? entry.name,
            description: parsed.description ?? null,
            sql_template: parsed.sql_template,
            tags: parsed.tags ?? null,
            is_builtin: 1,
          });
        }
      }
      if (rows.length > 0) this.upsertScans(rows);
    } catch {
      // scans/ directory absent — tolerate gracefully
    }
  }

  clean(): { rowsDeleted: { ohlcv: number; watchlist: number; syncMeta: number } } {
    const result = this.tx(() => {
      const stmtOhlcv = this.db.prepare('DELETE FROM ohlcv_daily');
      const ohlcv = stmtOhlcv.run().changes;
      stmtOhlcv.finalize();
      const stmtWatchlist = this.db.prepare('DELETE FROM watchlist');
      const watchlist = stmtWatchlist.run().changes;
      stmtWatchlist.finalize();
      const stmtSyncMeta = this.db.prepare('DELETE FROM sync_meta');
      const syncMeta = stmtSyncMeta.run().changes;
      stmtSyncMeta.finalize();
      return { ohlcv, watchlist, syncMeta };
    });
    return { rowsDeleted: result };
  }

  // ---------------------------------------------------------------------------
  // Network methods
  // ---------------------------------------------------------------------------

  // Every price read is routed by instruments.price_source (plan nse-index-history A1):
  //   nse_index → one NSE all-indices file per day for every index symbol
  //   bhavcopy  → one NSE CM bhavcopy per day for every bhavcopy symbol
  //   yahoo     → Yahoo chart API, concurrency pool
  // A symbol with no source is resolved once (backfill: A2) or given the A7 rule (update).

  /** Current routing + sync state for `symbols` (registered or not). */
  private loadAssignments(symbols: string[]): Assignment[] {
    const inst = new Map<
      string,
      {
        price_source: PriceSource | null;
        source_key: string | null;
        instrument_type: string;
        name: string;
      }
    >();
    const s1 = this.db.prepare(
      'SELECT symbol, price_source, source_key, instrument_type, name FROM instruments',
    );
    for (const r of s1.all() as Array<{
      symbol: string;
      price_source: PriceSource | null;
      source_key: string | null;
      instrument_type: string;
      name: string;
    }>) {
      inst.set(r.symbol, r);
    }
    s1.finalize();
    const meta = new Map<string, { last_date: string; yahoo_miss_streak: number }>();
    const s2 = this.db.prepare('SELECT symbol, last_date, yahoo_miss_streak FROM sync_meta');
    for (const r of s2.all() as Array<{
      symbol: string;
      last_date: string;
      yahoo_miss_streak: number;
    }>) {
      meta.set(r.symbol, r);
    }
    s2.finalize();

    return [...new Set(symbols)].map((symbol) => {
      const i = inst.get(symbol);
      const m = meta.get(symbol);
      return {
        symbol,
        source: i?.price_source ?? null,
        key: i?.source_key ?? null,
        type: i?.instrument_type ?? null,
        name: i?.name ?? null,
        registered: i !== undefined,
        lastDate: m?.last_date ?? null,
        streak: m?.yahoo_miss_streak ?? 0,
      };
    });
  }

  /** NSE trading days in [from, to]: ^NSEI's bars when that series is complete, else Mon–Fri. */
  private tradingDayCount(fromDate: string, toDate: string): number {
    const weekdays = weekdaysBetween(fromDate, toDate).length;
    const s = this.db.prepare(
      "SELECT COUNT(DISTINCT date) AS n FROM ohlcv_daily WHERE symbol = '^NSEI' AND date BETWEEN ? AND ?",
    );
    const n = (s.get([fromDate, toDate]) as { n: number }).n;
    s.finalize();
    return n >= 0.8 * weekdays && n > 0 ? n : Math.max(weekdays, 1);
  }

  /**
   * One write transaction for a source batch (D9): OHLCV rows, sync_meta, resolved
   * sources and recorded switches. `streak: null` keeps the stored Yahoo miss streak.
   */
  private writeSyncBatch(batch: {
    rows: OhlcvRow[];
    meta: Array<{ symbol: string; lastDate: string; streak: number | null }>;
    sources?: Array<{ symbol: string; source: PriceSource; key: string }>;
    switches?: SourceSwitch[];
  }): void {
    const sources = batch.sources ?? [];
    const switches = batch.switches ?? [];
    if (
      batch.rows.length === 0 &&
      batch.meta.length === 0 &&
      sources.length === 0 &&
      switches.length === 0
    ) {
      return;
    }
    const ohlcv = this.db.prepare(
      `INSERT OR REPLACE INTO ohlcv_daily (symbol, date, open, high, low, close, volume, adj_close, adj_factor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const meta = this.db.prepare(
      `INSERT INTO sync_meta (symbol, last_sync, last_date, yahoo_miss_streak)
       VALUES (?, ?, ?, COALESCE(?, 0))
       ON CONFLICT(symbol) DO UPDATE SET
         last_sync = excluded.last_sync,
         last_date = excluded.last_date,
         yahoo_miss_streak = COALESCE(?, sync_meta.yahoo_miss_streak)`,
    );
    const src = this.db.prepare(
      'UPDATE instruments SET price_source = ?, source_key = ? WHERE symbol = ?',
    );
    const sw = this.db.prepare(
      `INSERT OR REPLACE INTO source_switches (symbol, switched_at, from_source, to_source, reason)
       VALUES (?, ?, ?, ?, ?)`,
    );
    try {
      this.tx(() => {
        for (const r of batch.rows) {
          ohlcv.run([
            r.symbol,
            r.date,
            r.open,
            r.high,
            r.low,
            r.close,
            Math.round(r.volume),
            r.adjClose ?? null,
            r.adjClose !== null && r.close > 0 ? r.adjClose / r.close : null,
          ]);
        }
        const now = Date.now();
        for (const m of batch.meta) {
          meta.run([m.symbol, now, m.lastDate, m.streak, m.streak]);
        }
        for (const x of sources) src.run([x.source, x.key, x.symbol]);
        const at = new Date().toISOString();
        for (const x of switches) sw.run([x.symbol, at, x.from, x.to, `${x.reason} [${x.key}]`]);
      });
    } finally {
      ohlcv.finalize();
      meta.finalize();
      src.finalize();
      sw.finalize();
    }
  }

  /**
   * Index pass rows (D5/D6/D7): for each symbol, rows from `windowFrom(a)` on; last_date
   * advances only through days whose file had the name, and stops at the first file that
   * lacks it (reported, not skipped).
   */
  private buildIndexWrites(
    assigns: Assignment[],
    range: ArchiveRange<IndexCloseDay>,
    windowFrom: (a: Assignment) => string,
  ): {
    rows: OhlcvRow[];
    meta: Array<{ symbol: string; lastDate: string; streak: number | null }>;
    perSymbol: Map<string, { rows: number; lastDate: string | null; missingOn: string | null }>;
  } {
    const rows: OhlcvRow[] = [];
    const meta: Array<{ symbol: string; lastDate: string; streak: number | null }> = [];
    const perSymbol = new Map<
      string,
      { rows: number; lastDate: string | null; missingOn: string | null }
    >();
    for (const a of assigns) {
      const name = normalizeIndexName(a.key ?? a.name ?? a.symbol);
      const from = windowFrom(a);
      let lastGood: string | null = null;
      let missingOn: string | null = null;
      let n = 0;
      for (const day of range.days) {
        if (day.date < from) continue;
        const r = day.data.get(name);
        if (r) {
          rows.push({
            symbol: a.symbol,
            date: day.date,
            open: r.open,
            high: r.high,
            low: r.low,
            close: r.close,
            volume: r.volume,
            adjClose: r.close,
          });
          n++;
          if (missingOn === null) lastGood = day.date;
        } else if (missingOn === null) {
          missingOn = day.date;
        }
      }
      if (lastGood !== null) meta.push({ symbol: a.symbol, lastDate: lastGood, streak: null });
      perSymbol.set(a.symbol, { rows: n, lastDate: lastGood, missingOn });
    }
    return { rows, meta, perSymbol };
  }

  /** Bhavcopy rows for `key` on the fetched days from `from` on. */
  private bhavRowsFor(
    symbol: string,
    key: string,
    range: ArchiveRange<CmBhavDay>,
    from: string,
  ): { rows: OhlcvRow[]; lastSeries: string | null } {
    const rows: OhlcvRow[] = [];
    let lastSeries: string | null = null;
    for (const day of range.days) {
      if (day.date < from) continue;
      const b = lookupBhav(day.data, key);
      if (!b) continue;
      rows.push({
        symbol,
        date: day.date,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
        adjClose: b.close, // A11: bhavcopy prices are raw
      });
      lastSeries = b.series;
    }
    return { rows, lastSeries };
  }

  /** Bare NSE symbols a bhavcopy pass must keep in memory. */
  private bhavKeepSet(keys: Array<string | null>): Set<string> {
    const keep = new Set<string>();
    for (const k of keys) {
      const p = k ? parseBhavKey(k) : null;
      if (p) keep.add(p.symbol);
    }
    return keep;
  }

  private rangeNote(label: string, range: ArchiveRange<unknown>): string | null {
    if (range.stoppedAt === null) return null;
    return `${label}: stopped at ${range.stoppedAt} (${range.stopReason}) — days before it were written; the next run resumes there.`;
  }

  /**
   * Download history for `symbols` from `fromDate` to today, each from its own source.
   * Symbols with no stored source are resolved here, once (A2). Always re-fetches the whole
   * range (the repair path), whatever sync_meta says.
   */
  async backfillAll(
    symbols: string[],
    fromDate: string,
    onProgress?: (e: SyncProgress) => void,
    opts?: {
      concurrency?: number;
      skipSynced?: boolean;
      syncedThresholdDays?: number;
      /** A11 preference for non-index symbols. Default 'bhavcopy'. */
      source?: SourcePreference;
    },
  ): Promise<SyncSummary> {
    const started = Date.now();
    const concurrency = opts?.concurrency ?? 10;
    const mode: SourcePreference = opts?.source ?? 'bhavcopy';
    const today = todayUtc();
    let pending = [...new Set(symbols)];
    if (opts?.skipSynced) {
      const threshold = addDays(today, -(opts.syncedThresholdDays ?? 2));
      const synced = new Map(this.loadAssignments(pending).map((a) => [a.symbol, a.lastDate]));
      pending = pending.filter((sym) => {
        const last = synced.get(sym);
        return !last || last < threshold;
      });
    }

    const assigns = this.loadAssignments(pending);
    const summary = emptySummary('backfill', assigns.length, mode);
    const isIndex = (a: Assignment) =>
      a.source === 'nse_index' ||
      (a.source === null && (a.type === 'index' || a.symbol.startsWith('^')));
    const idx = assigns.filter(isIndex);
    const nonIdx = assigns.filter((a) => !isIndex(a));
    const keyOf = (a: Assignment) => (a.source === 'bhavcopy' ? a.key : bhavKeyForYahoo(a.symbol));
    // A11 default: every non-index symbol with a bhavcopy key tries the bhavcopy first.
    const bhavFirst = mode === 'bhavcopy' ? nonIdx.filter((a) => keyOf(a) !== null) : [];
    const bhav = mode === 'bhavcopy' ? [] : nonIdx.filter((a) => a.source === 'bhavcopy');
    let yahoo = nonIdx.filter((a) => a.source === 'yahoo' && !bhavFirst.includes(a));
    let resolve = nonIdx.filter((a) => a.source === null && !bhavFirst.includes(a));
    const counts: SourceCounts = {
      nse_index: idx.length,
      bhavcopy: bhavFirst.length + bhav.length,
      yahoo: yahoo.length,
      resolve: resolve.length,
    };
    onProgress?.({
      kind: 'start',
      op: 'backfill',
      total: assigns.length,
      bySource: counts,
      fromDate,
      preference: mode,
    });

    // One bhavcopy walk per run, shared by every stage that needs it.
    const keepAll = this.bhavKeepSet(nonIdx.flatMap((a) => [keyOf(a), bhavKeyForYahoo(a.symbol)]));
    let bhavMemo: ArchiveRange<CmBhavDay> | null = null;
    const getBhav = async (): Promise<ArchiveRange<CmBhavDay>> => {
      if (bhavMemo === null) {
        bhavMemo = await fetchCmBhavcopyRange(
          fromDate,
          today,
          this.bhavCacheDir(),
          (k, n, date) => onProgress?.({ kind: 'day', source: 'bhavcopy', day: k, days: n, date }),
          keepAll,
        );
        const note = this.rangeNote('NSE bhavcopy', bhavMemo);
        if (note) summary.notes.push(note);
      }
      return bhavMemo;
    };

    let done = 0;
    const doneSymbols = (syms: string[]) => {
      done += syms.length;
      onProgress?.({
        kind: 'symbols',
        done,
        total: assigns.length,
        symbols: syms,
        failed: summary.failed.length,
      });
    };
    const record = (
      a: Assignment,
      source: PriceSource,
      key: string,
      rows: number,
      from: string,
      to: string,
    ) => {
      summary.bySource[source].symbols++;
      summary.bySource[source].rows += rows;
      summary.results.push({
        symbol: a.symbol,
        rowsInserted: rows,
        fromDate: from,
        toDate: to,
        priceSource: source,
        sourceKey: key,
      });
    };
    const fail = (a: Assignment, source: SyncFailure['source'], reason: string) => {
      summary.failed.push({ symbol: a.symbol, source, reason });
    };

    // 1. NSE index file pass
    if (idx.length > 0) {
      const idxFrom = fromDate < INDEX_HISTORY_MIN_DATE ? INDEX_HISTORY_MIN_DATE : fromDate;
      if (idxFrom !== fromDate) {
        summary.notes.push(
          `Index history starts at ${INDEX_HISTORY_MIN_DATE} (older NSE files use the CNX names); indices were backfilled from there.`,
        );
      }
      for (const a of idx) {
        if (a.key === null) a.key = defaultPriceSource(a.symbol, 'index', a.name).key;
      }
      const range = await fetchIndexCloseRange(idxFrom, today, this.indexCacheDir(), (k, n, date) =>
        onProgress?.({ kind: 'day', source: 'nse_index', day: k, days: n, date }),
      );
      const note = this.rangeNote('NSE index file', range);
      if (note) summary.notes.push(note);
      const latest = range.days[range.days.length - 1];
      // A2: an unresolved index resolves only when its name is in the latest file fetched.
      const accepted = idx.filter((a) => {
        if (a.source !== null) return true;
        const inFile = latest?.data.has(normalizeIndexName(a.key ?? '')) ?? false;
        if (!inFile) {
          fail(
            a,
            'unresolved',
            latest
              ? `"${a.key}" is not in the NSE index file of ${latest.date}`
              : `no NSE index file could be fetched (${range.stopReason ?? 'all days missing'})`,
          );
        }
        return inFile;
      });
      const w = this.buildIndexWrites(accepted, range, () => idxFrom);
      const sources = accepted
        .filter((a) => a.source === null && a.registered)
        .map((a) => ({ symbol: a.symbol, source: 'nse_index' as const, key: a.key ?? a.symbol }));
      this.writeSyncBatch({ rows: w.rows, meta: w.meta, sources });
      for (const a of accepted) {
        const p = w.perSymbol.get(a.symbol);
        if (a.source === null) {
          summary.resolved.push({
            symbol: a.symbol,
            source: 'nse_index',
            key: a.key ?? a.symbol,
            partial: false,
          });
        }
        if (p?.missingOn) {
          fail(a, 'nse_index', `"${a.key}" missing from the NSE index file of ${p.missingOn}`);
        } else if (range.days.length === 0 && range.stoppedAt !== null) {
          fail(a, 'nse_index', `NSE index file unavailable: ${range.stopReason}`);
        }
        record(a, 'nse_index', a.key ?? a.symbol, p?.rows ?? 0, idxFrom, p?.lastDate ?? today);
      }
      doneSymbols(idx.map((a) => a.symbol));
    }

    // 2a. A11 bhavcopy-first stage: whatever the bhavcopy lists is served from it.
    if (bhavFirst.length > 0) {
      const range = await getBhav();
      const through = range.days[range.days.length - 1]?.date ?? null;
      const complete = range.stoppedAt === null;
      const rows: OhlcvRow[] = [];
      const meta: Array<{ symbol: string; lastDate: string; streak: number | null }> = [];
      const sources: Array<{ symbol: string; source: PriceSource; key: string }> = [];
      const served: string[] = [];
      const toYahoo: Assignment[] = [];
      for (const a of bhavFirst) {
        const key = keyOf(a) as string;
        const got = this.bhavRowsFor(a.symbol, key, range, fromDate);
        if (got.rows.length > 0) {
          rows.push(...got.rows);
          meta.push({ symbol: a.symbol, lastDate: through ?? today, streak: null });
          if (a.source === null) {
            // Listed by NSE: store the A7 rule, no Yahoo probe (A11).
            const d = defaultPriceSource(a.symbol, a.type, a.name);
            if (a.registered) sources.push({ symbol: a.symbol, ...d });
            summary.resolved.push({ symbol: a.symbol, ...d, partial: false });
          }
          record(a, 'bhavcopy', key, got.rows.length, fromDate, through ?? today);
          served.push(a.symbol);
        } else if (a.source === 'bhavcopy') {
          fail(
            a,
            'bhavcopy',
            complete
              ? `${key} is not in the NSE CM bhavcopy ${fromDate}…${through ?? today}`
              : `NSE bhavcopy unavailable: ${range.stopReason}`,
          );
          served.push(a.symbol);
        } else {
          toYahoo.push(a);
        }
      }
      this.writeSyncBatch({ rows, meta, sources });
      if (served.length > 0) doneSymbols(served);
      const fallback = toYahoo.filter((a) => a.source === 'yahoo');
      if (fallback.length > 0) {
        summary.fallbacks.push({
          to: 'yahoo',
          reason: complete ? 'not in the bhavcopy' : `bhavcopy unavailable (${range.stopReason})`,
          symbols: fallback.map((a) => a.symbol),
        });
      }
      yahoo = [...yahoo, ...fallback];
      resolve = [...resolve, ...toYahoo.filter((a) => a.source === null)];
    }
    const noKeyYahoo = yahoo.filter((a) => bhavKeyForYahoo(a.symbol) === null);
    if (mode === 'bhavcopy' && noKeyYahoo.length > 0) {
      summary.fallbacks.push({
        to: 'yahoo',
        reason: 'no NSE bhavcopy key (BSE symbol)',
        symbols: noKeyYahoo.map((a) => a.symbol),
      });
    }

    // 2. Yahoo pass — resolved yahoo symbols are written in batches; candidates are held.
    const held = new Map<string, { rows: OhlcvRow[]; error: string | null }>();
    const yahooFailed: Assignment[] = [];
    let buffer: {
      rows: OhlcvRow[];
      meta: Array<{ symbol: string; lastDate: string; streak: number | null }>;
    } = {
      rows: [],
      meta: [],
    };
    let buffered = 0;
    const flush = () => {
      this.writeSyncBatch(buffer);
      buffer = { rows: [], meta: [] };
      buffered = 0;
    };
    const tradingDays = this.tradingDayCount(fromDate, today);
    const yahooResolved: Assignment[] = [];
    await runPool([...yahoo, ...resolve], concurrency, async (a) => {
      let rows: OhlcvRow[] = [];
      let error: string | null = null;
      try {
        rows = (await fetchOhlcv(a.key ?? a.symbol, fromDate, today)).map((r) => ({
          ...r,
          symbol: a.symbol,
        }));
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      if (a.source === 'yahoo') {
        if (error !== null) {
          held.set(a.symbol, { rows: [], error });
          yahooFailed.push(a); // fill from the bhavcopy below, else fail
          return;
        }
        buffer.rows.push(...rows);
        buffer.meta.push({
          symbol: a.symbol,
          lastDate: rows[rows.length - 1]?.date ?? today,
          streak: 0,
        });
        record(
          a,
          'yahoo',
          a.key ?? a.symbol,
          rows.length,
          fromDate,
          rows[rows.length - 1]?.date ?? today,
        );
        if (++buffered >= YAHOO_WRITE_BATCH) flush();
        doneSymbols([a.symbol]);
        return;
      }
      const inRange = rows.filter((r) => r.date >= fromDate).length;
      if (error === null && inRange >= 0.5 * tradingDays) {
        buffer.rows.push(...rows);
        buffer.meta.push({
          symbol: a.symbol,
          lastDate: rows[rows.length - 1]?.date ?? today,
          streak: 0,
        });
        yahooResolved.push(a);
        record(a, 'yahoo', a.symbol, rows.length, fromDate, rows[rows.length - 1]?.date ?? today);
        summary.resolved.push({ symbol: a.symbol, source: 'yahoo', key: a.symbol, partial: false });
        if (++buffered >= YAHOO_WRITE_BATCH) flush();
        doneSymbols([a.symbol]);
        return;
      }
      held.set(a.symbol, { rows, error });
    });
    flush();
    this.writeSyncBatch({
      rows: [],
      meta: [],
      sources: yahooResolved
        .filter((a) => a.registered)
        .map((a) => ({ symbol: a.symbol, source: 'yahoo' as const, key: a.symbol })),
    });

    // 3. Bhavcopy pass — bhavcopy symbols, resolution candidates, failed Yahoo symbols.
    const candidates = resolve.filter((a) => held.has(a.symbol));
    if (mode === 'yahoo' && bhav.length > 0) {
      summary.fallbacks.push({
        to: 'bhavcopy',
        reason: 'no Yahoo data (bhavcopy-sourced)',
        symbols: bhav.map((a) => a.symbol),
      });
    }
    if (bhav.length + candidates.length + yahooFailed.length > 0) {
      const candKey = new Map(candidates.map((a) => [a.symbol, bhavKeyForYahoo(a.symbol)]));
      const range =
        keepAll.size > 0
          ? await getBhav()
          : { days: [], missingDates: [], stoppedAt: null, stopReason: null, cachedDays: 0 };
      const through = range.days[range.days.length - 1]?.date ?? null;
      const complete = range.stoppedAt === null;

      const rows: OhlcvRow[] = [];
      const meta: Array<{ symbol: string; lastDate: string; streak: number | null }> = [];
      const sources: Array<{ symbol: string; source: PriceSource; key: string }> = [];
      const doneNow: string[] = [];

      for (const a of bhav) {
        const got = this.bhavRowsFor(a.symbol, a.key ?? '', range, fromDate);
        rows.push(...got.rows);
        if (through !== null) meta.push({ symbol: a.symbol, lastDate: through, streak: null });
        else fail(a, 'bhavcopy', `NSE bhavcopy unavailable: ${range.stopReason ?? 'no file'}`);
        record(a, 'bhavcopy', a.key ?? '', got.rows.length, fromDate, through ?? today);
        doneNow.push(a.symbol);
      }

      for (const a of candidates) {
        const heldA = held.get(a.symbol) ?? { rows: [], error: null };
        const key = candKey.get(a.symbol) ?? null;
        const got = key ? this.bhavRowsFor(a.symbol, key, range, fromDate) : null;
        const inRange = heldA.rows.filter((r) => r.date >= fromDate).length;
        if (got && got.rows.length > 0 && key) {
          const bare = parseBhavKey(key)?.symbol ?? key;
          const finalKey = `${bare}:${got.lastSeries ?? parseBhavKey(key)?.series ?? 'EQ'}`;
          rows.push(...got.rows);
          meta.push({ symbol: a.symbol, lastDate: through ?? today, streak: 0 });
          if (a.registered) sources.push({ symbol: a.symbol, source: 'bhavcopy', key: finalKey });
          summary.resolved.push({
            symbol: a.symbol,
            source: 'bhavcopy',
            key: finalKey,
            partial: false,
          });
          record(a, 'bhavcopy', finalKey, got.rows.length, fromDate, through ?? today);
        } else if (!complete) {
          fail(
            a,
            'unresolved',
            `Yahoo had ${inRange}/${tradingDays} trading days${heldA.error ? ` (${heldA.error})` : ''} and the NSE bhavcopy could not be checked: ${range.stopReason}`,
          );
        } else if (heldA.rows.length > 0) {
          rows.push(...heldA.rows);
          meta.push({
            symbol: a.symbol,
            lastDate: heldA.rows[heldA.rows.length - 1]?.date ?? today,
            streak: 0,
          });
          if (a.registered) sources.push({ symbol: a.symbol, source: 'yahoo', key: a.symbol });
          summary.resolved.push({
            symbol: a.symbol,
            source: 'yahoo',
            key: a.symbol,
            partial: true,
          });
          record(
            a,
            'yahoo',
            a.symbol,
            heldA.rows.length,
            fromDate,
            heldA.rows[heldA.rows.length - 1]?.date ?? today,
          );
        } else {
          const why = heldA.error ?? `Yahoo returned 0/${tradingDays} trading days`;
          fail(
            a,
            'unresolved',
            key
              ? `${why}; ${key} is not in the NSE CM bhavcopy ${fromDate}…${through ?? today}`
              : `${why}; no NSE bhavcopy key for ${a.symbol}`,
          );
        }
        doneNow.push(a.symbol);
      }

      for (const a of yahooFailed) {
        const key = bhavKeyForYahoo(a.symbol);
        const got = key ? this.bhavRowsFor(a.symbol, key, range, fromDate) : null;
        if (got && got.rows.length > 0) {
          rows.push(...got.rows);
          meta.push({
            symbol: a.symbol,
            lastDate: got.rows[got.rows.length - 1]?.date ?? today,
            streak: null,
          });
          summary.filledDays += got.rows.length;
          record(a, 'yahoo', a.key ?? a.symbol, got.rows.length, fromDate, through ?? today);
        } else {
          fail(a, 'yahoo', held.get(a.symbol)?.error ?? 'Yahoo fetch failed');
        }
        doneNow.push(a.symbol);
      }

      this.writeSyncBatch({ rows, meta, sources });
      if (doneNow.length > 0) doneSymbols(doneNow);
    }

    summary.durationMs = Date.now() - started;
    return summary;
  }

  /**
   * Backfill one symbol through its source (resolving it first if needed). Throws with the
   * failure reason — for a Yahoo definitive miss that is Yahoo's own message, which
   * isDefinitiveMiss() recognises.
   */
  async backfillSymbol(symbol: string, fromDate: string): Promise<SyncResult> {
    // Yahoo preference: nse_instrument_add / import validate the symbol through this (A8/A11).
    const s = await this.backfillAll([symbol], fromDate, undefined, {
      concurrency: 1,
      source: 'yahoo',
    });
    const failure = s.failed.find((f) => f.symbol === symbol);
    const result = s.results.find((r) => r.symbol === symbol);
    if (failure && !result) throw new Error(failure.reason);
    return result ?? { symbol, rowsInserted: 0, fromDate, toDate: todayUtc() };
  }

  /**
   * Fill the days since each symbol's last sync (A5/A11). The NSE index file serves the
   * indices; the CM bhavcopy — one file per day — serves every non-index symbol it lists
   * (source 'bhavcopy', the default) or only the bhavcopy-sourced ones (source 'yahoo');
   * Yahoo serves the rest. The bhavcopy days double as the session probe: a symbol with no
   * session after its last_date gets no Yahoo call. With source 'yahoo', Yahoo misses the
   * bhavcopy has are filled from it and 3+ consecutive ones switch the symbol (A4).
   */
  private async syncUpdate(
    symbols: string[],
    onProgress?: (e: SyncProgress) => void,
    opts: { refreshConstituents?: boolean; source?: SourcePreference } = {},
  ): Promise<SyncSummary> {
    const started = Date.now();
    const today = todayUtc();
    const mode: SourcePreference = opts.source ?? 'bhavcopy';
    const assigns = this.loadAssignments(symbols);

    // A5: a symbol with no source gets the A7 rule here — updates never probe.
    const defaults: Array<{ symbol: string; source: PriceSource; key: string }> = [];
    for (const a of assigns) {
      if (a.source !== null) continue;
      const d = defaultPriceSource(a.symbol, a.type, a.name);
      a.source = d.source;
      a.key = d.key;
      if (a.registered) defaults.push({ symbol: a.symbol, source: d.source, key: d.key });
    }
    this.writeSyncBatch({ rows: [], meta: [], sources: defaults });

    const summary = emptySummary('update', assigns.length, mode);
    const idx = assigns.filter((a) => a.source === 'nse_index');
    const nonIdx = assigns.filter((a) => a.source !== 'nse_index');
    const keyOf = (a: Assignment) => (a.source === 'bhavcopy' ? a.key : bhavKeyForYahoo(a.symbol));
    const bhavTry =
      mode === 'bhavcopy'
        ? nonIdx.filter((a) => keyOf(a) !== null)
        : nonIdx.filter((a) => a.source === 'bhavcopy');
    const bhavTrySet = new Set(bhavTry);
    const yahooPlanned = nonIdx.filter((a) => !bhavTrySet.has(a));
    onProgress?.({
      kind: 'start',
      op: 'update',
      total: assigns.length,
      bySource: {
        nse_index: idx.length,
        bhavcopy: bhavTry.length,
        yahoo: yahooPlanned.length,
        resolve: 0,
      },
      preference: mode,
    });

    const next = (a: Assignment) => addDays(a.lastDate ?? addDays(today, -365), 1);
    let done = 0;
    const doneSymbols = (syms: string[]) => {
      if (syms.length === 0) return;
      done += syms.length;
      onProgress?.({
        kind: 'symbols',
        done,
        total: assigns.length,
        symbols: syms,
        failed: summary.failed.length,
      });
    };
    const record = (a: Assignment, source: PriceSource, rows: number, to: string) => {
      summary.bySource[source].symbols++;
      summary.bySource[source].rows += rows;
      summary.results.push({
        symbol: a.symbol,
        rowsInserted: rows,
        fromDate: next(a),
        toDate: to,
        priceSource: source,
        sourceKey: a.key ?? a.symbol,
      });
    };
    const minNext = (list: Assignment[]) =>
      list.reduce((m, a) => (next(a) < m ? next(a) : m), '9999-12-31');

    // 1. NSE index file pass
    if (idx.length > 0) {
      const from = minNext(idx);
      if (from <= today) {
        const range = await fetchIndexCloseRange(from, today, this.indexCacheDir(), (k, n, date) =>
          onProgress?.({ kind: 'day', source: 'nse_index', day: k, days: n, date }),
        );
        const note = this.rangeNote('NSE index file', range);
        if (note) summary.notes.push(note);
        const w = this.buildIndexWrites(idx, range, next);
        this.writeSyncBatch({ rows: w.rows, meta: w.meta });
        for (const a of idx) {
          const p = w.perSymbol.get(a.symbol);
          if (p?.missingOn) {
            summary.failed.push({
              symbol: a.symbol,
              source: 'nse_index',
              reason: `"${a.key}" missing from the NSE index file of ${p.missingOn}`,
            });
          }
          record(a, 'nse_index', p?.rows ?? 0, p?.lastDate ?? a.lastDate ?? today);
        }
      } else {
        for (const a of idx) record(a, 'nse_index', 0, today);
      }
      doneSymbols(idx.map((a) => a.symbol));
    }

    // 2. Bhavcopy pass — serves bhavTry, fills Yahoo misses (source 'yahoo') and is the
    //    session probe for every non-index symbol.
    let bhavRange: ArchiveRange<CmBhavDay> | null = null;
    let probeComplete = true;
    if (nonIdx.length > 0) {
      let from = minNext(nonIdx);
      if (mode === 'yahoo' && yahooPlanned.length > 0) {
        const fillFrom = addDays(today, -10); // A4 fill lookback
        const yahooFrom = minNext(yahooPlanned);
        const f = yahooFrom > fillFrom ? yahooFrom : fillFrom;
        from = bhavTry.length > 0 && minNext(bhavTry) < f ? minNext(bhavTry) : f;
      }
      if (from <= today) {
        bhavRange = await fetchCmBhavcopyRange(
          from,
          today,
          this.bhavCacheDir(),
          (k, n, date) => onProgress?.({ kind: 'day', source: 'bhavcopy', day: k, days: n, date }),
          this.bhavKeepSet(nonIdx.map((a) => keyOf(a))),
        );
        probeComplete = bhavRange.stoppedAt === null;
        const note = this.rangeNote('NSE bhavcopy', bhavRange);
        if (note) summary.notes.push(note);
      }
    }
    const sessions = bhavRange?.days.map((d) => d.date) ?? [];
    const through = sessions[sessions.length - 1] ?? null;
    const hasNewSession = (a: Assignment) => !probeComplete || sessions.some((d) => d >= next(a));

    const fallbackYahoo: Assignment[] = [];
    if (bhavTry.length > 0) {
      const rows: OhlcvRow[] = [];
      const meta: Array<{ symbol: string; lastDate: string; streak: number | null }> = [];
      const served: string[] = [];
      for (const a of bhavTry) {
        const got = bhavRange
          ? this.bhavRowsFor(a.symbol, keyOf(a) ?? '', bhavRange, next(a))
          : { rows: [], lastSeries: null };
        if (got.rows.length === 0 && a.source !== 'bhavcopy' && hasNewSession(a)) {
          fallbackYahoo.push(a); // not listed on a new session: its stored source serves it
          continue;
        }
        rows.push(...got.rows);
        if (through !== null && through >= next(a)) {
          meta.push({ symbol: a.symbol, lastDate: through, streak: null });
        }
        record(a, 'bhavcopy', got.rows.length, through ?? a.lastDate ?? today);
        served.push(a.symbol);
      }
      this.writeSyncBatch({ rows, meta });
      doneSymbols(served);
    }

    if (mode === 'bhavcopy') {
      if (fallbackYahoo.length > 0) {
        summary.fallbacks.push({
          to: 'yahoo',
          reason: probeComplete
            ? 'not in the bhavcopy'
            : `bhavcopy unavailable (${bhavRange?.stopReason})`,
          symbols: fallbackYahoo.map((a) => a.symbol),
        });
      }
      if (yahooPlanned.length > 0) {
        summary.fallbacks.push({
          to: 'yahoo',
          reason: 'no NSE bhavcopy key (BSE symbol)',
          symbols: yahooPlanned.map((a) => a.symbol),
        });
      }
    } else if (bhavTry.length > 0) {
      summary.fallbacks.push({
        to: 'bhavcopy',
        reason: 'no Yahoo data (bhavcopy-sourced)',
        symbols: bhavTry.map((a) => a.symbol),
      });
    }

    // 3. Yahoo pass (the fetcher's process-wide 400 ms spacing applies), written every
    //    YAHOO_WRITE_BATCH symbols.
    let buffer: {
      rows: OhlcvRow[];
      meta: Array<{ symbol: string; lastDate: string; streak: number | null }>;
      sources: Array<{ symbol: string; source: PriceSource; key: string }>;
      switches: SourceSwitch[];
    } = { rows: [], meta: [], sources: [], switches: [] };
    let buffered = 0;
    const flush = () => {
      this.writeSyncBatch(buffer);
      buffer = { rows: [], meta: [], sources: [], switches: [] };
      buffered = 0;
    };
    const noSession: Assignment[] = [];
    await runPool([...yahooPlanned, ...fallbackYahoo], 5, async (a) => {
      const from = next(a);
      if (from > today || !hasNewSession(a)) {
        if (from <= today) noSession.push(a);
        record(a, 'yahoo', 0, a.lastDate ?? today);
        doneSymbols([a.symbol]);
        return;
      }
      let yRows: OhlcvRow[] = [];
      let error: string | null = null;
      try {
        yRows = (await fetchOhlcv(a.key ?? a.symbol, from, today)).map((r) => ({
          ...r,
          symbol: a.symbol,
        }));
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }

      // A4 (source 'yahoo'): per-day fill + consecutive-miss streak against the bhavcopy.
      const yDates = new Set(yRows.map((r) => r.date));
      const bkey = mode === 'yahoo' ? bhavKeyForYahoo(a.symbol) : null;
      const fills: OhlcvRow[] = [];
      const misses: string[] = [];
      let streak = a.streak;
      let lastSeries: string | null = null;
      if (bkey && bhavRange) {
        for (const day of bhavRange.days) {
          if (day.date < from) continue;
          const b = lookupBhav(day.data, bkey);
          if (!b) continue;
          lastSeries = b.series;
          if (yDates.has(day.date)) {
            streak = 0;
            misses.length = 0;
            continue;
          }
          streak++;
          misses.push(day.date);
          fills.push({
            symbol: a.symbol,
            date: day.date,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            volume: b.volume,
            adjClose: b.close,
          });
        }
      }

      if (error !== null && fills.length === 0) {
        summary.failed.push({ symbol: a.symbol, source: 'yahoo', reason: error });
        doneSymbols([a.symbol]);
        return;
      }
      const all = [...yRows, ...fills].sort((x, y) => (x.date < y.date ? -1 : 1));
      summary.filledDays += fills.length;
      buffer.rows.push(...all);
      if (bkey && streak >= 3) {
        const bare = parseBhavKey(bkey)?.symbol ?? bkey;
        const key = `${bare}:${lastSeries ?? parseBhavKey(bkey)?.series ?? 'EQ'}`;
        const reason = `Yahoo had no bar for ${streak} consecutive trading days the NSE bhavcopy has${
          misses.length > 0 ? ` (${misses[0]}…${misses[misses.length - 1]})` : ''
        }`;
        buffer.sources.push({ symbol: a.symbol, source: 'bhavcopy', key });
        buffer.switches.push({ symbol: a.symbol, from: 'yahoo', to: 'bhavcopy', key, reason });
        summary.switches.push({ symbol: a.symbol, from: 'yahoo', to: 'bhavcopy', key, reason });
        streak = 0;
      }
      buffer.meta.push({
        symbol: a.symbol,
        lastDate: all[all.length - 1]?.date ?? a.lastDate ?? today,
        streak: mode === 'yahoo' ? streak : null,
      });
      record(a, 'yahoo', all.length, all[all.length - 1]?.date ?? today);
      if (++buffered >= YAHOO_WRITE_BATCH) flush();
      doneSymbols([a.symbol]);
    });
    flush();

    if (noSession.length > 0) {
      const since = noSession.reduce(
        (m, a) => ((a.lastDate ?? '') > m ? (a.lastDate ?? '') : m),
        '',
      );
      summary.notes.push(
        `No new trading day since ${since}: ${noSession.length} Yahoo symbol(s) skipped without a request.`,
      );
    }

    if (opts.refreshConstituents && idx.length > 0) {
      const refreshed = await this.refreshIndexConstituents(
        idx.map((a) => a.symbol),
        { staleDays: 30 },
      );
      const replaced = refreshed.filter((r) => r.status === 'replaced').length;
      if (replaced > 0) summary.notes.push(`Constituents refreshed for ${replaced} index(es).`);
    }

    summary.durationMs = Date.now() - started;
    return summary;
  }

  async updateSymbol(
    symbol: string,
    opts: { source?: SourcePreference } = {},
  ): Promise<SyncResult> {
    const s = await this.syncUpdate([symbol], undefined, opts);
    const failure = s.failed.find((f) => f.symbol === symbol);
    const result = s.results.find((r) => r.symbol === symbol);
    if (failure && !result) throw new Error(failure.reason);
    return result ?? { symbol, rowsInserted: 0, fromDate: todayUtc(), toDate: todayUtc() };
  }

  async updateWatchlist(
    onProgress?: (e: SyncProgress) => void,
    opts: { source?: SourcePreference } = {},
  ): Promise<SyncSummary> {
    const s = this.db.prepare('SELECT DISTINCT symbol FROM watchlist');
    const rows = s.all() as Array<{ symbol: string }>;
    s.finalize();
    return this.syncUpdate(
      rows.map((r) => r.symbol),
      onProgress,
      opts,
    );
  }

  /** Every synced symbol; also refreshes index constituents older than 30 days (D14). */
  async updateAll(
    onProgress?: (e: SyncProgress) => void,
    opts: { source?: SourcePreference } = {},
  ): Promise<SyncSummary> {
    const s = this.db.prepare('SELECT symbol FROM sync_meta');
    const rows = s.all() as Array<{ symbol: string }>;
    s.finalize();
    return this.syncUpdate(
      rows.map((r) => r.symbol),
      onProgress,
      { ...opts, refreshConstituents: true },
    );
  }

  /** Symbols whose stored source is `source` (active instruments only). */
  listSymbolsBySource(source: PriceSource): string[] {
    const s = this.db.prepare(
      'SELECT symbol FROM instruments WHERE price_source = ? AND is_active = 1 ORDER BY symbol',
    );
    const rows = s.all([source]) as Array<{ symbol: string }>;
    s.finalize();
    return rows.map((r) => r.symbol);
  }

  /** Counts per price source and the most recent automatic switches. */
  sourceReport(limit = 20): {
    counts: Array<{ source: string; instruments: number; active: number }>;
    switches: Array<{
      symbol: string;
      switched_at: string;
      from_source: string | null;
      to_source: string;
      reason: string;
    }>;
  } {
    const s1 = this.db.prepare(
      `SELECT COALESCE(price_source, '(none)') AS source, COUNT(*) AS instruments,
              SUM(is_active) AS active
         FROM instruments GROUP BY 1 ORDER BY 1`,
    );
    const counts = s1.all() as Array<{ source: string; instruments: number; active: number }>;
    s1.finalize();
    const s2 = this.db.prepare(
      'SELECT symbol, switched_at, from_source, to_source, reason FROM source_switches ORDER BY switched_at DESC LIMIT ?',
    );
    const switches = s2.all([limit]) as Array<{
      symbol: string;
      switched_at: string;
      from_source: string | null;
      to_source: string;
      reason: string;
    }>;
    s2.finalize();
    return { counts, switches };
  }

  // ---------------------------------------------------------------------------
  // NSE indices (plan nse-index-history D14–D16)
  // ---------------------------------------------------------------------------

  /** Registered NSE-file indices with their coverage. */
  listNseIndices(): Array<{
    symbol: string;
    name: string;
    nse_name: string | null;
    category: string | null;
    bars: number;
    first_date: string | null;
    last_date: string | null;
    bars_with_volume: number;
    constituents: number;
  }> {
    const s = this.db.prepare(
      `SELECT i.symbol, i.name, i.source_key AS nse_name, i.index_category AS category,
              (SELECT COUNT(*) FROM ohlcv_daily o WHERE o.symbol = i.symbol) AS bars,
              (SELECT MIN(date) FROM ohlcv_daily o WHERE o.symbol = i.symbol) AS first_date,
              (SELECT MAX(date) FROM ohlcv_daily o WHERE o.symbol = i.symbol) AS last_date,
              (SELECT COUNT(*) FROM ohlcv_daily o WHERE o.symbol = i.symbol AND o.volume > 0)
                AS bars_with_volume,
              (SELECT COUNT(*) FROM index_constituents c WHERE c.index_symbol = i.symbol)
                AS constituents
         FROM instruments i
        WHERE i.price_source = 'nse_index' AND i.is_active = 1
        ORDER BY i.symbol`,
    );
    const rows = s.all() as Array<{
      symbol: string;
      name: string;
      nse_name: string | null;
      category: string | null;
      bars: number;
      first_date: string | null;
      last_date: string | null;
      bars_with_volume: number;
      constituents: number;
    }>;
    s.finalize();
    return rows;
  }

  /** Names in the latest NSE index file that no registered instrument maps to. */
  async availableNseIndexNames(): Promise<{ date: string; names: string[] }> {
    const latest = await fetchLatestIndexClose(todayUtc(), this.indexCacheDir());
    if (latest === null) throw new Error('No NSE index file found in the last 10 weekdays.');
    const mapped = new Set(
      this.listNseIndices().map((r) => normalizeIndexName(r.nse_name ?? r.name)),
    );
    const names = [...latest.data.values()]
      .map((r) => r.name)
      .filter((n) => !mapped.has(normalizeIndexName(n)));
    return { date: latest.date, names };
  }

  /** Delete + insert one index's members in one transaction (D14). */
  replaceIndexConstituents(indexSymbol: string, rows: IndexConstituentSeedRow[]): number {
    const del = this.db.prepare('DELETE FROM index_constituents WHERE index_symbol = ?');
    const ins = this.db.prepare(
      `INSERT OR REPLACE INTO index_constituents (index_symbol, member_symbol, weight, as_of_date)
       VALUES (?, ?, ?, ?)`,
    );
    try {
      this.tx(() => {
        del.run([indexSymbol]);
        for (const r of rows) {
          ins.run([indexSymbol, r.member_symbol, r.weight ?? null, r.as_of_date]);
        }
      });
    } finally {
      del.finalize();
      ins.finalize();
    }
    return rows.length;
  }

  /**
   * Fetch and replace constituents for NSE-file indices (all when `symbols` is omitted).
   * Skips an index whose list is younger than `staleDays` unless `force`. The catalogue's
   * slug is used when the index is catalogued (null = no file); otherwise a slug is
   * guessed from the name. Members are `<Symbol>.NS`; unknown ones are reported, never
   * registered.
   */
  async refreshIndexConstituents(
    symbols?: string[],
    opts: { staleDays?: number; force?: boolean } = {},
  ): Promise<ConstituentRefresh[]> {
    const all = this.listNseIndices();
    const targets = symbols ? all.filter((r) => symbols.includes(r.symbol)) : all;
    const known = new Set(this.listInstrumentSymbols());
    const today = todayUtc();
    const cutoff = addDays(today, -(opts.staleDays ?? 30));
    const out: ConstituentRefresh[] = [];
    for (const t of targets) {
      const base = { symbol: t.symbol, members: 0, unknown: [] as string[] };
      if (!opts.force) {
        const s = this.db.prepare(
          'SELECT MAX(as_of_date) AS d FROM index_constituents WHERE index_symbol = ?',
        );
        const d = (s.get([t.symbol]) as { d: string | null }).d;
        s.finalize();
        if (d !== null && d > cutoff) {
          out.push({ ...base, status: 'skipped', reason: `fresh (as of ${d})` });
          continue;
        }
      }
      const cat = catalogueBySymbol(t.symbol) ?? catalogueByName(t.nse_name ?? t.name);
      const slug = cat ? cat.constituents_slug : guessConstituentsSlug(t.nse_name ?? t.name);
      if (!slug) {
        out.push({ ...base, status: 'skipped', reason: 'no constituent file' });
        continue;
      }
      try {
        const members = await fetchConstituents(slug);
        if (members === null) {
          out.push({
            ...base,
            status: 'skipped',
            reason: `no constituent file (ind_${slug}list.csv)`,
          });
          continue;
        }
        this.replaceIndexConstituents(
          t.symbol,
          members.map((m) => ({
            index_symbol: t.symbol,
            member_symbol: m.symbol,
            weight: null,
            as_of_date: today,
          })),
        );
        out.push({
          symbol: t.symbol,
          status: 'replaced',
          members: members.length,
          unknown: members.map((m) => m.symbol).filter((sym) => !known.has(sym)),
          reason: null,
        });
      } catch (err) {
        out.push({
          ...base,
          status: 'failed',
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return out;
  }

  /**
   * Register an index by its NSE name (D3, D15, D16): validate against the latest NSE
   * file, derive the key, refuse a key collision, backfill from the NSE file, attach
   * constituents.
   */
  async addIndexByName(
    name: string,
    opts: { category?: string; from?: string; onProgress?: (e: SyncProgress) => void } = {},
  ): Promise<{
    symbol: string;
    nseName: string;
    status: 'created' | 'exists';
    backfill: SyncSummary;
    constituents: ConstituentRefresh | null;
  }> {
    const today = todayUtc();
    const from = opts.from ?? addDays(today, -365);
    if (from < INDEX_HISTORY_MIN_DATE) {
      throw new Error(
        `from ${from} is before ${INDEX_HISTORY_MIN_DATE}; older NSE files use the CNX index names.`,
      );
    }
    const latest = await fetchLatestIndexClose(today, this.indexCacheDir());
    if (latest === null) throw new Error('No NSE index file found in the last 10 weekdays.');
    const entry = latest.data.get(normalizeIndexName(name));
    if (!entry) {
      const names = [...latest.data.values()].map((r) => r.name);
      throw new IndexNotFoundError(name, suggestIndexNames(name, names), latest.date);
    }
    const cat = catalogueByName(entry.name);
    const symbol = cat?.symbol ?? deriveIndexKey(entry.name);
    const existing = this.getInstrument(symbol);
    if (existing !== null) {
      const mappedTo = existing.source_key ?? existing.name;
      if (
        (existing.price_source !== null && existing.price_source !== 'nse_index') ||
        normalizeIndexName(mappedTo) !== normalizeIndexName(entry.name)
      ) {
        throw new Error(
          `${symbol} is already registered for "${mappedTo}" (${existing.price_source ?? 'no source'}), not "${entry.name}". Refusing to overwrite it.`,
        );
      }
      const s = this.db.prepare(
        `UPDATE instruments SET price_source = 'nse_index', source_key = ?,
                index_category = COALESCE(?, index_category), is_active = 1
          WHERE symbol = ?`,
      );
      s.run([entry.name, opts.category ?? null, symbol]);
      s.finalize();
    } else {
      this.addInstrument({
        symbol,
        name: entry.name,
        exchange: 'NSE',
        instrument_type: 'index',
        index_category: opts.category ?? cat?.category ?? 'thematic',
        is_active: 1,
        as_of_date: today,
        price_source: 'nse_index',
        source_key: entry.name,
      });
    }
    const backfill = await this.backfillAll([symbol], from, opts.onProgress);
    const [constituents] = await this.refreshIndexConstituents([symbol], { force: true });
    return {
      symbol,
      nseName: entry.name,
      status: existing === null ? 'created' : 'exists',
      backfill,
      constituents: constituents ?? null,
    };
  }

  backfillStatus(): {
    totalEquity: number;
    synced: number;
    pending: number;
    failed: number;
    latestDate: string | null;
  } {
    const s1 = this.db.prepare(
      "SELECT COUNT(*) as n FROM instruments WHERE instrument_type = 'equity' AND is_active = 1",
    );
    const totalEquity = (s1.get() as { n: number }).n;
    s1.finalize();

    const s2 = this.db.prepare(
      `SELECT COUNT(DISTINCT s.symbol) as n
       FROM sync_meta s
       JOIN instruments i ON s.symbol = i.symbol
       WHERE i.instrument_type = 'equity' AND i.is_active = 1`,
    );
    const synced = (s2.get() as { n: number }).n;
    s2.finalize();

    const s3 = this.db.prepare('SELECT MAX(last_date) as d FROM sync_meta');
    const latestRow = s3.get() as { d: string | null };
    s3.finalize();

    // Symbols that errored: in instruments but not in sync_meta
    const s4 = this.db.prepare(
      `SELECT COUNT(*) as n FROM instruments i
       LEFT JOIN sync_meta s ON i.symbol = s.symbol
       WHERE i.instrument_type = 'equity' AND i.is_active = 1
         AND s.symbol IS NULL`,
    );
    const failed = (s4.get() as { n: number }).n;
    s4.finalize();

    return {
      totalEquity,
      synced,
      pending: totalEquity - synced,
      failed,
      latestDate: latestRow?.d ?? null,
    };
  }

  getIndexConstituents(indexSymbol: string): string[] {
    const s = this.db.prepare(
      'SELECT member_symbol FROM index_constituents WHERE index_symbol = ?',
    );
    const rows = s.all([indexSymbol]) as Array<{ member_symbol: string }>;
    s.finalize();
    return rows.map((r) => r.member_symbol);
  }

  // ---------------------------------------------------------------------------
  // Watchlist
  // ---------------------------------------------------------------------------

  watchlistAdd(symbol: string, listName = 'default', notes?: string): void {
    const s = this.db.prepare(
      'INSERT OR REPLACE INTO watchlist (symbol, list_name, notes, added_at) VALUES (?, ?, ?, ?)',
    );
    s.run([symbol, listName, notes ?? null, Date.now()]);
    s.finalize();
  }

  watchlistRemove(symbol: string, listName = 'default'): void {
    const s = this.db.prepare('DELETE FROM watchlist WHERE symbol = ? AND list_name = ?');
    s.run([symbol, listName]);
    s.finalize();
  }

  watchlistList(listName = 'default'): WatchlistEntry[] {
    const s = this.db.prepare(
      'SELECT symbol, notes, added_at FROM watchlist WHERE list_name = ? ORDER BY added_at ASC',
    );
    const rows = s.all([listName]) as Array<{
      symbol: string;
      notes: string | null;
      added_at: number;
    }>;
    s.finalize();
    return rows.map((r) => ({ symbol: r.symbol, notes: r.notes, addedAt: r.added_at }));
  }

  // ---------------------------------------------------------------------------
  // History
  // ---------------------------------------------------------------------------

  getHistory(symbol: string, days = 252): OhlcvRow[] {
    const s = this.db.prepare(
      `SELECT symbol, date, open, high, low, close, volume, adj_close
       FROM (
         SELECT symbol, date, open, high, low, close, volume, adj_close
         FROM ohlcv_daily
         WHERE symbol = ?
         ORDER BY date DESC
         LIMIT ?
       )
       ORDER BY date ASC`,
    );
    const rows = s.all([symbol, days]) as Array<{
      symbol: string;
      date: string;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      adj_close: number | null;
    }>;
    s.finalize();
    return rows.map((r) => ({
      symbol: r.symbol,
      date: r.date,
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
      volume: r.volume,
      adjClose: r.adj_close,
    }));
  }

  // ---------------------------------------------------------------------------
  // Screener
  // ---------------------------------------------------------------------------

  screen(opts: {
    listName?: string;
    minVolumeSurge?: number;
    nearHighPct?: number;
  }): ScreenerRow[] {
    const listName = opts.listName ?? 'default';
    const symbols = this.watchlistList(listName).map((e) => e.symbol);
    if (symbols.length === 0) return [];

    const results: ScreenerRow[] = [];

    for (const symbol of symbols) {
      const rows = this.getHistory(symbol, 252);
      if (rows.length === 0) continue;

      const last = rows[rows.length - 1];
      if (!last) continue;

      const high52w = Math.max(...rows.map((r) => r.high));
      const low52w = Math.min(...rows.map((r) => r.low));
      const pctFrom52wHigh = high52w > 0 ? ((high52w - last.close) / high52w) * 100 : 0;

      const recent20 = rows.slice(-20);
      const avgVolume20d =
        recent20.length > 0
          ? recent20.reduce((sum, r) => sum + r.volume, 0) / recent20.length
          : last.volume;
      const volumeSurge = avgVolume20d > 0 ? last.volume / avgVolume20d : 1;

      if (opts.minVolumeSurge !== undefined && volumeSurge < opts.minVolumeSurge) continue;
      if (opts.nearHighPct !== undefined && pctFrom52wHigh > opts.nearHighPct) continue;

      results.push({
        symbol,
        close: last.close,
        volume: last.volume,
        high52w,
        low52w,
        pctFrom52wHigh,
        avgVolume20d,
        volumeSurge,
      });
    }

    return results.sort((a, b) => b.volumeSurge - a.volumeSurge);
  }

  // ---------------------------------------------------------------------------
  // Raw insert — used by fetcher (Phase 2) and tests
  // ---------------------------------------------------------------------------

  insertOhlcv(rows: OhlcvRow[]): number {
    if (rows.length === 0) return 0;
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO ohlcv_daily (symbol, date, open, high, low, close, volume, adj_close, adj_factor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.tx(() => {
      for (const r of rows) {
        stmt.run([
          r.symbol,
          r.date,
          r.open,
          r.high,
          r.low,
          r.close,
          Math.round(r.volume),
          r.adjClose ?? null,
          r.adjClose !== null && r.close > 0 ? r.adjClose / r.close : null,
        ]);
      }
    });
    stmt.finalize();
    return rows.length;
  }

  // ---------------------------------------------------------------------------
  // Phase 1 seed methods
  // ---------------------------------------------------------------------------

  markInactive(symbols: string[]): number {
    if (symbols.length === 0) return 0;
    const placeholders = symbols.map(() => '?').join(', ');
    const stmt = this.db.prepare(
      `UPDATE instruments SET is_active = 0 WHERE symbol IN (${placeholders})`,
    );
    const result = stmt.run(symbols);
    stmt.finalize();
    return result.changes;
  }

  upsertInstruments(rows: InstrumentSeedRow[]): { upserted: number; removed: number } {
    // Upsert, not INSERT OR REPLACE: a seed row without a price source must not null the
    // one the DB already holds (plan nse-index-history A1).
    const stmt = this.db.prepare(
      `INSERT INTO instruments
         (symbol, name, exchange, sector, isin, added_at,
          industry, market_cap_band, instrument_type, index_category, is_active, as_of_date,
          price_source, source_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(symbol) DO UPDATE SET
         name            = excluded.name,
         exchange        = excluded.exchange,
         sector          = excluded.sector,
         isin            = excluded.isin,
         added_at        = excluded.added_at,
         industry        = excluded.industry,
         market_cap_band = excluded.market_cap_band,
         instrument_type = excluded.instrument_type,
         index_category  = excluded.index_category,
         is_active       = excluded.is_active,
         as_of_date      = excluded.as_of_date,
         price_source    = COALESCE(excluded.price_source, instruments.price_source),
         source_key      = COALESCE(excluded.source_key, instruments.source_key)`,
    );
    this.tx(() => {
      for (const r of rows) {
        stmt.run([
          r.symbol,
          r.name,
          r.exchange ?? 'NSE',
          r.sector ?? null,
          r.isin ?? null,
          Date.now(),
          r.industry ?? null,
          r.market_cap_band ?? null,
          r.instrument_type ?? 'equity',
          r.index_category ?? null,
          r.is_active ?? 1,
          r.as_of_date ?? null,
          r.price_source ?? null,
          r.source_key ?? null,
        ]);
      }
    });
    stmt.finalize();

    // Soft delete: a symbol missing from the batch is deactivated, not dropped.
    // A hard DELETE here destroyed every manually added instrument (they are never
    // in the shipped seed JSON) and orphaned its price history — there are no
    // foreign keys to cascade. `removed` now counts deactivations.
    const symbols = rows.map((r) => r.symbol);
    let removed = 0;
    if (symbols.length > 0) {
      const placeholders = symbols.map(() => '?').join(', ');
      const deactivateStmt = this.db.prepare(
        `UPDATE instruments SET is_active = 0
          WHERE symbol NOT IN (${placeholders}) AND is_active = 1`,
      );
      const result = deactivateStmt.run(symbols);
      removed = result.changes;
      deactivateStmt.finalize();
    }

    return { upserted: rows.length, removed };
  }

  upsertIndexConstituents(rows: IndexConstituentSeedRow[]): number {
    if (rows.length === 0) return 0;
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO index_constituents
         (index_symbol, member_symbol, weight, as_of_date)
       VALUES (?, ?, ?, ?)`,
    );
    this.tx(() => {
      for (const r of rows) {
        stmt.run([r.index_symbol, r.member_symbol, r.weight ?? null, r.as_of_date]);
      }
    });
    stmt.finalize();
    return rows.length;
  }

  upsertScans(scans: SavedScanRow[]): { upserted: number } {
    if (scans.length === 0) return { upserted: 0 };
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO saved_scans
         (scan_id, name, category, description, sql_template, tags, is_builtin)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    this.tx(() => {
      for (const s of scans) {
        stmt.run([
          s.scan_id,
          s.name,
          s.category,
          s.description ?? null,
          s.sql_template,
          s.tags != null ? JSON.stringify(s.tags) : null,
          s.is_builtin ?? 1,
        ]);
      }
    });
    stmt.finalize();
    return { upserted: scans.length };
  }

  listScans(): Array<{
    scan_id: string;
    name: string;
    category: string;
    description: string | null;
  }> {
    const s = this.db.prepare(
      'SELECT scan_id, name, category, description FROM saved_scans ORDER BY category, scan_id',
    );
    const rows = s.all() as Array<{
      scan_id: string;
      name: string;
      category: string;
      description: string | null;
    }>;
    s.finalize();
    return rows;
  }

  getScan(
    scanId: string,
  ): { scan_id: string; name: string; description: string | null; sql_template: string } | null {
    const s = this.db.prepare(
      'SELECT scan_id, name, description, sql_template FROM saved_scans WHERE scan_id = ?',
    );
    const row = s.get([scanId]) as {
      scan_id: string;
      name: string;
      description: string | null;
      sql_template: string;
    } | null;
    s.finalize();
    return row;
  }

  runScan(sqlTemplate: string): Record<string, unknown>[] {
    const trimmed = sqlTemplate.trimStart();
    if (/^select\s/i.test(trimmed)) {
      const s = this.db.prepare(sqlTemplate);
      const result = s.all() as Record<string, unknown>[];
      s.finalize();
      return result;
    }
    // WHERE fragment — wrap in a standard SELECT with latest-date filter
    const wrapped = `
    SELECT id.symbol, o.close, id.stage, id.sniper_score, id.composite_score,
           id.setup_type, id.rvol, id.rsi_14, id.base_pattern, id.base_quality_score
    FROM indicators_daily id
    JOIN ohlcv_daily o ON id.symbol = o.symbol AND id.date = o.date
    JOIN instruments i ON id.symbol = i.symbol
    WHERE id.date = (SELECT MAX(date) FROM indicators_daily)
      AND i.instrument_type = 'equity'
      AND i.is_active = 1
      AND (${sqlTemplate})
    ORDER BY id.sniper_score DESC
    LIMIT 50
  `;
    const s = this.db.prepare(wrapped);
    const result = s.all() as Record<string, unknown>[];
    s.finalize();
    return result;
  }

  /**
   * Run a caller-supplied read-only SELECT on the read-only handle.
   *
   * Bounded three ways, because each fails differently: the wrap enforces the row
   * limit in the engine, the iterate loop enforces it again in JS, and the byte
   * budget stops a small number of very wide rows from flooding the caller.
   *
   * There is no statement timeout — node-sqlite3-wasm 0.8.58 exposes no
   * interrupt() and no progress handler, and it is synchronous. These caps bound
   * the output, not the runtime.
   */
  query(sql: string, limit: number): QueryResultSet {
    const guard = guardSelect(sql);
    if (!guard.ok) throw new SqlGuardError(guard.reason);

    const rowLimit = Math.min(Math.max(Math.trunc(limit) || 0, 1), MAX_QUERY_ROWS);
    const inner = sql.trim().replace(/;\s*$/, '');
    const started = Date.now();

    const stmt = this.readOnlyDb().prepare(`SELECT * FROM (${inner}) LIMIT ?`);
    try {
      const rows: Record<string, unknown>[] = [];
      let chars = 0;
      let truncationReason: 'row_limit' | 'byte_budget' | null = null;

      for (const row of stmt.iterate([rowLimit])) {
        const size = JSON.stringify(row).length;
        if (chars + size > MAX_QUERY_RESULT_CHARS) {
          truncationReason = 'byte_budget';
          break;
        }
        rows.push(row as Record<string, unknown>);
        chars += size;
        if (rows.length >= rowLimit) {
          truncationReason = 'row_limit';
          break;
        }
      }

      const firstRow = rows[0];
      return {
        columns: firstRow ? Object.keys(firstRow) : [],
        rows,
        truncated: truncationReason !== null,
        truncationReason,
        elapsedMs: Date.now() - started,
      };
    } finally {
      stmt.finalize();
    }
  }

  getInstrument(symbol: string): InstrumentRow | null {
    const s = this.db.prepare('SELECT * FROM instruments WHERE symbol = ?');
    const row = s.get([symbol]) as InstrumentRow | null;
    s.finalize();
    return row;
  }

  /** OHLCV coverage for one symbol — "registered" and "has data" are different states. */
  getSymbolCoverage(symbol: string): {
    rows: number;
    firstDate: string | null;
    lastDate: string | null;
  } {
    const s = this.db.prepare(
      'SELECT COUNT(*) AS n, MIN(date) AS first_date, MAX(date) AS last_date FROM ohlcv_daily WHERE symbol = ?',
    );
    const row = s.get([symbol]) as {
      n: number;
      first_date: string | null;
      last_date: string | null;
    };
    s.finalize();
    return { rows: row.n, firstDate: row.first_date, lastDate: row.last_date };
  }

  /**
   * Register a single curated instrument. Idempotent: an existing symbol is
   * reported back untouched unless opts.update is set.
   */
  addInstrument(
    row: InstrumentSeedRow,
    opts: { update?: boolean } = {},
  ): { status: 'created' | 'updated' | 'exists'; existing: InstrumentRow | null } {
    const existing = this.getInstrument(row.symbol);
    if (existing !== null && opts.update !== true) {
      return { status: 'exists', existing };
    }

    const stmt = this.db.prepare(
      `INSERT INTO instruments
         (symbol, name, exchange, sector, isin, added_at,
          industry, market_cap_band, instrument_type, index_category, is_active, as_of_date,
          price_source, source_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(symbol) DO UPDATE SET
         name            = excluded.name,
         exchange        = excluded.exchange,
         sector          = excluded.sector,
         isin            = excluded.isin,
         industry        = excluded.industry,
         market_cap_band = excluded.market_cap_band,
         instrument_type = excluded.instrument_type,
         index_category  = excluded.index_category,
         is_active       = excluded.is_active,
         as_of_date      = excluded.as_of_date,
         price_source    = COALESCE(excluded.price_source, instruments.price_source),
         source_key      = COALESCE(excluded.source_key, instruments.source_key)`,
    );
    stmt.run([
      row.symbol,
      row.name,
      row.exchange ?? 'NSE',
      row.sector ?? null,
      row.isin ?? null,
      existing?.added_at ?? Date.now(),
      row.industry ?? null,
      row.market_cap_band ?? null,
      row.instrument_type ?? 'equity',
      row.index_category ?? null,
      row.is_active ?? 1,
      row.as_of_date ?? null,
      row.price_source ?? null,
      row.source_key ?? null,
    ]);
    stmt.finalize();

    return { status: existing === null ? 'created' : 'updated', existing };
  }

  listInstrumentSymbols(): string[] {
    const s = this.db.prepare('SELECT symbol FROM instruments');
    const rows = s.all() as Array<{ symbol: string }>;
    s.finalize();
    return rows.map((r) => r.symbol);
  }

  getActiveInstrumentsByType(
    type: 'equity' | 'index',
  ): Array<{ symbol: string; market_cap_band: string | null; sector: string | null }> {
    const s = this.db.prepare(
      'SELECT symbol, market_cap_band, sector FROM instruments WHERE instrument_type = ? AND is_active = 1',
    );
    const rows = s.all([type]) as Array<{
      symbol: string;
      market_cap_band: string | null;
      sector: string | null;
    }>;
    s.finalize();
    return rows;
  }

  getMarketBrief(date?: string): {
    as_of: string;
    regime: {
      nifty_close: number;
      vs_ema50: number;
      vs_ema200: number;
      ema50_slope: number | null;
      stage: number | null;
      sniper_score: number | null;
      sniper_verdict: string | null;
    } | null;
    cap_rotation: {
      large_rs_vs_broad: number | null;
      mid_rs_vs_broad: number | null;
      small_rs_vs_broad: number | null;
    };
    top_sectors: Array<{
      sector: string;
      index: string;
      return_1w: number | null;
      return_1m: number | null;
      rs_rank: number;
      pct_members_uptrend: number | null;
      pct_members_stage2: number | null;
      avg_member_rs: number | null;
      top_stock: string | null;
      rs_rank_change_1w: number;
      rotation_signal: string;
    }>;
    scan_density: Record<string, number>;
    top_setups: Array<{
      symbol: string;
      name: string | null;
      setup_type: string;
      setup_quality: number | null;
      stage: number | null;
      sniper_score: number | null;
      sniper_verdict: string | null;
      composite_score: number | null;
      tf_alignment_score: number | null;
      candle_pattern: string | null;
      rvol: number | null;
      dist_52wk_high_pct: number | null;
      rs_rank_in_segment: number | null;
    }>;
    watchlist_alerts: Array<{
      symbol: string;
      alert: string;
      close: number;
      rvol: number | null;
      setup_type: string | null;
      sniper_score: number | null;
    }>;
    breadth: MarketStateRow | null;
    /**
     * Derivatives positioning (plan derivatives-data-capture.md, Lane C). Present
     * only when derivatives_market_summary_daily has a row at or before as_of —
     * with no derivatives data the brief is byte-identical to before Phase 1.
     */
    derivatives?: {
      as_of: string;
      futures: Array<{
        underlying: string;
        positioning_state: string | null;
        positioning_state_basis: string | null;
        basis_pct: number | null;
        days_to_expiry: number | null;
        expiry_week: number | null;
        pcr_oi_near: number | null;
        atm_iv: number | null;
        highest_call_oi_strike: number | null;
        highest_put_oi_strike: number | null;
        note: string | null;
      }>;
      /** Positioning-divergence sentences (Phase 3 item 4), computed on read. */
      divergences: string[];
      fii_index_futures: {
        net_contracts: number | null;
        net_chg_5d: number | null;
        pctile_1y: number | null;
        positioning_bias: string | null;
        squeeze_risk: string | null;
      } | null;
    };
  } {
    // 1. Determine as_of date
    const s1 = this.db.prepare('SELECT MAX(date) as d FROM indicators_daily');
    const latestRow = s1.get() as { d: string | null };
    s1.finalize();
    const asOf = date ?? latestRow.d ?? new Date().toISOString().slice(0, 10);

    // 2. Regime — query ^NSEI
    let regime: ReturnType<typeof this.getMarketBrief>['regime'] = null;
    const s2 = this.db.prepare(
      `SELECT o.close, id.ema_50, id.ema_200, id.ema_50_slope, id.stage,
              id.sniper_score, id.sniper_verdict
       FROM indicators_daily id
       JOIN ohlcv_daily o ON id.symbol = o.symbol AND id.date = o.date
       WHERE id.symbol = '^NSEI' AND id.date = ?`,
    );
    const niftyRow = s2.get([asOf]) as {
      close: number;
      ema_50: number | null;
      ema_200: number | null;
      ema_50_slope: number | null;
      stage: number | null;
      sniper_score: number | null;
      sniper_verdict: string | null;
    } | null;
    s2.finalize();

    if (niftyRow) {
      regime = {
        nifty_close: niftyRow.close,
        vs_ema50: niftyRow.ema_50 !== null ? (niftyRow.close > niftyRow.ema_50 ? 1 : 0) : 0,
        vs_ema200: niftyRow.ema_200 !== null ? (niftyRow.close > niftyRow.ema_200 ? 1 : 0) : 0,
        ema50_slope: niftyRow.ema_50_slope,
        stage: niftyRow.stage,
        sniper_score: niftyRow.sniper_score,
        sniper_verdict: niftyRow.sniper_verdict,
      };
    }

    // 3. Cap rotation — try named cap indexes first, fall back to equity avg per band
    // Build a symbol→rs map from the named index rows
    const s3 = this.db.prepare(
      `SELECT id.symbol, id.rs_vs_broad
       FROM indicators_daily id
       WHERE id.symbol IN ('^CNX100', '^NSMIDCP100', '^CNXSC') AND id.date = ?`,
    );
    const capIndexSymbolRows = s3.all([asOf]) as Array<{
      symbol: string;
      rs_vs_broad: number | null;
    }>;
    s3.finalize();

    const capIndexMap = new Map<string, number | null>();
    for (const r of capIndexSymbolRows) {
      capIndexMap.set(r.symbol, r.rs_vs_broad);
    }

    let largeRs: number | null = capIndexMap.get('^CNX100') ?? null;
    let midRs: number | null = capIndexMap.get('^NSMIDCP100') ?? null;
    let smallRs: number | null = capIndexMap.get('^CNXSC') ?? null;

    if (largeRs === null || midRs === null || smallRs === null) {
      // Fall back to equity average per band
      const s4 = this.db.prepare(
        `SELECT i.market_cap_band, AVG(id.rs_vs_broad) as avg_rs
         FROM indicators_daily id
         JOIN instruments i ON id.symbol = i.symbol
         WHERE id.date = ? AND i.instrument_type = 'equity' AND i.market_cap_band IS NOT NULL
         GROUP BY i.market_cap_band`,
      );
      const bandRows = s4.all([asOf]) as Array<{ market_cap_band: string; avg_rs: number | null }>;
      s4.finalize();
      for (const r of bandRows) {
        const band = r.market_cap_band?.toLowerCase();
        if (band === 'large' && largeRs === null) largeRs = r.avg_rs;
        else if (band === 'mid' && midRs === null) midRs = r.avg_rs;
        else if (band === 'small' && smallRs === null) smallRs = r.avg_rs;
      }
    }

    const capRotation = {
      large_rs_vs_broad: largeRs,
      mid_rs_vs_broad: midRs,
      small_rs_vs_broad: smallRs,
    };

    // 4. Top sectors — use sector_state_daily if available, else compute dynamically
    const s5 = this.db.prepare(
      `SELECT sector, sector_index_symbol, rs_rank, rs_rank_delta_1w,
              sector_return_1w, sector_return_1m,
              pct_members_uptrend, pct_members_stage2,
              avg_member_rs, top_stock_symbol
       FROM sector_state_daily WHERE date = ? ORDER BY rs_rank DESC LIMIT 5`,
    );
    const sectorStateRows = s5.all([asOf]) as Array<{
      sector: string;
      sector_index_symbol: string | null;
      rs_rank: number | null;
      rs_rank_delta_1w: number | null;
      sector_return_1w: number | null;
      sector_return_1m: number | null;
      pct_members_uptrend: number | null;
      pct_members_stage2: number | null;
      avg_member_rs: number | null;
      top_stock_symbol: string | null;
    }>;
    s5.finalize();

    let topSectors: Array<{
      sector: string;
      index: string;
      return_1w: number | null;
      return_1m: number | null;
      rs_rank: number;
      pct_members_uptrend: number | null;
      pct_members_stage2: number | null;
      avg_member_rs: number | null;
      top_stock: string | null;
      rs_rank_change_1w: number;
      rotation_signal: string;
    }>;

    if (sectorStateRows.length > 0) {
      // Use pre-computed sector_state_daily
      topSectors = sectorStateRows.map((r) => {
        const rsRankDelta = r.rs_rank_delta_1w ?? 0;
        return {
          sector: r.sector,
          index: r.sector_index_symbol ?? '',
          return_1w: r.sector_return_1w,
          return_1m: r.sector_return_1m,
          rs_rank: r.rs_rank ?? 0,
          pct_members_uptrend: r.pct_members_uptrend,
          pct_members_stage2: r.pct_members_stage2,
          avg_member_rs: r.avg_member_rs,
          top_stock: r.top_stock_symbol,
          rs_rank_change_1w: rsRankDelta,
          rotation_signal:
            rsRankDelta > 5 ? 'improving' : rsRankDelta < -5 ? 'deteriorating' : 'stable',
        };
      });
    } else {
      // Dynamic fallback
      // Get date 5 trading days ago
      const s6 = this.db.prepare(
        'SELECT DISTINCT date FROM indicators_daily WHERE date < ? ORDER BY date DESC LIMIT 5',
      );
      const fiveDaysAgoRows = s6.all([asOf]) as Array<{ date: string }>;
      s6.finalize();
      const prevDate = fiveDaysAgoRows[fiveDaysAgoRows.length - 1]?.date ?? null;

      // Get sector indexes
      const s7 = this.db.prepare(
        `SELECT symbol, name FROM instruments
         WHERE instrument_type = 'index' AND index_category = 'sector' AND is_active = 1`,
      );
      const sectorIndexes = s7.all() as Array<{ symbol: string; name: string }>;
      s7.finalize();

      const sectorDataArr: Array<{
        sector: string;
        index: string;
        return_1w: number | null;
        return_1m: number | null;
        return_1m_for_rank: number | null;
        pct_members_uptrend: number | null;
      }> = [];

      for (const idx of sectorIndexes) {
        const s8 = this.db.prepare(
          `SELECT return_1w, return_1m FROM indicators_daily
           WHERE symbol = ? AND date = ?`,
        );
        const idxIndicators = s8.get([idx.symbol, asOf]) as {
          return_1w: number | null;
          return_1m: number | null;
        } | null;
        s8.finalize();

        // pct_members_uptrend: % of constituent members where close > ema_50
        const s9 = this.db.prepare(
          `SELECT COUNT(*) as total,
                  SUM(CASE WHEN o.close > id.ema_50 THEN 1 ELSE 0 END) as uptrend
           FROM index_constituents ic
           JOIN indicators_daily id ON ic.member_symbol = id.symbol AND id.date = ?
           JOIN ohlcv_daily o ON ic.member_symbol = o.symbol AND o.date = ?
           WHERE ic.index_symbol = ?`,
        );
        const memberRows = s9.get([asOf, asOf, idx.symbol]) as {
          total: number;
          uptrend: number;
        } | null;
        s9.finalize();

        const pctUptrend =
          memberRows && memberRows.total > 0 ? (memberRows.uptrend / memberRows.total) * 100 : null;

        sectorDataArr.push({
          sector: idx.name,
          index: idx.symbol,
          return_1w: idxIndicators?.return_1w ?? null,
          return_1m: idxIndicators?.return_1m ?? null,
          return_1m_for_rank: idxIndicators?.return_1m ?? null,
          pct_members_uptrend: pctUptrend,
        });
      }

      // Rank by return_1m (percentile 0-100)
      const validReturns = sectorDataArr
        .map((s) => s.return_1m_for_rank)
        .filter((v): v is number => v !== null);
      validReturns.sort((a, b) => a - b);

      function percentileRank(sortedVals: number[], target: number): number {
        if (sortedVals.length === 0) return 50;
        const below = sortedVals.filter((v) => v < target).length;
        return Math.round((below / sortedVals.length) * 100);
      }

      // Compute prev-date sector returns for rs_rank_change_1w
      const prevSectorReturns = new Map<string, number | null>();
      if (prevDate) {
        for (const idx of sectorIndexes) {
          const s10 = this.db.prepare(
            `SELECT return_1m FROM indicators_daily WHERE symbol = ? AND date = ?`,
          );
          const prevRow = s10.get([idx.symbol, prevDate]) as { return_1m: number | null } | null;
          s10.finalize();
          prevSectorReturns.set(idx.symbol, prevRow?.return_1m ?? null);
        }
      }

      // Build prev-date valid returns for ranking
      const prevValidReturns = Array.from(prevSectorReturns.values())
        .filter((v): v is number => v !== null)
        .sort((a, b) => a - b);

      topSectors = sectorDataArr
        .map((s) => {
          const rsRank =
            s.return_1m_for_rank !== null ? percentileRank(validReturns, s.return_1m_for_rank) : 0;
          const prevReturn = prevSectorReturns.get(s.index) ?? null;
          const prevRsRank =
            prevReturn !== null ? percentileRank(prevValidReturns, prevReturn) : rsRank;
          const rsRankChange = rsRank - prevRsRank;
          const rotationSignal =
            rsRankChange > 5 ? 'improving' : rsRankChange < -5 ? 'deteriorating' : 'stable';
          return {
            sector: s.sector,
            index: s.index,
            return_1w: s.return_1w,
            return_1m: s.return_1m,
            rs_rank: rsRank,
            pct_members_uptrend: s.pct_members_uptrend,
            pct_members_stage2: null,
            avg_member_rs: null,
            top_stock: null,
            rs_rank_change_1w: rsRankChange,
            rotation_signal: rotationSignal,
          };
        })
        .sort((a, b) => b.rs_rank - a.rs_rank)
        .slice(0, 5);
    }

    // 5. Scan density
    const KEY_SCAN_IDS = [
      'base_breakout',
      'breakout_confirmed',
      'pullback_to_ema50',
      'momentum_surge',
      'oversold_bounce_candidate',
    ];
    const scanDensity: Record<string, number> = {};
    for (const scanId of KEY_SCAN_IDS) {
      const s11 = this.db.prepare('SELECT sql_template FROM saved_scans WHERE scan_id = ?');
      const scanRow = s11.get([scanId]) as { sql_template: string } | null;
      s11.finalize();
      if (!scanRow) continue;
      try {
        const s12 = this.db.prepare(
          `SELECT COUNT(*) as cnt
           FROM indicators_daily id
           JOIN instruments i ON id.symbol = i.symbol
           WHERE id.date = ? AND i.instrument_type = 'equity' AND i.is_active = 1
           AND (${scanRow.sql_template})`,
        );
        const countRow = s12.get([asOf]) as { cnt: number };
        s12.finalize();
        scanDensity[scanId] = countRow.cnt;
      } catch {
        // Invalid sql_template — skip
      }
    }

    // 6. Top setups
    const s13 = this.db.prepare(
      `SELECT id.symbol, i.name, id.setup_type, id.setup_quality, id.stage,
              id.sniper_score, id.sniper_verdict, id.composite_score, id.tf_alignment_score,
              id.candle_pattern, id.rvol, id.dist_52wk_high_pct, id.rs_rank_in_segment
       FROM indicators_daily id
       JOIN instruments i ON id.symbol = i.symbol
       WHERE id.date = ? AND i.instrument_type = 'equity' AND i.is_active = 1
       AND id.setup_type IS NOT NULL AND id.composite_score IS NOT NULL
       ORDER BY id.composite_score DESC
       LIMIT 10`,
    );
    const setupRows = s13.all([asOf]) as Array<{
      symbol: string;
      name: string | null;
      setup_type: string;
      setup_quality: number | null;
      stage: number | null;
      sniper_score: number | null;
      sniper_verdict: string | null;
      composite_score: number | null;
      tf_alignment_score: number | null;
      candle_pattern: string | null;
      rvol: number | null;
      dist_52wk_high_pct: number | null;
      rs_rank_in_segment: number | null;
    }>;
    s13.finalize();

    const topSetups = setupRows.map((r) => ({
      symbol: r.symbol,
      name: r.name,
      setup_type: r.setup_type,
      setup_quality: r.setup_quality,
      stage: r.stage,
      sniper_score: r.sniper_score,
      sniper_verdict: r.sniper_verdict,
      composite_score: r.composite_score,
      tf_alignment_score: r.tf_alignment_score,
      candle_pattern: r.candle_pattern,
      rvol: r.rvol,
      dist_52wk_high_pct: r.dist_52wk_high_pct,
      rs_rank_in_segment: r.rs_rank_in_segment,
    }));

    // 7. Watchlist alerts
    const s14 = this.db.prepare(
      `SELECT id.symbol, o.close, id.rvol, id.setup_type, id.sniper_score,
              id.dist_52wk_high_pct
       FROM indicators_daily id
       JOIN ohlcv_daily o ON id.symbol = o.symbol AND id.date = o.date
       JOIN watchlist w ON id.symbol = w.symbol
       WHERE id.date = ? AND (id.dist_52wk_high_pct <= 0.5 OR id.rvol >= 2.0 OR id.setup_type = 'stage2_entry')`,
    );
    const alertRows = s14.all([asOf]) as Array<{
      symbol: string;
      close: number;
      rvol: number | null;
      setup_type: string | null;
      sniper_score: number | null;
      dist_52wk_high_pct: number | null;
    }>;
    s14.finalize();

    const watchlistAlerts = alertRows.map((r) => {
      let alert: string;
      if (r.dist_52wk_high_pct !== null && r.dist_52wk_high_pct <= 0.5) {
        alert = 'new 52wk high';
      } else if (r.rvol !== null && r.rvol >= 2.0) {
        alert = 'volume surge';
      } else {
        alert = 'stage 2 entry';
      }
      return {
        symbol: r.symbol,
        alert,
        close: r.close,
        rvol: r.rvol,
        setup_type: r.setup_type,
        sniper_score: r.sniper_score,
      };
    });

    // 8. Breadth — from market_state_daily (populated by computeMarketState)
    const s15 = this.db.prepare('SELECT * FROM market_state_daily WHERE date = ?');
    const breadthRow = s15.get([asOf]) as MarketStateRow | null;
    s15.finalize();
    const breadth = breadthRow ?? null;

    // 9. Derivatives (Lane C) — the latest summary date at or before asOf, same
    // staleness posture as the other sections. No rows → no section at all.
    let derivatives: ReturnType<typeof this.getMarketBrief>['derivatives'];
    const s16 = this.db.prepare(
      'SELECT MAX(trade_date) AS d FROM derivatives_market_summary_daily WHERE trade_date <= ?',
    );
    const derivDate = (s16.get([asOf]) as { d: string | null }).d;
    s16.finalize();
    if (derivDate !== null) {
      const s17 = this.db.prepare(
        `SELECT underlying, futures_positioning_state, positioning_state_basis,
                futures_basis_pct, days_to_expiry, expiry_week,
                pcr_oi_near, atm_iv, highest_call_oi_strike, highest_put_oi_strike
         FROM derivatives_market_summary_daily WHERE trade_date = ? ORDER BY underlying ASC`,
      );
      const summaryRows = s17.all([derivDate]) as Array<{
        underlying: string;
        futures_positioning_state: string | null;
        positioning_state_basis: string | null;
        futures_basis_pct: number | null;
        days_to_expiry: number | null;
        expiry_week: number | null;
        pcr_oi_near: number | null;
        atm_iv: number | null;
        highest_call_oi_strike: number | null;
        highest_put_oi_strike: number | null;
      }>;
      s17.finalize();

      const s18 = this.db.prepare(
        `SELECT trade_date, fii_index_fut_net, fii_index_fut_net_chg_5d,
                fii_net_exposure_pctile_1y, positioning_bias, squeeze_risk
         FROM derivatives_participant_summary_daily
         WHERE trade_date <= ? ORDER BY trade_date DESC LIMIT 1`,
      );
      const fiiRow = s18.get([derivDate]) as {
        trade_date: string;
        fii_index_fut_net: number | null;
        fii_index_fut_net_chg_5d: number | null;
        fii_net_exposure_pctile_1y: number | null;
        positioning_bias: string | null;
        squeeze_risk: string | null;
      } | null;
      s18.finalize();

      derivatives = {
        as_of: derivDate,
        futures: summaryRows.map((r) => ({
          underlying: r.underlying,
          positioning_state: r.futures_positioning_state,
          positioning_state_basis: r.positioning_state_basis,
          basis_pct: r.futures_basis_pct,
          days_to_expiry: r.days_to_expiry,
          expiry_week: r.expiry_week,
          pcr_oi_near: r.pcr_oi_near,
          atm_iv: r.atm_iv,
          highest_call_oi_strike: r.highest_call_oi_strike,
          highest_put_oi_strike: r.highest_put_oi_strike,
          note:
            r.expiry_week === 1
              ? 'expiry week — discount futures OI signals (rollover noise)'
              : null,
        })),
        divergences: this.positioningDivergences(derivDate),
        fii_index_futures: fiiRow
          ? {
              net_contracts: fiiRow.fii_index_fut_net,
              net_chg_5d: fiiRow.fii_index_fut_net_chg_5d,
              pctile_1y: fiiRow.fii_net_exposure_pctile_1y,
              positioning_bias: fiiRow.positioning_bias,
              squeeze_risk: fiiRow.squeeze_risk,
            }
          : null,
      };
    }

    return {
      as_of: asOf,
      regime,
      cap_rotation: capRotation,
      top_sectors: topSectors,
      scan_density: scanDensity,
      top_setups: topSetups,
      watchlist_alerts: watchlistAlerts,
      breadth: breadth as MarketStateRow | null,
      ...(derivatives !== undefined ? { derivatives } : {}),
    };
  }

  getDashboardData(date?: string, topN = 20): DashboardData {
    // 1. Resolve asOf
    const s1 = this.db.prepare('SELECT MAX(date) AS d FROM indicators_daily');
    const latestRow = s1.get() as { d: string | null };
    s1.finalize();
    const asOf = date ?? latestRow.d ?? new Date().toISOString().slice(0, 10);

    // 2. Indices — ^NSEI, ^NSEBANK, ^INDIAVIX, ^CNXIT
    const INDEX_NAME_MAP: Record<string, string> = {
      '^NSEI': 'Nifty 50',
      '^NSEBANK': 'Bank Nifty',
      '^INDIAVIX': 'India VIX',
      '^CNXIT': 'Nifty IT',
    };
    const indexSymbols = ['^NSEI', '^NSEBANK', '^INDIAVIX', '^CNXIT'];
    const indices: IndexSummary[] = [];
    for (const sym of indexSymbols) {
      const si = this.db.prepare(
        `SELECT o.close,
                id.stage,
                o2.close AS prev_close
         FROM ohlcv_daily o
         LEFT JOIN indicators_daily id
                ON id.symbol = o.symbol AND id.date = o.date
         LEFT JOIN ohlcv_daily o2
                ON o2.symbol = o.symbol
               AND o2.date = (
                     SELECT MAX(date) FROM ohlcv_daily
                      WHERE symbol = ? AND date < ?
                   )
         WHERE o.symbol = ? AND o.date = ?`,
      );
      const row = si.get([sym, asOf, sym, asOf]) as {
        close: number | null;
        stage: number | null;
        prev_close: number | null;
      } | null;
      si.finalize();

      let changePct: number | null = null;
      if (row?.close != null && row?.prev_close != null && row.prev_close !== 0) {
        changePct = Math.round(((row.close - row.prev_close) / row.prev_close) * 10000) / 100;
      }

      indices.push({
        symbol: sym,
        name: INDEX_NAME_MAP[sym] ?? sym,
        close: row?.close ?? null,
        change_pct: changePct,
        stage: row?.stage ?? null,
      });
    }

    // 3. Breadth snapshot
    const s3 = this.db.prepare('SELECT * FROM market_state_daily WHERE date = ?');
    const breadthRaw = s3.get([asOf]) as Record<string, unknown> | null;
    s3.finalize();
    let breadth: BreadthSnapshot | null = null;
    if (breadthRaw) {
      breadth = {
        date: breadthRaw.date as string,
        advances: breadthRaw.advances as number | null,
        declines: breadthRaw.declines as number | null,
        unchanged_count: breadthRaw.unchanged_count as number | null,
        ad_ratio: breadthRaw.ad_ratio as number | null,
        pct_above_50ma: breadthRaw.pct_above_50ma as number | null,
        pct_above_200ma: breadthRaw.pct_above_200ma as number | null,
        stage2_pct: breadthRaw.stage2_pct as number | null,
        ema_stack_bull_pct: breadthRaw.ema_stack_bull_pct as number | null,
        mood_score: breadthRaw.mood_score as number | null,
        new_highs: breadthRaw.new_highs as number | null,
        new_lows: breadthRaw.new_lows as number | null,
      };
    }

    // 4. A/D history (7 rows, chronological)
    const s4 = this.db.prepare(
      `SELECT date, advances, declines, ad_ratio
         FROM market_state_daily
        WHERE advances IS NOT NULL
        ORDER BY date DESC
        LIMIT 7`,
    );
    const adHistoryDesc = s4.all() as unknown as AdHistoryRow[];
    s4.finalize();
    const adHistory = adHistoryDesc.reverse();

    // 5. Sectors
    const s5 = this.db.prepare(
      `SELECT sector,
              sector_return_1w  AS return_1w,
              sector_return_1m  AS return_1m,
              sector_return_3m  AS return_3m,
              rs_rank,
              rs_rank_delta_1w,
              pct_members_stage2,
              top_stock_symbol
         FROM sector_state_daily
        WHERE date = ?
        ORDER BY rs_rank ASC`,
    );
    const sectors = s5.all([asOf]) as unknown as SectorRow[];
    s5.finalize();

    // 6. FII/DII flows (10 rows, chronological)
    const s6 = this.db.prepare(
      `SELECT date, fii_net, dii_net
         FROM fii_dii_daily
        ORDER BY date DESC
        LIMIT 10`,
    );
    const fiiDiiDesc = s6.all() as unknown as FiiDiiRow[];
    s6.finalize();
    const fiiDii = fiiDiiDesc.reverse();

    // 7. Top stocks
    const s7 = this.db.prepare(
      `SELECT id.symbol,
              i.name,
              i.sector,
              o.close,
              id.stage,
              id.composite_score,
              id.sniper_score,
              id.sniper_verdict,
              id.setup_type,
              id.rvol,
              id.rsi_14,
              id.return_1m,
              id.dist_52wk_high_pct,
              id.rs_rank_in_segment
         FROM indicators_daily id
         JOIN instruments i ON i.symbol = id.symbol
         LEFT JOIN ohlcv_daily o ON o.symbol = id.symbol AND o.date = id.date
        WHERE id.date = ?
          AND id.stage = 2
          AND i.instrument_type = 'equity'
          AND id.composite_score IS NOT NULL
        ORDER BY id.composite_score DESC
        LIMIT ?`,
    );
    const topStocks = s7.all([asOf, topN]) as unknown as TopStockRow[];
    s7.finalize();

    // 8. Stage distribution
    const s8 = this.db.prepare(
      `SELECT id.stage,
              COUNT(*) AS count
         FROM indicators_daily id
         JOIN instruments i ON i.symbol = id.symbol
        WHERE id.date = ?
          AND i.instrument_type = 'equity'
          AND id.stage IS NOT NULL
        GROUP BY id.stage
        ORDER BY id.stage ASC`,
    );
    const stageDist = s8.all([asOf]) as unknown as StageDist[];
    s8.finalize();

    // 9. Cap rotation — same logic as getMarketBrief
    const s9 = this.db.prepare(
      `SELECT id.symbol, id.rs_vs_broad
         FROM indicators_daily id
        WHERE id.symbol IN ('^CNX100', '^NSMIDCP100', '^CNXSC') AND id.date = ?`,
    );
    const capIndexRows = s9.all([asOf]) as Array<{ symbol: string; rs_vs_broad: number | null }>;
    s9.finalize();

    const capMap = new Map<string, number | null>();
    for (const r of capIndexRows) {
      capMap.set(r.symbol, r.rs_vs_broad);
    }

    let largeRs: number | null = capMap.get('^CNX100') ?? null;
    let midRs: number | null = capMap.get('^NSMIDCP100') ?? null;
    let smallRs: number | null = capMap.get('^CNXSC') ?? null;

    if (largeRs === null || midRs === null || smallRs === null) {
      const s10 = this.db.prepare(
        `SELECT i.market_cap_band, AVG(id.rs_vs_broad) as avg_rs
           FROM indicators_daily id
           JOIN instruments i ON id.symbol = i.symbol
          WHERE id.date = ? AND i.instrument_type = 'equity' AND i.market_cap_band IS NOT NULL
          GROUP BY i.market_cap_band`,
      );
      const bandRows = s10.all([asOf]) as Array<{ market_cap_band: string; avg_rs: number | null }>;
      s10.finalize();
      for (const r of bandRows) {
        const band = r.market_cap_band?.toLowerCase();
        if (band === 'large' && largeRs === null) largeRs = r.avg_rs;
        else if (band === 'mid' && midRs === null) midRs = r.avg_rs;
        else if (band === 'small' && smallRs === null) smallRs = r.avg_rs;
      }
    }

    const capRotation: CapRotation = {
      large_rs_vs_broad: largeRs,
      mid_rs_vs_broad: midRs,
      small_rs_vs_broad: smallRs,
    };

    return {
      as_of: asOf,
      indices,
      breadth,
      ad_history: adHistory,
      sectors,
      fii_dii: fiiDii,
      top_stocks: topStocks,
      stage_dist: stageDist,
      cap_rotation: capRotation,
    };
  }

  // ---------------------------------------------------------------------------
  // Indicators
  // ---------------------------------------------------------------------------

  private getDeliveryData(symbol: string): Map<string, number | null> {
    const s = this.db.prepare(
      'SELECT date, delivery_pct FROM ohlcv_daily WHERE symbol = ? ORDER BY date ASC',
    );
    const rows = s.all([symbol]) as Array<{ date: string; delivery_pct: number | null }>;
    s.finalize();
    const map = new Map<string, number | null>();
    for (const r of rows) {
      map.set(r.date, r.delivery_pct);
    }
    return map;
  }

  getLatestIndicatorsDate(): string {
    const s = this.db.prepare('SELECT MAX(date) as d FROM indicators_daily');
    const row = s.get() as { d: string | null };
    s.finalize();
    return row?.d ?? new Date().toISOString().slice(0, 10);
  }

  getIndicators(symbol: string, days = 63): IndicatorRow[] {
    const s = this.db.prepare(
      `SELECT * FROM (
        SELECT * FROM indicators_daily
        WHERE symbol = ?
        ORDER BY date DESC
        LIMIT ?
      )
      ORDER BY date ASC`,
    );
    const rows = s.all([symbol, days]) as unknown as IndicatorRow[];
    s.finalize();
    return rows;
  }

  private buildIndicatorRows(
    symbol: string,
    ohlcvRows: OhlcvRow[],
    from: string | undefined,
    to: string,
    indexReturns: Map<string, Map<string, number>>,
    instrument: { market_cap_band: string | null; sector: string | null } | null,
    deliveryMap: Map<string, number | null>,
    athPrice: number | null,
  ): IndicatorRow[] {
    if (ohlcvRows.length === 0) return [];

    const closes = ohlcvRows.map((r) => r.close);
    const highs = ohlcvRows.map((r) => r.high);
    const lows = ohlcvRows.map((r) => r.low);
    const opens = ohlcvRows.map((r) => r.open);
    const volumes = ohlcvRows.map((r) => r.volume);
    const dates = ohlcvRows.map((r) => r.date);
    const N = closes.length;

    // Helper: get value at date index i from an indicator array of length L
    function atIndex<T>(arr: T[], i: number): T | null {
      const offset = N - arr.length;
      const idx = i - offset;
      return idx >= 0 && idx < arr.length ? (arr[idx] ?? null) : null;
    }

    // Compute all indicators
    const ema20 = computeEma(closes, 20);
    const ema50 = computeEma(closes, 50);
    const ema100 = computeEma(closes, 100);
    const ema200 = computeEma(closes, 200);
    const sma50 = computeSma(closes, 50);
    const sma200 = computeSma(closes, 200);
    const maStack = computeMaStack(closes, ema20, ema50, ema200);
    const ema50Slope = computeEmaSlope(ema50, 10);
    const rsi14 = computeRsi(closes, 14);
    const macdArr = computeMacd(closes);
    const adxArr = computeAdx(highs, lows, closes, 14);
    const stochArr = computeStochastic(highs, lows, closes, 14, 3);
    const cci20 = computeCci(highs, lows, closes, 20);
    const williamsR = computeWilliamsR(highs, lows, closes, 14);
    const psarArr = computePsar(highs, lows, closes);
    const roc5 = computeRoc(closes, 5);
    const atr14 = computeAtr(highs, lows, closes, 14);
    const adrPct = computeAdr(highs, lows, closes, 14);
    const bbArr = computeBollingerBands(closes, 20, 2);
    const keltnerArr = computeKeltnerChannels(highs, lows, closes, 20, 2);
    const donchianArr = computeDonchian(highs, lows, 20);
    const vwapArr = computeVwap(highs, lows, closes, volumes);
    const obvArr = computeObv(closes, volumes);
    const obvSlopeArr = computeObvSlope(obvArr, 5);
    const cprArr = computeClosePositionRatio(highs, lows, closes);
    const candleArr = detectCandlePatterns(opens, highs, lows, closes);
    const volSma20 = computeSma(volumes, 20);
    const closeSma20 = computeSma(closes, 20);

    // Weekly/monthly aggregation
    const weeklyBars = aggregateToWeekly(ohlcvRows);
    const monthlyBars = aggregateToMonthly(ohlcvRows);
    const wCloses = weeklyBars.map((r) => r.close);
    const mCloses = monthlyBars.map((r) => r.close);
    const wN = wCloses.length;
    const mN = mCloses.length;
    const ema20w = computeEma(wCloses, 20);
    const ema50w = computeEma(wCloses, 50);
    const rsi14w = computeRsi(wCloses, 14);
    const macdW = computeMacd(wCloses);
    const ema10m = computeEma(mCloses, 10);

    // Build date→weekly bar index map (for each daily date, find the most recent weekly bar date <= it)
    const weeklyDates = weeklyBars.map((r) => r.date);
    function findWeeklyIdx(dailyDate: string): number {
      let lo = 0;
      let hi = weeklyDates.length - 1;
      let result = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const wd = weeklyDates[mid];
        if (wd !== undefined && wd <= dailyDate) {
          result = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return result;
    }

    // Build date→monthly bar index map
    const monthlyDates = monthlyBars.map((r) => r.date);
    function findMonthlyIdx(dailyDate: string): number {
      const monthPrefix = dailyDate.slice(0, 7);
      let lo = 0;
      let hi = monthlyDates.length - 1;
      let result = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const md = monthlyDates[mid];
        if (md !== undefined && md.slice(0, 7) <= monthPrefix) {
          result = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return result;
    }

    // Helper for weekly indicator at a weekly bar index
    function atWeeklyIndex<T>(arr: T[], wIdx: number): T | null {
      const offset = wN - arr.length;
      const idx = wIdx - offset;
      return idx >= 0 && idx < arr.length ? (arr[idx] ?? null) : null;
    }

    // Helper for monthly indicator at a monthly bar index
    function atMonthlyIndex<T>(arr: T[], mIdx: number): T | null {
      const offset = mN - arr.length;
      const idx = mIdx - offset;
      return idx >= 0 && idx < arr.length ? (arr[idx] ?? null) : null;
    }

    // Determine which year's start for YTD calculation
    const currentYear = to.slice(0, 4);
    const yearStartStr = `${currentYear}-01-01`;

    // Find segment index symbol based on market_cap_band
    const mcb = instrument?.market_cap_band?.toLowerCase() ?? null;
    let segmentIndexSymbol: string | null = null;
    if (mcb === 'large') segmentIndexSymbol = '^CNX100';
    else if (mcb === 'mid') segmentIndexSymbol = '^NSMIDCP100';
    else if (mcb === 'small') segmentIndexSymbol = '^CNXSC';

    const result: IndicatorRow[] = [];
    let prevPsarSignal: number | null = null;

    for (let i = 0; i < N; i++) {
      const date = dates[i];
      if (date === undefined) continue;
      if (from && date < from) {
        // Still need to track previous psar signal for the from-offset boundary
        const psarVal = atIndex(psarArr, i);
        prevPsarSignal = psarVal !== null ? psarVal.signal : prevPsarSignal;
        continue;
      }
      if (date > to) break;

      // Moving averages
      const ema20Val = atIndex(ema20, i);
      const ema50Val = atIndex(ema50, i);
      const ema100Val = atIndex(ema100, i);
      const ema200Val = atIndex(ema200, i);
      const sma50Val = atIndex(sma50, i);
      const sma200Val = atIndex(sma200, i);
      const maStackVal = atIndex(maStack, i);
      const ema50SlopeVal = atIndex(ema50Slope, i);

      // Momentum
      const rsi14Val = atIndex(rsi14, i);
      const macdItem = atIndex(macdArr, i);
      const adxItem = atIndex(adxArr, i);
      const stochItem = atIndex(stochArr, i);
      const cci20Val = atIndex(cci20, i);
      const williamsRVal = atIndex(williamsR, i);
      const psarItem = atIndex(psarArr, i);
      const psarSignal = psarItem !== null ? psarItem.signal : null;
      const psarSignalPrev = prevPsarSignal;
      prevPsarSignal = psarSignal;
      const roc5Val = atIndex(roc5, i);

      // ATR / ADR / BB / Keltner / Donchian
      const atr14Val = atIndex(atr14, i);
      const adrVal = atIndex(adrPct, i);
      const bbItem = atIndex(bbArr, i);
      const keltnerItem = atIndex(keltnerArr, i);
      const donchianItem = atIndex(donchianArr, i);

      // VWAP / OBV / CPR
      const vwapItem = vwapArr[i];
      const obvVal = atIndex(obvArr, i);
      const obvSlopeVal = atIndex(obvSlopeArr, i);
      const cprVal = atIndex(cprArr, i);

      // Candle pattern (N-length, offset=0)
      const candlePattern = candleArr[i] ?? null;

      // Volume metrics
      const volSma20Val = atIndex(volSma20, i);
      const closeSma20Val = atIndex(closeSma20, i);
      const rvolVal =
        volSma20Val !== null && volSma20Val > 0 ? (volumes[i] ?? 0) / volSma20Val : null;
      const avgDollarVol20 =
        volSma20Val !== null && closeSma20Val !== null ? volSma20Val * closeSma20Val : null;

      // Delivery
      const delPct = deliveryMap.get(date) ?? null;
      // delivery_ma_20: compute from delivery map for last 20 days
      const deliveryWindow: number[] = [];
      for (let di = Math.max(0, i - 19); di <= i; di++) {
        const dd = dates[di];
        if (dd !== undefined) {
          const dp = deliveryMap.get(dd);
          if (dp !== null && dp !== undefined) deliveryWindow.push(dp);
        }
      }
      const deliveryMa20 =
        deliveryWindow.length > 0
          ? deliveryWindow.reduce((a, b) => a + b, 0) / deliveryWindow.length
          : null;

      // Returns
      const c = closes[i] ?? 0;
      const return1d = i >= 1 ? ((c - (closes[i - 1] ?? 0)) / (closes[i - 1] ?? 1)) * 100 : null;
      const return1w = i >= 5 ? ((c - (closes[i - 5] ?? 0)) / (closes[i - 5] ?? 1)) * 100 : null;
      const return1m = i >= 21 ? ((c - (closes[i - 21] ?? 0)) / (closes[i - 21] ?? 1)) * 100 : null;
      const return3m = i >= 63 ? ((c - (closes[i - 63] ?? 0)) / (closes[i - 63] ?? 1)) * 100 : null;
      const return6m =
        i >= 126 ? ((c - (closes[i - 126] ?? 0)) / (closes[i - 126] ?? 1)) * 100 : null;
      const return1y =
        i >= 252 ? ((c - (closes[i - 252] ?? 0)) / (closes[i - 252] ?? 1)) * 100 : null;

      // YTD return: find last price before Jan 1 of current year
      let returnYtd: number | null = null;
      if (date >= yearStartStr) {
        let ytdIdx = -1;
        for (let j = i - 1; j >= 0; j--) {
          const jd = dates[j];
          if (jd !== undefined && jd < yearStartStr) {
            ytdIdx = j;
            break;
          }
        }
        if (ytdIdx >= 0) {
          const base = closes[ytdIdx] ?? 0;
          returnYtd = base > 0 ? ((c - base) / base) * 100 : null;
        }
      }

      // 52W metrics
      const start52 = Math.max(0, i - 251);
      const highsWindow = highs.slice(start52, i + 1);
      const lowsWindow = lows.slice(start52, i + 1);
      const high52w = Math.max(...highsWindow);
      const low52w = Math.min(...lowsWindow);
      const dist52wkHighPct = high52w > 0 ? ((high52w - c) / high52w) * 100 : null;
      const dist52wkLowPct = low52w > 0 ? ((c - low52w) / low52w) * 100 : null;
      const pricePercentile52w = high52w > low52w ? ((c - low52w) / (high52w - low52w)) * 100 : 0;

      // ATH distance
      const distAthPct =
        athPrice !== null && athPrice > 0 ? ((athPrice - c) / athPrice) * 100 : null;

      // Distance from EMAs
      const pctFromEma20 =
        ema20Val !== null && ema20Val > 0 ? ((c - ema20Val) / ema20Val) * 100 : null;
      const pctFromEma50 =
        ema50Val !== null && ema50Val > 0 ? ((c - ema50Val) / ema50Val) * 100 : null;
      const pctFromEma200 =
        ema200Val !== null && ema200Val > 0 ? ((c - ema200Val) / ema200Val) * 100 : null;

      // RS calculations
      const return3mForRs = return3m;
      const segReturn3m =
        segmentIndexSymbol !== null
          ? (indexReturns.get(segmentIndexSymbol)?.get(date) ?? null)
          : null;
      const broadReturn3m = indexReturns.get('^CRSLDX')?.get(date) ?? null;
      const rsVsSegment =
        return3mForRs !== null && segReturn3m !== null ? return3mForRs - segReturn3m : null;
      const rsVsBroad =
        return3mForRs !== null && broadReturn3m !== null ? return3mForRs - broadReturn3m : null;

      // Weekly indicators for this daily date
      const wIdx = findWeeklyIdx(date);
      const ema20wVal = wIdx >= 0 ? atWeeklyIndex(ema20w, wIdx) : null;
      const ema50wVal = wIdx >= 0 ? atWeeklyIndex(ema50w, wIdx) : null;
      const rsi14wVal = wIdx >= 0 ? atWeeklyIndex(rsi14w, wIdx) : null;
      const macdWItem = wIdx >= 0 ? atWeeklyIndex(macdW, wIdx) : null;
      const wClose = wIdx >= 0 ? (weeklyBars[wIdx]?.close ?? null) : null;
      const closeVsEma20w =
        wClose !== null && ema20wVal !== null ? (wClose > ema20wVal ? 1 : 0) : null;
      const closeVsEma50w =
        wClose !== null && ema50wVal !== null ? (wClose > ema50wVal ? 1 : 0) : null;

      // Monthly indicators
      const mIdx = findMonthlyIdx(date);
      const ema10mVal = mIdx >= 0 ? atMonthlyIndex(ema10m, mIdx) : null;
      const mClose = mIdx >= 0 ? (monthlyBars[mIdx]?.close ?? null) : null;
      const closeVsEma10m =
        mClose !== null && ema10mVal !== null ? (mClose > ema10mVal ? 1 : 0) : null;

      // SMA200 slope
      const sma200Offset = N - sma200.length;
      const sma200Idx = i - sma200Offset;
      let sma200SlopeVal = 0;
      if (sma200Idx >= 10 && sma200.length > 0) {
        const cur = sma200[sma200Idx] ?? 0;
        const prev10 = sma200[sma200Idx - 10] ?? 0;
        sma200SlopeVal = prev10 > 0 ? (cur - prev10) / prev10 : 0;
      }

      // BB width contracting
      const bbOffset = N - bbArr.length;
      const bbIdx = i - bbOffset;
      const bbIdxMinus5 = bbIdx - 5;
      const bbCur = bbArr[bbIdx]?.width ?? null;
      const bbPrev5 = bbIdxMinus5 >= 0 ? (bbArr[bbIdxMinus5]?.width ?? null) : null;
      const bbWidthContracting = bbCur !== null && bbPrev5 !== null && bbCur < bbPrev5;

      // Stage
      const stageVal = computeStage({
        close: c,
        sma200: sma200Val ?? c,
        sma200Slope: sma200SlopeVal,
        maStack: maStackVal ?? 0,
        pricePercentile52w: pricePercentile52w,
        rsi14: rsi14Val ?? 50,
        macdHist: macdItem?.histogram ?? 0,
        bbWidthContracting,
        return1m: return1m ?? 0,
        rvol: rvolVal ?? 1,
      });

      // TF alignment score
      const tfAlignmentScore = computeTfAlignmentScore({
        maStack: maStackVal ?? 0,
        rsi14: rsi14Val ?? 50,
        macdHist: macdItem?.histogram ?? 0,
        closeVsEma20w: closeVsEma20w ?? 0,
        closeVsEma50w: closeVsEma50w ?? 0,
        rsi14Weekly: rsi14wVal ?? 50,
        closeVsEma10m: closeVsEma10m ?? 0,
        return3m: return3mForRs ?? 0,
      });

      // Sniper score (rs_rank_in_segment filled in Pass 2)
      const sniperResult = computeSniperScore({
        maStack: maStackVal ?? 0,
        macdHist: macdItem?.histogram ?? 0,
        macdHistPrev: null,
        psarSignal: psarSignal ?? 0,
        stage: stageVal,
        rsRankInSegment: null,
        rvol: rvolVal ?? 1,
        closedAboveVwap: vwapItem?.closedAbove ?? 0,
        tfAlignmentScore: tfAlignmentScore,
      });

      // Composite score
      const compositeResult = computeCompositeScore(sniperResult.score);

      // Setup type
      const setupResult = computeSetupType({
        bbWidthBottom20pct: false,
        dist52wkHighPct: dist52wkHighPct ?? 100,
        tfAlignmentScore: tfAlignmentScore,
        stage: stageVal,
        rvol: rvolVal ?? 1,
        closedAboveVwap: vwapItem?.closedAbove ?? 0,
        pctFromEma20: pctFromEma20 ?? 0,
        rsi14: rsi14Val ?? 50,
        pctFromEma50: pctFromEma50 ?? 0,
        closeVsEma50w: closeVsEma50w ?? 0,
        pctFromEma200: pctFromEma200 ?? 0,
        closeVsEma20w: closeVsEma20w ?? 0,
        maStack: maStackVal ?? 0,
        return1m: return1m ?? 0,
        candlePattern: candlePattern,
        pctFromEma50Pos: pctFromEma50 ?? 0,
        rsi14Level: rsi14Val ?? 50,
      });

      // Prev MACD hist for sniper score (requires prev row's macd_hist)
      // We compute macdHistPrev inline using the previous bar index
      const prevMacdItem = i > 0 ? atIndex(macdArr, i - 1) : null;
      const macdHistPrev = prevMacdItem !== null ? prevMacdItem.histogram : null;

      result.push({
        symbol,
        date,
        ema_20: ema20Val,
        ema_50: ema50Val,
        ema_100: ema100Val,
        ema_200: ema200Val,
        sma_50: sma50Val,
        sma_200: sma200Val,
        ma_stack: maStackVal,
        ema_50_slope: ema50SlopeVal,
        rsi_14: rsi14Val,
        macd: macdItem?.macd ?? null,
        macd_signal: macdItem?.signal ?? null,
        macd_hist: macdItem?.histogram ?? null,
        macd_hist_prev: macdHistPrev,
        adx: adxItem?.adx ?? null,
        adx_di_plus: adxItem?.diPlus ?? null,
        adx_di_minus: adxItem?.diMinus ?? null,
        stoch_k: stochItem?.k ?? null,
        stoch_d: stochItem?.d ?? null,
        cci_20: cci20Val,
        williams_r: williamsRVal,
        psar: psarItem?.psar ?? null,
        psar_signal: psarSignal,
        psar_signal_prev: psarSignalPrev,
        roc_5: roc5Val,
        return_1d: return1d,
        return_1w: return1w,
        return_1m: return1m,
        return_3m: return3m,
        return_6m: return6m,
        return_1y: return1y,
        return_ytd: returnYtd,
        rs_vs_segment: rsVsSegment,
        rs_vs_broad: rsVsBroad,
        rs_rank_in_segment: null,
        rs_rank_in_sector: null,
        atr_14: atr14Val,
        adr_pct: adrVal,
        bb_upper: bbItem?.upper ?? null,
        bb_lower: bbItem?.lower ?? null,
        bb_middle: bbItem?.middle ?? null,
        bb_width: bbItem?.width ?? null,
        keltner_upper: keltnerItem?.upper ?? null,
        keltner_lower: keltnerItem?.lower ?? null,
        donchian_upper_20: donchianItem?.upper ?? null,
        donchian_lower_20: donchianItem?.lower ?? null,
        rvol: rvolVal,
        vol_sma_20: volSma20Val,
        avg_dollar_volume_20: avgDollarVol20,
        delivery_pct: delPct,
        delivery_ma_20: deliveryMa20 !== null && deliveryWindow.length > 0 ? deliveryMa20 : null,
        obv: obvVal,
        obv_slope_5d: obvSlopeVal,
        close_position_ratio: cprVal,
        vwap: vwapItem?.vwap ?? null,
        closed_above_vwap: vwapItem?.closedAbove ?? null,
        dist_52wk_high_pct: dist52wkHighPct,
        dist_52wk_low_pct: dist52wkLowPct,
        dist_ath_pct: distAthPct,
        pct_from_ema20: pctFromEma20,
        pct_from_ema50: pctFromEma50,
        pct_from_ema200: pctFromEma200,
        price_percentile_52w: pricePercentile52w,
        candle_pattern: candlePattern,
        ema_20_weekly: ema20wVal,
        ema_50_weekly: ema50wVal,
        close_vs_ema20w: closeVsEma20w,
        close_vs_ema50w: closeVsEma50w,
        rsi_14_weekly: rsi14wVal,
        macd_hist_weekly: macdWItem?.histogram ?? null,
        ema_10_monthly: ema10mVal,
        close_vs_ema10m: closeVsEma10m,
        tf_alignment_score: tfAlignmentScore,
        stage: stageVal,
        sniper_score: sniperResult.score,
        sniper_verdict: sniperResult.verdict,
        composite_score: compositeResult.score,
        composite_grade: compositeResult.grade,
        setup_type: setupResult.setupType,
        setup_quality: setupResult.setupQuality,
      });
    }

    return result;
  }

  async computeIndicators(opts: {
    symbol?: string;
    from?: string;
    to?: string;
    adjusted?: boolean;
  }): Promise<{ processed: number; dateCount: number }> {
    const toDate = opts.to || new Date().toISOString().slice(0, 10);

    // Incremental: if no explicit from date, start from last computed date or default 30 days back
    const defaultFrom = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const fromDate =
      opts.from ||
      (() => {
        const s = this.db.prepare('SELECT MAX(date) as d FROM indicators_daily');
        const row = s.get() as { d: string | null };
        s.finalize();
        return row?.d ?? defaultFrom;
      })();

    // Performance: relax durability during bulk compute
    this.db.exec('PRAGMA synchronous = NORMAL');
    this.db.exec('PRAGMA cache_size = -64000');

    // Step 1: Determine symbols
    let symbols: string[];
    if (opts.symbol) {
      symbols = [opts.symbol];
    } else {
      const s1 = this.db.prepare('SELECT symbol FROM instruments WHERE is_active = 1');
      const rows = s1.all() as Array<{ symbol: string }>;
      s1.finalize();
      symbols = rows.map((r) => r.symbol);
    }

    // Step 2: Pre-compute segment/broad index returns
    const indexSymbols = ['^CNX100', '^NSMIDCP100', '^CNXSC', '^CRSLDX'];
    const indexReturns = new Map<string, Map<string, number>>();
    for (const idxSym of indexSymbols) {
      const s2 = this.db.prepare(
        `SELECT symbol, date, open, high, low, close, volume, adj_close
         FROM ohlcv_daily WHERE symbol = ? ORDER BY date ASC`,
      );
      const idxRows = s2.all([idxSym]) as Array<{
        symbol: string;
        date: string;
        open: number;
        high: number;
        low: number;
        close: number;
        volume: number;
        adj_close: number | null;
      }>;
      s2.finalize();
      if (idxRows.length === 0) continue;
      const idxCloses = idxRows.map((r) =>
        opts.adjusted && r.adj_close !== null ? r.adj_close : r.close,
      );
      const idxDates = idxRows.map((r) => r.date);
      const idxN = idxCloses.length;
      const dateMap = new Map<string, number>();
      for (let i = 0; i < idxN; i++) {
        const d = idxDates[i];
        const c = idxCloses[i];
        if (d === undefined || c === undefined) continue;
        if (i >= 63) {
          const prev63 = idxCloses[i - 63] ?? 0;
          const ret3m = prev63 > 0 ? ((c - prev63) / prev63) * 100 : 0;
          dateMap.set(d, ret3m);
        }
      }
      indexReturns.set(idxSym, dateMap);
    }

    // Step 3: Build prepared statement for upsert
    const upsertSql = `
      INSERT OR REPLACE INTO indicators_daily
      (symbol, date, ema_20, ema_50, ema_100, ema_200, sma_50, sma_200, ma_stack, ema_50_slope,
       rsi_14, macd, macd_signal, macd_hist, macd_hist_prev, adx, adx_di_plus, adx_di_minus,
       stoch_k, stoch_d, cci_20, williams_r, psar, psar_signal, psar_signal_prev, roc_5,
       return_1d, return_1w, return_1m, return_3m, return_6m, return_1y, return_ytd,
       rs_vs_segment, rs_vs_broad, rs_rank_in_segment, rs_rank_in_sector,
       atr_14, adr_pct, bb_upper, bb_lower, bb_middle, bb_width, keltner_upper, keltner_lower,
       donchian_upper_20, donchian_lower_20, rvol, vol_sma_20, avg_dollar_volume_20,
       delivery_pct, delivery_ma_20, obv, obv_slope_5d, close_position_ratio,
       vwap, closed_above_vwap, dist_52wk_high_pct, dist_52wk_low_pct, dist_ath_pct,
       pct_from_ema20, pct_from_ema50, pct_from_ema200, price_percentile_52w, candle_pattern,
       ema_20_weekly, ema_50_weekly, close_vs_ema20w, close_vs_ema50w, rsi_14_weekly,
       macd_hist_weekly, ema_10_monthly, close_vs_ema10m, tf_alignment_score, stage,
       sniper_score, sniper_verdict, composite_score, composite_grade, setup_type, setup_quality,
       base_pattern, pivot_price, buy_range_top, base_start_date, base_length_weeks, base_depth_pct, base_quality_score, near_pivot)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `;
    const upsertStmt = this.db.prepare(upsertSql);

    // Step 4: Pass 1 — Per-symbol indicator computation
    let processed = 0;
    const datesProcessed = new Set<string>();

    for (const symbol of symbols) {
      // Load all OHLCV history for this symbol (sorted ASC)
      const s3 = this.db.prepare(
        `SELECT symbol, date, open, high, low, close, volume, adj_close
         FROM ohlcv_daily WHERE symbol = ? ORDER BY date ASC`,
      );
      const rawRows = s3.all([symbol]) as Array<{
        symbol: string;
        date: string;
        open: number;
        high: number;
        low: number;
        close: number;
        volume: number;
        adj_close: number | null;
      }>;
      s3.finalize();
      if (rawRows.length === 0) continue;
      const ohlcvRows: OhlcvRow[] = rawRows.map((r) => ({
        symbol: r.symbol,
        date: r.date,
        open: r.open,
        high: r.high,
        low: r.low,
        close: opts.adjusted && r.adj_close !== null ? r.adj_close : r.close,
        volume: r.volume,
        adjClose: r.adj_close,
      }));

      // Load ATH price
      const s4 = this.db.prepare('SELECT ath_price FROM ath_tracker WHERE symbol = ?');
      const athRow = s4.get([symbol]) as { ath_price: number } | null;
      s4.finalize();
      const athPrice = athRow?.ath_price ?? null;

      // Load delivery data
      const deliveryMap = this.getDeliveryData(symbol);

      // Load instrument metadata
      const s5 = this.db.prepare(
        'SELECT market_cap_band, sector FROM instruments WHERE symbol = ?',
      );
      const instrRow = s5.get([symbol]) as {
        market_cap_band: string | null;
        sector: string | null;
      } | null;
      s5.finalize();
      const instrument = instrRow ?? null;

      // Build indicator rows
      const rows = this.buildIndicatorRows(
        symbol,
        ohlcvRows,
        fromDate,
        toDate,
        indexReturns,
        instrument,
        deliveryMap,
        athPrice,
      );

      if (rows.length === 0) continue;

      // Pattern detection — latest row only
      const latestRow = rows[rows.length - 1];
      if (latestRow) {
        const volAvg20 = latestRow.vol_sma_20 ?? 0;
        const patternResult = detectChartPattern(ohlcvRows, volAvg20);
        latestRow.base_pattern = patternResult.pattern;
        latestRow.pivot_price = patternResult.pivot_price ?? null;
        latestRow.buy_range_top = patternResult.buy_range_top ?? null;
        latestRow.base_start_date = patternResult.base_start_date ?? null;
        latestRow.base_length_weeks = patternResult.base_length_weeks || null;
        latestRow.base_depth_pct = patternResult.depth_pct || null;
        latestRow.base_quality_score = patternResult.quality_score || null;
        const latestClose = ohlcvRows[ohlcvRows.length - 1]?.close ?? 0;
        if (latestRow.pivot_price && latestClose) {
          const dist = (latestRow.pivot_price - latestClose) / latestRow.pivot_price;
          latestRow.near_pivot = dist >= 0 && dist <= 0.05 ? 1 : 0;
        } else {
          latestRow.near_pivot = 0;
        }
      }

      // Batch upsert in a transaction
      this.tx(() => {
        for (const r of rows) {
          upsertStmt.run([
            r.symbol,
            r.date,
            r.ema_20,
            r.ema_50,
            r.ema_100,
            r.ema_200,
            r.sma_50,
            r.sma_200,
            r.ma_stack,
            r.ema_50_slope,
            r.rsi_14,
            r.macd,
            r.macd_signal,
            r.macd_hist,
            r.macd_hist_prev,
            r.adx,
            r.adx_di_plus,
            r.adx_di_minus,
            r.stoch_k,
            r.stoch_d,
            r.cci_20,
            r.williams_r,
            r.psar,
            r.psar_signal,
            r.psar_signal_prev,
            r.roc_5,
            r.return_1d,
            r.return_1w,
            r.return_1m,
            r.return_3m,
            r.return_6m,
            r.return_1y,
            r.return_ytd,
            r.rs_vs_segment,
            r.rs_vs_broad,
            r.rs_rank_in_segment,
            r.rs_rank_in_sector,
            r.atr_14,
            r.adr_pct,
            r.bb_upper,
            r.bb_lower,
            r.bb_middle,
            r.bb_width,
            r.keltner_upper,
            r.keltner_lower,
            r.donchian_upper_20,
            r.donchian_lower_20,
            r.rvol,
            r.vol_sma_20,
            r.avg_dollar_volume_20,
            r.delivery_pct,
            r.delivery_ma_20,
            r.obv,
            r.obv_slope_5d,
            r.close_position_ratio,
            r.vwap,
            r.closed_above_vwap,
            r.dist_52wk_high_pct,
            r.dist_52wk_low_pct,
            r.dist_ath_pct,
            r.pct_from_ema20,
            r.pct_from_ema50,
            r.pct_from_ema200,
            r.price_percentile_52w,
            r.candle_pattern,
            r.ema_20_weekly,
            r.ema_50_weekly,
            r.close_vs_ema20w,
            r.close_vs_ema50w,
            r.rsi_14_weekly,
            r.macd_hist_weekly,
            r.ema_10_monthly,
            r.close_vs_ema10m,
            r.tf_alignment_score,
            r.stage,
            r.sniper_score,
            r.sniper_verdict,
            r.composite_score,
            r.composite_grade,
            r.setup_type,
            r.setup_quality,
            r.base_pattern ?? null,
            r.pivot_price ?? null,
            r.buy_range_top ?? null,
            r.base_start_date ?? null,
            r.base_length_weeks ?? null,
            r.base_depth_pct ?? null,
            r.base_quality_score ?? null,
            r.near_pivot ?? null,
          ]);
          datesProcessed.add(r.date);
        }
      });
      processed++;
    }
    upsertStmt.finalize();

    // Step 5: Pass 2 — Cross-sectional (percentile ranks, re-compute sniper/composite/setup)
    // Skip for single-symbol runs (cross-sectional ranks need all symbols)
    // and limit to only the last few dates for incremental runs
    const allDates = Array.from(datesProcessed).sort();
    const pass2Dates = opts.symbol ? [] : allDates.slice(-5);
    for (const date of pass2Dates) {
      const s6 = this.db.prepare(
        `SELECT id.symbol, id.return_3m, id.sniper_score, id.tf_alignment_score,
                id.psar_signal, id.macd_hist, id.macd_hist_prev, id.ma_stack,
                id.stage, id.rvol, id.closed_above_vwap, id.rsi_14,
                i.market_cap_band, i.sector
         FROM indicators_daily id
         JOIN instruments i ON id.symbol = i.symbol
         WHERE id.date = ? AND i.instrument_type = 'equity' AND i.is_active = 1`,
      );
      const crossRows = s6.all([date]) as Array<{
        symbol: string;
        return_3m: number | null;
        sniper_score: number | null;
        tf_alignment_score: number | null;
        psar_signal: number | null;
        macd_hist: number | null;
        macd_hist_prev: number | null;
        ma_stack: number | null;
        stage: number | null;
        rvol: number | null;
        closed_above_vwap: number | null;
        rsi_14: number | null;
        market_cap_band: string | null;
        sector: string | null;
      }>;
      s6.finalize();

      if (crossRows.length === 0) continue;

      // Compute percentile ranks by market_cap_band and sector
      function percentileRank(values: number[], target: number): number {
        if (values.length === 0) return 50;
        const below = values.filter((v) => v < target).length;
        return Math.round((below / values.length) * 100);
      }

      // Group return_3m by market_cap_band and sector
      const bandGroups = new Map<string, number[]>();
      const sectorGroups = new Map<string, number[]>();
      for (const r of crossRows) {
        if (r.return_3m !== null) {
          const band = r.market_cap_band ?? 'unknown';
          if (!bandGroups.has(band)) bandGroups.set(band, []);
          bandGroups.get(band)?.push(r.return_3m);

          const sec = r.sector ?? 'unknown';
          if (!sectorGroups.has(sec)) sectorGroups.set(sec, []);
          sectorGroups.get(sec)?.push(r.return_3m);
        }
      }

      // Update each row with percentile ranks + re-computed sniper/composite/setup
      const updateStmt = this.db.prepare(
        `UPDATE indicators_daily
         SET rs_rank_in_segment=?, rs_rank_in_sector=?,
             sniper_score=?, sniper_verdict=?,
             composite_score=?, composite_grade=?,
             setup_type=?, setup_quality=?
         WHERE symbol=? AND date=?`,
      );
      this.tx(() => {
        for (const r of crossRows) {
          const band = r.market_cap_band ?? 'unknown';
          const sec = r.sector ?? 'unknown';
          const bandVals = bandGroups.get(band) ?? [];
          const sectorVals = sectorGroups.get(sec) ?? [];
          const rsRankInSegment =
            r.return_3m !== null ? percentileRank(bandVals, r.return_3m) : null;
          const rsRankInSector =
            r.return_3m !== null ? percentileRank(sectorVals, r.return_3m) : null;

          // Re-compute sniper score with now-known rs_rank_in_segment
          // We need more context from indicators_daily for this symbol/date
          const idStmt = this.db.prepare(
            `SELECT ma_stack, macd_hist, macd_hist_prev, psar_signal, stage,
                      rvol, closed_above_vwap, tf_alignment_score
               FROM indicators_daily WHERE symbol=? AND date=?`,
          );
          const idRow = idStmt.get([r.symbol, date]) as {
            ma_stack: number | null;
            macd_hist: number | null;
            macd_hist_prev: number | null;
            psar_signal: number | null;
            stage: number | null;
            rvol: number | null;
            closed_above_vwap: number | null;
            tf_alignment_score: number | null;
          } | null;
          idStmt.finalize();

          if (!idRow) continue;

          const sniperResult = computeSniperScore({
            maStack: idRow.ma_stack ?? 0,
            macdHist: idRow.macd_hist ?? 0,
            macdHistPrev: idRow.macd_hist_prev ?? null,
            psarSignal: idRow.psar_signal ?? 0,
            stage: idRow.stage ?? 1,
            rsRankInSegment: rsRankInSegment,
            rvol: idRow.rvol ?? 1,
            closedAboveVwap: idRow.closed_above_vwap ?? 0,
            tfAlignmentScore: idRow.tf_alignment_score ?? 0,
          });
          const compositeResult = computeCompositeScore(sniperResult.score);

          // Setup type — need additional columns
          const setupStmt = this.db.prepare(
            `SELECT dist_52wk_high_pct, tf_alignment_score, rvol, closed_above_vwap,
                      pct_from_ema20, rsi_14, pct_from_ema50, close_vs_ema50w,
                      pct_from_ema200, close_vs_ema20w, ma_stack, return_1m,
                      candle_pattern, stage
               FROM indicators_daily WHERE symbol=? AND date=?`,
          );
          const setupRow = setupStmt.get([r.symbol, date]) as {
            dist_52wk_high_pct: number | null;
            tf_alignment_score: number | null;
            rvol: number | null;
            closed_above_vwap: number | null;
            pct_from_ema20: number | null;
            rsi_14: number | null;
            pct_from_ema50: number | null;
            close_vs_ema50w: number | null;
            pct_from_ema200: number | null;
            close_vs_ema20w: number | null;
            ma_stack: number | null;
            return_1m: number | null;
            candle_pattern: string | null;
            stage: number | null;
          } | null;
          setupStmt.finalize();

          const setupResult = setupRow
            ? computeSetupType({
                bbWidthBottom20pct: false,
                dist52wkHighPct: setupRow.dist_52wk_high_pct ?? 100,
                tfAlignmentScore: setupRow.tf_alignment_score ?? 0,
                stage: setupRow.stage ?? 1,
                rvol: setupRow.rvol ?? 1,
                closedAboveVwap: setupRow.closed_above_vwap ?? 0,
                pctFromEma20: setupRow.pct_from_ema20 ?? 0,
                rsi14: setupRow.rsi_14 ?? 50,
                pctFromEma50: setupRow.pct_from_ema50 ?? 0,
                closeVsEma50w: setupRow.close_vs_ema50w ?? 0,
                pctFromEma200: setupRow.pct_from_ema200 ?? 0,
                closeVsEma20w: setupRow.close_vs_ema20w ?? 0,
                maStack: setupRow.ma_stack ?? 0,
                return1m: setupRow.return_1m ?? 0,
                candlePattern: setupRow.candle_pattern ?? null,
                pctFromEma50Pos: setupRow.pct_from_ema50 ?? 0,
                rsi14Level: setupRow.rsi_14 ?? 50,
              })
            : { setupType: null as string | null, setupQuality: 0 };

          updateStmt.run([
            rsRankInSegment,
            rsRankInSector,
            sniperResult.score,
            sniperResult.verdict,
            compositeResult.score,
            compositeResult.grade,
            setupResult.setupType,
            setupResult.setupQuality,
            r.symbol,
            date,
          ]);
        }
      });
      updateStmt.finalize();
    }

    // Step 6: Pass 3 — ATH update
    for (const symbol of symbols) {
      const s7 = this.db.prepare(
        'SELECT MAX(high) as max_high, date FROM ohlcv_daily WHERE symbol = ? AND date <= ?',
      );
      const highRow = s7.get([symbol, toDate]) as {
        max_high: number | null;
        date: string | null;
      } | null;
      s7.finalize();
      if (!highRow?.max_high || !highRow?.date) continue;

      // Find the date of that max high
      const s8 = this.db.prepare(
        'SELECT date FROM ohlcv_daily WHERE symbol = ? AND high = ? ORDER BY date DESC LIMIT 1',
      );
      const maxHighDateRow = s8.get([symbol, highRow.max_high]) as { date: string } | null;
      s8.finalize();
      const athDate = maxHighDateRow?.date ?? highRow.date;

      const s9 = this.db.prepare('SELECT ath_price FROM ath_tracker WHERE symbol = ?');
      const existing = s9.get([symbol]) as { ath_price: number } | null;
      s9.finalize();

      if (!existing || highRow.max_high > existing.ath_price) {
        const s10 = this.db.prepare(
          'INSERT OR REPLACE INTO ath_tracker (symbol, ath_price, ath_date) VALUES (?, ?, ?)',
        );
        s10.run([symbol, highRow.max_high, athDate]);
        s10.finalize();
      }
    }

    // Restore default pragmas
    this.db.exec('PRAGMA synchronous = FULL');
    this.db.exec('PRAGMA cache_size = -2000');

    return { processed, dateCount: datesProcessed.size };
  }

  computeMarketState(opts: { from?: string; to?: string } = {}): { processed: number } {
    // Get list of dates to process from indicators_daily
    const conditions: string[] = [];
    if (opts.from) conditions.push(`date >= '${opts.from}'`);
    if (opts.to) conditions.push(`date <= '${opts.to}'`);
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const s1 = this.db.prepare(
      `SELECT DISTINCT date FROM indicators_daily ${whereClause} ORDER BY date ASC`,
    );
    const dates = (s1.all() as Array<{ date: string }>).map((r) => r.date);
    s1.finalize();

    let processed = 0;

    for (const date of dates) {
      // Get all active equities with their indicator + ohlcv data for this date
      const s2 = this.db.prepare(`
        SELECT id.symbol, o.open, o.close, o.volume,
               id.return_1d, id.ema_50, id.ema_200, id.stage, id.rsi_14, id.macd_hist,
               id.adx, id.rvol, id.closed_above_vwap, id.ma_stack, id.bb_width,
               id.dist_52wk_high_pct, id.dist_52wk_low_pct
        FROM indicators_daily id
        JOIN instruments i ON id.symbol = i.symbol
        JOIN ohlcv_daily o ON id.symbol = o.symbol AND o.date = id.date
        WHERE id.date = ? AND i.instrument_type = 'equity' AND i.is_active = 1
      `);
      const rows = s2.all([date]) as Array<{
        symbol: string;
        open: number;
        close: number;
        volume: number;
        return_1d: number | null;
        ema_50: number | null;
        ema_200: number | null;
        stage: number | null;
        rsi_14: number | null;
        macd_hist: number | null;
        adx: number | null;
        rvol: number | null;
        closed_above_vwap: number | null;
        ma_stack: number | null;
        bb_width: number | null;
        dist_52wk_high_pct: number | null;
        dist_52wk_low_pct: number | null;
      }>;
      s2.finalize();

      const total = rows.length;
      if (total === 0) continue;

      // Classic breadth
      const advances = rows.filter((r) => (r.return_1d ?? 0) > 0).length;
      const declines = rows.filter((r) => (r.return_1d ?? 0) < 0).length;
      const unchangedCount = total - advances - declines;
      const adRatio = declines > 0 ? advances / declines : advances;

      // MA breadth
      const abv50 = rows.filter((r) => r.ema_50 !== null && r.close > r.ema_50).length;
      const abv200 = rows.filter((r) => r.ema_200 !== null && r.close > r.ema_200).length;
      const pctAbove50ma = (abv50 / total) * 100;
      const pctAbove200ma = (abv200 / total) * 100;

      // New highs/lows
      const newHighs = rows.filter(
        (r) => r.dist_52wk_high_pct !== null && r.dist_52wk_high_pct <= 0,
      ).length;
      const newLows = rows.filter(
        (r) => r.dist_52wk_low_pct !== null && r.dist_52wk_low_pct <= 0,
      ).length;

      // Volume by direction
      const upVolume = rows.filter((r) => r.close >= r.open).reduce((s, r) => s + r.volume, 0);
      const downVolume = rows.filter((r) => r.close < r.open).reduce((s, r) => s + r.volume, 0);

      // % up/down >2%
      const pctUp2 = (rows.filter((r) => (r.return_1d ?? 0) > 2).length / total) * 100;
      const pctDown2 = (rows.filter((r) => (r.return_1d ?? 0) < -2).length / total) * 100;

      // VWAP breadth
      const pctAboveVwap = (rows.filter((r) => r.closed_above_vwap === 1).length / total) * 100;

      // Sniper Intelligence breadth
      const emaStackBullPct = (rows.filter((r) => (r.ma_stack ?? 0) >= 3).length / total) * 100;
      const macdBreadthPct = (rows.filter((r) => (r.macd_hist ?? 0) > 0).length / total) * 100;
      const adxTrendingPct = (rows.filter((r) => (r.adx ?? 0) > 25).length / total) * 100;

      // RSI stats
      const rsiValues = rows.map((r) => r.rsi_14).filter((v): v is number => v !== null);
      const avgRsi =
        rsiValues.length > 0 ? rsiValues.reduce((s, v) => s + v, 0) / rsiValues.length : null;
      const pctOversold =
        rsiValues.length > 0 ? (rsiValues.filter((v) => v < 35).length / total) * 100 : null;
      const pctOverbought =
        rsiValues.length > 0 ? (rsiValues.filter((v) => v > 70).length / total) * 100 : null;

      // Smart money proxies
      const smartMoneyAcc = rows.filter((r) => (r.rvol ?? 0) > 1.5 && r.close > r.open).length;
      const smartMoneyDist = rows.filter((r) => (r.rvol ?? 0) > 1.5 && r.close < r.open).length;

      // Volume surges
      const volSurgesCount = rows.filter((r) => (r.rvol ?? 0) >= 2.0).length;

      // Stage breadth
      const stage2Pct = (rows.filter((r) => r.stage === 2).length / total) * 100;
      const stage4Pct = (rows.filter((r) => r.stage === 4).length / total) * 100;

      // BB squeeze: bb_width in bottom 10th percentile of non-null values
      const bbWidths = rows
        .map((r) => r.bb_width)
        .filter((v): v is number => v !== null)
        .sort((a, b) => a - b);
      const bbSqueezeThreshold =
        bbWidths.length > 0 ? bbWidths[Math.floor(bbWidths.length * 0.1)] : null;
      const bbSqueezeCount =
        bbSqueezeThreshold !== null
          ? rows.filter((r) => r.bb_width !== null && r.bb_width <= bbSqueezeThreshold).length
          : 0;

      // India VIX
      const s3 = this.db.prepare('SELECT close FROM ohlcv_daily WHERE symbol = ? AND date = ?');
      const vixRow = s3.get(['^INDIAVIX', date]) as { close: number } | null;
      s3.finalize();
      const indiaVix = vixRow?.close ?? null;

      // Nifty reference from indicators_daily
      const s4 = this.db.prepare(`
        SELECT o.close, id.ema_50, id.ema_200, id.ema_50_slope, id.stage, id.sniper_score
        FROM indicators_daily id
        JOIN ohlcv_daily o ON id.symbol = o.symbol AND o.date = id.date
        WHERE id.symbol = '^NSEI' AND id.date = ?
      `);
      const niftyRow = s4.get([date]) as {
        close: number;
        ema_50: number | null;
        ema_200: number | null;
        ema_50_slope: number | null;
        stage: number | null;
        sniper_score: number | null;
      } | null;
      s4.finalize();

      const niftyClose = niftyRow?.close ?? null;
      const niftyVsEma50 =
        niftyRow && niftyRow.ema_50 !== null ? (niftyRow.close > niftyRow.ema_50 ? 1 : 0) : null;
      const niftyVsEma200 =
        niftyRow && niftyRow.ema_200 !== null ? (niftyRow.close > niftyRow.ema_200 ? 1 : 0) : null;

      // Mood score: ema50_breadth (20%) + ad_ratio_norm (15%) + pct_above_vwap (15%) +
      //   macd_breadth (15%) + ema200_breadth (10%) + hi_lo_norm (10%) +
      //   stage2_pct (10%) + avg_rsi_norm (5%)
      const adRatioNorm = Math.max(0, Math.min(100, ((adRatio - 0.2) / 4.8) * 100));
      const hiLoNorm =
        newHighs + newLows > 0 ? (((newHighs - newLows) / (newHighs + newLows) + 1) / 2) * 100 : 50;
      const avgRsiNorm =
        avgRsi !== null ? Math.max(0, Math.min(100, ((avgRsi - 30) / 40) * 100)) : 50;

      const moodScore = Math.round(
        pctAbove50ma * 0.2 +
          adRatioNorm * 0.15 +
          pctAboveVwap * 0.15 +
          macdBreadthPct * 0.15 +
          pctAbove200ma * 0.1 +
          hiLoNorm * 0.1 +
          stage2Pct * 0.1 +
          avgRsiNorm * 0.05,
      );

      // Upsert into market_state_daily
      const s5 = this.db.prepare(`
        INSERT OR REPLACE INTO market_state_daily (
          date, nifty_close, nifty_vs_ema50, nifty_vs_ema200, nifty_ema50_slope,
          nifty_stage, nifty_sniper_score,
          advances, declines, unchanged_count, ad_ratio,
          pct_above_50ma, pct_above_200ma, new_highs, new_lows,
          up_volume, down_volume, pct_up_2, pct_down_2,
          pct_above_vwap,
          ema_stack_bull_pct, ema200_breadth_pct, ema50_breadth_pct,
          macd_breadth_pct, adx_trending_pct, avg_rsi, pct_oversold, pct_overbought,
          smart_money_acc_count, smart_money_dist_count,
          bull_divergence_count, bear_divergence_count,
          bb_squeeze_count, gap_ups_count, gap_downs_count,
          vol_surges_count, stage2_pct, stage4_pct, mood_score, india_vix
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?,
          ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?,
          ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?, ?
        )
      `);
      s5.run([
        date,
        niftyClose,
        niftyVsEma50,
        niftyVsEma200,
        niftyRow?.ema_50_slope ?? null,
        niftyRow?.stage ?? null,
        niftyRow?.sniper_score ?? null,
        advances,
        declines,
        unchangedCount,
        adRatio,
        pctAbove50ma,
        pctAbove200ma,
        newHighs,
        newLows,
        upVolume,
        downVolume,
        pctUp2,
        pctDown2,
        pctAboveVwap,
        emaStackBullPct,
        pctAbove200ma,
        pctAbove50ma,
        macdBreadthPct,
        adxTrendingPct,
        avgRsi,
        pctOversold,
        pctOverbought,
        smartMoneyAcc,
        smartMoneyDist,
        0,
        0, // bull/bear divergence - not yet implemented
        bbSqueezeCount,
        0,
        0, // gap_ups, gap_downs - not yet implemented
        volSurgesCount,
        stage2Pct,
        stage4Pct,
        moodScore,
        indiaVix,
      ]);
      s5.finalize();

      processed++;
    }

    return { processed };
  }

  computeSectorState(opts: { from?: string; to?: string } = {}): { processed: number } {
    const conditions: string[] = [];
    if (opts.from) conditions.push(`date >= '${opts.from}'`);
    if (opts.to) conditions.push(`date <= '${opts.to}'`);
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const s1 = this.db.prepare(
      `SELECT DISTINCT date FROM indicators_daily ${whereClause} ORDER BY date ASC`,
    );
    const dates = (s1.all() as Array<{ date: string }>).map((r) => r.date);
    s1.finalize();

    const s2 = this.db.prepare(
      `SELECT symbol, name FROM instruments
       WHERE instrument_type = 'index' AND index_category = 'sector' AND is_active = 1`,
    );
    const sectorIndexes = s2.all() as Array<{ symbol: string; name: string }>;
    s2.finalize();

    if (sectorIndexes.length === 0) return { processed: 0 };

    const upsertStmt = this.db.prepare(`
      INSERT OR REPLACE INTO sector_state_daily (
        date, sector, sector_index_symbol,
        sector_return_1d, sector_return_1w, sector_return_1m,
        sector_return_3m, sector_return_6m, sector_return_ytd,
        rs_rank, rs_rank_prev_week, rs_rank_delta_1w,
        pct_members_uptrend, pct_members_stage2,
        advances, declines, avg_member_rs, avg_member_composite,
        top_stock_symbol, top_stock_return_1d, breadth_pct
      ) VALUES (
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?
      )
    `);

    let processed = 0;

    for (const date of dates) {
      type SectorEntry = {
        sector: string;
        index: string;
        return_1d: number | null;
        return_1w: number | null;
        return_1m: number | null;
        return_3m: number | null;
        return_6m: number | null;
        return_ytd: number | null;
        pct_members_uptrend: number | null;
        pct_members_stage2: number | null;
        advances: number;
        declines: number;
        avg_member_rs: number | null;
        avg_member_composite: number | null;
        top_stock_symbol: string | null;
        top_stock_return_1d: number | null;
        breadth_pct: number | null;
      };

      const entries: SectorEntry[] = [];

      for (const idx of sectorIndexes) {
        const s3 = this.db.prepare(
          `SELECT return_1d, return_1w, return_1m, return_3m, return_6m, return_ytd
           FROM indicators_daily WHERE symbol = ? AND date = ?`,
        );
        const idxInd = s3.get([idx.symbol, date]) as {
          return_1d: number | null;
          return_1w: number | null;
          return_1m: number | null;
          return_3m: number | null;
          return_6m: number | null;
          return_ytd: number | null;
        } | null;
        s3.finalize();

        const s4 = this.db.prepare(
          `SELECT id.symbol, id.stage, id.return_1d, id.rs_vs_broad, id.composite_score,
                  o.close, id.ema_50
           FROM index_constituents ic
           JOIN indicators_daily id ON ic.member_symbol = id.symbol AND id.date = ?
           JOIN ohlcv_daily o ON ic.member_symbol = o.symbol AND o.date = ?
           WHERE ic.index_symbol = ?`,
        );
        const memberRows = s4.all([date, date, idx.symbol]) as Array<{
          symbol: string;
          stage: number | null;
          return_1d: number | null;
          rs_vs_broad: number | null;
          composite_score: number | null;
          close: number;
          ema_50: number | null;
        }>;
        s4.finalize();

        const totalMembers = memberRows.length;
        const advances = memberRows.filter((r) => (r.return_1d ?? 0) > 0).length;
        const declines = memberRows.filter((r) => (r.return_1d ?? 0) < 0).length;

        const pctMembersUptrend =
          totalMembers > 0
            ? (memberRows.filter((r) => r.ema_50 !== null && r.close > r.ema_50).length /
                totalMembers) *
              100
            : null;

        const pctMembersStage2 =
          totalMembers > 0
            ? (memberRows.filter((r) => r.stage === 2).length / totalMembers) * 100
            : null;

        const rsValues = memberRows
          .map((r) => r.rs_vs_broad)
          .filter((v): v is number => v !== null);
        const avgMemberRs =
          rsValues.length > 0 ? rsValues.reduce((s, v) => s + v, 0) / rsValues.length : null;

        const compositeValues = memberRows
          .map((r) => r.composite_score)
          .filter((v): v is number => v !== null);
        const avgMemberComposite =
          compositeValues.length > 0
            ? compositeValues.reduce((s, v) => s + v, 0) / compositeValues.length
            : null;

        const topStock = memberRows
          .filter((r) => r.composite_score !== null)
          .sort((a, b) => (b.composite_score ?? 0) - (a.composite_score ?? 0))[0];

        const breadthPct =
          advances + declines > 0 ? (advances / (advances + declines)) * 100 : null;

        entries.push({
          sector: idx.name,
          index: idx.symbol,
          return_1d: idxInd?.return_1d ?? null,
          return_1w: idxInd?.return_1w ?? null,
          return_1m: idxInd?.return_1m ?? null,
          return_3m: idxInd?.return_3m ?? null,
          return_6m: idxInd?.return_6m ?? null,
          return_ytd: idxInd?.return_ytd ?? null,
          pct_members_uptrend: pctMembersUptrend,
          pct_members_stage2: pctMembersStage2,
          advances,
          declines,
          avg_member_rs: avgMemberRs,
          avg_member_composite: avgMemberComposite,
          top_stock_symbol: topStock?.symbol ?? null,
          top_stock_return_1d: topStock?.return_1d ?? null,
          breadth_pct: breadthPct,
        });
      }

      // Cross-sectional rs_rank from return_1m percentile
      const validReturns = entries
        .map((e) => e.return_1m)
        .filter((v): v is number => v !== null)
        .sort((a, b) => a - b);

      function pctRank(sorted: number[], target: number): number {
        if (sorted.length === 0) return 50;
        return Math.round((sorted.filter((v) => v < target).length / sorted.length) * 100);
      }

      for (const e of entries) {
        const rsRank = e.return_1m !== null ? pctRank(validReturns, e.return_1m) : null;

        // rs_rank_prev_week: look up the last known row from before this date (up to 5 days back)
        const s5 = this.db.prepare(
          `SELECT rs_rank FROM sector_state_daily WHERE sector = ? AND date < ? ORDER BY date DESC LIMIT 5`,
        );
        const prevRows = s5.all([e.sector, date]) as Array<{ rs_rank: number | null }>;
        s5.finalize();
        const rsRankPrevWeek =
          prevRows.length > 0 ? (prevRows[prevRows.length - 1]?.rs_rank ?? null) : null;
        const rsRankDelta =
          rsRank !== null && rsRankPrevWeek !== null ? rsRank - rsRankPrevWeek : null;

        upsertStmt.run([
          date,
          e.sector,
          e.index,
          e.return_1d,
          e.return_1w,
          e.return_1m,
          e.return_3m,
          e.return_6m,
          e.return_ytd,
          rsRank,
          rsRankPrevWeek,
          rsRankDelta,
          e.pct_members_uptrend,
          e.pct_members_stage2,
          e.advances,
          e.declines,
          e.avg_member_rs,
          e.avg_member_composite,
          e.top_stock_symbol,
          e.top_stock_return_1d,
          e.breadth_pct,
        ]);
      }

      processed++;
    }

    upsertStmt.finalize();
    return { processed };
  }

  checkWatchdog(opts: {
    symbol: string;
    condition: string;
    cooldownDays?: number;
    date?: string;
  }): WatchdogResult {
    const cooldown = opts.cooldownDays ?? 3;
    // Normalize condition string as a compact hash key
    const conditionHash = opts.condition.replace(/\s+/g, ' ').trim().slice(0, 200);

    // Get the latest date for this symbol
    let dateRow: { d: string | null };
    if (opts.date) {
      dateRow = { d: opts.date };
    } else {
      const s1 = this.db.prepare('SELECT MAX(date) as d FROM indicators_daily WHERE symbol = ?');
      dateRow = s1.get([opts.symbol]) as { d: string | null };
      s1.finalize();
    }
    const evalDate = dateRow.d;
    if (!evalDate) {
      return { matched: false, suppressed: false, current_values: null, last_alerted_date: null };
    }

    // Get current indicator values
    const s2 = this.db.prepare(
      `SELECT symbol, date, rvol, dist_52wk_high_pct, setup_type, sniper_score,
              stage, composite_score, rsi_14
       FROM indicators_daily WHERE symbol = ? AND date = ?`,
    );
    const currentRow = s2.get([opts.symbol, evalDate]) as {
      symbol: string;
      date: string;
      rvol: number | null;
      dist_52wk_high_pct: number | null;
      setup_type: string | null;
      sniper_score: number | null;
      stage: number | null;
      composite_score: number | null;
      rsi_14: number | null;
    } | null;
    s2.finalize();

    if (!currentRow) {
      return { matched: false, suppressed: false, current_values: null, last_alerted_date: null };
    }

    // Evaluate condition
    let matched = false;
    try {
      const s3 = this.db.prepare(
        `SELECT 1 as hit FROM indicators_daily id
         WHERE id.symbol = ? AND id.date = ? AND (${opts.condition})`,
      );
      const testRow = s3.get([opts.symbol, evalDate]) as { hit: number } | null;
      s3.finalize();
      matched = testRow !== null;
    } catch {
      // Invalid condition — treat as no match
      matched = false;
    }

    // Check cooldown
    const s4 = this.db.prepare(
      'SELECT last_alerted, alert_count FROM watchlist_alerts WHERE symbol = ? AND condition_hash = ?',
    );
    const alertRow = s4.get([opts.symbol, conditionHash]) as {
      last_alerted: string;
      alert_count: number;
    } | null;
    s4.finalize();

    const lastAlertedDate = alertRow?.last_alerted ?? null;

    if (matched) {
      // Check if within cooldown window
      if (lastAlertedDate) {
        const lastMs = new Date(lastAlertedDate).getTime();
        const evalMs = new Date(evalDate).getTime();
        const daysDiff = (evalMs - lastMs) / (1000 * 60 * 60 * 24);
        if (daysDiff < cooldown) {
          return {
            matched: true,
            suppressed: true,
            current_values: currentRow,
            last_alerted_date: lastAlertedDate,
          };
        }
      }

      // Fire alert — upsert cooldown record
      const newCount = (alertRow?.alert_count ?? 0) + 1;
      const s5 = this.db.prepare(
        `INSERT OR REPLACE INTO watchlist_alerts (symbol, condition_hash, last_alerted, alert_count)
         VALUES (?, ?, ?, ?)`,
      );
      s5.run([opts.symbol, conditionHash, evalDate, newCount]);
      s5.finalize();

      return {
        matched: true,
        suppressed: false,
        current_values: currentRow,
        last_alerted_date: lastAlertedDate,
      };
    }

    return {
      matched: false,
      suppressed: false,
      current_values: currentRow,
      last_alerted_date: lastAlertedDate,
    };
  }

  runBacktest(opts: {
    screen?: string;
    scanId?: string;
    from: string;
    to: string;
    holdDays?: number;
    stopAtrMult?: number;
    benchmark?: string;
  }): BacktestResult {
    const holdDays = opts.holdDays ?? 10;
    const stopAtrMult = opts.stopAtrMult ?? 2.0;
    const benchmark = opts.benchmark ?? '^CRSLDX';

    // Resolve condition: scan takes precedence if both provided
    let condition = opts.screen ?? '';
    if (opts.scanId) {
      const s1 = this.db.prepare('SELECT sql_template FROM saved_scans WHERE scan_id = ?');
      const scanRow = s1.get([opts.scanId]) as { sql_template: string } | null;
      s1.finalize();
      if (scanRow) condition = scanRow.sql_template;
    }
    if (!condition) {
      return {
        trades: [],
        summary: {
          total_trades: 0,
          win_rate: 0,
          avg_gain_wins: 0,
          avg_loss: 0,
          expectancy: 0,
          max_drawdown: 0,
          sharpe_approx: 0,
          benchmark_return: 0,
          screen_alpha: 0,
          avg_hold: 0,
        },
        by_regime: {},
      };
    }

    // Get all signal dates in range
    const s2 = this.db.prepare(
      `SELECT DISTINCT date FROM indicators_daily
       WHERE date >= ? AND date <= ? ORDER BY date ASC`,
    );
    const signalDates = (s2.all([opts.from, opts.to]) as Array<{ date: string }>).map(
      (r) => r.date,
    );
    s2.finalize();

    const trades: BacktestTrade[] = [];

    for (const signalDate of signalDates) {
      // Find stocks matching condition on this date
      let signalRows: Array<{
        symbol: string;
        atr_14: number | null;
        setup_type: string | null;
        sniper_score: number | null;
      }>;
      try {
        const s3 = this.db.prepare(
          `SELECT id.symbol, id.atr_14, id.setup_type, id.sniper_score
           FROM indicators_daily id
           JOIN instruments i ON id.symbol = i.symbol
           WHERE id.date = ? AND i.instrument_type = 'equity' AND i.is_active = 1
           AND (${condition})`,
        );
        signalRows = s3.all([signalDate]) as Array<{
          symbol: string;
          atr_14: number | null;
          setup_type: string | null;
          sniper_score: number | null;
        }>;
        s3.finalize();
      } catch {
        continue; // Invalid condition
      }

      // Get Nifty stage at signal date
      const s4 = this.db.prepare(
        `SELECT stage FROM indicators_daily WHERE symbol = '^NSEI' AND date = ?`,
      );
      const niftyRow = s4.get([signalDate]) as { stage: number | null } | null;
      s4.finalize();
      const regimeStage = niftyRow?.stage ?? null;

      for (const sig of signalRows) {
        // Entry: next trading day's open
        const s5 = this.db.prepare(
          `SELECT date, open FROM ohlcv_daily
           WHERE symbol = ? AND date > ? ORDER BY date ASC LIMIT 1`,
        );
        const nextDay = s5.get([sig.symbol, signalDate]) as { date: string; open: number } | null;
        s5.finalize();
        if (!nextDay || nextDay.open <= 0) continue;

        const entryDate = nextDay.date;
        const entryPrice = nextDay.open;

        // ATR-based stop
        const atr = sig.atr_14 ?? entryPrice * 0.03;
        const stopPrice = entryPrice - stopAtrMult * atr;

        // Walk forward up to holdDays trading days from entry (inclusive)
        const s6 = this.db.prepare(
          `SELECT date, open, high, low, close FROM ohlcv_daily
           WHERE symbol = ? AND date >= ? ORDER BY date ASC LIMIT ?`,
        );
        const forwardRows = s6.all([sig.symbol, entryDate, holdDays + 1]) as Array<{
          date: string;
          open: number;
          high: number;
          low: number;
          close: number;
        }>;
        s6.finalize();

        if (forwardRows.length === 0) continue;

        let exitDate = '';
        let exitPrice = 0;
        let exitReason: 'stop' | 'time' = 'time';
        let holdingDays = 0;

        for (let i = 0; i < Math.min(holdDays, forwardRows.length); i++) {
          const row = forwardRows[i];
          if (!row) break;
          holdingDays = i + 1;

          if (row.low <= stopPrice) {
            // Stop triggered — exit at stop (or open if gap below stop)
            exitPrice = Math.max(Math.min(stopPrice, row.open), 0.01);
            exitDate = row.date;
            exitReason = 'stop';
            break;
          }

          if (i === Math.min(holdDays, forwardRows.length) - 1) {
            // Hold days reached
            exitPrice = row.close;
            exitDate = row.date;
            exitReason = 'time';
          }
        }

        if (!exitDate || exitPrice <= 0) continue;

        const pnlPct = ((exitPrice - entryPrice) / entryPrice) * 100;

        trades.push({
          symbol: sig.symbol,
          signal_date: signalDate,
          entry_date: entryDate,
          entry_price: entryPrice,
          exit_date: exitDate,
          exit_price: exitPrice,
          exit_reason: exitReason,
          pnl_pct: pnlPct,
          holding_days: holdingDays,
          setup_type: sig.setup_type,
          sniper_score: sig.sniper_score,
          regime_stage: regimeStage,
        });
      }
    }

    // Build summary
    const totalTrades = trades.length;
    if (totalTrades === 0) {
      return {
        trades: [],
        summary: {
          total_trades: 0,
          win_rate: 0,
          avg_gain_wins: 0,
          avg_loss: 0,
          expectancy: 0,
          max_drawdown: 0,
          sharpe_approx: 0,
          benchmark_return: 0,
          screen_alpha: 0,
          avg_hold: 0,
        },
        by_regime: {},
      };
    }

    const wins = trades.filter((t) => t.pnl_pct > 0);
    const losses = trades.filter((t) => t.pnl_pct <= 0);
    const winRate = wins.length / totalTrades;
    const avgGainWins = wins.length > 0 ? wins.reduce((s, t) => s + t.pnl_pct, 0) / wins.length : 0;
    const avgLoss =
      losses.length > 0 ? losses.reduce((s, t) => s + t.pnl_pct, 0) / losses.length : 0;
    const expectancy = winRate * avgGainWins + (1 - winRate) * avgLoss;
    const avgHold = trades.reduce((s, t) => s + t.holding_days, 0) / totalTrades;

    // Max drawdown from equity curve
    const equity = [100];
    let peak = 100;
    let maxDrawdown = 0;
    for (const t of trades) {
      const newEq = (equity[equity.length - 1] ?? 100) * (1 + t.pnl_pct / 100);
      equity.push(newEq);
      if (newEq > peak) peak = newEq;
      const dd = ((newEq - peak) / peak) * 100;
      if (dd < maxDrawdown) maxDrawdown = dd;
    }

    // Sharpe (simplified, trade-level)
    const meanPnl = trades.reduce((s, t) => s + t.pnl_pct, 0) / totalTrades;
    const stdPnl =
      totalTrades > 1
        ? Math.sqrt(trades.reduce((s, t) => s + (t.pnl_pct - meanPnl) ** 2, 0) / (totalTrades - 1))
        : 0;
    const sharpeApprox =
      stdPnl > 0 ? (meanPnl / stdPnl) * Math.sqrt(252 / Math.max(avgHold, 1)) : 0;

    // Benchmark return
    const s7 = this.db.prepare(
      `SELECT date, close FROM ohlcv_daily WHERE symbol = ? ORDER BY date ASC`,
    );
    const benchmarkRows = s7.all([benchmark]) as Array<{ date: string; close: number }>;
    s7.finalize();

    const benchFromRow = benchmarkRows.find((r) => r.date >= opts.from);
    const benchToRow = [...benchmarkRows].reverse().find((r) => r.date <= opts.to);
    const benchmarkReturn =
      benchFromRow && benchToRow && benchFromRow.close > 0
        ? ((benchToRow.close - benchFromRow.close) / benchFromRow.close) * 100
        : 0;

    // Screen total compounded return vs benchmark
    const finalEquity = equity[equity.length - 1] ?? 100;
    const screenTotalReturn = finalEquity - 100;
    const screenAlpha = screenTotalReturn - benchmarkReturn;

    // By-regime breakdown
    const byRegime: Record<string, { trades: number; win_rate: number; expectancy: number }> = {};
    const regimeGroups = new Map<string, BacktestTrade[]>();
    for (const t of trades) {
      const key = t.regime_stage !== null ? `stage_${t.regime_stage}` : 'unknown';
      if (!regimeGroups.has(key)) regimeGroups.set(key, []);
      regimeGroups.get(key)?.push(t);
    }
    for (const [key, group] of regimeGroups) {
      const gWins = group.filter((t) => t.pnl_pct > 0);
      const gLosses = group.filter((t) => t.pnl_pct <= 0);
      const gWinRate = gWins.length / group.length;
      const gAvgGain =
        gWins.length > 0 ? gWins.reduce((s, t) => s + t.pnl_pct, 0) / gWins.length : 0;
      const gAvgLoss =
        gLosses.length > 0 ? gLosses.reduce((s, t) => s + t.pnl_pct, 0) / gLosses.length : 0;
      byRegime[key] = {
        trades: group.length,
        win_rate: gWinRate,
        expectancy: gWinRate * gAvgGain + (1 - gWinRate) * gAvgLoss,
      };
    }

    return {
      trades,
      summary: {
        total_trades: totalTrades,
        win_rate: winRate,
        avg_gain_wins: avgGainWins,
        avg_loss: avgLoss,
        expectancy,
        max_drawdown: maxDrawdown,
        sharpe_approx: sharpeApprox,
        benchmark_return: benchmarkReturn,
        screen_alpha: screenAlpha,
        avg_hold: avgHold,
      },
      by_regime: byRegime,
    };
  }

  detectSplits(gapThreshold = 0.4): Array<{
    symbol: string;
    date: string;
    open: number;
    prevClose: number;
    gapPct: number;
  }> {
    const s = this.db.prepare(
      `SELECT symbol, date, open,
              LAG(close) OVER (PARTITION BY symbol ORDER BY date) AS prev_close
       FROM ohlcv_daily
       ORDER BY symbol, date`,
    );
    const rows = s.all() as Array<{
      symbol: string;
      date: string;
      open: number;
      prev_close: number | null;
    }>;
    s.finalize();

    const result: Array<{
      symbol: string;
      date: string;
      open: number;
      prevClose: number;
      gapPct: number;
    }> = [];
    for (const r of rows) {
      if (r.prev_close === null || r.prev_close === 0) continue;
      const gapPct = Math.abs(r.open / r.prev_close - 1);
      if (gapPct > gapThreshold) {
        result.push({
          symbol: r.symbol,
          date: r.date,
          open: r.open,
          prevClose: r.prev_close,
          gapPct,
        });
      }
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // FII/DII Daily
  // ---------------------------------------------------------------------------

  upsertFiiDii(
    rows: Array<{
      date: string;
      fii_buy: number;
      fii_sell: number;
      fii_net: number;
      dii_buy: number;
      dii_sell: number;
      dii_net: number;
    }>,
  ): number {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO fii_dii_daily (date, fii_buy, fii_sell, fii_net, dii_buy, dii_sell, dii_net)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    let count = 0;
    this.tx(() => {
      for (const r of rows) {
        stmt.run([r.date, r.fii_buy, r.fii_sell, r.fii_net, r.dii_buy, r.dii_sell, r.dii_net]);
        count++;
      }
    });
    stmt.finalize();
    return count;
  }

  getFiiDii(opts: { date?: string; days?: number } = {}): FiiDiiDbRow[] {
    if (opts.days) {
      const s = this.db.prepare(
        `SELECT * FROM (
          SELECT * FROM fii_dii_daily ORDER BY date DESC LIMIT ?
        ) ORDER BY date ASC`,
      );
      const rows = s.all([opts.days]) as unknown as FiiDiiDbRow[];
      s.finalize();
      return rows;
    }
    if (opts.date) {
      const s = this.db.prepare('SELECT * FROM fii_dii_daily WHERE date = ?');
      const rows = s.all([opts.date]) as unknown as FiiDiiDbRow[];
      s.finalize();
      return rows;
    }
    // latest row
    const s = this.db.prepare('SELECT * FROM fii_dii_daily ORDER BY date DESC LIMIT 1');
    const row = s.get() as unknown as FiiDiiDbRow | null;
    s.finalize();
    return row ? [row] : [];
  }

  // ---------------------------------------------------------------------------
  // Corporate Actions
  // ---------------------------------------------------------------------------

  upsertCorporateActions(
    rows: Array<{ symbol: string; ex_date: string; purpose: string; value?: string | null }>,
  ): number {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO corporate_actions (symbol, ex_date, purpose, value)
       VALUES (?, ?, ?, ?)`,
    );
    let count = 0;
    this.tx(() => {
      for (const r of rows) {
        stmt.run([r.symbol, r.ex_date, r.purpose, r.value ?? null]);
        count++;
      }
    });
    stmt.finalize();
    return count;
  }

  getCorporateActions(symbol: string, fromDate?: string, toDate?: string): CorporateActionDbRow[] {
    let sql = 'SELECT * FROM corporate_actions WHERE symbol = ?';
    const params: Array<string | number | null> = [symbol];
    if (fromDate) {
      sql += ' AND ex_date >= ?';
      params.push(fromDate);
    }
    if (toDate) {
      sql += ' AND ex_date <= ?';
      params.push(toDate);
    }
    sql += ' ORDER BY ex_date DESC';
    const s = this.db.prepare(sql);
    const result = s.all(params) as unknown as CorporateActionDbRow[];
    s.finalize();
    return result;
  }

  // ---------------------------------------------------------------------------
  // Bulk / Block Deals
  // ---------------------------------------------------------------------------

  upsertBulkBlockDeals(
    rows: Array<{
      date: string;
      symbol: string;
      client_name: string;
      deal_type: string;
      trade_type: string;
      quantity: number;
      price: number;
    }>,
  ): number {
    const stmt = this.db.prepare(
      `INSERT INTO bulk_block_deals (date, symbol, client_name, deal_type, trade_type, quantity, price)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    let count = 0;
    this.tx(() => {
      for (const r of rows) {
        stmt.run([r.date, r.symbol, r.client_name, r.deal_type, r.trade_type, r.quantity, r.price]);
        count++;
      }
    });
    stmt.finalize();
    return count;
  }

  getBulkBlockDeals(opts: { date?: string; symbol?: string } = {}): BulkBlockDealDbRow[] {
    if (!opts.date && !opts.symbol) {
      // Return latest date's deals
      const s1 = this.db.prepare('SELECT MAX(date) as d FROM bulk_block_deals');
      const latest = s1.get() as { d: string | null };
      s1.finalize();
      if (!latest.d) return [];
      const s2 = this.db.prepare('SELECT * FROM bulk_block_deals WHERE date = ? ORDER BY id ASC');
      const rows = s2.all([latest.d]) as unknown as BulkBlockDealDbRow[];
      s2.finalize();
      return rows;
    }
    let sql = 'SELECT * FROM bulk_block_deals WHERE 1=1';
    const params: Array<string | number | null> = [];
    if (opts.date) {
      sql += ' AND date = ?';
      params.push(opts.date);
    }
    if (opts.symbol) {
      sql += ' AND symbol = ?';
      params.push(opts.symbol);
    }
    sql += ' ORDER BY id ASC';
    const s3 = this.db.prepare(sql);
    const result = s3.all(params) as unknown as BulkBlockDealDbRow[];
    s3.finalize();
    return result;
  }

  // ---------------------------------------------------------------------------
  // Derivatives (Phase 1) — plan derivatives-data-capture.md
  // ---------------------------------------------------------------------------

  /**
   * Upsert raw index-futures rows. Per (trade_date, underlying) group: near/next/far
   * from that group's expiries, spot from ohlcv_daily (UndrlygPric fallback), basis
   * from settlement vs spot. INSERT OR REPLACE on the PK — a re-fetch overwrites the
   * row while refreshing fetched_at (plan governance rule 1).
   */
  upsertDerivativesFutures(rows: FoFuturesRow[]): number {
    if (rows.length === 0) return 0;
    const groups = new Map<string, FoFuturesRow[]>();
    for (const r of rows) {
      const key = `${r.tradeDate}|${r.underlying}`;
      const list = groups.get(key);
      if (list) list.push(r);
      else groups.set(key, [r]);
    }
    const spotStmt = this.db.prepare('SELECT close FROM ohlcv_daily WHERE symbol = ? AND date = ?');
    const ins = this.db.prepare(
      `INSERT OR REPLACE INTO derivatives_futures_daily
         (trade_date, underlying, expiry_date, contract_month,
          open, high, low, close, settlement_price, volume, turnover,
          open_interest, oi_change, lot_size, spot_close, basis_points, basis_pct,
          source, source_ref, fetched_at, quality_flag)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const fetchedAt = new Date().toISOString();
    let count = 0;
    try {
      this.tx(() => {
        for (const group of groups.values()) {
          const first = group[0];
          if (!first) continue;
          const months = assignContractMonths(group.map((r) => r.expiryDate));
          const spotSymbol = DERIVATIVES_SPOT_SYMBOLS[first.underlying];
          const bar = spotSymbol
            ? (spotStmt.get([spotSymbol, first.tradeDate]) as { close: number } | null)
            : null;
          const sourceRef = `BhavCopy_NSE_FO_0_0_0_${first.tradeDate.replace(/-/g, '')}_F_0000.csv.zip`;
          for (const r of group) {
            const spotClose = bar?.close ?? (r.underlyingPrice > 0 ? r.underlyingPrice : null);
            const basisPoints = spotClose !== null ? r.settlementPrice - spotClose : null;
            const basisPct =
              basisPoints !== null && spotClose !== null && spotClose > 0
                ? (basisPoints / spotClose) * 100
                : null;
            ins.run([
              r.tradeDate,
              r.underlying,
              r.expiryDate,
              months.get(r.expiryDate) ?? 'far',
              r.open,
              r.high,
              r.low,
              r.close,
              r.settlementPrice,
              r.volume,
              r.turnover,
              r.openInterest,
              r.oiChange,
              r.lotSize,
              spotClose,
              basisPoints,
              basisPct,
              'nse_fo_bhavcopy',
              sourceRef,
              fetchedAt,
              'final',
            ]);
            count++;
          }
        }
      });
    } finally {
      spotStmt.finalize();
      ins.finalize();
    }
    return count;
  }

  /** Upsert raw participant-OI rows with derived net_contracts and long_short_ratio. */
  upsertParticipantOi(rows: ParticipantOiRow[]): number {
    if (rows.length === 0) return 0;
    const ins = this.db.prepare(
      `INSERT OR REPLACE INTO derivatives_participant_oi_daily
         (trade_date, participant_type, instrument_bucket, long_contracts, short_contracts,
          net_contracts, long_short_ratio, source, source_ref, fetched_at, quality_flag)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const fetchedAt = new Date().toISOString();
    let count = 0;
    try {
      this.tx(() => {
        for (const r of rows) {
          const sourceRef = `fao_participant_oi_${toDdMmYyyy(r.tradeDate).replace(/-/g, '')}.csv`;
          ins.run([
            r.tradeDate,
            r.participantType,
            r.instrumentBucket,
            r.longContracts,
            r.shortContracts,
            netContracts(r.longContracts, r.shortContracts),
            longShortRatio(r.longContracts, r.shortContracts),
            'nse_participant_oi',
            sourceRef,
            fetchedAt,
            'final',
          ]);
          count++;
        }
      });
    } finally {
      ins.finalize();
    }
    return count;
  }

  /** Spot close for one derivatives underlying/date: ohlcv_daily, else the file's UndrlygPric. */
  private derivativesSpot(tradeDate: string, underlying: string, fallback: number): number | null {
    const spotSymbol = DERIVATIVES_SPOT_SYMBOLS[underlying];
    let bar: { close: number } | null = null;
    if (spotSymbol) {
      const stmt = this.db.prepare('SELECT close FROM ohlcv_daily WHERE symbol = ? AND date = ?');
      bar = stmt.get([spotSymbol, tradeDate]) as { close: number } | null;
      stmt.finalize();
    }
    return bar?.close ?? (fallback > 0 ? fallback : null);
  }

  /** expiry_date → futures settlement price for one underlying/date (IV forward fallback). */
  private futuresSettlementByExpiry(tradeDate: string, underlying: string): Map<string, number> {
    const stmt = this.db.prepare(
      `SELECT expiry_date, settlement_price FROM derivatives_futures_daily
       WHERE trade_date = ? AND underlying = ?`,
    );
    const rows = stmt.all([tradeDate, underlying]) as unknown as Array<{
      expiry_date: string;
      settlement_price: number | null;
    }>;
    stmt.finalize();
    const out = new Map<string, number>();
    for (const r of rows) {
      if (r.settlement_price !== null && r.settlement_price > 0) {
        out.set(r.expiry_date, r.settlement_price);
      }
    }
    return out;
  }

  /**
   * Upsert raw index-option rows (Phase 2), applying the retention decision:
   * per (trade_date, underlying) group, keep only the nearest TWO expiries and
   * strikes within ±10% of spot (ohlcv_daily close, UndrlygPric fallback — same
   * as futures). The caller summarizes the FULL chain in memory BEFORE this
   * prunes it; re-running the options sync over the cached raw files recomputes
   * identical rows, so the DB subset is a working set, not the archive.
   *
   * implied_volatility is computed per RETAINED row: Black-76 on settlement
   * price against that expiry's forward (put-call parity on that expiry's full
   * chain, else that expiry's futures settlement, else spot — forwardForExpiry).
   * Rows whose IV is not extractable store NULL. parser_version records the
   * formula (OPTIONS_PARSER_VERSION). Returns the number of retained rows.
   */
  upsertDerivativesOptions(rows: FoOptionRow[]): number {
    if (rows.length === 0) return 0;
    const groups = new Map<string, FoOptionRow[]>();
    for (const r of rows) {
      const key = `${r.tradeDate}|${r.underlying}`;
      const list = groups.get(key);
      if (list) list.push(r);
      else groups.set(key, [r]);
    }
    const ins = this.db.prepare(
      `INSERT OR REPLACE INTO derivatives_options_daily
         (trade_date, underlying, expiry_date, strike, option_type,
          close, settlement_price, volume, open_interest, oi_change,
          implied_volatility, parser_version, source, source_ref, fetched_at, quality_flag)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const fetchedAt = new Date().toISOString();
    let count = 0;
    try {
      this.tx(() => {
        for (const group of groups.values()) {
          const first = group[0];
          if (!first) continue;
          const spot = this.derivativesSpot(
            first.tradeDate,
            first.underlying,
            first.underlyingPrice,
          );
          const retainedExpiries = new Set(
            [...new Set(group.map((r) => r.expiryDate))].sort().slice(0, OPTIONS_RETAINED_EXPIRIES),
          );
          // No spot at all → the ±10% band has no center; keep the nearest-two
          // expiries whole rather than silently dropping the day.
          const inBand = (strike: number): boolean =>
            spot === null || Math.abs(strike - spot) <= (OPTIONS_STRIKE_BAND_PCT / 100) * spot;
          const retained = group.filter(
            (r) => retainedExpiries.has(r.expiryDate) && inBand(r.strike),
          );
          if (retained.length === 0) continue;

          const futSettle = this.futuresSettlementByExpiry(first.tradeDate, first.underlying);
          const forwardByExpiry = new Map<string, number | null>();
          for (const expiry of retainedExpiries) {
            forwardByExpiry.set(
              expiry,
              forwardForExpiry(
                group.filter((r) => r.expiryDate === expiry),
                spot,
                futSettle.get(expiry) ?? null,
              ),
            );
          }
          const sourceRef = `BhavCopy_NSE_FO_0_0_0_${first.tradeDate.replace(/-/g, '')}_F_0000.csv.zip`;
          for (const r of retained) {
            const forward = forwardByExpiry.get(r.expiryDate) ?? null;
            const tYears = daysToExpiry(r.tradeDate, r.expiryDate) / 365;
            const iv =
              forward !== null && r.settlementPrice > 0
                ? black76ImpliedVol(r.settlementPrice, forward, r.strike, tYears, r.optionType)
                : null;
            ins.run([
              r.tradeDate,
              r.underlying,
              r.expiryDate,
              r.strike,
              r.optionType,
              r.close,
              r.settlementPrice,
              r.volume,
              r.openInterest,
              r.oiChange,
              iv,
              OPTIONS_PARSER_VERSION,
              'nse_fo_bhavcopy',
              sourceRef,
              fetchedAt,
              'final',
            ]);
            count++;
          }
        }
      });
    } finally {
      ins.finalize();
    }
    return count;
  }

  /**
   * Write ONLY the Phase 2 option columns of one derivatives_market_summary_daily
   * row, inserting a minimal row when the futures pass has not created it yet.
   * atm_iv_change = atm_iv − the previous trade date's stored atm_iv for this
   * underlying; null when either side is null. The value jumps at an expiry
   * roll (yesterday's ATM was a different contract) — accepted, downstream
   * readers already discount expiry-week distortion via the expiry_week flag.
   */
  private updateOptionSummaryColumns(
    tradeDate: string,
    underlying: string,
    summary: OptionSummary,
  ): void {
    const prevStmt = this.db.prepare(
      `SELECT atm_iv FROM derivatives_market_summary_daily
       WHERE underlying = ? AND trade_date < ? ORDER BY trade_date DESC LIMIT 1`,
    );
    const prev = prevStmt.get([underlying, tradeDate]) as { atm_iv: number | null } | null;
    prevStmt.finalize();
    const atmIvChange =
      summary.atmIv !== null && prev !== null && prev.atm_iv !== null
        ? summary.atmIv - prev.atm_iv
        : null;

    const ins = this.db.prepare(
      `INSERT INTO derivatives_market_summary_daily
         (trade_date, underlying, pcr_oi_near, pcr_oi_all, pcr_volume, atm_iv,
          atm_iv_change, highest_call_oi_strike, highest_put_oi_strike,
          largest_fresh_call_oi_strike, largest_fresh_put_oi_strike, max_pain,
          call_unwinding_above_spot, put_unwinding_below_spot)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (trade_date, underlying) DO UPDATE SET
         pcr_oi_near = excluded.pcr_oi_near,
         pcr_oi_all = excluded.pcr_oi_all,
         pcr_volume = excluded.pcr_volume,
         atm_iv = excluded.atm_iv,
         atm_iv_change = excluded.atm_iv_change,
         highest_call_oi_strike = excluded.highest_call_oi_strike,
         highest_put_oi_strike = excluded.highest_put_oi_strike,
         largest_fresh_call_oi_strike = excluded.largest_fresh_call_oi_strike,
         largest_fresh_put_oi_strike = excluded.largest_fresh_put_oi_strike,
         max_pain = excluded.max_pain,
         call_unwinding_above_spot = excluded.call_unwinding_above_spot,
         put_unwinding_below_spot = excluded.put_unwinding_below_spot`,
    );
    try {
      ins.run([
        tradeDate,
        underlying,
        summary.pcrOiNear,
        summary.pcrOiAll,
        summary.pcrVolume,
        summary.atmIv,
        atmIvChange,
        summary.highestCallOiStrike,
        summary.highestPutOiStrike,
        summary.largestFreshCallOiStrike,
        summary.largestFreshPutOiStrike,
        summary.maxPain,
        summary.callUnwindingAboveSpot,
        summary.putUnwindingBelowSpot,
      ]);
    } finally {
      ins.finalize();
    }
  }

  /**
   * Recompute both derived summary tables for every trade_date in [from, to] that has
   * raw data. Derived tables are reproducible (plan governance rule 2): rows are
   * upserted wholesale, EXCEPT the Phase 2 option columns, which this futures/
   * participant recompute must never null out or overwrite — the options pass owns
   * them (updateOptionSummaryColumns). Market summaries run first so the participant
   * pass can read that date's NIFTY positioning state for squeeze_risk.
   */
  computeDerivativesSummaries(opts: { from: string; to: string }): {
    marketRows: number;
    participantRows: number;
  } {
    const marketRows = this.computeDerivativesMarketSummaries(opts.from, opts.to);
    const participantRows = this.computeDerivativesParticipantSummaries(opts.from, opts.to);
    return { marketRows, participantRows };
  }

  private computeDerivativesMarketSummaries(from: string, to: string): number {
    interface FutRow {
      trade_date: string;
      underlying: string;
      expiry_date: string;
      contract_month: string;
      close: number | null;
      open_interest: number | null;
      oi_change: number | null;
      basis_points: number | null;
      basis_pct: number | null;
    }
    const sel = this.db.prepare(
      `SELECT trade_date, underlying, expiry_date, contract_month, close,
              open_interest, oi_change, basis_points, basis_pct
       FROM derivatives_futures_daily
       WHERE trade_date BETWEEN ? AND ?
       ORDER BY trade_date ASC`,
    );
    const rows = sel.all([from, to]) as unknown as FutRow[];
    sel.finalize();
    if (rows.length === 0) return 0;

    const groups = new Map<string, FutRow[]>();
    for (const r of rows) {
      const key = `${r.trade_date}|${r.underlying}`;
      const list = groups.get(key);
      if (list) list.push(r);
      else groups.set(key, [r]);
    }

    const prevStmt = this.db.prepare(
      `SELECT close FROM derivatives_futures_daily
       WHERE underlying = ? AND expiry_date = ? AND trade_date < ?
       ORDER BY trade_date DESC LIMIT 1`,
    );
    // Upsert of the FUTURES columns only: INSERT OR REPLACE would rewrite the
    // whole row and null out option columns the options pass already wrote
    // (pinned by the "preserves option columns" store test).
    const ins = this.db.prepare(
      `INSERT INTO derivatives_market_summary_daily
         (trade_date, underlying, futures_price_change_pct, futures_oi_change_pct,
          futures_positioning_state, positioning_state_basis, futures_basis_points,
          futures_basis_pct, days_to_expiry, expiry_week, rollover_pct)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (trade_date, underlying) DO UPDATE SET
         futures_price_change_pct = excluded.futures_price_change_pct,
         futures_oi_change_pct = excluded.futures_oi_change_pct,
         futures_positioning_state = excluded.futures_positioning_state,
         positioning_state_basis = excluded.positioning_state_basis,
         futures_basis_points = excluded.futures_basis_points,
         futures_basis_pct = excluded.futures_basis_pct,
         days_to_expiry = excluded.days_to_expiry,
         expiry_week = excluded.expiry_week,
         rollover_pct = excluded.rollover_pct`,
    );
    // Previous OI reconstructed from the row itself: prev = open_interest − oi_change.
    const oiChangePct = (oi: number | null, chg: number | null): number | null => {
      if (oi === null || chg === null) return null;
      const prevOi = oi - chg;
      return prevOi > 0 ? (chg / prevOi) * 100 : null;
    };
    let count = 0;
    try {
      this.tx(() => {
        for (const group of groups.values()) {
          const near = group.find((r) => r.contract_month === 'near');
          if (!near) continue;
          const date = near.trade_date;
          const underlying = near.underlying;
          const next = group.find((r) => r.contract_month === 'next');

          // Price change vs the previous trading date of the SAME expiry, so a roll
          // never compares two different contracts.
          const prev = prevStmt.get([underlying, near.expiry_date, date]) as {
            close: number;
          } | null;
          const priceChangePct =
            prev !== null && prev.close > 0 && near.close !== null
              ? ((near.close - prev.close) / prev.close) * 100
              : null;

          const dte = daysToExpiry(date, near.expiry_date);
          const expiryWeek = dte <= EXPIRY_WEEK_MAX_DAYS ? 1 : 0;

          // The stored column is always the near-only figure; the expiry-week rule
          // only changes what classification sees (combined near+next delta over the
          // combined previous OI).
          const nearOiPct = oiChangePct(near.open_interest, near.oi_change);
          let basis: 'single' | 'combined' = 'single';
          let classifyOiPct = nearOiPct;
          if (
            expiryWeek === 1 &&
            next !== undefined &&
            next.open_interest !== null &&
            next.oi_change !== null &&
            near.open_interest !== null &&
            near.oi_change !== null
          ) {
            basis = 'combined';
            const delta = near.oi_change + next.oi_change;
            const prevOi =
              near.open_interest - near.oi_change + (next.open_interest - next.oi_change);
            classifyOiPct = prevOi > 0 ? (delta / prevOi) * 100 : null;
          }
          const state = classifyPositioning({ priceChangePct, oiDeltaPct: classifyOiPct });

          // Rollover tracking (Phase 3 item 2a): near-contract OI as a share of
          // the day's total OI across expiries. DB-reproducible — both sides
          // come from this group's stored rows. NULL when the near OI is NULL
          // or the total is 0/NULL.
          let rolloverPct: number | null = null;
          if (near.open_interest !== null) {
            const totalOi = group.reduce<number>((acc, r) => acc + (r.open_interest ?? 0), 0);
            rolloverPct = totalOi > 0 ? (near.open_interest / totalOi) * 100 : null;
          }

          // Phase 2 option columns and notes are untouched: NULL on a fresh
          // row, preserved on an existing one (the options pass owns them).
          ins.run([
            date,
            underlying,
            priceChangePct,
            nearOiPct,
            state,
            basis,
            near.basis_points,
            near.basis_pct,
            dte,
            expiryWeek,
            rolloverPct,
          ]);
          count++;
        }
      });
    } finally {
      prevStmt.finalize();
      ins.finalize();
    }
    return count;
  }

  private computeDerivativesParticipantSummaries(from: string, to: string): number {
    // All participant trade dates, ascending — chg_1d/5d/20d step back N TRADING rows,
    // and the 1y percentile window is the trailing ≤252 of these dates.
    const dSel = this.db.prepare(
      'SELECT DISTINCT trade_date AS d FROM derivatives_participant_oi_daily ORDER BY trade_date ASC',
    );
    const allDates = (dSel.all() as Array<{ d: string }>).map((r) => r.d);
    dSel.finalize();
    if (allDates.length === 0) return 0;

    interface NetRow {
      trade_date: string;
      participant_type: string;
      instrument_bucket: string;
      net_contracts: number | null;
      long_short_ratio: number | null;
    }
    const nSel = this.db.prepare(
      `SELECT trade_date, participant_type, instrument_bucket, net_contracts, long_short_ratio
       FROM derivatives_participant_oi_daily
       WHERE instrument_bucket IN ('INDEX_FUTURES', 'INDEX_CALLS', 'INDEX_PUTS')`,
    );
    const netRows = nSel.all() as unknown as NetRow[];
    nSel.finalize();
    const byKey = new Map<string, NetRow>();
    for (const r of netRows) {
      byKey.set(`${r.trade_date}|${r.participant_type}|${r.instrument_bucket}`, r);
    }
    const netOf = (date: string, type: string, bucket: string): number | null =>
      byKey.get(`${date}|${type}|${bucket}`)?.net_contracts ?? null;

    // NIFTY near-contract lot size and spot per futures trade date, for the
    // notional proxy. Ascending, consumed with a moving pointer below.
    const fSel = this.db.prepare(
      `SELECT trade_date, lot_size, spot_close FROM derivatives_futures_daily
       WHERE underlying = 'NIFTY' AND contract_month = 'near'
       ORDER BY trade_date ASC`,
    );
    const niftyNear = fSel.all() as unknown as Array<{
      trade_date: string;
      lot_size: number | null;
      spot_close: number | null;
    }>;
    fSel.finalize();

    // fii_net_notional_cr for EVERY participant date in one ascending pass — a
    // lot-size-normalized proxy (plan Principle 8): net contracts × the NIFTY
    // near-contract lot size × NIFTY spot close at the most recent futures trade
    // date ≤ that day, in ₹ crore (÷ 1e7). Comparing raw contract counts across a
    // SEBI lot-size revision breaks silently; this proxy does not.
    const notionalByDate = new Map<string, number | null>();
    let p = 0;
    let lot: number | null = null;
    let spot: number | null = null;
    for (const d of allDates) {
      while (p < niftyNear.length) {
        const f = niftyNear[p];
        if (!f || f.trade_date > d) break;
        lot = f.lot_size;
        spot = f.spot_close;
        p++;
      }
      const net = netOf(d, 'FII', 'INDEX_FUTURES');
      notionalByDate.set(
        d,
        net !== null && lot !== null && spot !== null ? (net * lot * spot) / 1e7 : null,
      );
    }

    // That date's NIFTY futures positioning state (market summaries computed first).
    const sSel = this.db.prepare(
      `SELECT trade_date, futures_positioning_state AS state
       FROM derivatives_market_summary_daily WHERE underlying = 'NIFTY'`,
    );
    const stateByDate = new Map(
      (sSel.all() as Array<{ trade_date: string; state: string | null }>).map((r) => [
        r.trade_date,
        r.state,
      ]),
    );
    sSel.finalize();

    const ins = this.db.prepare(
      `INSERT OR REPLACE INTO derivatives_participant_summary_daily
         (trade_date, fii_index_fut_net, fii_index_fut_ls_ratio, fii_index_fut_net_chg_1d,
          fii_index_fut_net_chg_5d, fii_index_fut_net_chg_20d, fii_net_notional_cr,
          fii_net_exposure_pctile_1y, fii_net_exposure_pctile_2y, fii_index_opt_net_calls,
          fii_index_opt_net_puts, client_index_fut_net, pro_index_fut_net, positioning_bias,
          squeeze_risk, confidence)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let count = 0;
    try {
      this.tx(() => {
        for (let i = 0; i < allDates.length; i++) {
          const date = allDates[i];
          if (date === undefined || date < from || date > to) continue;
          const fii = byKey.get(`${date}|FII|INDEX_FUTURES`);
          const net = fii?.net_contracts ?? null;

          const chg = (back: number): number | null => {
            if (net === null || i < back) return null;
            const ref = allDates[i - back];
            const refNet = ref === undefined ? null : netOf(ref, 'FII', 'INDEX_FUTURES');
            return refNet === null ? null : net - refNet;
          };
          const chg1d = chg(1);
          const chg5d = chg(5);
          const chg20d = chg(20);

          const notional = notionalByDate.get(date) ?? null;
          let pctile: number | null = null;
          let pctile2y: number | null = null;
          if (notional !== null) {
            const windowOf = (span: number): number[] =>
              allDates
                .slice(Math.max(0, i - (span - 1)), i + 1)
                .map((d) => notionalByDate.get(d))
                .filter((v): v is number => v !== null && v !== undefined);
            pctile = percentileRank(windowOf(SUMMARY_PCTILE_1Y_WINDOW), notional);
            // 2-year extension (Phase 3 item 1): same notional series, wider
            // window, higher floor — silent until ~400 sessions of history.
            pctile2y = percentileRank(
              windowOf(FII_PCTILE_2Y_WINDOW),
              notional,
              FII_PCTILE_2Y_MIN_OBSERVATIONS,
            );
          }

          let bias: 'supportive' | 'neutral' | 'opposed' = 'neutral';
          if (chg5d !== null) {
            if (chg5d > 0 && (chg20d === null || chg20d >= 0)) bias = 'supportive';
            else if (chg5d < 0 && (chg20d === null || chg20d <= 0)) bias = 'opposed';
          }

          const niftyState = stateByDate.get(date) ?? null;
          let squeeze: 'none' | 'short_squeeze' | 'long_squeeze' = 'none';
          if (pctile !== null && pctile <= 10 && niftyState === 'short_covering') {
            squeeze = 'short_squeeze';
          } else if (pctile !== null && pctile >= 90 && niftyState === 'long_unwinding') {
            squeeze = 'long_squeeze';
          }

          const confidence =
            chg5d !== null && chg20d !== null && Math.sign(chg5d) === Math.sign(chg20d)
              ? 'high'
              : 'low';

          ins.run([
            date,
            net,
            fii?.long_short_ratio ?? null,
            chg1d,
            chg5d,
            chg20d,
            notional,
            pctile,
            pctile2y,
            netOf(date, 'FII', 'INDEX_CALLS'),
            netOf(date, 'FII', 'INDEX_PUTS'),
            netOf(date, 'CLIENT', 'INDEX_FUTURES'),
            netOf(date, 'PRO', 'INDEX_FUTURES'),
            bias,
            squeeze,
            confidence,
          ]);
          count++;
        }
      });
    } finally {
      ins.finalize();
    }
    return count;
  }

  /**
   * Catch-up sync for both derivatives sources, each independent: from the day after
   * its last ingested trade_date (≈2 years back on an empty table) through today,
   * weekdays only. A 404 is a holiday (recorded, loop continues); a fetch that throws
   * (NseArchiveError after retries, or a malformed file) stops that source's loop and
   * surfaces the date — the gap is loud, never silent. Summaries are recomputed from
   * the earliest newly-ingested date. Returns data; the CLI prints (Lane C).
   *
   * `recompute: true` is the plan's governance promise that derived tables are
   * reproducible: after the normal catch-up, (a) the futures + participant
   * summary passes rerun over the FULL stored date range (so columns added
   * after a backfill — rollover_pct was the first — populate historically),
   * (b) the options pass reruns for EVERY stored futures date from the cached
   * raw files, re-upserting retained rows (refreshing implied_volatility) and
   * rewriting the option summary columns, and (c) the percentile pass reruns
   * over the full range. Raw tables are never touched by it.
   */
  async syncDerivatives(
    opts: { from?: string; to?: string; recompute?: boolean } = {},
  ): Promise<DerivativesSyncResult> {
    const end = opts.to ?? todayUtc();
    const startFor = (table: string): string => {
      if (opts.from) return opts.from;
      const s = this.db.prepare(`SELECT MAX(trade_date) AS d FROM ${table}`);
      const last = (s.get() as { d: string | null }).d;
      s.finalize();
      return last !== null ? addDays(last, 1) : addDays(todayUtc(), -DERIVATIVES_BACKFILL_DAYS);
    };
    const existingDates = (table: string, fromDate: string): Set<string> => {
      const s = this.db.prepare(
        `SELECT DISTINCT trade_date AS d FROM ${table} WHERE trade_date BETWEEN ? AND ?`,
      );
      const have = new Set((s.all([fromDate, end]) as Array<{ d: string }>).map((r) => r.d));
      s.finalize();
      return have;
    };
    const ingestedDates: string[] = [];
    const syncSource = async (
      table: string,
      ingestDay: (date: string) => Promise<boolean | null>,
    ): Promise<DerivativesSyncSourceResult> => {
      const result: DerivativesSyncSourceResult = { daysIngested: 0, daysMissing: 0 };
      const start = startFor(table);
      if (start > end) return result;
      const have = existingDates(table, start);
      for (const date of weekdaysBetween(start, end)) {
        if (have.has(date)) continue;
        let got: boolean | null;
        try {
          got = await ingestDay(date);
        } catch (err) {
          result.stoppedAt = date;
          result.stopReason = err instanceof Error ? err.message : String(err);
          break;
        }
        if (got === null) {
          result.daysMissing++;
          continue;
        }
        result.daysIngested++;
        ingestedDates.push(date);
      }
      return result;
    };

    const futures = await syncSource('derivatives_futures_daily', async (date) => {
      const got = await fetchFoBhavcopy(date, this.foCacheDir());
      if (got === null) return null;
      this.upsertDerivativesFutures(got.data);
      return true;
    });
    const participantOi = await syncSource('derivatives_participant_oi_daily', async (date) => {
      const got = await fetchParticipantOi(date, this.participantOiCacheDir());
      if (got === null) return null;
      this.upsertParticipantOi(got.data);
      return true;
    });

    // The summary window: normally [earliest newly-ingested date, end]; on a
    // recompute, the FULL stored range, so later-added derived columns backfill.
    const recomputeFrom = opts.recompute === true ? this.earliestDerivativesDate() : null;
    let summaries = { marketRows: 0, participantRows: 0 };
    if (recomputeFrom !== null) {
      summaries = this.computeDerivativesSummaries({ from: recomputeFrom, to: end });
    } else if (ingestedDates.length > 0) {
      const earliest = ingestedDates.reduce((m, d) => (d < m ? d : m));
      summaries = this.computeDerivativesSummaries({ from: earliest, to: end });
    }

    const { result: options, processedDates } = await this.syncDerivativesOptions(
      opts.recompute === true,
    );

    // Third pass (Phase 3 item 1): the atm_iv / pcr_oi_all percentiles rank
    // STORED summary option columns, which land in the options pass above —
    // so this must run after it. Affected window = union of raw-ingested and
    // option-processed dates (full range on a recompute), deliberately
    // generous: recomputing a trailing percentile for extra dates is cheap
    // and idempotent.
    const affected = [...ingestedDates, ...processedDates];
    if (recomputeFrom !== null) {
      this.computeDerivativesPercentiles(recomputeFrom, end);
    } else if (affected.length > 0) {
      const earliest = affected.reduce((m, d) => (d < m ? d : m));
      this.computeDerivativesPercentiles(earliest, end);
    }

    return { futures, participantOi, summaries, options };
  }

  /** Earliest trade_date across both raw derivatives tables; null when both are empty. */
  private earliestDerivativesDate(): string | null {
    const s = this.db.prepare(
      `SELECT MIN(d) AS d FROM (
         SELECT MIN(trade_date) AS d FROM derivatives_futures_daily
         UNION ALL
         SELECT MIN(trade_date) AS d FROM derivatives_participant_oi_daily
       )`,
    );
    const first = (s.get() as { d: string | null }).d;
    s.finalize();
    return first;
  }

  /**
   * Recompute atm_iv_pctile_1y and pcr_oi_all_pctile_1y for every market-summary
   * row in [from, to], per underlying, ascending: each value's rank within its
   * trailing ≤252 stored observations (window includes the current one,
   * non-null values only, minimum 60 — percentileRank's default). Idempotent;
   * a NULL current value stores a NULL percentile.
   */
  private computeDerivativesPercentiles(from: string, to: string): number {
    interface SummaryRow {
      trade_date: string;
      underlying: string;
      atm_iv: number | null;
      pcr_oi_all: number | null;
    }
    const sel = this.db.prepare(
      `SELECT trade_date, underlying, atm_iv, pcr_oi_all
       FROM derivatives_market_summary_daily
       WHERE trade_date <= ? ORDER BY trade_date ASC`,
    );
    const rows = sel.all([to]) as unknown as SummaryRow[];
    sel.finalize();
    if (rows.length === 0) return 0;

    const byUnderlying = new Map<string, SummaryRow[]>();
    for (const r of rows) {
      const list = byUnderlying.get(r.underlying);
      if (list) list.push(r);
      else byUnderlying.set(r.underlying, [r]);
    }

    const upd = this.db.prepare(
      `UPDATE derivatives_market_summary_daily
       SET atm_iv_pctile_1y = ?, pcr_oi_all_pctile_1y = ?
       WHERE trade_date = ? AND underlying = ?`,
    );
    let count = 0;
    try {
      this.tx(() => {
        for (const series of byUnderlying.values()) {
          for (let i = 0; i < series.length; i++) {
            const row = series[i];
            if (!row || row.trade_date < from) continue;
            const trailing = series.slice(Math.max(0, i - (SUMMARY_PCTILE_1Y_WINDOW - 1)), i + 1);
            const rank = (pick: (r: SummaryRow) => number | null): number | null => {
              const current = pick(row);
              if (current === null) return null;
              const window = trailing
                .map(pick)
                .filter((v): v is number => v !== null && v !== undefined);
              return percentileRank(window, current);
            };
            upd.run([
              rank((r) => r.atm_iv),
              rank((r) => r.pcr_oi_all),
              row.trade_date,
              row.underlying,
            ]);
            count++;
          }
        }
      });
    } finally {
      upd.finalize();
    }
    return count;
  }

  /**
   * Phase 2 options pass: every distinct futures trade_date still missing
   * option rows for either underlying gets its chain (re)built from the SAME
   * raw file the futures pass fetched — a cache hit, so the historical
   * backfill re-parses local files with no network. Per date: parse the full
   * IDO chain, retain + store the near subset (upsertDerivativesOptions), and
   * write each underlying's option summary from the FULL in-memory chain.
   * Ascending date order so atm_iv_change always finds the prior day's value.
   * A throw stops the pass loudly, mirroring the raw sources. Also returns the
   * processed dates so syncDerivatives can scope the percentile pass.
   *
   * `all: true` (the recompute path) processes EVERY stored futures date, not
   * just dates missing option rows: retained rows are re-upserted (refreshing
   * implied_volatility under the current formula) and the option summary
   * columns rewritten from the re-parsed full chain.
   */
  private async syncDerivativesOptions(all = false): Promise<{
    result: DerivativesSyncOptionsResult;
    processedDates: string[];
  }> {
    const options: DerivativesSyncOptionsResult = { daysProcessed: 0 };
    const processedDates: string[] = [];
    const sel = this.db.prepare(
      all
        ? 'SELECT DISTINCT trade_date AS d FROM derivatives_futures_daily ORDER BY trade_date ASC'
        : `SELECT DISTINCT trade_date AS d FROM derivatives_futures_daily
           WHERE trade_date NOT IN (
             SELECT trade_date FROM derivatives_options_daily WHERE underlying = 'NIFTY'
             INTERSECT
             SELECT trade_date FROM derivatives_options_daily WHERE underlying = 'BANKNIFTY'
           )
           ORDER BY trade_date ASC`,
    );
    const pending = (sel.all() as Array<{ d: string }>).map((r) => r.d);
    sel.finalize();

    for (const date of pending) {
      try {
        const got = await fetchFoBhavcopy(date, this.foCacheDir());
        if (got === null) continue; // raw file gone AND now 404 — nothing to parse
        const chain = parseFoOptions(got.csv, date);
        this.upsertDerivativesOptions(chain);
        for (const underlying of Object.keys(DERIVATIVES_SPOT_SYMBOLS)) {
          const rows = chain.filter((r) => r.underlying === underlying);
          const first = rows[0];
          if (!first) continue;
          const summary = computeOptionSummary(rows, {
            spot: this.derivativesSpot(date, underlying, first.underlyingPrice),
            futuresSettlementByExpiry: this.futuresSettlementByExpiry(date, underlying),
            tradeDate: date,
          });
          this.updateOptionSummaryColumns(date, underlying, summary);
        }
        options.daysProcessed++;
        processedDates.push(date);
      } catch (err) {
        options.stoppedAt = date;
        options.stopReason = err instanceof Error ? err.message : String(err);
        break;
      }
    }
    return { result: options, processedDates };
  }

  /** Structured derivatives read (Lane C): latest `days` summary rows + near contracts. */
  getDerivativesRead(opts: { days?: number } = {}): DerivativesRead {
    const days = opts.days ?? 10;

    const uSel = this.db.prepare(
      'SELECT DISTINCT underlying AS u FROM derivatives_market_summary_daily ORDER BY underlying ASC',
    );
    const underlyings = (uSel.all() as Array<{ u: string }>).map((r) => r.u);
    uSel.finalize();
    const marketSummary: DerivativesMarketSummaryDbRow[] = [];
    const mSel = this.db.prepare(
      `SELECT * FROM (
         SELECT * FROM derivatives_market_summary_daily
         WHERE underlying = ? ORDER BY trade_date DESC LIMIT ?
       ) ORDER BY trade_date ASC`,
    );
    for (const u of underlyings) {
      marketSummary.push(...(mSel.all([u, days]) as unknown as DerivativesMarketSummaryDbRow[]));
    }
    mSel.finalize();

    const pSel = this.db.prepare(
      `SELECT * FROM (
         SELECT * FROM derivatives_participant_summary_daily ORDER BY trade_date DESC LIMIT ?
       ) ORDER BY trade_date ASC`,
    );
    const participantSummary = pSel.all([days]) as unknown as DerivativesParticipantSummaryDbRow[];
    pSel.finalize();

    const latestSel = this.db.prepare('SELECT MAX(trade_date) AS d FROM derivatives_futures_daily');
    const latest = (latestSel.get() as { d: string | null }).d;
    latestSel.finalize();
    let latestFutures: DerivativesFuturesDbRow[] = [];
    if (latest !== null) {
      const fSel = this.db.prepare(
        `SELECT * FROM derivatives_futures_daily
         WHERE trade_date = ? AND contract_month = 'near' ORDER BY underlying ASC`,
      );
      latestFutures = fSel.all([latest]) as unknown as DerivativesFuturesDbRow[];
      fSel.finalize();
    }

    // Divergence flags (Phase 3 item 4), computed on read at the latest
    // summary date — never stored (derived tables stay reproducible; these
    // read across ohlcv_daily and market_state_daily too).
    const asOfCandidates = [
      marketSummary.at(-1)?.trade_date,
      participantSummary.at(-1)?.trade_date,
    ].filter((d): d is string => d !== undefined);
    const divergences =
      asOfCandidates.length > 0
        ? this.positioningDivergences(asOfCandidates.reduce((m, d) => (d > m ? d : m)))
        : [];

    return { marketSummary, participantSummary, latestFutures, divergences };
  }

  /**
   * Assemble detectPositioningDivergences inputs as of `asOf`: the latest
   * NIFTY market-summary and participant-summary rows at or before it, the
   * ^NSEI 5-session close change from ohlcv_daily, and breadth/VIX now vs 5
   * sessions ago from market_state_daily. Missing series leave their inputs
   * null, which skips the rules that need them.
   */
  private positioningDivergences(asOf: string): string[] {
    const nSel = this.db.prepare(
      `SELECT futures_positioning_state, put_unwinding_below_spot
       FROM derivatives_market_summary_daily
       WHERE underlying = 'NIFTY' AND trade_date <= ?
       ORDER BY trade_date DESC LIMIT 1`,
    );
    const nifty = nSel.get([asOf]) as {
      futures_positioning_state: string | null;
      put_unwinding_below_spot: number | null;
    } | null;
    nSel.finalize();

    const pSel = this.db.prepare(
      `SELECT fii_index_fut_net_chg_5d, fii_net_exposure_pctile_1y, client_index_fut_net
       FROM derivatives_participant_summary_daily
       WHERE trade_date <= ? ORDER BY trade_date DESC LIMIT 1`,
    );
    const part = pSel.get([asOf]) as {
      fii_index_fut_net_chg_5d: number | null;
      fii_net_exposure_pctile_1y: number | null;
      client_index_fut_net: number | null;
    } | null;
    pSel.finalize();

    // ^NSEI close now vs 5 trading sessions earlier (6 rows), at or before asOf.
    const cSel = this.db.prepare(
      `SELECT close FROM (
         SELECT date, close FROM ohlcv_daily
         WHERE symbol = '^NSEI' AND date <= ? ORDER BY date DESC LIMIT 6
       ) ORDER BY date ASC`,
    );
    const closes = (cSel.all([asOf]) as Array<{ close: number | null }>).map((r) => r.close);
    cSel.finalize();
    const spotNow = closes.at(-1) ?? null;
    const spot5dAgo = closes.length >= 6 ? (closes[0] ?? null) : null;
    const spot5dChangePct =
      spotNow !== null && spot5dAgo !== null && spot5dAgo > 0
        ? ((spotNow - spot5dAgo) / spot5dAgo) * 100
        : null;

    const mSel = this.db.prepare(
      `SELECT ad_ratio, pct_above_50ma, india_vix FROM (
         SELECT date, ad_ratio, pct_above_50ma, india_vix FROM market_state_daily
         WHERE date <= ? ORDER BY date DESC LIMIT 6
       ) ORDER BY date ASC`,
    );
    const stateRows = mSel.all([asOf]) as Array<{
      ad_ratio: number | null;
      pct_above_50ma: number | null;
      india_vix: number | null;
    }>;
    mSel.finalize();
    const stateNow = stateRows.at(-1);
    const state5dAgo = stateRows.length >= 6 ? stateRows[0] : undefined;

    return detectPositioningDivergences({
      spot5dChangePct,
      fiiNetChg5d: part?.fii_index_fut_net_chg_5d ?? null,
      fiiPctile1y: part?.fii_net_exposure_pctile_1y ?? null,
      niftyPositioningState: nifty?.futures_positioning_state ?? null,
      breadth: {
        adRatio: stateNow?.ad_ratio ?? null,
        pctAbove50maNow: stateNow?.pct_above_50ma ?? null,
        pctAbove50ma5dAgo: state5dAgo?.pct_above_50ma ?? null,
      },
      vixNow: stateNow?.india_vix ?? null,
      vix5dAgo: state5dAgo?.india_vix ?? null,
      putUnwindingBelowSpot: nifty?.put_unwinding_below_spot ?? null,
      clientNetIndexFut: part?.client_index_fut_net ?? null,
    });
  }

  /**
   * Roll-adjusted continuous near-contract futures series (Phase 3 item 2b).
   * Walks the near-contract rows chronologically; when the near expiry changes
   * between consecutive sessions (a roll), all EARLIER closes are back-adjusted
   * by the ratio new-near close ÷ old-near close on the last shared date (the
   * standard back-ratio adjustment — both closes come from that prior date,
   * where the new near already traded as next). `adjustedClose` is for trend/
   * indicator continuity; `close` is the real print. Sessions with a NULL near
   * close are skipped; a roll whose anchor closes are missing keeps the flag
   * but applies no adjustment.
   */
  getContinuousFuturesSeries(
    underlying: 'NIFTY' | 'BANKNIFTY',
    opts: { days?: number } = {},
  ): ContinuousFuturesRow[] {
    const days = Math.min(
      Math.max(Math.trunc(opts.days ?? CONTINUOUS_SERIES_DEFAULT_DAYS), 1),
      CONTINUOUS_SERIES_MAX_DAYS,
    );
    const sel = this.db.prepare(
      `SELECT trade_date, expiry_date, contract_month, close, open_interest
       FROM derivatives_futures_daily WHERE underlying = ? ORDER BY trade_date ASC`,
    );
    const rows = sel.all([underlying]) as unknown as Array<{
      trade_date: string;
      expiry_date: string;
      contract_month: string;
      close: number | null;
      open_interest: number | null;
    }>;
    sel.finalize();
    if (rows.length === 0) return [];

    // Group by date, preserving ascending order.
    const dates: string[] = [];
    const byDate = new Map<string, typeof rows>();
    for (const r of rows) {
      const list = byDate.get(r.trade_date);
      if (list) list.push(r);
      else {
        byDate.set(r.trade_date, [r]);
        dates.push(r.trade_date);
      }
    }

    const out: ContinuousFuturesRow[] = [];
    let prevExpiry: string | null = null;
    let prevDate: string | null = null;
    for (const date of dates) {
      const group = byDate.get(date) ?? [];
      const near = group.find((r) => r.contract_month === 'near');
      if (!near || near.close === null) continue;

      let rolled = false;
      if (prevExpiry !== null && prevDate !== null && near.expiry_date !== prevExpiry) {
        rolled = true;
        const prevGroup = byDate.get(prevDate) ?? [];
        const oldClose = prevGroup.find((r) => r.expiry_date === prevExpiry)?.close ?? null;
        const newClose = prevGroup.find((r) => r.expiry_date === near.expiry_date)?.close ?? null;
        if (oldClose !== null && oldClose > 0 && newClose !== null && newClose > 0) {
          const ratio = newClose / oldClose;
          for (const earlier of out) earlier.adjustedClose *= ratio;
        }
      }

      const withOi = group.filter((r) => r.open_interest !== null);
      out.push({
        date,
        close: near.close,
        adjustedClose: near.close,
        expiryDate: near.expiry_date,
        rolled,
        totalOi:
          withOi.length > 0 ? withOi.reduce((acc, r) => acc + (r.open_interest ?? 0), 0) : null,
      });
      prevExpiry = near.expiry_date;
      prevDate = date;
    }

    return out.slice(-days);
  }
}
