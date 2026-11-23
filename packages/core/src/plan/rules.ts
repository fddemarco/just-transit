import type { Prefs } from "../prefs/schema.ts";
import type { Applied } from "./toOtp.ts";
import type { Itinerary } from "./types.ts";

/** A one-click change to a preference that would make the itinerary pass. */
export interface Relax {
  pref: "transfers.max" | "walk.maxTotalMeters" | "bike.maxTotalMeters";
  value: number;
}

export type OtpNoticeCategory = "similar" | "worse" | "window";

export type Reason =
  | { kind: "maxTransfers"; limit: number; actual: number; relax: Relax }
  | { kind: "maxWalk"; limit: number; actual: number; relax: Relax }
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
  "transit-cost-filter": "Mucho más lento o incómodo que otras opciones similares",
  "non-transit-cost-filter": "Hacerlo a pie o en bici es mucho peor que las otras opciones",
  "transit-vs-street-filter": "Ir a pie o en bici es mejor que esta combinación",
  "transit-vs-walk-filter": "Caminar todo el trayecto es mejor que esta combinación",
  "bikerental-vs-walk-filter": "Casi todo el viaje es caminando; la Ecobici casi no ayuda",
  "park-and-ride-vs-walk-filter": "Casi todo el viaje es caminando; la bici casi no ayuda",
  "remove-itineraries-with-short-street-leg": "Incluye un tramo en bici demasiado corto",
  "remove-walk-only-filter": "Es solo caminando",
};

export function describeReason(r: Reason): string {
  switch (r.kind) {
    case "maxTransfers":
      return `${r.actual} transbordos: tu máximo es ${r.limit}`;
    case "maxWalk":
      return `${r.actual} m caminando: tu máximo es ${r.limit} m`;
    case "maxBike":
      return `${r.actual} m en bici: tu máximo es ${r.limit} m`;
    case "otp":
      return OTP_TAG_TEXT[r.tag] ?? `Descartado por el planificador (${r.tag})`;
  }
}

export function describeRelax(r: Relax): string {
  switch (r.pref) {
    case "transfers.max":
      return `Permitir hasta ${r.value} transbordos`;
    case "walk.maxTotalMeters":
      return `Permitir caminar hasta ${r.value} m`;
    case "bike.maxTotalMeters":
      return `Permitir pedalear hasta ${r.value} m`;
  }
}

/** Round a limit up to a friendly number so "relax" doesn't produce 1137 m. */
const roundUp = (v: number, step: number) => Math.ceil(v / step) * step;

export function hardRuleReasons(it: Itinerary, prefs: Prefs): Reason[] {
  const out: Reason[] = [];
  const maxT = prefs.transfers.max;
  if (maxT !== null && it.transfers > maxT) {
    out.push({
      kind: "maxTransfers",
      limit: maxT,
      actual: it.transfers,
      relax: { pref: "transfers.max", value: it.transfers },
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
  return {
    base: it.generalizedCost,
    preferredBonus,
    avoidedPenalty,
    adjusted: it.generalizedCost - preferredBonus + avoidedPenalty,
    preferredLines,
    avoidedLines,
  };
}

export type Ranked = Itinerary & { score: ScoreBreakdown; similarToOther: boolean };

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

/** Filter + ranking settings, for the "¿Por qué estas rutas?" panel. Router settings come from toOtp. */
export function describeRules(prefs: Prefs): Applied[] {
  const out: Applied[] = [];
  if (prefs.transfers.max !== null) {
    out.push({
      where: "filter",
      pref: "transfers.max",
      label: "Máximo de transbordos",
      value: String(prefs.transfers.max),
    });
  }
  if (prefs.walk.maxTotalMeters !== null) {
    out.push({
      where: "filter",
      pref: "walk.maxTotalMeters",
      label: "Máximo a caminar",
      value: `${prefs.walk.maxTotalMeters} m`,
    });
  }
  if (prefs.bike.kind !== "none" && prefs.bike.maxTotalMeters !== null) {
    out.push({
      where: "filter",
      pref: "bike.maxTotalMeters",
      label: "Máximo en bici",
      value: `${prefs.bike.maxTotalMeters} m`,
    });
  }
  const order = {
    balanced: "Equilibrado (tiempo + comodidad según tus preferencias)",
    fastest: "Llegar antes",
    fewestTransfers: "Menos transbordos",
    leastWalking: "Caminar menos",
  }[prefs.ranking.optimizeFor];
  out.push({ where: "ranking", pref: "ranking.optimizeFor", label: "Orden", value: order });
  if (prefs.lines.preferred.length) {
    out.push({
      where: "ranking",
      pref: "lines.preferred",
      label: "Líneas preferidas (suben en la lista)",
      value: `${prefs.lines.preferred.map((l) => l.label).join(", ")} · −${Math.round(prefs.ranking.preferredLineBonusSeconds / 60)} min c/u`,
    });
  }
  if (prefs.lines.avoided.length) {
    out.push({
      where: "ranking",
      pref: "lines.avoided",
      label: "Líneas a evitar (bajan en la lista)",
      value: `${prefs.lines.avoided.map((l) => l.label).join(", ")} · +${Math.round(prefs.ranking.avoidedLinePenaltySeconds / 60)} min c/u`,
    });
  }
  return out;
}
