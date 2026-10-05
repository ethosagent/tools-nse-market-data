import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureNseArchive } from '../nse-archive';
import {
  fetchParticipantOi,
  parseParticipantOi,
  TOTAL_MISMATCH_TOLERANCE,
} from '../participant-oi';
import { bytesResponse, fixture } from './helpers/nse-mock';

// Real NSE participant-wise OI report of 01-10-2026 (CRLF, trailing spaces in
// header cells, quoted title line, plain-integer numbers).
const REAL_CSV = fixture('fao-participant-oi-20261001.csv');
const DATE = '2026-10-01';

describe('participant OI parsing (real fixture)', () => {
  const rows = parseParticipantOi(REAL_CSV, DATE);

  it('emits 4 participants x 6 buckets and never the TOTAL row', () => {
    expect(rows).toHaveLength(24);
    const types = new Set(rows.map((r) => r.participantType));
    expect([...types].sort()).toEqual(['CLIENT', 'DII', 'FII', 'PRO']);
    const buckets = new Set(rows.map((r) => r.instrumentBucket));
    expect(buckets.size).toBe(6);
  });

  it('maps the column pairs to buckets', () => {
    const fiiIdxFut = rows.find(
      (r) => r.participantType === 'FII' && r.instrumentBucket === 'INDEX_FUTURES',
    );
    expect(fiiIdxFut).toEqual({
      tradeDate: DATE,
      participantType: 'FII',
      instrumentBucket: 'INDEX_FUTURES',
      longContracts: 29605,
      shortContracts: 339779,
    });
    const clientPuts = rows.find(
      (r) => r.participantType === 'CLIENT' && r.instrumentBucket === 'INDEX_PUTS',
    );
    expect(clientPuts?.longContracts).toBe(2363022);
  });

  it('tolerates a 1-contract TOTAL discrepancy (NSE published one on 2026-09-28)', () => {
    // TOTAL Future Index Long 435391 → 435392 while the participants still sum to 435391.
    const doctored = REAL_CSV.replace('TOTAL,435391,', 'TOTAL,435392,');
    const parsed = parseParticipantOi(doctored, DATE);
    expect(parsed).toHaveLength(24);
    expect(parsed).toEqual(rows);
  });

  it('throws when a participant number drifts past the tolerance', () => {
    expect(TOTAL_MISMATCH_TOLERANCE).toBe(10);
    const doctored = REAL_CSV.replace('FII,29605,', 'FII,29616,'); // off by 11
    expect(() => parseParticipantOi(doctored, DATE)).toThrow(/INDEX_FUTURES participants sum/);
  });

  it('parses the 2024 variant: no space after the title comma, tab-suffixed header cell', () => {
    // fao_participant_oi_07102024.csv prints "as on Oct 07,2024" and pads
    // "Future Stock Short" with a trailing TAB instead of trailing spaces.
    const doctored = REAL_CSV.replace('as on Oct 01, 2026', 'as on Oct 07,2024').replace(
      'Future Stock Short       ,',
      'Future Stock Short\t,',
    );
    expect(doctored).toContain('Oct 07,2024'); // the replaces took
    expect(doctored).toContain('Short\t,');
    const parsed = parseParticipantOi(doctored, '2024-10-07');
    expect(parsed).toHaveLength(24);
    expect(parsed.map((r) => ({ ...r, tradeDate: DATE }))).toEqual(rows);
  });

  it('throws on a wrong "as on" date in the title', () => {
    expect(() => parseParticipantOi(REAL_CSV, '2026-10-02')).toThrow(
      /as on Oct 01, 2026.*expected Oct 02, 2026/,
    );
  });

  it('throws naming the missing consumed column(s)', () => {
    const doctored = REAL_CSV.replace('Future Index Long', 'Fut Index Long');
    expect(() => parseParticipantOi(doctored, DATE)).toThrow(
      /missing column\(s\) Future Index Long/,
    );
  });
});

describe('fetchParticipantOi', () => {
  let dir: string;
  let calls: string[];
  let status: number;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nse-fao-oi-'));
    calls = [];
    status = 200;
    configureNseArchive({ minIntervalMs: 0, retryDelaysMs: [] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        return status === 200 ? bytesResponse(200, REAL_CSV) : bytesResponse(status, 'nf');
      }),
    );
  });
  afterEach(() => {
    configureNseArchive();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  });

  it('fetches the plain CSV, caches it, and serves the second read from cache', async () => {
    const first = await fetchParticipantOi(DATE, dir);
    const second = await fetchParticipantOi(DATE, dir);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('content/nsccl/fao_participant_oi_01102026.csv');
    expect(first?.cached).toBe(false);
    expect(second?.cached).toBe(true);
    expect(second?.data).toEqual(first?.data);
    expect(first?.data).toHaveLength(24);
    expect(existsSync(join(dir, 'fao_oi_20261001.csv.gz'))).toBe(true);
  });

  it('remembers an old 404 as a holiday and never re-requests it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-20T12:00:00Z')); // > 7 days after DATE
    status = 404;
    expect(await fetchParticipantOi(DATE, dir)).toBeNull();
    expect(existsSync(join(dir, 'fao_oi_20261001.csv.gz.404'))).toBe(true);
    expect(await fetchParticipantOi(DATE, dir)).toBeNull();
    expect(calls).toHaveLength(1);
  });
});
