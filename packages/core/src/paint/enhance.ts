import type { Prefs } from "../prefs/schema.ts";
import type { Itinerary, Place } from "../plan/types.ts";
import { estimateFare, FARES, type FareEstimate, type FareTable } from "./fare.ts";
import { safetyExposure, type SafetyExposure, type SafetyGrid } from "./safety.ts";
import { stability, type Stability } from "./stability.ts";
import {
  itineraryPath,
  lengthM,
  maxDeviationM,
  overlapShare,
  similarity,
  type LatLon,
  type Similarity,
} from "./geometry.ts";

/**
 * "Paint a route": the user sketches a path on the map, we pick the itinerary that follows it best
 * ("your route"), estimate what it costs, then suggest similar itineraries that are faster, cheaper
 * or nicer.
 *
 * Definitions (also shown in the UI):
 *  - Similar: has something in common with your route (≥ 40% of it runs along your route, or it
 *    rides one of the same lines, or it changes vehicles where yours does) AND doesn't stray (never
 *    more than 1 km from your route, path at most 1.4× as long).
 *  - Faster: arrives at least 2 min earlier.
 *  - Cheaper: lower estimated SUBE fare.
 *  - Nicer (safer): less exposure to street crime and traffic while walking and waiting (see
 *    safety.ts): at least 20% and 1 min-equivalent less, arriving no more than 10 min later.
 *  - Steadier: arrival time varies less from day to day (see stability.ts): spread at least 2 min
 *    smaller, arriving no more than 10 min later.
 */

export const SIMILAR = {
  minCorridorShare: 0.4,
  corridorToleranceM: 200,
  transferPointToleranceM: 200,
  maxDeviationM: 1000,
  maxLengthRatio: 1.4,
} as const;

export const BETTER = {
  fasterByS: 120,
  cheaperByArs: 1,
  /** Safer: exposure at least this share lower… */
  saferByShare: 0.2,
  /** …and at least this many seconds-equivalent lower. */
  saferByS: 60,
  steadierByS: 120,
  /** Safer and steadier options may arrive at most this much later. */
  maxLaterS: 600,
  perList: 3,
} as const;

export interface RouteCosts {
  durationS: number;
  arrival: string;
  rideS: number;
  walkS: number;
  /** Time standing at stops between legs (not time spent at an intermediate stop you asked for). */
  waitS: number;
  walkM: number;
  transfers: number;
  fare: FareEstimate;
  /** Null when no safety data is loaded. */
  safety: SafetyExposure | null;
  stability: Stability;
}

export function routeCosts(
  it: Itinerary,
  _prefs: Prefs,
  fares: FareTable = FARES,
  grid: SafetyGrid | null = null,
): RouteCosts {
  let rideS = 0;
  let walkS = 0;
  let waitS = 0;
  it.legs.forEach((l, i) => {
    if (l.transit) rideS += l.durationS;
    else if (l.mode === "WALK") walkS += l.durationS;
    const prev = it.legs[i - 1];
    if (prev && !prev.to.via) {
      waitS += Math.max(0, (new Date(l.start).getTime() - new Date(prev.end).getTime()) / 1000);
    }
  });
  return {
    durationS: it.durationS,
    arrival: it.end,
    rideS,
    walkS,
    waitS: Math.round(waitS),
    walkM: it.walkDistanceM,
    transfers: it.transfers,
    fare: estimateFare(it, fares),
    safety: grid ? safetyExposure(it, grid) : null,
    stability: stability(it),
  };
}

/** Itineraries ordered by how well they follow the drawing (best first). */
export function matchDrawing<T extends Itinerary>(
  itineraries: T[],
  drawing: LatLon[],
): Array<{ itinerary: T; similarity: Similarity }> {
  return itineraries
    .map((itinerary) => ({ itinerary, similarity: similarity(itineraryPath(itinerary), drawing) }))
    .sort(
      (a, b) =>
        b.similarity.score - a.similarity.score ||
        a.itinerary.generalizedCost - b.itinerary.generalizedCost,
    );
}

export interface InCommon {
  /** Share of the alternative that runs along your route (0–1). */
  corridorShare: number;
  /** Lines both ride. */
  sharedLines: string[];
  /** Names of the places where both change vehicles. */
  sharedTransfers: string[];
  maxDeviationM: number;
  /** Alternative path length / your path length. */
  lengthRatio: number;
  similar: boolean;
  /** Why not similar, when it isn't. */
  why: string | null;
}

/** Where a route changes vehicles: getting off a ride that isn't the last, boarding one that isn't the first. */
function transferPoints(it: Itinerary): Place[] {
  const rides = it.legs.filter((l) => l.transit);
  return rides.flatMap((l, i) => [
    ...(i > 0 ? [l.from] : []),
    ...(i < rides.length - 1 ? [l.to] : []),
  ]);
}

const metersBetween = (a: Place, b: Place) => {
  const kx = Math.cos((a.lat * Math.PI) / 180) * 111_320;
  return Math.hypot((a.lon - b.lon) * kx, (a.lat - b.lat) * 110_540);
};

export function inCommon(alt: Itinerary, yours: Itinerary): InCommon {
  const a = itineraryPath(alt);
  const y = itineraryPath(yours);
  const corridorShare = overlapShare(a, y, SIMILAR.corridorToleranceM);
  const yourLines = new Map(yours.legs.flatMap((l) => (l.route ? [[l.route.id, l.route.shortName] as const] : [])));
  const sharedLines = [
    ...new Set(alt.legs.flatMap((l) => (l.route && yourLines.has(l.route.id) ? [l.route.shortName] : []))),
  ];
  const yourTransfers = transferPoints(yours);
  const sharedTransfers = [
    ...new Set(
      transferPoints(alt).flatMap((p) =>
        yourTransfers.some((q) => (p.stopId && p.stopId === q.stopId) || metersBetween(p, q) <= SIMILAR.transferPointToleranceM)
          ? [p.name || "a shared stop"]
          : [],
      ),
    ),
  ];
  const dev = maxDeviationM(a, y);
  const lengthRatio = lengthM(a) / Math.max(1, lengthM(y));
  let why: string | null = null;
  if (corridorShare < SIMILAR.minCorridorShare && !sharedLines.length && !sharedTransfers.length) {
    why = "Nothing in common with your route";
  } else if (dev > SIMILAR.maxDeviationM) {
    why = `Strays ${(dev / 1000).toFixed(1)} km from your route`;
  } else if (lengthRatio > SIMILAR.maxLengthRatio) {
    why = `Path is ${lengthRatio.toFixed(1)}× as long as yours`;
  }
  return { corridorShare, sharedLines, sharedTransfers, maxDeviationM: Math.round(dev), lengthRatio, similar: !why, why };
}

export type Better = "faster" | "cheaper" | "safer" | "steadier";

export interface Suggestion<T extends Itinerary = Itinerary> {
  itinerary: T;
  costs: RouteCosts;
  common: InCommon;
  /** Alternative minus yours: negative = better. */
  delta: {
    arrivalS: number;
    fare: number;
    /** Null without safety data. */
    exposureS: number | null;
    /** Change in arrival-time spread (standard deviation). */
    spreadS: number;
    walkM: number;
    transfers: number;
  };
  better: Better[];
}

export interface Enhancement<T extends Itinerary = Itinerary> {
  yours: { itinerary: T; costs: RouteCosts };
  faster: Suggestion<T>[];
  cheaper: Suggestion<T>[];
  safer: Suggestion<T>[];
  steadier: Suggestion<T>[];
  /** False when no safety data is loaded: the safer list is empty for that reason. */
  hasSafety: boolean;
  /** Every similar alternative, best overall first (most ways better, then most in common). */
  similar: Suggestion<T>[];
  /** Alternatives left out because they aren't similar to your route. */
  notSimilar: number;
}

/**
 * Keep the best entry per ride pattern (same lines boarded and left at the same stops), so one
 * option at two departure times doesn't fill a list.
 */
function bestPerCombination<T extends Itinerary>(xs: Suggestion<T>[]): Suggestion<T>[] {
  const seen = new Set<string>();
  return xs.filter((s) => {
    const k = s.itinerary.legs
      .filter((l) => l.transit)
      .map((l) => `${l.route?.id}@${l.from.stopId ?? l.from.name}>${l.to.stopId ?? l.to.name}`)
      .join("|");
    return seen.has(k) ? false : (seen.add(k), true);
  });
}

export function enhanceRoute<T extends Itinerary>(
  yours: T,
  candidates: T[],
  prefs: Prefs,
  grid: SafetyGrid | null = null,
  fares: FareTable = FARES,
): Enhancement<T> {
  const mine = routeCosts(yours, prefs, fares, grid);
  const t = (iso: string) => new Date(iso).getTime();
  let notSimilar = 0;
  const similar: Suggestion<T>[] = [];
  const seen = new Set<string>([yours.id]);
  for (const c of candidates) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    const common = inCommon(c, yours);
    if (!common.similar) {
      notSimilar++;
      continue;
    }
    const costs = routeCosts(c, prefs, fares, grid);
    const delta = {
      arrivalS: Math.round((t(costs.arrival) - t(mine.arrival)) / 1000),
      fare: Math.round((costs.fare.total - mine.fare.total) * 100) / 100,
      exposureS: costs.safety && mine.safety ? costs.safety.exposureS - mine.safety.exposureS : null,
      spreadS: costs.stability.sdS - mine.stability.sdS,
      walkM: costs.walkM - mine.walkM,
      transfers: costs.transfers - mine.transfers,
    };
    const better: Better[] = [];
    if (delta.arrivalS <= -BETTER.fasterByS) better.push("faster");
    if (delta.fare <= -BETTER.cheaperByArs) better.push("cheaper");
    const notLate = delta.arrivalS <= BETTER.maxLaterS;
    if (
      notLate &&
      delta.exposureS !== null &&
      delta.exposureS <= -BETTER.saferByS &&
      delta.exposureS <= -BETTER.saferByShare * mine.safety!.exposureS
    )
      better.push("safer");
    if (notLate && delta.spreadS <= -BETTER.steadierByS) better.push("steadier");
    similar.push({ itinerary: c, costs, common, delta, better });
  }
  const tie = (a: Suggestion<T>, b: Suggestion<T>) => b.common.corridorShare - a.common.corridorShare;
  const list = (k: Better, by: (s: Suggestion<T>) => number) =>
    bestPerCombination(similar.filter((s) => s.better.includes(k)).sort((a, b) => by(a) - by(b) || tie(a, b))).slice(
      0,
      BETTER.perList,
    );
  return {
    yours: { itinerary: yours, costs: mine },
    faster: list("faster", (s) => s.delta.arrivalS),
    cheaper: list("cheaper", (s) => s.delta.fare),
    safer: list("safer", (s) => s.delta.exposureS ?? 0),
    steadier: list("steadier", (s) => s.delta.spreadS),
    hasSafety: !!grid,
    similar: similar.sort((a, b) => b.better.length - a.better.length || tie(a, b)),
    notSimilar,
  };
}
