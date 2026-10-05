// NSE F&O Bhavcopy (UDiFF format) — one zip per trading day covering every NSE
// derivatives contract. Phase 1 consumes index futures (FinInstrmTp = IDF) for
// NIFTY and BANKNIFTY only; Phase 2 adds index options (IDO) from the SAME file.
//   https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_{YYYYMMDD}_F_0000.csv.zip
//
// Fetch semantics are nse-archive.ts's: 404 = holiday/not yet published, retry-then-stop,
// host fallback, request spacing. The raw extracted CSV is cached gzipped as
// `fo_{YYYYMMDD}.csv.gz` with the shared `.404` marker for known-missing days.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { extractCsvFromZip } from './bhavcopy';
import { fetchNseArchive, isKnownMissing, rememberMissing } from './nse-archive';

/** One index-futures contract row, straight from the file (no derived fields). */
export interface FoFuturesRow {
  tradeDate: string; // TradDt, YYYY-MM-DD
  underlying: string; // TckrSymb: NIFTY | BANKNIFTY
  expiryDate: string; // XpryDt, YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  settlementPrice: number;
  volume: number; // TtlTradgVol, contracts
  turnover: number; // TtlTrfVal
  openInterest: number; // OpnIntrst, contracts
  oiChange: number; // ChngInOpnIntrst, may be negative
  lotSize: number; // NewBrdLotQty
  underlyingPrice: number; // UndrlygPric — spot close fallback
}

/** Index futures underlyings captured in Phase 1. Exact match — the file also carries
 *  FINNIFTY, MIDCPNIFTY, NIFTYNXT50 and NIFTYFPI (which starts with "NIFTY"). */
const FO_UNDERLYINGS = ['NIFTY', 'BANKNIFTY'] as const;

/** A malformed file with fewer rows than this per underlying is loud, not silent. */
const MIN_ROWS_PER_UNDERLYING = 3;

const CONSUMED_COLUMNS = [
  'TradDt',
  'FinInstrmTp',
  'TckrSymb',
  'XpryDt',
  'OpnPric',
  'HghPric',
  'LwPric',
  'ClsPric',
  'SttlmPric',
  'OpnIntrst',
  'ChngInOpnIntrst',
  'TtlTradgVol',
  'TtlTrfVal',
  'NewBrdLotQty',
  'UndrlygPric',
] as const;

function toNum(v: string | undefined): number {
  const n = parseFloat(v ?? '');
  return Number.isFinite(n) ? n : 0;
}

function toInt(v: string | undefined): number {
  return Math.round(toNum(v));
}

/**
 * Parse one day's F&O UDiFF bhavcopy into NIFTY/BANKNIFTY futures rows.
 * Columns are resolved by header name, never by position. Throws when a consumed
 * column is missing, when a data row's TradDt disagrees with `date`, or when an
 * underlying has fewer than 3 rows (a malformed file must be loud).
 */
export function parseFoBhavcopy(csv: string, date: string): FoFuturesRow[] {
  const lines = csv.replace(/^﻿/, '').split(/\r?\n/);
  const header = (lines[0] ?? '').split(',').map((h) => h.trim());
  const idx = new Map<string, number>(header.map((name, i) => [name, i]));

  const missing = CONSUMED_COLUMNS.filter((c) => !idx.has(c));
  if (missing.length > 0) {
    throw new Error(`F&O bhavcopy ${date}: header is missing column(s) ${missing.join(', ')}`);
  }
  const col = (cols: string[], name: string): string | undefined =>
    cols[idx.get(name) ?? -1]?.trim();

  const rows: FoFuturesRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = (lines[i] ?? '').split(',');
    if (cols.length < 5) continue; // blank/short trailing line
    if (col(cols, 'FinInstrmTp') !== 'IDF') continue;
    const underlying = col(cols, 'TckrSymb') ?? '';
    if (!FO_UNDERLYINGS.includes(underlying as (typeof FO_UNDERLYINGS)[number])) continue;
    const tradeDate = col(cols, 'TradDt') ?? '';
    if (tradeDate !== date) {
      throw new Error(`F&O bhavcopy ${date}: row has TradDt ${tradeDate} (expected ${date})`);
    }
    rows.push({
      tradeDate,
      underlying,
      expiryDate: col(cols, 'XpryDt') ?? '',
      open: toNum(col(cols, 'OpnPric')),
      high: toNum(col(cols, 'HghPric')),
      low: toNum(col(cols, 'LwPric')),
      close: toNum(col(cols, 'ClsPric')),
      settlementPrice: toNum(col(cols, 'SttlmPric')),
      volume: toInt(col(cols, 'TtlTradgVol')),
      turnover: toNum(col(cols, 'TtlTrfVal')),
      openInterest: toInt(col(cols, 'OpnIntrst')),
      oiChange: toInt(col(cols, 'ChngInOpnIntrst')),
      lotSize: toInt(col(cols, 'NewBrdLotQty')),
      underlyingPrice: toNum(col(cols, 'UndrlygPric')),
    });
  }

  for (const u of FO_UNDERLYINGS) {
    const count = rows.filter((r) => r.underlying === u).length;
    if (count < MIN_ROWS_PER_UNDERLYING) {
      throw new Error(
        `F&O bhavcopy ${date}: only ${count} ${u} futures row(s) (expected at least ${MIN_ROWS_PER_UNDERLYING})`,
      );
    }
  }
  return rows;
}

/** One index-option contract row (Phase 2), straight from the file. */
export interface FoOptionRow {
  tradeDate: string; // TradDt, YYYY-MM-DD
  underlying: string; // TckrSymb: NIFTY | BANKNIFTY
  expiryDate: string; // XpryDt, YYYY-MM-DD
  strike: number; // StrkPric
  optionType: 'CE' | 'PE'; // OptnTp
  close: number;
  settlementPrice: number;
  volume: number; // TtlTradgVol, contracts
  openInterest: number; // OpnIntrst, contracts
  oiChange: number; // ChngInOpnIntrst, may be negative
  underlyingPrice: number; // UndrlygPric — spot close fallback
}

const OPTION_CONSUMED_COLUMNS = [
  'TradDt',
  'FinInstrmTp',
  'TckrSymb',
  'XpryDt',
  'StrkPric',
  'OptnTp',
  'ClsPric',
  'SttlmPric',
  'OpnIntrst',
  'ChngInOpnIntrst',
  'TtlTradgVol',
  'UndrlygPric',
] as const;

/**
 * Parse one day's F&O UDiFF bhavcopy into NIFTY/BANKNIFTY index-option rows
 * (FinInstrmTp = 'IDO'), same header-map approach as parseFoBhavcopy. Throws
 * when a consumed column is missing, when a row's TradDt disagrees with `date`,
 * or when a file that carries IDF (futures) rows has ZERO index-option rows for
 * both underlyings — a format break must be loud, not an empty day. There is no
 * per-underlying minimum row count: chain width varies by expiry calendar.
 */
export function parseFoOptions(csv: string, date: string): FoOptionRow[] {
  const lines = csv.replace(/^﻿/, '').split(/\r?\n/);
  const header = (lines[0] ?? '').split(',').map((h) => h.trim());
  const idx = new Map<string, number>(header.map((name, i) => [name, i]));

  const missing = OPTION_CONSUMED_COLUMNS.filter((c) => !idx.has(c));
  if (missing.length > 0) {
    throw new Error(`F&O bhavcopy ${date}: header is missing column(s) ${missing.join(', ')}`);
  }
  const col = (cols: string[], name: string): string | undefined =>
    cols[idx.get(name) ?? -1]?.trim();

  const rows: FoOptionRow[] = [];
  let idfRows = 0;
  for (let i = 1; i < lines.length; i++) {
    const cols = (lines[i] ?? '').split(',');
    if (cols.length < 5) continue; // blank/short trailing line
    const instrumentType = col(cols, 'FinInstrmTp');
    if (instrumentType === 'IDF') {
      idfRows++;
      continue;
    }
    if (instrumentType !== 'IDO') continue;
    const underlying = col(cols, 'TckrSymb') ?? '';
    if (!FO_UNDERLYINGS.includes(underlying as (typeof FO_UNDERLYINGS)[number])) continue;
    const optionType = col(cols, 'OptnTp');
    if (optionType !== 'CE' && optionType !== 'PE') continue;
    const tradeDate = col(cols, 'TradDt') ?? '';
    if (tradeDate !== date) {
      throw new Error(`F&O bhavcopy ${date}: row has TradDt ${tradeDate} (expected ${date})`);
    }
    rows.push({
      tradeDate,
      underlying,
      expiryDate: col(cols, 'XpryDt') ?? '',
      strike: toNum(col(cols, 'StrkPric')),
      optionType,
      close: toNum(col(cols, 'ClsPric')),
      settlementPrice: toNum(col(cols, 'SttlmPric')),
      volume: toInt(col(cols, 'TtlTradgVol')),
      openInterest: toInt(col(cols, 'OpnIntrst')),
      oiChange: toInt(col(cols, 'ChngInOpnIntrst')),
      underlyingPrice: toNum(col(cols, 'UndrlygPric')),
    });
  }

  if (rows.length === 0 && idfRows > 0) {
    throw new Error(
      `F&O bhavcopy ${date}: no NIFTY/BANKNIFTY index-option rows in a file with ${idfRows} futures row(s) — format break?`,
    );
  }
  return rows;
}

function foBhavcopyPath(date: string): string {
  return `content/fo/BhavCopy_NSE_FO_0_0_0_${date.replace(/-/g, '')}_F_0000.csv.zip`;
}

function cachePathFor(cacheDir: string, date: string): string {
  return join(cacheDir, `fo_${date.replace(/-/g, '')}.csv.gz`);
}

/**
 * One trading day's NIFTY/BANKNIFTY futures rows, plus the raw extracted CSV so
 * the Phase 2 options pass can parse the SAME download/cache read (one fetch,
 * two parses). The CSV is cached at `<cacheDir>/fo_YYYYMMDD.csv.gz` and served
 * from there on a re-run. null = 404 (holiday / not yet published), remembered
 * with a `.404` marker when old enough.
 */
export async function fetchFoBhavcopy(
  date: string,
  cacheDir: string | null,
): Promise<{ data: FoFuturesRow[]; csv: string; cached: boolean } | null> {
  const cachePath = cacheDir ? cachePathFor(cacheDir, date) : null;
  if (cachePath && existsSync(cachePath)) {
    const csv = gunzipSync(readFileSync(cachePath)).toString('utf-8');
    return { data: parseFoBhavcopy(csv, date), csv, cached: true };
  }
  if (isKnownMissing(cachePath)) return null;
  const res = await fetchNseArchive(foBhavcopyPath(date));
  if (res.status === 'missing') {
    rememberMissing(cachePath, date);
    return null;
  }
  const csv = extractCsvFromZip(res.body);
  const data = parseFoBhavcopy(csv, date);
  if (cachePath) {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, gzipSync(csv));
  }
  return { data, csv, cached: false };
}
