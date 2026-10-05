import { describe, expect, it } from 'vitest';
import {
  assignContractMonths,
  black76ImpliedVol,
  black76Price,
  classifyPositioning,
  computeOptionSummary,
  type DivergenceInput,
  daysToExpiry,
  detectPositioningDivergences,
  forwardForExpiry,
  longShortRatio,
  netContracts,
  normCdf,
  percentileRank,
} from '../derivatives';
import type { FoOptionRow } from '../fo-bhavcopy';

describe('assignContractMonths', () => {
  it('sorts distinct expiries ascending: near, next, far', () => {
    const months = assignContractMonths(['2026-03-31', '2026-02-24', '2026-04-28']);
    expect(months.get('2026-02-24')).toBe('near');
    expect(months.get('2026-03-31')).toBe('next');
    expect(months.get('2026-04-28')).toBe('far');
  });

  it('labels everything beyond the second expiry far', () => {
    const months = assignContractMonths([
      '2026-06-30',
      '2026-02-24',
      '2026-05-26',
      '2026-03-31',
      '2026-04-28',
    ]);
    expect(months.get('2026-02-24')).toBe('near');
    expect(months.get('2026-03-31')).toBe('next');
    expect(months.get('2026-04-28')).toBe('far');
    expect(months.get('2026-05-26')).toBe('far');
    expect(months.get('2026-06-30')).toBe('far');
  });

  it('collapses duplicate expiries (one row per contract-day, several per file)', () => {
    const months = assignContractMonths(['2026-02-24', '2026-02-24', '2026-03-31']);
    expect(months.size).toBe(2);
    expect(months.get('2026-02-24')).toBe('near');
    expect(months.get('2026-03-31')).toBe('next');
  });
});

describe('daysToExpiry', () => {
  it('counts calendar days', () => {
    expect(daysToExpiry('2026-10-01', '2026-10-27')).toBe(26);
    expect(daysToExpiry('2026-02-24', '2026-02-24')).toBe(0);
    expect(daysToExpiry('2026-02-18', '2026-02-24')).toBe(6);
  });
});

describe('classifyPositioning', () => {
  it('maps the four price–OI quadrants', () => {
    expect(classifyPositioning({ priceChangePct: 1, oiDeltaPct: 1 })).toBe('long_buildup');
    expect(classifyPositioning({ priceChangePct: -1, oiDeltaPct: 1 })).toBe('short_buildup');
    expect(classifyPositioning({ priceChangePct: 1, oiDeltaPct: -1 })).toBe('short_covering');
    expect(classifyPositioning({ priceChangePct: -1, oiDeltaPct: -1 })).toBe('long_unwinding');
  });

  it('answers neutral below the price noise threshold (|price| < 0.1)', () => {
    expect(classifyPositioning({ priceChangePct: 0.05, oiDeltaPct: 5 })).toBe('neutral');
    expect(classifyPositioning({ priceChangePct: -0.09, oiDeltaPct: -5 })).toBe('neutral');
  });

  it('answers neutral below the OI noise threshold (|oi| < 0.25)', () => {
    expect(classifyPositioning({ priceChangePct: 2, oiDeltaPct: 0.2 })).toBe('neutral');
    expect(classifyPositioning({ priceChangePct: -2, oiDeltaPct: -0.24 })).toBe('neutral');
  });

  it('classifies exactly at the thresholds', () => {
    expect(classifyPositioning({ priceChangePct: 0.1, oiDeltaPct: 0.25 })).toBe('long_buildup');
  });

  it('answers neutral when either input is null', () => {
    expect(classifyPositioning({ priceChangePct: null, oiDeltaPct: 5 })).toBe('neutral');
    expect(classifyPositioning({ priceChangePct: 5, oiDeltaPct: null })).toBe('neutral');
    expect(classifyPositioning({ priceChangePct: null, oiDeltaPct: null })).toBe('neutral');
  });
});

describe('percentileRank', () => {
  const sixty = Array.from({ length: 60 }, (_, i) => i + 1); // 1..60

  it('ranks the max at 100 and the min at 0', () => {
    expect(percentileRank(sixty, 60)).toBe(100);
    expect(percentileRank(sixty, 1)).toBe(0);
  });

  it('counts strictly-below values over n − 1', () => {
    // 30 values strictly below 31, over 59.
    expect(percentileRank(sixty, 31)).toBeCloseTo((100 * 30) / 59, 10);
  });

  it('ignores ties above (only strictly-below counts)', () => {
    const withTies = [...sixty, 31]; // 61 observations, one tie at 31
    expect(percentileRank(withTies, 31)).toBeCloseTo((100 * 30) / 60, 10);
  });

  it('answers null under 60 observations', () => {
    expect(percentileRank(sixty.slice(0, 59), 30)).toBeNull();
    expect(percentileRank([], 1)).toBeNull();
  });

  it('minObservations overrides the 60-observation floor (Phase 3)', () => {
    const five = [1, 2, 3, 4, 5];
    expect(percentileRank(five, 5)).toBeNull(); // default floor unchanged
    expect(percentileRank(five, 5, 5)).toBe(100);
    expect(percentileRank(five, 1, 5)).toBe(0);
    expect(percentileRank(five, 5, 6)).toBeNull(); // raised floor refuses
  });
});

describe('net / ratio helpers', () => {
  it('net = long − short', () => {
    expect(netContracts(29605, 339779)).toBe(-310174);
  });

  it('ratio = long / short, null when short is 0', () => {
    expect(longShortRatio(10, 4)).toBe(2.5);
    expect(longShortRatio(10, 0)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Phase 2 — Black-76 option math
// ---------------------------------------------------------------------------

describe('normCdf', () => {
  it('matches tabulated values within the A&S 7.1.26 error bound', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 7);
    expect(normCdf(1)).toBeCloseTo(0.8413447, 6);
    expect(normCdf(-1)).toBeCloseTo(0.1586553, 6);
    expect(normCdf(1.96)).toBeCloseTo(0.9750021, 6);
  });
});

describe('black76Price', () => {
  it('prices the known ATM call: F=100, K=100, T=0.25, sigma=0.2 → ~3.988', () => {
    expect(black76Price(100, 100, 0.25, 0.2, 'CE')).toBeCloseTo(3.988, 2);
  });

  it('satisfies put-call parity at r = 0: C − P = F − K', () => {
    const call = black76Price(105, 100, 0.25, 0.3, 'CE');
    const put = black76Price(105, 100, 0.25, 0.3, 'PE');
    expect(call - put).toBeCloseTo(5, 8);
  });

  it('collapses to intrinsic at T = 0 or sigma = 0', () => {
    expect(black76Price(105, 100, 0, 0.2, 'CE')).toBe(5);
    expect(black76Price(105, 100, 0.25, 0, 'PE')).toBe(0);
    expect(black76Price(95, 100, 0, 0.2, 'PE')).toBe(5);
  });
});

describe('black76ImpliedVol', () => {
  it('round-trips the known value within 1e-3', () => {
    const price = black76Price(100, 100, 0.25, 0.2, 'CE');
    const iv = black76ImpliedVol(price, 100, 100, 0.25, 'CE');
    expect(iv).not.toBeNull();
    expect(iv ?? 0).toBeCloseTo(0.2, 3);
  });

  it('round-trips OTM and ITM, calls and puts', () => {
    for (const [f, k, t, sigma, type] of [
      [22480, 22400, 18 / 365, 0.15, 'CE'],
      [22480, 23050, 18 / 365, 0.22, 'PE'],
      [54795, 54500, 26 / 365, 0.09, 'PE'],
      [100, 90, 0.5, 0.45, 'CE'],
    ] as const) {
      const price = black76Price(f, k, t, sigma, type);
      expect(black76ImpliedVol(price, f, k, t, type) ?? 0).toBeCloseTo(sigma, 3);
    }
  });

  it('null on an intrinsic-only price (no extractable time value)', () => {
    expect(black76ImpliedVol(5, 105, 100, 0.25, 'CE')).toBeNull();
    expect(black76ImpliedVol(4.9, 105, 100, 0.25, 'CE')).toBeNull(); // below intrinsic
    expect(black76ImpliedVol(0, 100, 105, 0.25, 'CE')).toBeNull(); // worthless OTM
  });

  it('null at T <= 0', () => {
    expect(black76ImpliedVol(3.988, 100, 100, 0, 'CE')).toBeNull();
    expect(black76ImpliedVol(3.988, 100, 100, -1, 'CE')).toBeNull();
  });

  it('null when the price exceeds the sigma-bracket ceiling (no convergence)', () => {
    // At sigma = 3.0 the ATM call is ~54.7; 99 is unattainable.
    expect(black76ImpliedVol(99, 100, 100, 0.25, 'CE')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Phase 2 — option summary
// ---------------------------------------------------------------------------

function opt(o: {
  expiryDate: string;
  strike: number;
  optionType: 'CE' | 'PE';
  settlementPrice: number;
  openInterest: number;
  oiChange: number;
  volume: number;
}): FoOptionRow {
  return {
    tradeDate: '2026-10-01',
    underlying: 'NIFTY',
    expiryDate: o.expiryDate,
    strike: o.strike,
    optionType: o.optionType,
    close: o.settlementPrice,
    settlementPrice: o.settlementPrice,
    volume: o.volume,
    openInterest: o.openInterest,
    oiChange: o.oiChange,
    underlyingPrice: 100,
  };
}

const NEAR = '2026-10-19'; // 18 calendar days from the trade date
const FAR = '2026-11-23';
const T_NEAR = 18 / 365;

/** Parity-consistent ATM pair priced at sigma = 0.25 off a forward of 100.5. */
const ATM_CALL = black76Price(100.5, 100, T_NEAR, 0.25, 'CE');
const ATM_PUT = ATM_CALL - 0.5; // C − P = F − K at r = 0

function chain(): FoOptionRow[] {
  return [
    opt({
      expiryDate: NEAR,
      strike: 100,
      optionType: 'CE',
      settlementPrice: ATM_CALL,
      openInterest: 100,
      oiChange: 10,
      volume: 50,
    }),
    opt({
      expiryDate: NEAR,
      strike: 100,
      optionType: 'PE',
      settlementPrice: ATM_PUT,
      openInterest: 200,
      oiChange: -20,
      volume: 100,
    }),
    opt({
      expiryDate: NEAR,
      strike: 105,
      optionType: 'CE',
      settlementPrice: 0.5,
      openInterest: 300,
      oiChange: -5,
      volume: 10,
    }),
    opt({
      expiryDate: NEAR,
      strike: 95,
      optionType: 'PE',
      settlementPrice: 0.4,
      openInterest: 150,
      oiChange: -30,
      volume: 20,
    }),
    opt({
      expiryDate: FAR,
      strike: 100,
      optionType: 'CE',
      settlementPrice: 4.0,
      openInterest: 50,
      oiChange: 5,
      volume: 5,
    }),
    opt({
      expiryDate: FAR,
      strike: 100,
      optionType: 'PE',
      settlementPrice: 3.5,
      openInterest: 60,
      oiChange: -5,
      volume: 5,
    }),
  ];
}

const OPTS = {
  spot: 100,
  futuresSettlementByExpiry: new Map([
    [NEAR, 100.6],
    [FAR, 101.2],
  ]),
  tradeDate: '2026-10-01',
};

describe('forwardForExpiry', () => {
  const near = chain().filter((r) => r.expiryDate === NEAR);

  it('prefers put-call parity at the strike nearest spot with live legs', () => {
    // Only strike 100 has both legs: F = 100 + C − P = 100.5.
    expect(forwardForExpiry(near, 100, 100.6)).toBeCloseTo(100.5, 10);
  });

  it('falls back to the futures settlement when no strike has both legs', () => {
    const noPairs = near.filter((r) => !(r.strike === 100 && r.optionType === 'PE'));
    expect(forwardForExpiry(noPairs, 100, 100.6)).toBe(100.6);
  });

  it('falls back to spot without a futures settlement, and to null without either', () => {
    const noPairs = near.filter((r) => r.optionType === 'CE' && r.strike === 105);
    expect(forwardForExpiry(noPairs, 100, null)).toBe(100);
    expect(forwardForExpiry(noPairs, null, null)).toBeNull();
  });

  it('skips parity when spot is null (no anchor strike)', () => {
    expect(forwardForExpiry(near, null, 100.6)).toBe(100.6);
  });
});

describe('computeOptionSummary', () => {
  const summary = computeOptionSummary(chain(), OPTS);

  it('computes PCR by OI (near and all) and by volume (all)', () => {
    expect(summary.pcrOiNear).toBeCloseTo(350 / 400, 10);
    expect(summary.pcrOiAll).toBeCloseTo(410 / 450, 10);
    expect(summary.pcrVolume).toBeCloseTo(125 / 65, 10);
  });

  it('finds the highest-OI strikes on the nearest expiry', () => {
    expect(summary.highestCallOiStrike).toBe(105);
    expect(summary.highestPutOiStrike).toBe(100);
  });

  it('fresh OI: largest POSITIVE oi_change only, null when every change is negative', () => {
    expect(summary.largestFreshCallOiStrike).toBe(100); // +10 is the only positive CE change
    expect(summary.largestFreshPutOiStrike).toBeNull(); // both PE changes negative
  });

  it('sums unwinding only in the spot-relative zone', () => {
    expect(summary.callUnwindingAboveSpot).toBe(5); // CE 105 shed 5
    expect(summary.putUnwindingBelowSpot).toBe(30); // PE 95 shed 30; PE 100 is not below spot
  });

  it('max pain minimizes total intrinsic payout over nearest-expiry strikes', () => {
    // S=95 → 1000, S=100 → 0, S=105 → 500.
    expect(summary.maxPain).toBe(100);
  });

  it('ATM IV: parity forward 100.5 → strike 100, mean of two sigma=0.25 legs', () => {
    expect(summary.atmIv).not.toBeNull();
    expect(summary.atmIv ?? 0).toBeCloseTo(0.25, 3);
  });

  it('one dead IV leg → the other leg alone', () => {
    const rows = chain().map((r) =>
      r.expiryDate === NEAR && r.strike === 100 && r.optionType === 'PE'
        ? { ...r, settlementPrice: 0 } // PE leg unusable (parity falls back too)
        : r,
    );
    const s = computeOptionSummary(rows, OPTS);
    // Forward falls back to the futures settlement (100.6); CE leg still solves.
    expect(s.atmIv).not.toBeNull();
  });

  it('null spot: unwinding sums are null, parity skipped, the rest still computes', () => {
    const s = computeOptionSummary(chain(), { ...OPTS, spot: null });
    expect(s.callUnwindingAboveSpot).toBeNull();
    expect(s.putUnwindingBelowSpot).toBeNull();
    expect(s.pcrOiNear).toBeCloseTo(350 / 400, 10);
    expect(s.maxPain).toBe(100);
    expect(s.atmIv).not.toBeNull(); // forward = futures settlement 100.6
  });

  it('no futures settlement and no spot → atmIv null, OI fields intact', () => {
    const s = computeOptionSummary(chain(), {
      spot: null,
      futuresSettlementByExpiry: new Map(),
      tradeDate: '2026-10-01',
    });
    expect(s.atmIv).toBeNull();
    expect(s.highestCallOiStrike).toBe(105);
  });

  it('zero CE open interest → PCR denominators go null', () => {
    const rows = chain().map((r) => (r.optionType === 'CE' ? { ...r, openInterest: 0 } : r));
    const s = computeOptionSummary(rows, OPTS);
    expect(s.pcrOiNear).toBeNull();
    expect(s.pcrOiAll).toBeNull();
    expect(s.pcrVolume).not.toBeNull(); // volume unchanged
  });

  it('empty chain → everything null', () => {
    const s = computeOptionSummary([], OPTS);
    expect(Object.values(s).every((v) => v === null)).toBe(true);
  });
});

describe('computeOptionSummary — expiry day (nearest tYears = 0)', () => {
  const EXP_DAY = '2026-10-01'; // same day as tradeDate → tYears = 0

  /** Expiring walls today + a parity pair on the next expiry (sigma 0.25). */
  function expiryDayChain(): FoOptionRow[] {
    return [
      opt({
        expiryDate: EXP_DAY,
        strike: 100,
        optionType: 'CE',
        settlementPrice: 0, // settles to intrinsic; no time value left
        openInterest: 500,
        oiChange: -50,
        volume: 10,
      }),
      opt({
        expiryDate: EXP_DAY,
        strike: 105,
        optionType: 'CE',
        settlementPrice: 0,
        openInterest: 800,
        oiChange: 20,
        volume: 5,
      }),
      opt({
        expiryDate: EXP_DAY,
        strike: 95,
        optionType: 'PE',
        settlementPrice: 0,
        openInterest: 900,
        oiChange: -40,
        volume: 8,
      }),
      opt({
        expiryDate: NEAR,
        strike: 100,
        optionType: 'CE',
        settlementPrice: ATM_CALL,
        openInterest: 100,
        oiChange: 10,
        volume: 50,
      }),
      opt({
        expiryDate: NEAR,
        strike: 100,
        optionType: 'PE',
        settlementPrice: ATM_PUT,
        openInterest: 200,
        oiChange: -20,
        volume: 100,
      }),
    ];
  }

  it('atmIv rolls to the NEXT expiry with time remaining', () => {
    const s = computeOptionSummary(expiryDayChain(), OPTS);
    // The next expiry's parity pair (F = 100.5, sigma 0.25) supplies the IV.
    expect(s.atmIv).not.toBeNull();
    expect(s.atmIv ?? 0).toBeCloseTo(0.25, 3);
  });

  it('the OI/walls fields stay on the expiring nearest chain', () => {
    const s = computeOptionSummary(expiryDayChain(), OPTS);
    expect(s.highestCallOiStrike).toBe(105);
    expect(s.highestPutOiStrike).toBe(95);
    expect(s.largestFreshCallOiStrike).toBe(105); // +20 is today's only positive CE change
    expect(s.largestFreshPutOiStrike).toBeNull();
    expect(s.callUnwindingAboveSpot).toBe(0); // the only CE above spot ADDED OI today
    expect(s.putUnwindingBelowSpot).toBe(40); // PE 95 shed 40
    // Max pain over today's strikes {95, 100, 105}: payouts 0 / 4500 / 11500.
    expect(s.maxPain).toBe(95);
    expect(s.pcrOiNear).toBeCloseTo(900 / 1300, 10);
  });

  it('no expiry with time remaining at all → atmIv null, the rest intact', () => {
    const expiringOnly = expiryDayChain().filter((r) => r.expiryDate === EXP_DAY);
    const s = computeOptionSummary(expiringOnly, OPTS);
    expect(s.atmIv).toBeNull();
    expect(s.maxPain).toBe(95);
  });
});

// ---------------------------------------------------------------------------
// Phase 3 — divergence flags
// ---------------------------------------------------------------------------

describe('detectPositioningDivergences', () => {
  /** All-null baseline — override per rule. */
  const base: DivergenceInput = {
    spot5dChangePct: null,
    fiiNetChg5d: null,
    fiiPctile1y: null,
    niftyPositioningState: null,
    breadth: { adRatio: null, pctAbove50maNow: null, pctAbove50ma5dAgo: null },
    vixNow: null,
    vix5dAgo: null,
    putUnwindingBelowSpot: null,
    clientNetIndexFut: null,
  };

  it('all-null input fires nothing', () => {
    expect(detectPositioningDivergences(base)).toEqual([]);
  });

  it('rule 1: price up >1% over 5d while FII net 5d change is negative', () => {
    const out = detectPositioningDivergences({ ...base, spot5dChangePct: 1.8, fiiNetChg5d: -500 });
    expect(out).toEqual([
      'price rising without FII participation — index up 1.8% over 5 sessions while FII index-futures net fell',
    ]);
    // Under the 1% move threshold, or FII flat → silent.
    expect(
      detectPositioningDivergences({ ...base, spot5dChangePct: 0.9, fiiNetChg5d: -500 }),
    ).toEqual([]);
    expect(detectPositioningDivergences({ ...base, spot5dChangePct: 1.8, fiiNetChg5d: 0 })).toEqual(
      [],
    );
  });

  it('rule 2: short build-up with % above 50-DMA falling and A/D below 1', () => {
    const firing: DivergenceInput = {
      ...base,
      niftyPositioningState: 'short_buildup',
      breadth: { adRatio: 0.7, pctAbove50maNow: 40, pctAbove50ma5dAgo: 55 },
    };
    expect(detectPositioningDivergences(firing)).toEqual([
      'short build-up with weakening breadth (% above 50-DMA falling, A/D below 1) — defensive cluster',
    ]);
    // Breadth improving, or A/D >= 1, or a different state → silent.
    expect(
      detectPositioningDivergences({
        ...firing,
        breadth: { ...firing.breadth, pctAbove50maNow: 60 },
      }),
    ).toEqual([]);
    expect(
      detectPositioningDivergences({ ...firing, breadth: { ...firing.breadth, adRatio: 1.2 } }),
    ).toEqual([]);
    expect(
      detectPositioningDivergences({ ...firing, niftyPositioningState: 'long_buildup' }),
    ).toEqual([]);
  });

  it('rule 3: put unwinding below spot while VIX rose over 5 sessions', () => {
    const firing: DivergenceInput = {
      ...base,
      putUnwindingBelowSpot: 12_000,
      vixNow: 15.2,
      vix5dAgo: 13.1,
    };
    expect(detectPositioningDivergences(firing)).toEqual([
      'put support below spot unwinding as VIX rises',
    ]);
    expect(detectPositioningDivergences({ ...firing, vixNow: 12.0 })).toEqual([]);
    expect(detectPositioningDivergences({ ...firing, putUnwindingBelowSpot: 0 })).toEqual([]);
  });

  it('rule 4: FII ≤ 10th percentile, retail net long, price down over 5d', () => {
    const firing: DivergenceInput = {
      ...base,
      fiiPctile1y: 8,
      clientNetIndexFut: 40_000,
      spot5dChangePct: -2.1,
    };
    expect(detectPositioningDivergences(firing)).toEqual([
      'institutions extremely short (FII exposure ≤ 10th percentile), retail net long into price weakness — contrarian tension',
    ]);
    expect(detectPositioningDivergences({ ...firing, fiiPctile1y: 11 })).toEqual([]);
    expect(detectPositioningDivergences({ ...firing, clientNetIndexFut: -5 })).toEqual([]);
    expect(detectPositioningDivergences({ ...firing, spot5dChangePct: 0.5 })).toEqual([]);
  });

  it('rule 5: FII ≥ 90th percentile while NIFTY state is long_unwinding', () => {
    const firing: DivergenceInput = {
      ...base,
      fiiPctile1y: 95,
      niftyPositioningState: 'long_unwinding',
    };
    expect(detectPositioningDivergences(firing)).toEqual([
      'crowded FII longs (≥ 90th percentile) beginning to unwind',
    ]);
    expect(detectPositioningDivergences({ ...firing, fiiPctile1y: 50 })).toEqual([]);
    expect(
      detectPositioningDivergences({ ...firing, niftyPositioningState: 'short_covering' }),
    ).toEqual([]);
  });

  it('a null input skips exactly the rules that read it', () => {
    // Rule 3 would fire, but vix5dAgo is null → skipped.
    expect(
      detectPositioningDivergences({ ...base, putUnwindingBelowSpot: 5000, vixNow: 16 }),
    ).toEqual([]);
    // Rule 2 would fire, but pctAbove50ma5dAgo is null → skipped.
    expect(
      detectPositioningDivergences({
        ...base,
        niftyPositioningState: 'short_buildup',
        breadth: { adRatio: 0.5, pctAbove50maNow: 30, pctAbove50ma5dAgo: null },
      }),
    ).toEqual([]);
  });

  it('several rules can fire together, in rule order', () => {
    const out = detectPositioningDivergences({
      ...base,
      spot5dChangePct: 2.0,
      fiiNetChg5d: -100,
      putUnwindingBelowSpot: 500,
      vixNow: 14,
      vix5dAgo: 12,
    });
    expect(out).toHaveLength(2);
    expect(out[0]).toContain('price rising without FII participation');
    expect(out[1]).toBe('put support below spot unwinding as VIX rises');
  });
});
