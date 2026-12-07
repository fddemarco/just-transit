import type { Prefs, VehicleKind } from "../prefs/schema.ts";
import { modeKeyOf } from "./normalize.ts";
import { VEHICLE_LABEL, type Applied } from "./toOtp.ts";
import type { Itinerary } from "./types.ts";

/** A one-click change to a preference that would make the itinerary pass. */
export interface Relax {
  pref:
    | "transfers.max"
    | "transfers.maxVehicleTypes"
    | "walk.maxTotalMeters"
    | "walk.maxPerTransferMeters"
    | "bike.maxTotalMeters";
  value: number;
}

export type OtpNoticeCategory = "similar" | "worse" | "window";

export type Reason =
  /** walking = how many of `actual` are walks between stops (only when transfers.countWalking is on). */
  | { kind: "maxTransfers"; limit: number; actual: number; walking?: number; relax: Relax }
  | { kind: "maxWalk"; limit: number; actual: number; relax: Relax }
  /** actual = the longest walk between two rides. */
  | { kind: "maxTransferWalk"; limit: number; actual: number; relax: Relax }
  | { kind: "maxVehicleTypes"; limit: number; actual: number; types: VehicleKind[]; relax: Relax }
  | { kind: "maxBike"; limit: number; actual: number; relax: Relax }
  | { kind: "otp"; tag: string; category: OtpNoticeCategory; text: string };

/**
 * OTP's itinerary filter chain tags (OTP 2.10, routing/algorithm/filterchain).
 *  - similar: near-duplicates of another option → shown as "similar options" of their group
 *  - window:  outside the current search window / page → not shown; they arrive with "load more"
 *  - worse:   OTP judged them clearly worse → shown in the hidden tray with the reason
 */
export function classifyOtpTag(tag: string): OtpNoticeCategory {
  if (
    tag === "outside-search-window" ||
    tag === "flex-outside-search-window" ||
    tag === "paging-filter" ||
    tag === "number-of-itineraries-filter"
  ) {
    return "window";
  }
  if (
    tag.includes("group-by") ||
    tag === "same-first-or-last-trip-filter" ||
    tag === "other-than-same-legs-max-generalized-cost-filter"
  ) {
    return "similar";
  }
  return "worse";
}

const OTP_TAG_TEXT: Record<string, string> = {
  "transit-cost-filter": "Much slower or less comfortable than similar options",
  "non-transit-cost-filter": "Walking or cycling this is much worse than the other options",
  "transit-vs-street-filter": "Walking or cycling is better than this combination",
  "transit-vs-walk-filter": "Walking the whole way is better than this combination",
  "bikerental-vs-walk-filter": "Almost all walking; the Ecobici leg barely helps",
  "park-and-ride-vs-walk-filter": "Almost all walking; the bike or car leg barely helps",
  "remove-itineraries-with-short-street-leg": "Includes a bike or car leg that is too short",
  "remove-walk-only-filter": "Walking only",
};

export function describeReason(r: Reason): string {
  switch (r.kind) {
    case "maxTransfers":
      return r.walking
        ? `${r.actual} transfers (${r.walking} walking between stops): your maximum is ${r.limit}`
        : `${r.actual} transfers: your maximum is ${r.limit}`;
    case "maxWalk":
      return `${r.actual} m walking: your maximum is ${r.limit} m`;
    case "maxTransferWalk":
      return `${r.actual} m walking at one transfer: your maximum per transfer is ${r.limit} m`;
    case "maxVehicleTypes":
      return `Uses ${r.actual} kinds of vehicle (${r.types.map((t) => VEHICLE_LABEL[t].toLowerCase()).join(", ")}): your maximum is ${r.limit}`;
    case "maxBike":
      return `${r.actual} m cycling: your maximum is ${r.limit} m`;
    case "otp":
      return OTP_TAG_TEXT[r.tag] ?? `Discarded by the router (${r.tag})`;
  }
}

export function describeRelax(r: Relax): string {
  switch (r.pref) {
    case "transfers.max":
      return `Allow up to ${r.value} transfers`;
    case "walk.maxTotalMeters":
      return `Allow walking up to ${r.value} m`;
    case "walk.maxPerTransferMeters":
      return `Allow up to ${r.value} m walking per transfer`;
    case "transfers.maxVehicleTypes":
      return `Allow up to ${r.value} kinds of vehicle`;
    case "bike.maxTotalMeters":
      return `Allow cycling up to ${r.value} m`;
  }
}

/** Round a limit up to a friendly number so "relax" doesn't produce 1137 m. */
const roundUp = (v: number, step: number) => Math.ceil(v / step) * step;

/**
 * Walking distance of each transfer: the walk legs between two consecutive rides, summed (OTP can
 * split one walk into several legs). Walks before the first ride and after the last are not
 * transfers, and neither are walks to and from an intermediate stop the user asked to visit.
 * Bike legs in between don't count as walking.
 */
export function transferWalksM(it: Itinerary): number[] {
  const out: number[] = [];
  let seenRide = false;
  let pending = 0;
  for (const l of it.legs) {
    if (l.transit) {
      if (seenRide) out.push(Math.round(pending));
      seenRide = true;
      pending = 0;
    } else if (l.mode === "WALK") {
      pending += l.distanceM;
    }
    // Reaching a stop the user asked to visit ends that part of the trip: the walk there and the
    // walk back to the next ride are part of the visit, not a transfer.
    if (l.to.via) {
      seenRide = false;
      pending = 0;
    }
  }
  return out;
}

/**
 * Transfers that include walking between two stops (a walk leg longer than 0 m between two rides). Changing vehicle at
 * the same stop, and walks to the first stop, from the last one or to/from an intermediate stop, are not counted.
 */
export function walkingTransfers(it: Itinerary): number {
  return transferWalksM(it).filter((m) => m > 0).length;
}

/**
 * Transfers as the user counts them. `it.transfers` is changes of vehicle (as OTP counts them, minus resuming after an
 * intermediate stop); with transfers.countWalking each walk between stops adds one more.
 * Expects a raw itinerary: evaluatePlan's results already carry the counted value.
 */
export function countTransfers(it: Itinerary, prefs: Prefs): number {
  return it.transfers + (prefs.transfers.countWalking ? walkingTransfers(it) : 0);
}

/** Distinct kinds of vehicle (bus, subway, train, tram, car) ridden, in order of first use. */
export function vehicleTypes(it: Itinerary): VehicleKind[] {
  const out: VehicleKind[] = [];
  for (const l of it.legs) {
    const k: VehicleKind | null =
      l.mode === "CAR" ? "car" : l.transit ? (l.route?.modeKey ?? modeKeyOf(l.mode)) : null;
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}

export function hardRuleReasons(it: Itinerary, prefs: Prefs): Reason[] {
  const out: Reason[] = [];
  const maxT = prefs.transfers.max;
  const transfers = countTransfers(it, prefs);
  if (maxT !== null && transfers > maxT) {
    const walking = prefs.transfers.countWalking ? walkingTransfers(it) : 0;
    out.push({
      kind: "maxTransfers",
      limit: maxT,
      actual: transfers,
      ...(walking ? { walking } : {}),
      relax: { pref: "transfers.max", value: transfers },
    });
  }
  const maxW = prefs.walk.maxTotalMeters;
  if (maxW !== null && it.walkDistanceM > maxW) {
    out.push({
      kind: "maxWalk",
      limit: maxW,
      actual: it.walkDistanceM,
      relax: { pref: "walk.maxTotalMeters", value: roundUp(it.walkDistanceM, 100) },
    });
  }
  const maxTW = prefs.walk.maxPerTransferMeters;
  if (maxTW !== null) {
    const longest = Math.max(0, ...transferWalksM(it));
    if (longest > maxTW) {
      out.push({
        kind: "maxTransferWalk",
        limit: maxTW,
        actual: longest,
        relax: { pref: "walk.maxPerTransferMeters", value: roundUp(longest, 50) },
      });
    }
  }
  const maxVT = prefs.transfers.maxVehicleTypes;
  if (maxVT !== null) {
    const types = vehicleTypes(it);
    if (types.length > maxVT) {
      out.push({
        kind: "maxVehicleTypes",
        limit: maxVT,
        actual: types.length,
        types,
        relax: { pref: "transfers.maxVehicleTypes", value: types.length },
      });
    }
  }
  const maxB = prefs.bike.maxTotalMeters;
  if (maxB !== null && it.bikeDistanceM > maxB) {
    out.push({
      kind: "maxBike",
      limit: maxB,
      actual: it.bikeDistanceM,
      relax: { pref: "bike.maxTotalMeters", value: roundUp(it.bikeDistanceM, 500) },
    });
  }
  return out;
}

export interface ScoreBreakdown {
  /** OTP generalized cost (≈ seconds, weighted by walking/transfer preferences). */
  base: number;
  preferredBonus: number;
  avoidedPenalty: number;
  /** Cost per transfer, once per walk between stops, when transfers.countWalking is on (the router already charged one per change of vehicle). */
  walkingTransferPenalty: number;
  adjusted: number;
  preferredLines: string[];
  avoidedLines: string[];
}

export function score(it: Itinerary, prefs: Prefs): ScoreBreakdown {
  const pref = new Set(prefs.lines.preferred.map((l) => l.id));
  const avoid = new Set(prefs.lines.avoided.map((l) => l.id));
  const preferredLines: string[] = [];
  const avoidedLines: string[] = [];
  for (const l of it.legs) {
    if (!l.route) continue;
    if (pref.has(l.route.id)) preferredLines.push(l.route.shortName);
    if (avoid.has(l.route.id)) avoidedLines.push(l.route.shortName);
  }
  const preferredBonus = preferredLines.length * prefs.ranking.preferredLineBonusSeconds;
  const avoidedPenalty = avoidedLines.length * prefs.ranking.avoidedLinePenaltySeconds;
  const walkingTransferPenalty = prefs.transfers.countWalking ? walkingTransfers(it) * prefs.transfers.costSeconds : 0;
  return {
    base: it.generalizedCost,
    preferredBonus,
    avoidedPenalty,
    walkingTransferPenalty,
    adjusted: it.generalizedCost - preferredBonus + avoidedPenalty + walkingTransferPenalty,
    preferredLines,
    avoidedLines,
  };
}

/**
 * An evaluated itinerary. `transfers` is the counted value (see countTransfers); `walkingTransfers` says how many
 * transfers include walking between stops, whether or not the setting counts them.
 */
export type Ranked = Itinerary & { score: ScoreBreakdown; similarToOther: boolean; walkingTransfers: number };

export function compareRanked(prefs: Prefs) {
  const t = (s: string) => new Date(s).getTime();
  const byCost = (a: Ranked, b: Ranked) => a.score.adjusted - b.score.adjusted;
  switch (prefs.ranking.optimizeFor) {
    case "fastest":
      return (a: Ranked, b: Ranked) => t(a.end) - t(b.end) || byCost(a, b);
    case "fewestTransfers":
      return (a: Ranked, b: Ranked) => a.transfers - b.transfers || byCost(a, b);
    case "leastWalking":
      return (a: Ranked, b: Ranked) => a.walkDistanceM - b.walkDistanceM || byCost(a, b);
    case "balanced":
      return byCost;
  }
}

/** Filter + ranking settings, for the "Why these routes?" panel. Router settings come from toOtp. */
export function describeRules(prefs: Prefs): Applied[] {
  const out: Applied[] = [];
  if (prefs.transfers.max !== null) {
    out.push({
      where: "filter",
      pref: "transfers.max",
      label: "Maximum transfers",
      value: String(prefs.transfers.max),
    });
  }
  if (prefs.transfers.countWalking) {
    out.push({
      where: prefs.transfers.max !== null ? "filter" : "ranking",
      pref: "transfers.countWalking",
      label: "Walking between stops counts as a transfer",
      value: `Yes · +${Math.round(prefs.transfers.costSeconds / 60)} min each`,
    });
  }
  if (prefs.walk.maxTotalMeters !== null) {
    out.push({
      where: "filter",
      pref: "walk.maxTotalMeters",
      label: "Maximum walking",
      value: `${prefs.walk.maxTotalMeters} m`,
    });
  }
  if (prefs.walk.maxPerTransferMeters !== null) {
    out.push({
      where: "filter",
      pref: "walk.maxPerTransferMeters",
      label: "Maximum walking per transfer",
      value: `${prefs.walk.maxPerTransferMeters} m`,
    });
  }
  if (prefs.transfers.maxVehicleTypes !== null) {
    out.push({
      where: "filter",
      pref: "transfers.maxVehicleTypes",
      label: "Maximum kinds of vehicle",
      value: String(prefs.transfers.maxVehicleTypes),
    });
  }
  if (prefs.bike.kind !== "none" && prefs.bike.maxTotalMeters !== null) {
    out.push({
      where: "filter",
      pref: "bike.maxTotalMeters",
      label: "Maximum cycling",
      value: `${prefs.bike.maxTotalMeters} m`,
    });
  }
  const order = {
    balanced: "Balanced (time + comfort, per your preferences)",
    fastest: "Arrive earliest",
    fewestTransfers: "Fewest transfers",
    leastWalking: "Least walking",
  }[prefs.ranking.optimizeFor];
  out.push({ where: "ranking", pref: "ranking.optimizeFor", label: "Sort order", value: order });
  if (prefs.lines.preferred.length) {
    out.push({
      where: "ranking",
      pref: "lines.preferred",
      label: "Preferred lines (moved up)",
      value: `${prefs.lines.preferred.map((l) => l.label).join(", ")} · −${Math.round(prefs.ranking.preferredLineBonusSeconds / 60)} min each`,
    });
  }
  if (prefs.lines.avoided.length) {
    out.push({
      where: "ranking",
      pref: "lines.avoided",
      label: "Lines to avoid (moved down)",
      value: `${prefs.lines.avoided.map((l) => l.label).join(", ")} · +${Math.round(prefs.ranking.avoidedLinePenaltySeconds / 60)} min each`,
    });
  }
  return out;
}
