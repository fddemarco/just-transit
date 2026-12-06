import type { TransitModeKey } from "../prefs/schema.ts";
import type { Itinerary, Leg } from "../plan/types.ts";

/**
 * Stability: how much the arrival time is likely to vary from day to day (small = steady).
 *
 * There is no free history of real Buenos Aires travel times, so this is a model with stated
 * assumptions, not a measurement:
 *  - Riding: a spread proportional to ride time, larger for buses in traffic than for rail on its
 *    own track (RIDE_CV, assumed).
 *  - First wait: bus timetables are not kept in practice, so you may wait anywhere within one
 *    headway (uniform: variance h²/12); rail mostly keeps its timetable (small spread).
 *  - Each transfer: if the spread accumulated so far is larger than the slack before the next
 *    departure, you may miss it and wait one more headway. Headways come from the router (the
 *    next departures of the same leg) or, if missing, from a typical value per mode.
 * Recording API Transporte's real-time feed for a few weeks would replace these assumptions with
 * measured spreads per line and hour.
 */

export const RIDE_CV: Record<TransitModeKey, number> = { bus: 0.2, tram: 0.1, train: 0.1, subway: 0.06 };
export const DEFAULT_HEADWAY_S: Record<TransitModeKey, number> = { bus: 600, subway: 300, train: 900, tram: 900 };
/** Share of a rail headway by which it typically runs off schedule. */
const RAIL_WAIT_CV = 0.15;

export interface Stability {
  /** Standard deviation of arrival time, in seconds. */
  sdS: number;
  /** Chance of missing at least one connection (0–1). */
  missRisk: number;
  /** True when at least one headway was a default guess rather than from the timetable. */
  guessedHeadways: boolean;
  parts: Array<{ leg: number; what: "ride" | "wait" | "transfer"; sdS: number }>;
}

/** Standard normal upper tail, P(Z > z). */
function tail(z: number): number {
  // Abramowitz–Stegun 7.1.26 via erf.
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return z >= 0 ? (1 - erf) / 2 : (1 + erf) / 2;
}

const modeOf = (l: Leg): TransitModeKey => l.route?.modeKey ?? "bus";

export function stability(it: Itinerary): Stability {
  let variance = 0;
  let pAllMade = 1;
  let guessedHeadways = false;
  const parts: Stability["parts"] = [];
  let seenRide = false;
  it.legs.forEach((l, i) => {
    if (!l.transit) return;
    const mode = modeOf(l);
    let h = l.headwayS;
    if (!h) {
      h = DEFAULT_HEADWAY_S[mode];
      guessedHeadways = true;
    }
    if (!seenRide) {
      // First boarding: you plan to arrive at the stop on time; buses come when they come.
      const v = mode === "bus" ? (h * h) / 12 : (RAIL_WAIT_CV * h) ** 2;
      variance += v;
      parts.push({ leg: i, what: "wait", sdS: Math.round(Math.sqrt(v)) });
    } else {
      const prev = it.legs[i - 1]!;
      const slackS = Math.max(0, (Date.parse(l.start) - Date.parse(prev.end)) / 1000);
      // Spread accumulated so far (rides included) vs the slack before this departure.
      void prev;
      const sdSoFar = Math.sqrt(variance);
      const pMiss = sdSoFar > 0 ? tail(slackS / sdSoFar) : 0;
      // Missing adds one headway: Bernoulli(p) × h. Buses also arrive irregularly at the transfer.
      const v = pMiss * (1 - pMiss) * h * h + (mode === "bus" ? (h * h) / 12 : (RAIL_WAIT_CV * h) ** 2) * 0.5;
      variance += v;
      pAllMade *= 1 - pMiss;
      parts.push({ leg: i, what: "transfer", sdS: Math.round(Math.sqrt(v)) });
    }
    const vr = (RIDE_CV[mode] * l.durationS) ** 2;
    variance += vr;
    parts.push({ leg: i, what: "ride", sdS: Math.round(Math.sqrt(vr)) });
    seenRide = true;
  });
  return { sdS: Math.round(Math.sqrt(variance)), missRisk: 1 - pAllMade, guessedHeadways, parts };
}
