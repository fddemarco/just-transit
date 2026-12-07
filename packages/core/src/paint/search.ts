import type { Prefs } from "../prefs/schema.ts";
import type { Itinerary } from "../plan/types.ts";

/**
 * A painted route needs more candidates than a normal search: the line you drew may not be among
 * OTP's top few, and the "enhance" lists need options that trade time for comfort. So we search
 * three times with the same trip and merge:
 *  - your preferences,
 *  - "direct": walking and transfers weigh a lot more (finds one-seat rides and short walks),
 *  - "quick": walking and transfers weigh almost nothing (finds the fastest chains).
 * Limits (filters), banned lines and modes are the same in all three.
 */
export function paintSearchPrefs(prefs: Prefs): Array<{ name: "yours" | "direct" | "quick"; prefs: Prefs }> {
  const direct = structuredClone(prefs);
  direct.walk.reluctance = Math.min(10, prefs.walk.reluctance * 2.5);
  direct.transfers.costSeconds = Math.min(1800, Math.max(900, prefs.transfers.costSeconds * 3));
  const quick = structuredClone(prefs);
  quick.walk.reluctance = 1;
  quick.transfers.costSeconds = 0;
  for (const p of [direct, quick]) p.results.perPage = Math.max(p.results.perPage, 8);
  return [
    { name: "yours", prefs },
    { name: "direct", prefs: direct },
    { name: "quick", prefs: quick },
  ];
}

/**
 * Each search's OTP cost uses its own weights, so they can't be compared. Merged results get one
 * cost with YOUR weights: duration + extra for walking (reluctance − 1) + cost per transfer.
 * Like OTP's own cost, it charges changes of vehicle only: walking between stops counted as a transfer
 * (transfers.countWalking) is added by score() in the browser, the same for every search.
 */
export function uniformCost(it: Itinerary, prefs: Prefs): number {
  const walkS = it.legs.filter((l) => l.mode === "WALK").reduce((a, l) => a + l.durationS, 0);
  return Math.round(it.durationS + walkS * (prefs.walk.reluctance - 1) + it.transfers * prefs.transfers.costSeconds);
}

/** Merge the three result sets: de-duplicated, re-costed with your weights. */
export function mergePaintResults<T extends Itinerary>(sets: T[][], prefs: Prefs): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of sets.flat()) {
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    out.push({ ...it, generalizedCost: uniformCost(it, prefs) });
  }
  return out;
}
