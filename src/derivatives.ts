// Derivatives derived-signal computation (plan derivatives-data-capture.md,
// "Derived futures classification", "Participant-wise positioning" and the
// Phase 2 "Derived option summary"). Pure functions only: no I/O, no database,
// no clock reads.

import type { FoOptionRow } from './fo-bhavcopy';

export type ContractMonth = 'near' | 'next' | 'far';

export type PositioningState =
  | 'long_buildup'
  | 'short_buildup'
  | 'short_covering'
  | 'long_unwinding'
  | 'neutral';

/**
 * A futures price move smaller than this (in %) is noise, not positioning —
 * classifyPositioning answers 'neutral' below it.
 */
export const PRICE_CHANGE_NOISE_PCT = 0.1;

/** The OI-change equivalent of PRICE_CHANGE_NOISE_PCT (in % of previous OI). */
export const OI_CHANGE_NOISE_PCT = 0.25;

/** percentileRank refuses a window smaller than this — the rank would be meaningless. */
export const PERCENTILE_MIN_OBSERVATIONS = 60;

/**
 * days_to_expiry at or below this ⇒ expiry week: near-month OI mechanically
 * collapses into next-month (rollover), so classification switches to the
 * combined near+next OI delta (plan "Expiry-week rule").
 */
export const EXPIRY_WEEK_MAX_DAYS = 6;

/**
 * Classify each distinct expiry as near/next/far by sorting ascending (plan
 * Principle 7: derive expiry structure from the data, never from a calendar).
 * Index 0 = near, 1 = next, everything later = far.
 */
export function assignContractMonths(expiries: string[]): Map<string, ContractMonth> {
  const sorted = [...new Set(expiries)].sort();
  const out = new Map<string, ContractMonth>();
  sorted.forEach((expiry, i) => {
    out.set(expiry, i === 0 ? 'near' : i === 1 ? 'next' : 'far');
  });
  return out;
}

/** Calendar days from tradeDate to expiryDate (both YYYY-MM-DD; same day = 0). */
export function daysToExpiry(tradeDate: string, expiryDate: string): number {
  const from = Date.parse(`${tradeDate}T00:00:00Z`);
  const to = Date.parse(`${expiryDate}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000);
}

/**
 * Price–OI quadrant classification:
 *   price ↑ + OI ↑ = long_buildup      price ↓ + OI ↑ = short_buildup
 *   price ↑ + OI ↓ = short_covering    price ↓ + OI ↓ = long_unwinding
 * Either input null, or either magnitude under its noise threshold, → 'neutral'.
 */
export function classifyPositioning(input: {
  priceChangePct: number | null;
  oiDeltaPct: number | null;
}): PositioningState {
  const { priceChangePct, oiDeltaPct } = input;
  if (priceChangePct === null || oiDeltaPct === null) return 'neutral';
  if (Math.abs(priceChangePct) < PRICE_CHANGE_NOISE_PCT) return 'neutral';
  if (Math.abs(oiDeltaPct) < OI_CHANGE_NOISE_PCT) return 'neutral';
  if (priceChangePct > 0) return oiDeltaPct > 0 ? 'long_buildup' : 'short_covering';
  return oiDeltaPct > 0 ? 'short_buildup' : 'long_unwinding';
}

/**
 * Percentile rank of `current` within `history`, where `history` is the full
 * window INCLUDING the current observation: 100 × (count strictly below current)
 * / (n − 1). null when the window has fewer than `minObservations`
 * (default PERCENTILE_MIN_OBSERVATIONS — longer windows demand more history,
 * e.g. the 2-year FII percentile requires 400).
 */
export function percentileRank(
  history: number[],
  current: number,
  minObservations: number = PERCENTILE_MIN_OBSERVATIONS,
): number | null {
  const n = history.length;
  if (n < minObservations) return null;
  const below = history.filter((v) => v < current).length;
  return (100 * below) / (n - 1);
}

/** long − short. */
export function netContracts(long: number, short: number): number {
  return long - short;
}

/** long / short; null when short is 0 (a ratio over zero is not a signal). */
export function longShortRatio(long: number, short: number): number | null {
  return short > 0 ? long / short : null;
}

// ---------------------------------------------------------------------------
// Black-76 option math (Phase 2, plan "Derived option summary")
//
// r = 0 discounting throughout: these are settlement-price IVs on ≤35-day
// tenors, where the e^{-rT} discount factor moves the price by well under the
// bid/ask + settlement-rounding noise the input already carries. Documented
// here once; every IV stored in derivatives_options_daily is labeled with
// OPTIONS_PARSER_VERSION so the formula can be revised reproducibly.
// ---------------------------------------------------------------------------

export type OptionType = 'CE' | 'PE';

/** black76ImpliedVol bisects sigma within this bracket. */
export const IV_SIGMA_MIN = 0.005;
export const IV_SIGMA_MAX = 3.0;
/** Bisection iteration cap and price tolerance (absolute, in price units). */
export const IV_MAX_ITERATIONS = 100;
export const IV_PRICE_TOLERANCE = 1e-6;

/**
 * Abramowitz–Stegun 7.1.26 rational approximation of erf(x);
 * |error| < 1.5e-7, far below IV-relevant precision.
 */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  return sign * (1 - poly * Math.exp(-ax * ax));
}

/** Standard normal CDF via erf; accuracy follows erf's (~1.5e-7). */
export function normCdf(x: number): number {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

/**
 * Black-76 price with r = 0 (see module note above). tYears <= 0 or
 * sigma <= 0 collapses to intrinsic value.
 */
export function black76Price(
  forward: number,
  strike: number,
  tYears: number,
  sigma: number,
  type: OptionType,
): number {
  const intrinsic = Math.max(0, type === 'CE' ? forward - strike : strike - forward);
  if (tYears <= 0 || sigma <= 0 || forward <= 0 || strike <= 0) return intrinsic;
  const sqrtT = Math.sqrt(tYears);
  const d1 = (Math.log(forward / strike) + 0.5 * sigma * sigma * tYears) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  return type === 'CE'
    ? forward * normCdf(d1) - strike * normCdf(d2)
    : strike * normCdf(-d2) - forward * normCdf(-d1);
}

/**
 * Implied Black-76 volatility by bisection on sigma in
 * [IV_SIGMA_MIN, IV_SIGMA_MAX], IV_MAX_ITERATIONS iterations, tolerance
 * IV_PRICE_TOLERANCE on price. null when the price carries no extractable
 * time value (price <= intrinsic + tolerance), tYears <= 0, the price falls
 * outside the bracket's price range, or the loop fails to converge.
 */
export function black76ImpliedVol(
  price: number,
  forward: number,
  strike: number,
  tYears: number,
  type: OptionType,
): number | null {
  if (tYears <= 0 || forward <= 0 || strike <= 0 || !Number.isFinite(price)) return null;
  const intrinsic = Math.max(0, type === 'CE' ? forward - strike : strike - forward);
  if (price <= intrinsic + IV_PRICE_TOLERANCE) return null;
  if (price < black76Price(forward, strike, tYears, IV_SIGMA_MIN, type)) return null;
  if (price > black76Price(forward, strike, tYears, IV_SIGMA_MAX, type)) return null;
  let lo = IV_SIGMA_MIN;
  let hi = IV_SIGMA_MAX;
  for (let i = 0; i < IV_MAX_ITERATIONS; i++) {
    const mid = (lo + hi) / 2;
    const p = black76Price(forward, strike, tYears, mid, type);
    if (Math.abs(p - price) <= IV_PRICE_TOLERANCE) return mid;
    if (p > price) hi = mid;
    else lo = mid;
  }
  return null;
}

/**
 * Forward for one expiry's chain, in priority order (plan "Derived option
 * summary"):
 *   1. put-call parity F = K + C − P at the strike nearest spot where both
 *      the CE and PE have settlement > 0 and OI > 0 (parity is model-free at
 *      r = 0, so this needs no vol input). Skipped when spot is null — there
 *      is no anchor to pick the strike with.
 *   2. that expiry's futures settlement price.
 *   3. spot.
 * All unavailable → null.
 */
export function forwardForExpiry(
  chain: FoOptionRow[],
  spot: number | null,
  futuresSettlement: number | null,
): number | null {
  if (spot !== null) {
    const byStrike = new Map<number, { ce?: FoOptionRow; pe?: FoOptionRow }>();
    for (const r of chain) {
      if (!(r.settlementPrice > 0 && r.openInterest > 0)) continue;
      const entry = byStrike.get(r.strike) ?? {};
      if (r.optionType === 'CE') entry.ce = r;
      else entry.pe = r;
      byStrike.set(r.strike, entry);
    }
    let best: { strike: number; ce: FoOptionRow; pe: FoOptionRow } | null = null;
    for (const [strike, entry] of byStrike) {
      if (!entry.ce || !entry.pe) continue;
      if (
        best === null ||
        Math.abs(strike - spot) < Math.abs(best.strike - spot) ||
        (Math.abs(strike - spot) === Math.abs(best.strike - spot) && strike < best.strike)
      ) {
        best = { strike, ce: entry.ce, pe: entry.pe };
      }
    }
    if (best !== null) {
      return best.strike + best.ce.settlementPrice - best.pe.settlementPrice;
    }
  }
  if (futuresSettlement !== null && futuresSettlement > 0) return futuresSettlement;
  return spot;
}

/** Per-underlying per-day option summary (plan "Derived option summary"). */
export interface OptionSummary {
  /** Put/call OI ratio, nearest expiry only. null when CE OI sums to 0. */
  pcrOiNear: number | null;
  /** Put/call OI ratio across all expiries. */
  pcrOiAll: number | null;
  /** Put/call volume ratio across all expiries. */
  pcrVolume: number | null;
  /** Mean CE/PE implied vol at the strike nearest the forward, nearest expiry. */
  atmIv: number | null;
  /** Nearest-expiry strike with the largest CE open interest (tie → lower strike). */
  highestCallOiStrike: number | null;
  highestPutOiStrike: number | null;
  /** Nearest-expiry strike with the largest POSITIVE CE oi_change; null if none positive. */
  largestFreshCallOiStrike: number | null;
  largestFreshPutOiStrike: number | null;
  /** Absolute sum of negative CE oi_change at strikes above spot (nearest expiry). */
  callUnwindingAboveSpot: number | null;
  /** Absolute sum of negative PE oi_change at strikes below spot (nearest expiry). */
  putUnwindingBelowSpot: number | null;
  /** Nearest-expiry strike minimizing total intrinsic payout (tie → lower strike). */
  maxPain: number | null;
}

const EMPTY_OPTION_SUMMARY: OptionSummary = {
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
};

/**
 * Derived option summary for ONE underlying's full day chain (every expiry,
 * every strike — callers pass the freshly parsed rows, never the retained DB
 * subset, so the summary sees the whole market). Nearest expiry = the minimum
 * expiry_date present in `rows`; tYears = calendar days / 365.
 */
export function computeOptionSummary(
  rows: FoOptionRow[],
  opts: {
    spot: number | null;
    /** expiry_date → that expiry's futures settlement price. */
    futuresSettlementByExpiry: Map<string, number>;
    tradeDate: string;
  },
): OptionSummary {
  if (rows.length === 0) return { ...EMPTY_OPTION_SUMMARY };
  const { spot, futuresSettlementByExpiry, tradeDate } = opts;

  let nearestExpiry = rows[0]?.expiryDate ?? '';
  for (const r of rows) {
    if (r.expiryDate < nearestExpiry) nearestExpiry = r.expiryDate;
  }
  const near = rows.filter((r) => r.expiryDate === nearestExpiry);
  const nearCalls = near.filter((r) => r.optionType === 'CE');
  const nearPuts = near.filter((r) => r.optionType === 'PE');

  const sum = (xs: FoOptionRow[], pick: (r: FoOptionRow) => number): number =>
    xs.reduce((acc, r) => acc + pick(r), 0);
  const ratio = (num: number, den: number): number | null => (den > 0 ? num / den : null);
  const isCall = (r: FoOptionRow): boolean => r.optionType === 'CE';
  const isPut = (r: FoOptionRow): boolean => r.optionType === 'PE';
  const oi = (r: FoOptionRow): number => r.openInterest;
  const vol = (r: FoOptionRow): number => r.volume;

  const pcrOiNear = ratio(sum(nearPuts, oi), sum(nearCalls, oi));
  const pcrOiAll = ratio(sum(rows.filter(isPut), oi), sum(rows.filter(isCall), oi));
  const pcrVolume = ratio(sum(rows.filter(isPut), vol), sum(rows.filter(isCall), vol));

  const highestOiStrike = (xs: FoOptionRow[]): number | null => {
    let best: FoOptionRow | null = null;
    for (const r of xs) {
      if (best === null || r.openInterest > best.openInterest) best = r;
      else if (r.openInterest === best.openInterest && r.strike < best.strike) best = r;
    }
    return best?.strike ?? null;
  };
  const largestFreshStrike = (xs: FoOptionRow[]): number | null => {
    let best: FoOptionRow | null = null;
    for (const r of xs) {
      if (r.oiChange <= 0) continue;
      if (best === null || r.oiChange > best.oiChange) best = r;
      else if (r.oiChange === best.oiChange && r.strike < best.strike) best = r;
    }
    return best?.strike ?? null;
  };

  const unwinding = (xs: FoOptionRow[], inZone: (strike: number) => boolean): number | null => {
    if (spot === null) return null;
    return sum(
      xs.filter((r) => inZone(r.strike) && r.oiChange < 0),
      (r) => -r.oiChange,
    );
  };

  // Max pain: the settlement level S (a traded strike) minimizing
  // Σ [ceOI_i · max(0, S − K_i) + peOI_i · max(0, K_i − S)] over the nearest
  // expiry. Expiry reference only (plan: low priority, never a trading rule).
  const strikes = [...new Set(near.map((r) => r.strike))].sort((a, b) => a - b);
  let maxPain: number | null = null;
  let minPayout = Number.POSITIVE_INFINITY;
  for (const s of strikes) {
    const payout = sum(near, (r) =>
      r.optionType === 'CE'
        ? r.openInterest * Math.max(0, s - r.strike)
        : r.openInterest * Math.max(0, r.strike - s),
    );
    if (payout < minPayout) {
      minPayout = payout;
      maxPain = s;
    }
  }

  // ATM IV at the strike nearest the forward, mean of the CE and PE legs
  // (one leg null → the other; both null → null).
  //
  // IV reference expiry: on expiry DAY the nearest expiry's tYears is 0 — its
  // options settle to intrinsic and carry no extractable vol (black76ImpliedVol
  // answers null at T <= 0), which left atm_iv NULL on every weekly/monthly
  // expiry date. So the IV — and ONLY the IV — rolls forward to the first
  // expiry with time remaining. maxPain / highest-OI / fresh-OI / unwinding
  // above deliberately stay on the nearest expiry: they describe today's
  // expiring walls. Nothing usable (no expiry with tYears > 0) → null.
  let atmIv: number | null = null;
  const ivExpiry = [...new Set(rows.map((r) => r.expiryDate))]
    .sort()
    .find((e) => daysToExpiry(tradeDate, e) > 0);
  if (ivExpiry !== undefined) {
    const ivChain =
      ivExpiry === nearestExpiry ? near : rows.filter((r) => r.expiryDate === ivExpiry);
    const ivStrikes = [...new Set(ivChain.map((r) => r.strike))].sort((a, b) => a - b);
    const forward = forwardForExpiry(
      ivChain,
      spot,
      futuresSettlementByExpiry.get(ivExpiry) ?? null,
    );
    if (forward !== null && ivStrikes.length > 0) {
      const tYears = daysToExpiry(tradeDate, ivExpiry) / 365;
      let atmStrike = ivStrikes[0] ?? 0;
      for (const s of ivStrikes) {
        if (Math.abs(s - forward) < Math.abs(atmStrike - forward)) atmStrike = s;
      }
      const legIv = (type: OptionType): number | null => {
        const leg = ivChain.find((r) => r.optionType === type && r.strike === atmStrike);
        if (!leg || leg.settlementPrice <= 0) return null;
        return black76ImpliedVol(leg.settlementPrice, forward, atmStrike, tYears, type);
      };
      const ceIv = legIv('CE');
      const peIv = legIv('PE');
      atmIv = ceIv !== null && peIv !== null ? (ceIv + peIv) / 2 : (ceIv ?? peIv);
    }
  }

  return {
    pcrOiNear,
    pcrOiAll,
    pcrVolume,
    atmIv,
    highestCallOiStrike: highestOiStrike(nearCalls),
    highestPutOiStrike: highestOiStrike(nearPuts),
    largestFreshCallOiStrike: largestFreshStrike(nearCalls),
    largestFreshPutOiStrike: largestFreshStrike(nearPuts),
    callUnwindingAboveSpot: unwinding(nearCalls, (k) => spot !== null && k > spot),
    putUnwindingBelowSpot: unwinding(nearPuts, (k) => spot !== null && k < spot),
    maxPain,
  };
}

// ---------------------------------------------------------------------------
// Divergence flags (Phase 3 item 4, plan "Defensive conditions" /
// "Constructive deployment conditions"). Mechanical, constant-thresholded
// checks computed ON READ — never stored, never a trading rule on their own.
// ---------------------------------------------------------------------------

/** A 5-session spot move smaller than this (in %) does not anchor rule 1 or 4. */
export const DIVERGENCE_SPOT_MOVE_5D_PCT = 1.0;
/** FII 1-y exposure percentile at or below this reads as "extremely short". */
export const DIVERGENCE_FII_PCTILE_FLOOR = 10;
/** FII 1-y exposure percentile at or above this reads as "crowded long". */
export const DIVERGENCE_FII_PCTILE_CEILING = 90;

/** Breadth slice of DivergenceInput — all nullable, a null disables its rule. */
export interface DivergenceBreadthInput {
  /** market_state_daily.ad_ratio, latest session. */
  adRatio: number | null;
  /** market_state_daily.pct_above_50ma, latest session. */
  pctAbove50maNow: number | null;
  /** market_state_daily.pct_above_50ma, 5 sessions earlier. */
  pctAbove50ma5dAgo: number | null;
}

/** Inputs for detectPositioningDivergences. Any null skips the rules that need it. */
export interface DivergenceInput {
  /** ^NSEI close change over the last 5 sessions, in %. */
  spot5dChangePct: number | null;
  /** derivatives_participant_summary_daily.fii_index_fut_net_chg_5d. */
  fiiNetChg5d: number | null;
  /** derivatives_participant_summary_daily.fii_net_exposure_pctile_1y. */
  fiiPctile1y: number | null;
  /** NIFTY derivatives_market_summary_daily.futures_positioning_state. */
  niftyPositioningState: string | null;
  breadth: DivergenceBreadthInput;
  /** market_state_daily.india_vix, latest session and 5 sessions earlier. */
  vixNow: number | null;
  vix5dAgo: number | null;
  /** NIFTY derivatives_market_summary_daily.put_unwinding_below_spot. */
  putUnwindingBelowSpot: number | null;
  /** derivatives_participant_summary_daily.client_index_fut_net. */
  clientNetIndexFut: number | null;
}

/**
 * Five mechanical positioning-vs-price/breadth divergence checks, each a
 * documented constant-thresholded rule producing one human sentence. A null
 * input skips the rules that read it; no rule firing returns [].
 */
export function detectPositioningDivergences(input: DivergenceInput): string[] {
  const {
    spot5dChangePct,
    fiiNetChg5d,
    fiiPctile1y,
    niftyPositioningState,
    breadth,
    vixNow,
    vix5dAgo,
    putUnwindingBelowSpot,
    clientNetIndexFut,
  } = input;
  const out: string[] = [];

  // 1. Price up > 1% over 5 sessions while FII net 5d change is negative.
  if (
    spot5dChangePct !== null &&
    fiiNetChg5d !== null &&
    spot5dChangePct > DIVERGENCE_SPOT_MOVE_5D_PCT &&
    fiiNetChg5d < 0
  ) {
    out.push(
      `price rising without FII participation — index up ${spot5dChangePct.toFixed(1)}% over 5 sessions while FII index-futures net fell`,
    );
  }

  // 2. NIFTY short build-up while breadth deteriorates (% above 50-DMA fell
  //    over 5 sessions AND ad_ratio < 1).
  if (
    niftyPositioningState === 'short_buildup' &&
    breadth.pctAbove50maNow !== null &&
    breadth.pctAbove50ma5dAgo !== null &&
    breadth.pctAbove50maNow < breadth.pctAbove50ma5dAgo &&
    breadth.adRatio !== null &&
    breadth.adRatio < 1
  ) {
    out.push(
      'short build-up with weakening breadth (% above 50-DMA falling, A/D below 1) — defensive cluster',
    );
  }

  // 3. Put OI below spot unwinding while VIX rose over 5 sessions.
  if (
    putUnwindingBelowSpot !== null &&
    putUnwindingBelowSpot > 0 &&
    vixNow !== null &&
    vix5dAgo !== null &&
    vixNow > vix5dAgo
  ) {
    out.push('put support below spot unwinding as VIX rises');
  }

  // 4. FII percentile at the floor, retail net long, price down over 5 sessions.
  if (
    fiiPctile1y !== null &&
    fiiPctile1y <= DIVERGENCE_FII_PCTILE_FLOOR &&
    clientNetIndexFut !== null &&
    clientNetIndexFut > 0 &&
    spot5dChangePct !== null &&
    spot5dChangePct < 0
  ) {
    out.push(
      'institutions extremely short (FII exposure ≤ 10th percentile), retail net long into price weakness — contrarian tension',
    );
  }

  // 5. FII percentile at the ceiling while NIFTY futures show long unwinding.
  if (
    fiiPctile1y !== null &&
    fiiPctile1y >= DIVERGENCE_FII_PCTILE_CEILING &&
    niftyPositioningState === 'long_unwinding'
  ) {
    out.push('crowded FII longs (≥ 90th percentile) beginning to unwind');
  }

  return out;
}
