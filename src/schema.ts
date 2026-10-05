import type { Database } from 'node-sqlite3-wasm';

export const SQL_CREATE_INSTRUMENTS = `
  CREATE TABLE IF NOT EXISTS instruments (
    symbol    TEXT PRIMARY KEY,
    name      TEXT NOT NULL,
    exchange  TEXT NOT NULL DEFAULT 'NSE',
    sector    TEXT,
    isin      TEXT,
    added_at  INTEGER NOT NULL
  ) STRICT;
`;

export const SQL_CREATE_OHLCV_DAILY = `
  CREATE TABLE IF NOT EXISTS ohlcv_daily (
    symbol    TEXT NOT NULL,
    date      TEXT NOT NULL,
    open      REAL NOT NULL,
    high      REAL NOT NULL,
    low       REAL NOT NULL,
    close     REAL NOT NULL,
    volume    INTEGER NOT NULL,
    adj_close REAL,
    PRIMARY KEY (symbol, date)
  ) STRICT;
`;

export const SQL_CREATE_OHLCV_DATE_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_ohlcv_date ON ohlcv_daily(date);
`;

export const SQL_CREATE_SYNC_META = `
  CREATE TABLE IF NOT EXISTS sync_meta (
    symbol    TEXT PRIMARY KEY,
    last_sync INTEGER NOT NULL,
    last_date TEXT NOT NULL
  ) STRICT;
`;

export const SQL_CREATE_WATCHLIST = `
  CREATE TABLE IF NOT EXISTS watchlist (
    symbol    TEXT NOT NULL,
    list_name TEXT NOT NULL DEFAULT 'default',
    notes     TEXT,
    added_at  INTEGER NOT NULL,
    PRIMARY KEY (symbol, list_name)
  ) STRICT;
`;

export const SQL_CREATE_INDEX_CONSTITUENTS = `
  CREATE TABLE IF NOT EXISTS index_constituents (
    index_symbol  TEXT NOT NULL,
    member_symbol TEXT NOT NULL,
    weight        REAL,
    as_of_date    TEXT NOT NULL,
    PRIMARY KEY (index_symbol, member_symbol)
  ) STRICT;
`;

export const SQL_CREATE_ATH_TRACKER = `
  CREATE TABLE IF NOT EXISTS ath_tracker (
    symbol     TEXT PRIMARY KEY,
    ath_price  REAL NOT NULL,
    ath_date   TEXT NOT NULL
  ) STRICT;
`;

export const SQL_CREATE_SAVED_SCANS = `
  CREATE TABLE IF NOT EXISTS saved_scans (
    scan_id       TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    category      TEXT NOT NULL,
    description   TEXT,
    sql_template  TEXT NOT NULL,
    tags          TEXT,
    is_builtin    INTEGER DEFAULT 1,
    created_at    TEXT DEFAULT (date('now'))
  ) STRICT;
`;

export const SQL_CREATE_INDICATORS_DAILY = `
  CREATE TABLE IF NOT EXISTS indicators_daily (
    symbol              TEXT NOT NULL,
    date                TEXT NOT NULL,

    -- Trend / Moving Averages
    ema_20              REAL,
    ema_50              REAL,
    ema_100             REAL,
    ema_200             REAL,
    sma_50              REAL,
    sma_200             REAL,
    ma_stack            INTEGER,
    ema_50_slope        REAL,

    -- Momentum
    rsi_14              REAL,
    macd                REAL,
    macd_signal         REAL,
    macd_hist           REAL,
    macd_hist_prev      REAL,
    adx                 REAL,
    adx_di_plus         REAL,
    adx_di_minus        REAL,
    stoch_k             REAL,
    stoch_d             REAL,
    cci_20              REAL,
    williams_r          REAL,
    psar                REAL,
    psar_signal         INTEGER,
    psar_signal_prev    INTEGER,
    roc_5               REAL,
    return_1d           REAL,
    return_1w           REAL,
    return_1m           REAL,
    return_3m           REAL,
    return_6m           REAL,
    return_1y           REAL,
    return_ytd          REAL,

    -- Relative Strength
    rs_vs_segment       REAL,
    rs_vs_broad         REAL,
    rs_rank_in_segment  REAL,
    rs_rank_in_sector   REAL,

    -- Volatility / Range
    atr_14              REAL,
    adr_pct             REAL,
    bb_upper            REAL,
    bb_lower            REAL,
    bb_middle           REAL,
    bb_width            REAL,
    keltner_upper       REAL,
    keltner_lower       REAL,
    donchian_upper_20   REAL,
    donchian_lower_20   REAL,

    -- Volume
    rvol                REAL,
    vol_sma_20          REAL,
    avg_dollar_volume_20 REAL,
    delivery_pct        REAL,
    delivery_ma_20      REAL,
    obv                 REAL,
    obv_slope_5d        REAL,
    close_position_ratio REAL,

    -- VWAP
    vwap                REAL,
    closed_above_vwap   INTEGER,

    -- Price Levels / Location
    dist_52wk_high_pct  REAL,
    dist_52wk_low_pct   REAL,
    dist_ath_pct        REAL,
    pct_from_ema20      REAL,
    pct_from_ema50      REAL,
    pct_from_ema200     REAL,
    price_percentile_52w REAL,

    -- Candle Patterns
    candle_pattern      TEXT,

    -- Multi-Timeframe
    ema_20_weekly       REAL,
    ema_50_weekly       REAL,
    close_vs_ema20w     INTEGER,
    close_vs_ema50w     INTEGER,
    rsi_14_weekly       REAL,
    macd_hist_weekly    REAL,
    ema_10_monthly      REAL,
    close_vs_ema10m     INTEGER,
    tf_alignment_score  INTEGER,

    -- Stage Analysis
    stage               INTEGER,

    -- Sniper Score
    sniper_score        REAL,
    sniper_verdict      TEXT,

    -- Composite Score
    composite_score     INTEGER,
    composite_grade     TEXT,

    -- Setup Classification
    setup_type          TEXT,
    setup_quality       INTEGER,

    -- Chart Patterns
    base_pattern        TEXT,
    pivot_price         REAL,
    buy_range_top       REAL,
    base_start_date     TEXT,
    base_length_weeks   INTEGER,
    base_depth_pct      REAL,
    base_quality_score  INTEGER,
    near_pivot          INTEGER,

    PRIMARY KEY (symbol, date)
  ) STRICT;
`;

export const SQL_CREATE_MARKET_STATE_DAILY = `
  CREATE TABLE IF NOT EXISTS market_state_daily (
    date TEXT PRIMARY KEY
  ) STRICT;
`;

export const SQL_CREATE_SECTOR_STATE_DAILY = `
  CREATE TABLE IF NOT EXISTS sector_state_daily (
    date   TEXT NOT NULL,
    sector TEXT NOT NULL,
    PRIMARY KEY (date, sector)
  ) STRICT;
`;

export const SQL_CREATE_SCHEMA_VERSION = `
  CREATE TABLE IF NOT EXISTS schema_version (
    version     INTEGER PRIMARY KEY,
    applied_at  TEXT NOT NULL,
    description TEXT
  ) STRICT;
`;

export const SQL_CREATE_WATCHLIST_ALERTS = `
  CREATE TABLE IF NOT EXISTS watchlist_alerts (
    symbol          TEXT NOT NULL,
    condition_hash  TEXT NOT NULL,
    last_alerted    TEXT NOT NULL,
    alert_count     INTEGER DEFAULT 1,
    PRIMARY KEY (symbol, condition_hash)
  ) STRICT;
`;

export const SQL_CREATE_FII_DII_DAILY = `
  CREATE TABLE IF NOT EXISTS fii_dii_daily (
    date      TEXT PRIMARY KEY,
    fii_buy   REAL NOT NULL,
    fii_sell  REAL NOT NULL,
    fii_net   REAL NOT NULL,
    dii_buy   REAL NOT NULL,
    dii_sell  REAL NOT NULL,
    dii_net   REAL NOT NULL
  ) STRICT;
`;

export const SQL_CREATE_CORPORATE_ACTIONS = `
  CREATE TABLE IF NOT EXISTS corporate_actions (
    symbol   TEXT NOT NULL,
    ex_date  TEXT NOT NULL,
    purpose  TEXT NOT NULL,
    value    TEXT,
    PRIMARY KEY (symbol, ex_date, purpose)
  ) STRICT;
`;

export const SQL_CREATE_BULK_BLOCK_DEALS = `
  CREATE TABLE IF NOT EXISTS bulk_block_deals (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    date        TEXT NOT NULL,
    symbol      TEXT NOT NULL,
    client_name TEXT NOT NULL,
    deal_type   TEXT NOT NULL,
    trade_type  TEXT NOT NULL,
    quantity    INTEGER NOT NULL,
    price       REAL NOT NULL
  ) STRICT;
`;

// One row per automatic price-source change (plan nse-index-history A4).
export const SQL_CREATE_SOURCE_SWITCHES = `
  CREATE TABLE IF NOT EXISTS source_switches (
    symbol       TEXT NOT NULL,
    switched_at  TEXT NOT NULL,
    from_source  TEXT,
    to_source    TEXT NOT NULL,
    reason       TEXT NOT NULL,
    PRIMARY KEY (symbol, switched_at)
  ) STRICT;
`;

// Derivatives data layer (plan derivatives-data-capture.md "Database Tables").
export const SQL_CREATE_DERIVATIVES_FUTURES_DAILY = `
  CREATE TABLE IF NOT EXISTS derivatives_futures_daily (
    trade_date      TEXT NOT NULL,
    underlying      TEXT NOT NULL,
    expiry_date     TEXT NOT NULL,
    contract_month  TEXT NOT NULL,          -- near | next | far

    open REAL, high REAL, low REAL, close REAL,
    settlement_price REAL,
    volume INTEGER,
    turnover REAL,
    open_interest INTEGER,
    oi_change INTEGER,
    lot_size INTEGER,

    spot_close REAL,
    basis_points REAL,
    basis_pct REAL,

    source TEXT NOT NULL,
    source_ref TEXT,
    fetched_at TEXT NOT NULL,
    quality_flag TEXT NOT NULL DEFAULT 'final',

    PRIMARY KEY (trade_date, underlying, expiry_date)
  ) STRICT;
`;

export const SQL_CREATE_DERIVATIVES_FUTURES_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_fut_underlying_date
      ON derivatives_futures_daily (underlying, trade_date);
`;

export const SQL_CREATE_DERIVATIVES_PARTICIPANT_OI_DAILY = `
  CREATE TABLE IF NOT EXISTS derivatives_participant_oi_daily (
    trade_date        TEXT NOT NULL,
    participant_type  TEXT NOT NULL,        -- FII | DII | PRO | CLIENT
    instrument_bucket TEXT NOT NULL,        -- INDEX_FUTURES | INDEX_CALLS | INDEX_PUTS
                                            -- | STOCK_FUTURES | STOCK_CALLS | STOCK_PUTS
    long_contracts  INTEGER,
    short_contracts INTEGER,
    net_contracts   INTEGER,
    long_short_ratio REAL,

    source TEXT NOT NULL,
    source_ref TEXT,
    fetched_at TEXT NOT NULL,
    quality_flag TEXT NOT NULL DEFAULT 'final',

    PRIMARY KEY (trade_date, participant_type, instrument_bucket)
  ) STRICT;
`;

// Phase 2 options rows (plan table 3). Retention is deliberately partial: the
// store keeps only the nearest TWO expiries per underlying, strikes within
// ±10% of spot (see MarketDataStore.upsertDerivativesOptions). The daily
// option summary is computed from the FULL chain in memory at ingest time;
// reproducibility comes from the cached raw bhavcopy files (re-running the
// options sync recomputes identical rows), NOT from this table.
export const SQL_CREATE_DERIVATIVES_OPTIONS_DAILY = `
  CREATE TABLE IF NOT EXISTS derivatives_options_daily (
    trade_date   TEXT NOT NULL,
    underlying   TEXT NOT NULL,
    expiry_date  TEXT NOT NULL,
    strike       REAL NOT NULL,
    option_type  TEXT NOT NULL,             -- CE | PE

    close REAL,
    settlement_price REAL,
    volume INTEGER,
    open_interest INTEGER,
    oi_change INTEGER,
    implied_volatility REAL,                -- computed by us (Black-76), nullable
    parser_version TEXT,

    source TEXT NOT NULL,
    source_ref TEXT,
    fetched_at TEXT NOT NULL,
    quality_flag TEXT NOT NULL DEFAULT 'final',

    PRIMARY KEY (trade_date, underlying, expiry_date, strike, option_type)
  ) STRICT;
`;

export const SQL_CREATE_DERIVATIVES_MARKET_SUMMARY_DAILY = `
  CREATE TABLE IF NOT EXISTS derivatives_market_summary_daily (
    trade_date TEXT NOT NULL,
    underlying TEXT NOT NULL,

    futures_price_change_pct REAL,
    futures_oi_change_pct REAL,
    futures_positioning_state TEXT,         -- long_buildup | short_buildup
                                            -- | short_covering | long_unwinding
    positioning_state_basis TEXT,           -- single | combined (expiry-week rule)
    futures_basis_points REAL,
    futures_basis_pct REAL,
    days_to_expiry INTEGER,
    expiry_week INTEGER,                    -- 0/1

    -- Phase 2 (options), NULL until then:
    pcr_oi_near REAL,
    pcr_oi_all REAL,
    pcr_volume REAL,
    atm_iv REAL,
    atm_iv_change REAL,
    highest_call_oi_strike REAL,
    highest_put_oi_strike REAL,
    largest_fresh_call_oi_strike REAL,
    largest_fresh_put_oi_strike REAL,
    max_pain REAL,

    notes TEXT,

    PRIMARY KEY (trade_date, underlying)
  ) STRICT;
`;

export const SQL_CREATE_DERIVATIVES_PARTICIPANT_SUMMARY_DAILY = `
  CREATE TABLE IF NOT EXISTS derivatives_participant_summary_daily (
    trade_date TEXT PRIMARY KEY,

    fii_index_fut_net INTEGER,
    fii_index_fut_ls_ratio REAL,
    fii_index_fut_net_chg_1d INTEGER,
    fii_index_fut_net_chg_5d INTEGER,
    fii_index_fut_net_chg_20d INTEGER,
    fii_net_notional_cr REAL,               -- lot-size-normalized, formula in code
    fii_net_exposure_pctile_1y REAL,        -- percentile of fii_net_notional_cr

    fii_index_opt_net_calls INTEGER,        -- call long − call short
    fii_index_opt_net_puts INTEGER,

    client_index_fut_net INTEGER,           -- retail, contrarian context
    pro_index_fut_net INTEGER,

    positioning_bias TEXT,                  -- supportive | neutral | opposed
    squeeze_risk TEXT,                      -- none | short_squeeze | long_squeeze
    confidence TEXT,
    notes TEXT
  ) STRICT;
`;

export const SQL_CREATE_BULK_BLOCK_DEALS_INDEXES = `
  CREATE INDEX IF NOT EXISTS idx_bbd_date   ON bulk_block_deals (date);
  CREATE INDEX IF NOT EXISTS idx_bbd_symbol ON bulk_block_deals (symbol);
`;

function addColumnIfNotExists(
  db: Database,
  table: string,
  column: string,
  definition: string,
): void {
  const stmt = db.prepare(`PRAGMA table_info("${table}")`);
  const cols = stmt.all() as Array<{ name: string }>;
  stmt.finalize();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE "${table}" ADD COLUMN ${column} ${definition}`);
  }
}

export function migrate(db: Database): void {
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SQL_CREATE_INSTRUMENTS);
  db.exec(SQL_CREATE_OHLCV_DAILY);
  db.exec(SQL_CREATE_OHLCV_DATE_INDEX);
  db.exec(SQL_CREATE_SYNC_META);
  db.exec(SQL_CREATE_WATCHLIST);
  db.exec(SQL_CREATE_INDEX_CONSTITUENTS);
  db.exec(SQL_CREATE_ATH_TRACKER);
  db.exec(SQL_CREATE_SAVED_SCANS);
  db.exec(SQL_CREATE_INDICATORS_DAILY);

  // indicators_daily columns (Phase 2) — for existing DBs that have the stub table
  const indicatorsCols: Array<[string, string]> = [
    // Trend / Moving Averages
    ['ema_20', 'REAL'],
    ['ema_50', 'REAL'],
    ['ema_100', 'REAL'],
    ['ema_200', 'REAL'],
    ['sma_50', 'REAL'],
    ['sma_200', 'REAL'],
    ['ma_stack', 'INTEGER'],
    ['ema_50_slope', 'REAL'],
    // Momentum
    ['rsi_14', 'REAL'],
    ['macd', 'REAL'],
    ['macd_signal', 'REAL'],
    ['macd_hist', 'REAL'],
    ['macd_hist_prev', 'REAL'],
    ['adx', 'REAL'],
    ['adx_di_plus', 'REAL'],
    ['adx_di_minus', 'REAL'],
    ['stoch_k', 'REAL'],
    ['stoch_d', 'REAL'],
    ['cci_20', 'REAL'],
    ['williams_r', 'REAL'],
    ['psar', 'REAL'],
    ['psar_signal', 'INTEGER'],
    ['psar_signal_prev', 'INTEGER'],
    ['roc_5', 'REAL'],
    ['return_1d', 'REAL'],
    ['return_1w', 'REAL'],
    ['return_1m', 'REAL'],
    ['return_3m', 'REAL'],
    ['return_6m', 'REAL'],
    ['return_1y', 'REAL'],
    ['return_ytd', 'REAL'],
    // Relative Strength
    ['rs_vs_segment', 'REAL'],
    ['rs_vs_broad', 'REAL'],
    ['rs_rank_in_segment', 'REAL'],
    ['rs_rank_in_sector', 'REAL'],
    // Volatility / Range
    ['atr_14', 'REAL'],
    ['adr_pct', 'REAL'],
    ['bb_upper', 'REAL'],
    ['bb_lower', 'REAL'],
    ['bb_middle', 'REAL'],
    ['bb_width', 'REAL'],
    ['keltner_upper', 'REAL'],
    ['keltner_lower', 'REAL'],
    ['donchian_upper_20', 'REAL'],
    ['donchian_lower_20', 'REAL'],
    // Volume
    ['rvol', 'REAL'],
    ['vol_sma_20', 'REAL'],
    ['avg_dollar_volume_20', 'REAL'],
    ['delivery_pct', 'REAL'],
    ['delivery_ma_20', 'REAL'],
    ['obv', 'REAL'],
    ['obv_slope_5d', 'REAL'],
    ['close_position_ratio', 'REAL'],
    // VWAP
    ['vwap', 'REAL'],
    ['closed_above_vwap', 'INTEGER'],
    // Price Levels / Location
    ['dist_52wk_high_pct', 'REAL'],
    ['dist_52wk_low_pct', 'REAL'],
    ['dist_ath_pct', 'REAL'],
    ['pct_from_ema20', 'REAL'],
    ['pct_from_ema50', 'REAL'],
    ['pct_from_ema200', 'REAL'],
    ['price_percentile_52w', 'REAL'],
    // Candle Patterns
    ['candle_pattern', 'TEXT'],
    // Multi-Timeframe
    ['ema_20_weekly', 'REAL'],
    ['ema_50_weekly', 'REAL'],
    ['close_vs_ema20w', 'INTEGER'],
    ['close_vs_ema50w', 'INTEGER'],
    ['rsi_14_weekly', 'REAL'],
    ['macd_hist_weekly', 'REAL'],
    ['ema_10_monthly', 'REAL'],
    ['close_vs_ema10m', 'INTEGER'],
    ['tf_alignment_score', 'INTEGER'],
    // Stage Analysis
    ['stage', 'INTEGER'],
    // Sniper Score
    ['sniper_score', 'REAL'],
    ['sniper_verdict', 'TEXT'],
    // Composite Score
    ['composite_score', 'INTEGER'],
    ['composite_grade', 'TEXT'],
    // Setup Classification
    ['setup_type', 'TEXT'],
    ['setup_quality', 'INTEGER'],
    // Chart Patterns
    ['base_pattern', 'TEXT'],
    ['pivot_price', 'REAL'],
    ['buy_range_top', 'REAL'],
    ['base_start_date', 'TEXT'],
    ['base_length_weeks', 'INTEGER'],
    ['base_depth_pct', 'REAL'],
    ['base_quality_score', 'INTEGER'],
    ['near_pivot', 'INTEGER'],
  ];
  for (const [col, def] of indicatorsCols) {
    addColumnIfNotExists(db, 'indicators_daily', col, def);
  }

  db.exec(SQL_CREATE_MARKET_STATE_DAILY);

  // market_state_daily columns (Phase 4)
  const marketStateCols: Array<[string, string]> = [
    // Index reference
    ['nifty_close', 'REAL'],
    ['nifty_vs_ema50', 'INTEGER'],
    ['nifty_vs_ema200', 'INTEGER'],
    ['nifty_ema50_slope', 'REAL'],
    ['nifty_stage', 'INTEGER'],
    ['nifty_sniper_score', 'REAL'],
    // Classic breadth
    ['advances', 'INTEGER'],
    ['declines', 'INTEGER'],
    ['unchanged_count', 'INTEGER'],
    ['ad_ratio', 'REAL'],
    ['pct_above_50ma', 'REAL'],
    ['pct_above_200ma', 'REAL'],
    ['new_highs', 'INTEGER'],
    ['new_lows', 'INTEGER'],
    ['up_volume', 'INTEGER'],
    ['down_volume', 'INTEGER'],
    ['pct_up_2', 'REAL'],
    ['pct_down_2', 'REAL'],
    // VWAP breadth
    ['pct_above_vwap', 'REAL'],
    // Sniper Intelligence breadth
    ['ema_stack_bull_pct', 'REAL'],
    ['ema200_breadth_pct', 'REAL'],
    ['ema50_breadth_pct', 'REAL'],
    ['macd_breadth_pct', 'REAL'],
    ['adx_trending_pct', 'REAL'],
    ['avg_rsi', 'REAL'],
    ['pct_oversold', 'REAL'],
    ['pct_overbought', 'REAL'],
    ['smart_money_acc_count', 'INTEGER'],
    ['smart_money_dist_count', 'INTEGER'],
    ['bull_divergence_count', 'INTEGER'],
    ['bear_divergence_count', 'INTEGER'],
    ['bb_squeeze_count', 'INTEGER'],
    ['gap_ups_count', 'INTEGER'],
    ['gap_downs_count', 'INTEGER'],
    ['vol_surges_count', 'INTEGER'],
    ['stage2_pct', 'REAL'],
    ['stage4_pct', 'REAL'],
    ['mood_score', 'INTEGER'],
    ['india_vix', 'REAL'],
  ];
  for (const [col, def] of marketStateCols) {
    addColumnIfNotExists(db, 'market_state_daily', col, def);
  }

  db.exec(SQL_CREATE_SECTOR_STATE_DAILY);

  // sector_state_daily columns (Phase 5)
  const sectorStateCols: Array<[string, string]> = [
    ['sector_index_symbol', 'TEXT'],
    ['sector_return_1d', 'REAL'],
    ['sector_return_1w', 'REAL'],
    ['sector_return_1m', 'REAL'],
    ['sector_return_3m', 'REAL'],
    ['sector_return_6m', 'REAL'],
    ['sector_return_ytd', 'REAL'],
    ['rs_rank', 'REAL'],
    ['rs_rank_prev_week', 'REAL'],
    ['rs_rank_delta_1w', 'REAL'],
    ['pct_members_uptrend', 'REAL'],
    ['pct_members_stage2', 'REAL'],
    ['advances', 'INTEGER'],
    ['declines', 'INTEGER'],
    ['avg_member_rs', 'REAL'],
    ['avg_member_composite', 'REAL'],
    ['top_stock_symbol', 'TEXT'],
    ['top_stock_return_1d', 'REAL'],
    ['breadth_pct', 'REAL'],
  ];
  for (const [col, def] of sectorStateCols) {
    addColumnIfNotExists(db, 'sector_state_daily', col, def);
  }

  db.exec(SQL_CREATE_SCHEMA_VERSION);
  db.exec(SQL_CREATE_WATCHLIST_ALERTS);
  db.exec(SQL_CREATE_FII_DII_DAILY);
  db.exec(SQL_CREATE_CORPORATE_ACTIONS);
  db.exec(SQL_CREATE_BULK_BLOCK_DEALS);
  db.exec(SQL_CREATE_BULK_BLOCK_DEALS_INDEXES);

  // Derivatives data layer (Phases 1 + 2)
  db.exec(SQL_CREATE_DERIVATIVES_FUTURES_DAILY);
  db.exec(SQL_CREATE_DERIVATIVES_FUTURES_INDEX);
  db.exec(SQL_CREATE_DERIVATIVES_PARTICIPANT_OI_DAILY);
  db.exec(SQL_CREATE_DERIVATIVES_OPTIONS_DAILY);
  db.exec(SQL_CREATE_DERIVATIVES_MARKET_SUMMARY_DAILY);
  db.exec(SQL_CREATE_DERIVATIVES_PARTICIPANT_SUMMARY_DAILY);

  // Phase 2 option-summary columns, via addColumnIfNotExists so fresh installs
  // and pre-Phase-2 DBs converge on the same shape.
  addColumnIfNotExists(
    db,
    'derivatives_market_summary_daily',
    'call_unwinding_above_spot',
    'INTEGER',
  );
  addColumnIfNotExists(
    db,
    'derivatives_market_summary_daily',
    'put_unwinding_below_spot',
    'INTEGER',
  );

  // Phase 3 columns: rollover tracking + trailing percentile extensions.
  addColumnIfNotExists(db, 'derivatives_market_summary_daily', 'rollover_pct', 'REAL');
  addColumnIfNotExists(db, 'derivatives_market_summary_daily', 'atm_iv_pctile_1y', 'REAL');
  addColumnIfNotExists(db, 'derivatives_market_summary_daily', 'pcr_oi_all_pctile_1y', 'REAL');
  addColumnIfNotExists(
    db,
    'derivatives_participant_summary_daily',
    'fii_net_exposure_pctile_2y',
    'REAL',
  );

  // New columns on instruments
  addColumnIfNotExists(db, 'instruments', 'industry', 'TEXT');
  addColumnIfNotExists(db, 'instruments', 'market_cap_band', 'TEXT');
  addColumnIfNotExists(db, 'instruments', 'instrument_type', "TEXT NOT NULL DEFAULT 'equity'");
  addColumnIfNotExists(db, 'instruments', 'index_category', 'TEXT');
  addColumnIfNotExists(db, 'instruments', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfNotExists(db, 'instruments', 'as_of_date', 'TEXT');
  // Per-symbol price source (plan nse-index-history A1): 'yahoo' | 'bhavcopy' | 'nse_index'
  addColumnIfNotExists(db, 'instruments', 'price_source', 'TEXT');
  addColumnIfNotExists(db, 'instruments', 'source_key', 'TEXT');

  // Consecutive trading days Yahoo missed but the bhavcopy had (A4)
  addColumnIfNotExists(db, 'sync_meta', 'yahoo_miss_streak', 'INTEGER NOT NULL DEFAULT 0');
  db.exec(SQL_CREATE_SOURCE_SWITCHES);

  // New columns on ohlcv_daily
  addColumnIfNotExists(db, 'ohlcv_daily', 'adj_factor', 'REAL');
  addColumnIfNotExists(db, 'ohlcv_daily', 'delivery_qty', 'INTEGER');
  addColumnIfNotExists(db, 'ohlcv_daily', 'delivery_pct', 'REAL');
}

export interface InstrumentSeedRow {
  symbol: string;
  name: string;
  exchange?: string;
  sector?: string | null;
  industry?: string | null;
  isin?: string | null;
  market_cap_band?: string | null;
  instrument_type?: string;
  index_category?: string | null;
  is_active?: number;
  as_of_date?: string | null;
  price_source?: PriceSource | null;
  source_key?: string | null;
}

export type PriceSource = 'yahoo' | 'bhavcopy' | 'nse_index';

export interface IndexConstituentSeedRow {
  index_symbol: string;
  member_symbol: string;
  weight?: number | null;
  as_of_date: string;
}

export interface SavedScanRow {
  scan_id: string;
  name: string;
  category: string;
  description?: string | null;
  sql_template: string;
  tags?: string[] | null;
  is_builtin?: number;
}

export interface FiiDiiDbRow {
  date: string;
  fii_buy: number;
  fii_sell: number;
  fii_net: number;
  dii_buy: number;
  dii_sell: number;
  dii_net: number;
}

export interface DerivativesFuturesDbRow {
  trade_date: string;
  underlying: string;
  expiry_date: string;
  contract_month: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  settlement_price: number | null;
  volume: number | null;
  turnover: number | null;
  open_interest: number | null;
  oi_change: number | null;
  lot_size: number | null;
  spot_close: number | null;
  basis_points: number | null;
  basis_pct: number | null;
  source: string;
  source_ref: string | null;
  fetched_at: string;
  quality_flag: string;
}

export interface DerivativesParticipantOiDbRow {
  trade_date: string;
  participant_type: string;
  instrument_bucket: string;
  long_contracts: number | null;
  short_contracts: number | null;
  net_contracts: number | null;
  long_short_ratio: number | null;
  source: string;
  source_ref: string | null;
  fetched_at: string;
  quality_flag: string;
}

export interface DerivativesOptionsDbRow {
  trade_date: string;
  underlying: string;
  expiry_date: string;
  strike: number;
  option_type: string;
  close: number | null;
  settlement_price: number | null;
  volume: number | null;
  open_interest: number | null;
  oi_change: number | null;
  implied_volatility: number | null;
  parser_version: string | null;
  source: string;
  source_ref: string | null;
  fetched_at: string;
  quality_flag: string;
}

export interface DerivativesMarketSummaryDbRow {
  trade_date: string;
  underlying: string;
  futures_price_change_pct: number | null;
  futures_oi_change_pct: number | null;
  futures_positioning_state: string | null;
  positioning_state_basis: string | null;
  futures_basis_points: number | null;
  futures_basis_pct: number | null;
  days_to_expiry: number | null;
  expiry_week: number | null;
  /** Near-contract OI as % of that day's total OI across expiries (Phase 3). */
  rollover_pct: number | null;
  pcr_oi_near: number | null;
  pcr_oi_all: number | null;
  /** Trailing-1y percentile of pcr_oi_all (Phase 3). */
  pcr_oi_all_pctile_1y: number | null;
  pcr_volume: number | null;
  atm_iv: number | null;
  atm_iv_change: number | null;
  /** Trailing-1y percentile of atm_iv (Phase 3). */
  atm_iv_pctile_1y: number | null;
  highest_call_oi_strike: number | null;
  highest_put_oi_strike: number | null;
  largest_fresh_call_oi_strike: number | null;
  largest_fresh_put_oi_strike: number | null;
  max_pain: number | null;
  call_unwinding_above_spot: number | null;
  put_unwinding_below_spot: number | null;
  notes: string | null;
}

export interface DerivativesParticipantSummaryDbRow {
  trade_date: string;
  fii_index_fut_net: number | null;
  fii_index_fut_ls_ratio: number | null;
  fii_index_fut_net_chg_1d: number | null;
  fii_index_fut_net_chg_5d: number | null;
  fii_index_fut_net_chg_20d: number | null;
  fii_net_notional_cr: number | null;
  fii_net_exposure_pctile_1y: number | null;
  /** Trailing-2y (≤504 obs, min 400) percentile of fii_net_notional_cr (Phase 3). */
  fii_net_exposure_pctile_2y: number | null;
  fii_index_opt_net_calls: number | null;
  fii_index_opt_net_puts: number | null;
  client_index_fut_net: number | null;
  pro_index_fut_net: number | null;
  positioning_bias: string | null;
  squeeze_risk: string | null;
  confidence: string | null;
  notes: string | null;
}

export interface CorporateActionDbRow {
  symbol: string;
  ex_date: string;
  purpose: string;
  value: string | null;
}

export interface BulkBlockDealDbRow {
  id: number;
  date: string;
  symbol: string;
  client_name: string;
  deal_type: string;
  trade_type: string;
  quantity: number;
  price: number;
}
