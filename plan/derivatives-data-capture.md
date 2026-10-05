# NSE Derivatives Data Capture & Storage — Plan

> Status: implemented through Phase 3, 2026-10-05 (Phases 1 and 2 in full;
> Phase 3 items 1, 2 and 4 built, items 3 and 5 recorded as not-built decisions
> — see "Phased Build Plan"). Supersedes the original brief draft.
> Target: `tools-nse-market-data`, built against the existing
> `src/nse-archive.ts` fetch layer and `src/schema.ts` migration pattern.

## Objective

Build an end-of-day (EOD) derivatives data layer for **Nifty** and **Bank Nifty** that improves market-regime and swing-trade deployment decisions.

This is **not** a standalone options-trading system. Price trend, market breadth, sector leadership, and VIX remain primary. Derivatives positioning is a confirmation layer that answers:

> Is institutional positioning supporting the current market move, or fighting it?

---

## Fit with the existing system

The brief's "Benchmark and Regime Context" section is **already built** — no new capture work:

| Needed | Already in `market.db` |
|---|---|
| Nifty 50 / Bank Nifty OHLC | `ohlcv_daily` (`^NSEI`, `^NSEBANK`), synced daily |
| Midcap / Smallcap performance | `ohlcv_daily` (`^CNXMC150`, `^CNXSC250`, …) |
| India VIX close | `market_state_daily.india_vix` (also `^INDIAVIX` in `ohlcv_daily`) |
| Advance-decline, % above 50/200-DMA, new highs/lows | `market_state_daily` |
| FII/DII cash flows | `fii_dii_daily` |
| Sector rotation | `sector_state_daily` |

The derivatives layer therefore adds exactly three raw tables and two derived tables, and reuses:

- `src/nse-archive.ts` — host fallback (`nsearchives` → `archives`), 500 ms spacing, 404 = holiday/not-yet-published, retry-then-stop semantics, and the on-disk raw-file cache pattern (`~/.ethos/market-data/nse-bhavcopy/` → add `nse-fo-bhavcopy/` and `nse-participant-oi/`).
- `src/schema.ts` — STRICT tables, `schema_version` migrations, `addColumnIfNotExists`.
- `src/tools.ts` / `src/cli.ts` — Ethos tool wrappers and the daily sync entry point.

**Spot closes** for basis come from our own `ohlcv_daily` (`^NSEI`, `^NSEBANK`) — never from a second source, so basis is internally consistent.

---

## Core Principles

1. **Store raw data separately from derived signals.**
2. **Use official NSE EOD reports as the source of truth.**
3. **Save data as point-in-time observations**: records carry `trade_date`, `fetched_at`, source reference, and quality status.
4. **Track changes, not only levels.** A large OI number alone has little meaning; 1-day, 5-day, and 20-day changes matter.
5. **Do not use derivatives data alone to predict direction.** Confirm it with Nifty price structure, breadth, VIX, and participation.
6. **Start narrow**: Nifty and Bank Nifty, EOD only, front-month futures and participant positioning. Add option-chain depth later.
7. **Derive expiry structure from the data, not from a calendar.** NSE has changed expiry weekdays and discontinued weeklies repeatedly (Bank Nifty weeklies ended Nov 2024; index expiry day moved to Tuesday in 2025). Never hardcode "last Thursday" — classify `near`/`next`/`far` by sorting the distinct `expiry_date` values actually present in that day's file.
8. **Compare positioning across time in notional terms, not contract counts.** SEBI/NSE revise lot sizes (Nifty 50→25→75; Bank Nifty 25→15→35). A 1-year percentile computed on raw contract counts breaks silently at every revision. Store lot size per contract-day and compute percentiles on `contracts × lot_size × close`.

---

## Official Data Sources

### 1. NSE F&O Bhavcopy (UDiFF format)

```
https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_{YYYYMMDD}_F_0000.csv.zip
```

Same naming scheme as the CM bhavcopy we already ingest (`src/bhavcopy.ts`); the pre-2024 legacy `fo{DDMMMYYYY}bhav.csv.zip` format is only needed if we backfill beyond the UDiFF cutover (we won't — 2 years of UDiFF history is enough).

Filter rows by `FinInstrmTp`:
- `IDF` — index futures (keep `TckrSymb` ∈ {NIFTY, BANKNIFTY})
- `IDO` — index options (Phase 2, same symbols)
- `STF` / `STO` — stock derivatives (ignored)

Columns we consume: `TradDt`, `TckrSymb`, `XpryDt`, `StrkPric`, `OptnTp` (CE/PE), `OpnPric`, `HghPric`, `LwPric`, `ClsPric`, `LastPric`, `SttlmPric`, `OpnIntrst`, `ChngInOpnIntrst`, `TtlTradgVol`, `TtlTrfVal`, `NewBrdLotQty` (lot size).

**Verify on the first downloaded file** (day-one task): exact header spellings, whether `NewBrdLotQty` is populated for index futures, and the units of `OpnIntrst` (contracts). Write the parser against the real file, pin a fixture in tests.

**What it does NOT contain:** implied volatility. Any IV we store is computed by us (Black-76 from settlement price, expiry, strike, and futures close) and must be labeled as derived, with `parser_version` recorded. Phase 2 concern.

### 2. NSE Participant-Wise Open Interest Report

```
https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_{DDMMYYYY}.csv
```

Participant categories: `Client`, `DII`, `FII`, `Pro`, plus a `TOTAL` row (skip or store for validation — long and short totals must balance across participants).

Actual columns (contracts, long and short per bucket): Future Index, Future Stock, Option Index Call, Option Index Put, Option Stock Call, Option Stock Put, plus Total Long/Short Contracts. Parsing notes: the file has a preamble/two-line header and comma-formatted numbers.

**What it does NOT contain:** notional values. The original brief's `long_notional`/`short_notional` fields would never populate from this source — **dropped from the schema**. (If notional is ever wanted, the separate FII derivatives statistics report carries ₹ values, FII-only. Phase 3 at most.)

**Interpretation limits (important):**
- Buckets are **aggregate across all index contracts** — Nifty + Bank Nifty + FinNifty + Midcap Select + Next 50 combined. This is index-derivatives risk appetite, not a Nifty-only FII position. The derived table is therefore keyed by `trade_date` alone, **not** per-underlying.
- Option long/short are **position counts, not deltas**. FII "Option Index Put Long" rising can be hedging or bearishness; read it jointly with futures.

### 3. Publication timing

Both files land in the evening; exact times vary (bhavcopy typically ~7–9 PM IST, participant OI similar). Do not design around a fixed hour: the sync is **idempotent catch-up** — on every run, fetch all missing trade dates (the existing `fetchArchiveRange` + `rememberMissing` pattern), so a file that lands late is simply picked up on the next run. Schedule the daily run ~8 PM IST; a second run next morning backstops stragglers.

---

## Data to Capture

### A. Benchmark and regime context

Already captured (see "Fit with the existing system"). No new work.

### B. Nifty and Bank Nifty futures

Store **all expiries** present in the file (it's 3–4 rows per underlying per day); derive primary signals from the front-month contract.

| Field | Description |
|---|---|
| `trade_date` | Trading date (TEXT `YYYY-MM-DD`, repo convention) |
| `underlying` | `NIFTY` or `BANKNIFTY` |
| `expiry_date` | Contract expiry |
| `contract_month` | `near` / `next` / `far` — derived by sorting that day's expiries |
| `open, high, low, close` | Daily futures price action |
| `settlement_price` | Official EOD settlement |
| `volume` | Contracts traded |
| `turnover` | `TtlTrfVal` — keeps notional math honest |
| `open_interest` | Outstanding contracts |
| `oi_change` | `ChngInOpnIntrst` as reported |
| `lot_size` | Board lot for this contract-day (see Principle 8) |
| `spot_close` | Underlying index close from `ohlcv_daily` |
| `basis_points` | `settlement − spot` in index points |
| `basis_pct` | Same, as % of spot (comparable across index levels) |
| `source, source_ref, fetched_at, quality_flag` | Auditability |

#### Derived futures classification

| Futures Price Change | OI Change | Interpretation |
|---|---|---|
| Up | Up | Long build-up |
| Down | Up | Short build-up |
| Up | Down | Short covering |
| Down | Down | Long unwinding |

**Expiry-week rule:** in the 3–4 sessions before expiry, near-month OI mechanically collapses and next-month OI swells (rollover), which makes single-contract classification garbage. During that window, classify on **near + next combined OI change** against front-month price change. Flag rows where this rule applied (`positioning_state_basis = 'combined'`).

### C. Participant-wise positioning

One row per `(trade_date, participant_type, bucket)`. Capture **all** buckets including stock futures/options — it's 4 participants × 6 buckets per day, negligible storage, and stock-derivative positioning is occasionally informative.

| Field | Description |
|---|---|
| `trade_date` | Trading date |
| `participant_type` | `FII`, `DII`, `PRO`, `CLIENT` |
| `instrument_bucket` | `INDEX_FUTURES`, `INDEX_CALLS`, `INDEX_PUTS`, `STOCK_FUTURES`, `STOCK_CALLS`, `STOCK_PUTS` |
| `long_contracts`, `short_contracts` | As reported |
| `net_contracts` | Derived: long − short (deterministic from same row, stored for query convenience) |
| `long_short_ratio` | Derived: long / short (NULL when short = 0) |
| `source, source_ref, fetched_at, quality_flag` | Auditability |

Derived history (lives in the participant summary table, not here):

- 1-day / 5-day / 20-day net-position change per participant × bucket
- 5-day and 20-day L/S-ratio changes
- 1-year percentile of FII net index-futures exposure — computed on **notional-equivalent** (`net_contracts × prevailing Nifty-futures lot × Nifty close` is a reasonable proxy; document the formula in code)
- `CLIENT` net index futures as a contrarian cross-check (retail is usually positioned opposite the eventual move at extremes)

### D. Option chain (Phase 2)

EOD option rows from the same UDiFF bhavcopy (`FinInstrmTp = 'IDO'`), near expiries only at first. Retention control: keep strikes within ±10% of spot; summarize the rest into the daily summary before discarding (or keep all — measure the row count on real files before deciding; Nifty weekly chains are wide).

| Field | Description |
|---|---|
| `trade_date`, `underlying`, `expiry_date`, `strike`, `option_type` | Key |
| `close`, `settlement_price` | EOD prices |
| `volume`, `open_interest`, `oi_change` | Participation and positioning |
| `implied_volatility` | **Computed** (Black-76 on settlement), nullable, `parser_version` recorded |
| `source, source_ref, fetched_at, quality_flag` | Auditability |

#### Derived option summary (per underlying per day)

- PCR by OI — computed **twice**: nearest expiry, and all expiries combined. Nifty has weekly expiries, Bank Nifty monthly-only; a single undifferentiated PCR mixes different animals.
- PCR by volume (all expiries)
- ATM IV and daily change (nearest expiry, strike closest to spot)
- Highest call-OI / put-OI strikes (nearest expiry)
- Largest **fresh** call/put OI additions (by `oi_change`, not level)
- Call unwinding above spot / put unwinding below spot
- Max pain — low-priority expiry reference only
- `days_to_expiry` and an `expiry_week` flag, so downstream readers can discount expiry distortion

Focus on **changes in OI**, not static OI walls.

---

## Database Tables

Conventions (non-negotiable, repo-wide): STRICT tables, `TEXT` dates (`YYYY-MM-DD` — SQLite has no `DATE` type under STRICT), `INTEGER` for contract counts and volume, `REAL` for prices. Added via a `schema_version` migration in `src/schema.ts`.

### 1. `derivatives_futures_daily` (raw, Phase 1)

```sql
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
CREATE INDEX IF NOT EXISTS idx_fut_underlying_date
    ON derivatives_futures_daily (underlying, trade_date);
```

### 2. `derivatives_participant_oi_daily` (raw, Phase 1)

```sql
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
```

### 3. `derivatives_options_daily` (raw, Phase 2)

```sql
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
```

### 4. `derivatives_market_summary_daily` (derived, per underlying)

Futures and options read for one index. **No FII columns here** — participant data is aggregate across all index contracts and cannot be attributed per-underlying (the original draft keyed FII fields by underlying, which would have duplicated identical values across NIFTY and BANKNIFTY rows and implied a precision the source doesn't have).

```sql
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
```

### 5. `derivatives_participant_summary_daily` (derived, per date)

Institutional-positioning read for the whole index complex. Feeds the market brief alongside table 4.

```sql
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
```

---

## Storage and Data-Governance Rules

1. **Raw tables are append-only in spirit, upsert in mechanism.** Each ingestion upserts on the primary key; a re-fetch of the same date overwrites the row **only** while updating `fetched_at`/`quality_flag` (`preliminary` → `final` → `corrected`). History is never deleted.
2. **Derived tables are reproducible.** They may be recomputed wholesale when formulae improve; raw tables never change for that reason.
3. Every row stores `source`, `source_ref` (the exact filename), `fetched_at`; options rows add `parser_version` because IV is computed.
4. Only final EOD data in these tables. No intraday snapshots mixed in.
5. **Keep the raw downloaded files**, gzipped, in `~/.ethos/market-data/nse-fo-bhavcopy/` and `~/.ethos/market-data/nse-participant-oi/` — same pattern as the existing `nse-bhavcopy/` cache (including the `.404` marker files for known-missing days). Parsers can always be rerun.
6. Missing days (holiday vs fetch failure) are distinguished exactly as `nse-archive.ts` already does: 404 = `missing` (expected), network/5xx = retry then hard stop so the gap is loud, not silent.
7. Indexes on `(underlying, trade_date)` for the futures table; the PKs cover the rest.

---

## Daily Ingestion Workflow

Runs as part of the existing daily sync (CLI + Ethos tool), ~8:00 PM IST, plus morning backstop. Every step is a catch-up over missing dates, not a single-shot fetch:

```text
 1. Determine missing trade dates (last ingested → today) per source
 2. Fetch F&O bhavcopy zip(s); cache raw file; validate: file date matches,
    expected columns present, IDF row count for NIFTY/BANKNIFTY ≥ 3 each
 3. Parse and upsert futures → derivatives_futures_daily
 4. (Phase 2) Parse and upsert index options → derivatives_options_daily
 5. Fetch participant OI csv(s); cache raw file; validate: 4 participant rows
    + TOTAL, long/short totals balance
 6. Upsert → derivatives_participant_oi_daily
 7. Join futures with ohlcv_daily spot; compute basis
 8. Classify price–OI state (expiry-week combined rule when applicable)
 9. Compute 1D/5D/20D participant changes, notional-normalized percentile
10. Upsert both summary tables
11. (Phase 2) PCR / IV / OI-concentration summary
12. Surface in the daily market brief / dashboard
13. Log per-source: dates processed, rows, validation failures
```

**Backfill (part of Phase 1):** ingest ~2 years of history for both sources from the NSE archives before going live. Without it, the 20-day changes and 1-year percentile are meaningless for months. The archive fetcher's range + spacing machinery already supports this.

---

## How We Use the Data

### Decision hierarchy

```text
1. Market trend and price structure
2. Breadth and participation
3. VIX / risk appetite
4. Sector leadership
5. Futures price + OI state
6. FII index-derivatives positioning
7. Options positioning as tactical context
```

### Constructive deployment conditions

Increase swing exposure only when multiple conditions align:

- Nifty price structure is constructive or repairing.
- Breadth improves; preferably three constructive breadth days before broad deployment.
- Nifty futures show long build-up or credible short covering after a base.
- FII index-futures net exposure is improving over 3–5 days.
- VIX is stable or falling.
- Sector leadership is broad enough to support stock selection.
- Breakouts hold and volume confirms.

### Defensive conditions

Reduce exposure when conditions cluster negatively:

- Nifty falls while futures OI rises: short build-up.
- FII index-futures positioning deteriorates persistently.
- Breadth weakens and new lows expand.
- VIX rises.
- Important put-support zones unwind or fail (Phase 2).
- Strong individual stocks begin failing breakouts.

### Core interpretation rules

> Positioning is a confirmation and risk-context layer. Price and breadth decide whether capital is deployed.

> During expiry week, discount futures OI signals (rollover noise) and option OI walls (they expire). The `expiry_week` flag exists so every consumer can apply this discount mechanically.

---

## Phased Build Plan

### Phase 1 — Highest value / lowest complexity — IMPLEMENTED

1. ✅ F&O UDiFF bhavcopy fetch + parse (futures only), reusing `nse-archive.ts`; fixture test pinned to a real downloaded file.
2. ✅ Participant-wise OI fetch + parse.
3. ✅ Schema migration: tables 1, 2, 4 (futures-only columns), 5.
4. ✅ 2-year backfill for both sources.
5. ✅ Price–OI classification with the expiry-week combined rule.
6. ✅ 1D/5D/20D FII changes + notional-normalized 1-year percentile.
7. ✅ Summary upserts + a concise market-brief block (tool + CLI output).

### Phase 2 — Options context — IMPLEMENTED

1. ✅ Index-option ingestion from the same bhavcopy (retention decided: nearest two expiries, strikes within ±10% of spot; the full chain is summarized in memory before pruning).
2. ✅ Black-76 IV computation (`parser_version`ed), PCR near/all, ATM IV, fresh OI additions/unwindings.
3. ✅ Tactical support/resistance context and expiry-week risk flags in the brief and `nse_get_derivatives`.

### Phase 3 — Advanced enhancements

1. ✅ Longer percentile models for positioning extremes — `atm_iv_pctile_1y` and `pcr_oi_all_pctile_1y` on the market summary (trailing ≤252 observations), `fii_net_exposure_pctile_2y` on the participant summary (trailing ≤504 observations, minimum 400 — silent until history grows past ~400 sessions).
2. ✅ Roll-adjusted continuous futures series (`getContinuousFuturesSeries`, surfaced via the tool's `series_days` param; back-ratio adjustment, real print kept alongside) and rollover-percent tracking (`rollover_pct` = near-contract OI / total OI across that day's expiries).
3. ❌ FII derivatives statistics report (₹ notional) — RECORDED DECISION (2026-10-05): not built. Its own condition — "if the contract-based proxy proves insufficient" — has not been met: the lot-normalized notional percentile behaves correctly across the 2-year backfill, including SEBI lot revisions. Reopen only if the proxy demonstrably diverges from the official ₹ figures in a way that changes a positioning read.
4. ✅ Divergence flags when positioning, breadth, and price structure materially diverge — `detectPositioningDivergences` (five mechanical constant-thresholded rules), computed on read in `nse_get_derivatives` and the market brief, never stored. Alerting stays pull-based; no push channel was requested.
5. ❌ Intraday snapshots — RECORDED DECISION (2026-10-05): not built. The condition — tactical timing as an explicit requirement — has not been met, and the EOD-only principle (governance rule 4) stands. Reopen only if an explicit intraday-timing requirement arrives, and then as a separate store, never mixed into these EOD tables.

**Governance note (reproducibility of option summaries).** The option-summary columns on `derivatives_market_summary_daily` are reproducible from the CACHED raw bhavcopy files (`~/.ethos/market-data/nse-fo-bhavcopy/`) by re-running the options sync — NOT from the pruned `derivatives_options_daily` subset, which retains only the nearest two expiries within ±10% of spot. The cache, not the DB subset, is the archive.

---

## What Not to Build

- Tick-by-tick option data
- Full stock-option chain coverage
- Dealer gamma/vanna models
- Broker-specific client positioning
- Paid intraday historical OI datasets
- A derivatives-only buy/sell engine
- Max-pain-based trading rules
- Scraping the live `nseindia.com/option-chain` JSON for "EOD" IV — it's an intraday snapshot behind cookie/session games; it violates the EOD-only principle and is operationally fragile. Computed IV from the bhavcopy is reproducible.

The edge remains: **market regime + breadth + sector leadership + liquid Stage 2 stocks with proper entries**.

---

## Desired Daily Output

| Signal | Example read |
|---|---|
| Nifty trend | Constructive / weak / below key MAs |
| Breadth | Improving / weak / deteriorating |
| Nifty futures | Long build / short build / short covering / long unwinding (± expiry-week caveat) |
| FII index positioning | Adding longs / adding shorts / reducing exposure; 1-y percentile |
| Retail (Client) positioning | Crowded short / crowded long / neutral |
| Options context (Phase 2) | Fresh put support / fresh call supply / neutral |
| VIX | Falling / stable / rising |
| Deployment stance | Increase / maintain / reduce exposure |

## Final Principle

The system should answer one practical question:

> Is this a confirmed, institutionally supported environment to deploy swing capital — or a tape where capital preservation and selective probes are the correct response?
