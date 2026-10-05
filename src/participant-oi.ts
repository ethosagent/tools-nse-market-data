// NSE participant-wise open interest report — one plain CSV per trading day with
// long/short contract counts per participant (Client, DII, FII, Pro) across six
// instrument buckets, plus a TOTAL row used for validation only.
//   https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_{DDMMYYYY}.csv
//
// Fetch semantics are nse-archive.ts's: 404 = holiday/not yet published, retry-then-stop,
// host fallback, request spacing. The raw CSV is cached gzipped as `fao_oi_{YYYYMMDD}.csv.gz`
// with the shared `.404` marker for known-missing days.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { fetchNseArchive, isKnownMissing, rememberMissing, toDdMmYyyy } from './nse-archive';

/** One participant × bucket observation, raw as reported (derived net/ratio are Lane B). */
export interface ParticipantOiRow {
  tradeDate: string;
  participantType: 'CLIENT' | 'DII' | 'FII' | 'PRO';
  instrumentBucket:
    | 'INDEX_FUTURES'
    | 'STOCK_FUTURES'
    | 'INDEX_CALLS'
    | 'INDEX_PUTS'
    | 'STOCK_CALLS'
    | 'STOCK_PUTS';
  longContracts: number;
  shortContracts: number;
}

const PARTICIPANTS: Record<string, ParticipantOiRow['participantType']> = {
  Client: 'CLIENT',
  DII: 'DII',
  FII: 'FII',
  Pro: 'PRO',
};

/** Bucket → [long column, short column], by exact (trimmed) header name. */
const BUCKETS: Array<[ParticipantOiRow['instrumentBucket'], string, string]> = [
  ['INDEX_FUTURES', 'Future Index Long', 'Future Index Short'],
  ['STOCK_FUTURES', 'Future Stock Long', 'Future Stock Short'],
  ['INDEX_CALLS', 'Option Index Call Long', 'Option Index Call Short'],
  ['INDEX_PUTS', 'Option Index Put Long', 'Option Index Put Short'],
  ['STOCK_CALLS', 'Option Stock Call Long', 'Option Stock Call Short'],
  ['STOCK_PUTS', 'Option Stock Put Long', 'Option Stock Put Short'],
];

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** YYYY-MM-DD → the "Mon DD, YYYY" form the report's title line prints. */
function titleDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  const mon = MONTH_NAMES[parseInt(m ?? '1', 10) - 1] ?? '???';
  return `${mon} ${d}, ${y}`;
}

function toInt(v: string | undefined): number {
  const n = parseInt((v ?? '').trim(), 10);
  return Number.isFinite(n) ? n : 0;
}

/**
 * NSE's own files are not always internally consistent: fao_participant_oi_28092026.csv
 * publishes an Option Index Call Short TOTAL of 7,893,153 while its four participant rows
 * sum to 7,893,152. The TOTAL check therefore tolerates small absolute drifts; it exists
 * to catch column misalignment, which is off by orders of magnitude, not by a contract.
 */
export const TOTAL_MISMATCH_TOLERANCE = 10;

/**
 * Parse one day's participant-wise OI report into 24 rows (4 participants × 6 buckets).
 * Throws when the title's "as on" date disagrees with `date`, a consumed column is
 * missing, a participant row is absent, or the participants' long/short sums differ
 * from the TOTAL row by more than TOTAL_MISMATCH_TOLERANCE contracts for any bucket.
 */
export function parseParticipantOi(csv: string, date: string): ParticipantOiRow[] {
  const lines = csv.split(/\r?\n/);

  const title = lines[0] ?? '';
  const expected = titleDate(date);
  // Historical files (e.g. fao_participant_oi_07102024.csv) print "Oct 07,2024" with no
  // space after the comma; current ones print "Oct 01, 2026". Normalize before comparing.
  const asOn = /as on\s+([A-Za-z]{3})\s+(\d{2}),\s*(\d{4})/.exec(title);
  const found = asOn ? `${asOn[1]} ${asOn[2]}, ${asOn[3]}` : null;
  if (found?.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(
      `Participant OI ${date}: title says "as on ${found ?? '?'}" (expected ${expected})`,
    );
  }

  // Header cells carry trailing spaces (or a trailing tab, in 2024 files) — trim each.
  const header = (lines[1] ?? '').split(',').map((h) => h.trim());
  const idx = new Map<string, number>(header.map((name, i) => [name, i]));
  const consumed = BUCKETS.flatMap(([, long, short]) => [long, short]);
  const missing = consumed.filter((c) => !idx.has(c));
  if (missing.length > 0) {
    throw new Error(`Participant OI ${date}: header is missing column(s) ${missing.join(', ')}`);
  }

  const byType = new Map<string, string[]>();
  for (let i = 2; i < lines.length; i++) {
    const cols = (lines[i] ?? '').split(',');
    const type = cols[0]?.trim();
    if (type) byType.set(type, cols);
  }

  const total = byType.get('TOTAL');
  if (!total) throw new Error(`Participant OI ${date}: TOTAL row is missing`);

  const rows: ParticipantOiRow[] = [];
  for (const [name, participantType] of Object.entries(PARTICIPANTS)) {
    const cols = byType.get(name);
    if (!cols) throw new Error(`Participant OI ${date}: participant row "${name}" is missing`);
    for (const [instrumentBucket, longCol, shortCol] of BUCKETS) {
      rows.push({
        tradeDate: date,
        participantType,
        instrumentBucket,
        longContracts: toInt(cols[idx.get(longCol) ?? -1]),
        shortContracts: toInt(cols[idx.get(shortCol) ?? -1]),
      });
    }
  }

  // The TOTAL row is not stored; it validates the four participants' sums per bucket.
  for (const [instrumentBucket, longCol, shortCol] of BUCKETS) {
    const bucketRows = rows.filter((r) => r.instrumentBucket === instrumentBucket);
    const longSum = bucketRows.reduce((s, r) => s + r.longContracts, 0);
    const shortSum = bucketRows.reduce((s, r) => s + r.shortContracts, 0);
    const totalLong = toInt(total[idx.get(longCol) ?? -1]);
    const totalShort = toInt(total[idx.get(shortCol) ?? -1]);
    if (
      Math.abs(longSum - totalLong) > TOTAL_MISMATCH_TOLERANCE ||
      Math.abs(shortSum - totalShort) > TOTAL_MISMATCH_TOLERANCE
    ) {
      throw new Error(
        `Participant OI ${date}: ${instrumentBucket} participants sum to ${longSum}/${shortSum} ` +
          `long/short but TOTAL says ${totalLong}/${totalShort}`,
      );
    }
  }
  return rows;
}

function participantOiPath(date: string): string {
  return `content/nsccl/fao_participant_oi_${toDdMmYyyy(date).replace(/-/g, '')}.csv`;
}

function cachePathFor(cacheDir: string, date: string): string {
  return join(cacheDir, `fao_oi_${date.replace(/-/g, '')}.csv.gz`);
}

/**
 * One trading day's participant-wise OI rows. The raw CSV is cached at
 * `<cacheDir>/fao_oi_YYYYMMDD.csv.gz` and served from there on a re-run. null = 404
 * (holiday / not yet published), remembered with a `.404` marker when old enough.
 */
export async function fetchParticipantOi(
  date: string,
  cacheDir: string | null,
): Promise<{ data: ParticipantOiRow[]; cached: boolean } | null> {
  const cachePath = cacheDir ? cachePathFor(cacheDir, date) : null;
  if (cachePath && existsSync(cachePath)) {
    return {
      data: parseParticipantOi(gunzipSync(readFileSync(cachePath)).toString('utf-8'), date),
      cached: true,
    };
  }
  if (isKnownMissing(cachePath)) return null;
  const res = await fetchNseArchive(participantOiPath(date));
  if (res.status === 'missing') {
    rememberMissing(cachePath, date);
    return null;
  }
  const csv = res.body.toString('utf-8');
  const data = parseParticipantOi(csv, date);
  if (cachePath) {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, gzipSync(csv));
  }
  return { data, cached: false };
}
