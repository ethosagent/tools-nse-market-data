import type { Database } from 'node-sqlite3-wasm';
import _pkg from 'node-sqlite3-wasm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../schema';

const { Database: DatabaseCtor } = _pkg;

describe('derivatives schema (Phases 1 + 2)', () => {
  let db: Database;

  beforeEach(() => {
    db = new DatabaseCtor(':memory:');
    migrate(db);
  });

  afterEach(() => {
    db.close();
  });

  function tableNames(): string[] {
    const stmt = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'");
    const names = (stmt.all() as Array<{ name: string }>).map((r) => r.name);
    stmt.finalize();
    return names;
  }

  it('creates all five derivatives tables, the Phase 2 options table included', () => {
    const names = tableNames();
    expect(names).toContain('derivatives_futures_daily');
    expect(names).toContain('derivatives_participant_oi_daily');
    expect(names).toContain('derivatives_options_daily');
    expect(names).toContain('derivatives_market_summary_daily');
    expect(names).toContain('derivatives_participant_summary_daily');
  });

  it('adds the Phase 2 unwinding columns to derivatives_market_summary_daily', () => {
    const stmt = db.prepare('PRAGMA table_info("derivatives_market_summary_daily")');
    const cols = (stmt.all() as Array<{ name: string }>).map((c) => c.name);
    stmt.finalize();
    expect(cols).toContain('call_unwinding_above_spot');
    expect(cols).toContain('put_unwinding_below_spot');
  });

  it('creates the futures (underlying, trade_date) index', () => {
    const stmt = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'");
    const names = (stmt.all() as Array<{ name: string }>).map((r) => r.name);
    stmt.finalize();
    expect(names).toContain('idx_fut_underlying_date');
  });

  it('accepts a valid row in each table (STRICT pins the column types)', () => {
    const futures = db.prepare(
      `INSERT INTO derivatives_futures_daily
         (trade_date, underlying, expiry_date, contract_month,
          open, high, low, close, settlement_price, volume, turnover,
          open_interest, oi_change, lot_size, spot_close, basis_points, basis_pct,
          source, source_ref, fetched_at, quality_flag)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    futures.run([
      '2026-10-01',
      'NIFTY',
      '2026-10-27',
      'near',
      22630,
      22702.4,
      22321,
      22530.3,
      22530.3,
      89334,
      130664618181.5,
      19155955,
      1140880,
      65,
      22421.95,
      108.35,
      0.48,
      'nse_fo_bhavcopy',
      'BhavCopy_NSE_FO_0_0_0_20261001_F_0000.csv.zip',
      '2026-10-01T20:00:00Z',
      'final',
    ]);
    futures.finalize();

    const participant = db.prepare(
      `INSERT INTO derivatives_participant_oi_daily
         (trade_date, participant_type, instrument_bucket, long_contracts, short_contracts,
          net_contracts, long_short_ratio, source, source_ref, fetched_at, quality_flag)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    participant.run([
      '2026-10-01',
      'FII',
      'INDEX_FUTURES',
      29605,
      339779,
      -310174,
      0.0871,
      'nse_participant_oi',
      'fao_participant_oi_01102026.csv',
      '2026-10-01T20:00:00Z',
      'final',
    ]);
    participant.finalize();

    const options = db.prepare(
      `INSERT INTO derivatives_options_daily
         (trade_date, underlying, expiry_date, strike, option_type,
          close, settlement_price, volume, open_interest, oi_change,
          implied_volatility, parser_version, source, source_ref, fetched_at, quality_flag)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    options.run([
      '2026-10-01',
      'NIFTY',
      '2026-10-19',
      22400,
      'CE',
      339.8,
      339.8,
      2000,
      15000,
      2500,
      0.1499,
      'black76-r0/1',
      'nse_fo_bhavcopy',
      'BhavCopy_NSE_FO_0_0_0_20261001_F_0000.csv.zip',
      '2026-10-01T20:00:00Z',
      'final',
    ]);
    options.finalize();

    const marketSummary = db.prepare(
      `INSERT INTO derivatives_market_summary_daily
         (trade_date, underlying, futures_price_change_pct, futures_oi_change_pct,
          futures_positioning_state, positioning_state_basis, futures_basis_points,
          futures_basis_pct, days_to_expiry, expiry_week, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    marketSummary.run([
      '2026-10-01',
      'NIFTY',
      -0.78,
      6.33,
      'short_buildup',
      'single',
      108.35,
      0.48,
      26,
      0,
      null,
    ]);
    marketSummary.finalize();

    const participantSummary = db.prepare(
      `INSERT INTO derivatives_participant_summary_daily
         (trade_date, fii_index_fut_net, fii_index_fut_ls_ratio, fii_index_fut_net_chg_1d,
          fii_index_fut_net_chg_5d, fii_index_fut_net_chg_20d, fii_net_notional_cr,
          fii_net_exposure_pctile_1y, fii_index_opt_net_calls, fii_index_opt_net_puts,
          client_index_fut_net, pro_index_fut_net, positioning_bias, squeeze_risk,
          confidence, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    participantSummary.run([
      '2026-10-01',
      -310174,
      0.0871,
      -5000,
      -20000,
      -80000,
      -45421.2,
      3.5,
      -431465,
      666578,
      249812,
      27105,
      'opposed',
      'short_squeeze',
      'medium',
      null,
    ]);
    participantSummary.finalize();

    const count = (table: string): number => {
      const stmt = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`);
      const n = (stmt.get() as { n: number }).n;
      stmt.finalize();
      return n;
    };
    expect(count('derivatives_futures_daily')).toBe(1);
    expect(count('derivatives_participant_oi_daily')).toBe(1);
    expect(count('derivatives_options_daily')).toBe(1);
    expect(count('derivatives_market_summary_daily')).toBe(1);
    expect(count('derivatives_participant_summary_daily')).toBe(1);
  });

  it('rejects a type mismatch (STRICT)', () => {
    expect(() =>
      db.exec(
        `INSERT INTO derivatives_participant_oi_daily
           (trade_date, participant_type, instrument_bucket, long_contracts,
            short_contracts, source, fetched_at)
         VALUES ('2026-10-01', 'FII', 'INDEX_FUTURES', 'lots', 2, 's', 't')`,
      ),
    ).toThrow();
  });
});
