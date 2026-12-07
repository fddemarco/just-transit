import type { Prefs } from "../prefs/schema.ts";
import {
  classifyOtpTag,
  compareRanked,
  describeRules,
  hardRuleReasons,
  score,
  type Ranked,
  type Reason,
  countTransfers,
  walkingTransfers,
} from "./rules.ts";
import type { Applied } from "./toOtp.ts";
import type { Itinerary } from "./types.ts";

/**
 * Turns the raw itineraries of all loaded pages into what the UI shows. Pure and fast, so it runs
 * in the browser: changing a filter or ranking setting (or clicking "relax") re-evaluates
 * instantly, without asking OTP again. Router settings need a new request (see routerKey).
 */

export interface Group {
  /** Same sequence of lines and street modes, e.g. "152 → D", or "152 → stop → 152" around an intermediate stop. */
  key: string;
  label: string[];
  best: Ranked;
  /** Other departures / variants of the same combination: "similar options". */
  similar: Ranked[];
}

export interface Hidden {
  itinerary: Ranked;
  reasons: Reason[];
}

export interface Evaluation {
  groups: Group[];
  hidden: Hidden[];
  /** Itineraries OTP returned outside the current window; they show up again via "load more". */
  outsideWindow: number;
  applied: Applied[];
}

export function groupKey(it: Itinerary): { key: string; label: string[] } {
  const parts: string[] = [];
  const label: string[] = [];
  let stopBefore = false;
  for (const l of it.legs) {
    let k: string | null = null;
    let lbl: string | null = null;
    if (l.transit && l.route) {
      k = l.route.id;
      lbl = l.route.shortName;
    } else if (l.mode === "BICYCLE") {
      k = l.rentedBike ? "ECOBICI" : "BICYCLE";
      lbl = l.rentedBike ? "Ecobici" : "Bici";
    } else if (l.mode === "CAR") {
      k = "CAR";
      lbl = "Car";
    }
    if (k && (parts.at(-1) !== k || stopBefore)) {
      if (stopBefore && parts.length) {
        parts.push("STOP");
        label.push("stop");
      }
      parts.push(k);
      label.push(lbl!);
      stopBefore = false;
    }
    // An intermediate stop splits the trip: "152, stop, 152" is not the same option as a direct 152.
    if (l.to.via) stopBefore = true;
  }
  if (parts.length === 0) return { key: "WALK", label: ["A pie"] };
  return { key: parts.join(">"), label };
}

export function dedupe<T extends Itinerary>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
}

export function evaluatePlan(itineraries: Itinerary[], prefs: Prefs): Evaluation {
  const cmp = compareRanked(prefs);
  const shown: Ranked[] = [];
  const hidden: Hidden[] = [];
  let outsideWindow = 0;

  for (const it of dedupe(itineraries)) {
    const otpReasons: Reason[] = it.otpNotices.map((n) => ({
      kind: "otp",
      tag: n.tag,
      category: classifyOtpTag(n.tag),
      text: n.text,
    }));
    if (otpReasons.some((r) => r.kind === "otp" && r.category === "window")) {
      outsideWindow++;
      continue;
    }
    const ranked: Ranked = {
      ...it,
      transfers: countTransfers(it, prefs),
      walkingTransfers: walkingTransfers(it),
      score: score(it, prefs),
      similarToOther: otpReasons.some((r) => r.kind === "otp" && r.category === "similar"),
    };
    const reasons = [
      ...hardRuleReasons(it, prefs),
      ...otpReasons.filter((r) => r.kind === "otp" && r.category === "worse"),
    ];
    if (reasons.length) hidden.push({ itinerary: ranked, reasons });
    else shown.push(ranked);
  }

  shown.sort(cmp);
  const byKey = new Map<string, Group>();
  for (const r of shown) {
    const { key, label } = groupKey(r);
    const g = byKey.get(key);
    if (g) g.similar.push(r);
    else byKey.set(key, { key, label, best: r, similar: [] });
  }
  for (const g of byKey.values()) {
    g.similar.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
  }
  // A combination that only exists as a near-duplicate never leads the list over a genuine option.
  const groups = [...byKey.values()].sort(
    (a, b) => Number(a.best.similarToOther) - Number(b.best.similarToOther) || cmp(a.best, b.best),
  );
  hidden.sort((a, b) => cmp(a.itinerary, b.itinerary));

  return { groups, hidden, outsideWindow, applied: describeRules(prefs) };
}
