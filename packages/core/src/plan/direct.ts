import type { NormalizedPlan } from "./normalize.ts";
import type { Itinerary } from "./types.ts";

/**
 * OTP 2.10 runs no direct (street-only) search through via locations: driving or cycling the whole way with
 * intermediate stops returns NO_DIRECT_MODE_CONNECTION. So such a search is split into one search per part
 * (origin → stop 1 → … → destination) and the parts are joined here, with the stay at each stop in between.
 */

interface Visit {
  visit: { coordinate: { latitude: number; longitude: number }; label?: string; minimumWaitTime?: string };
}

/** The variables of each part, or null when the search has no via stops (it runs as is). */
export function directPartVariables(
  variables: Record<string, unknown>,
  modes: Record<string, unknown>,
): Array<Record<string, unknown>> | null {
  const via = variables.via as Visit[] | undefined;
  if (!via?.length || !modes.directOnly) return null;
  const { via: _via, ...rest } = variables;
  const points = [
    variables.origin,
    ...via.map((v) => ({
      ...(v.visit.label ? { label: v.visit.label } : {}),
      location: { coordinate: v.visit.coordinate },
    })),
    variables.destination,
  ];
  return points.slice(1).map((destination, i) => ({ ...rest, modes, origin: points[i], destination }));
}

const staySeconds = (v: Visit) => Number(/^PT(\d+)M$/.exec(v.visit.minimumWaitTime ?? "")?.[1] ?? 0) * 60;

/**
 * Joins the best trip of each part into one itinerary: part after part, waiting the stay at each stop. Street times
 * don't depend on the time of day in OTP, so the parts are searched at the same time and shifted here. Arrive-by
 * searches end at the requested time. No result when a part has none.
 */
export function joinDirectParts(parts: readonly NormalizedPlan[], variables: Record<string, unknown>): NormalizedPlan {
  const via = (variables.via as Visit[] | undefined) ?? [];
  const best = parts.map((p) => [...p.itineraries].sort((a, b) => a.generalizedCost - b.generalizedCost)[0]);
  const base: NormalizedPlan = {
    itineraries: [],
    nextCursor: null,
    hasNextPage: false,
    routingErrors: parts.flatMap((p) => p.routingErrors).slice(0, 1),
    approximateFeeds: parts[0]?.approximateFeeds ?? [],
  };
  if (!best.length || best.some((b) => !b)) return base;
  const its = best as Itinerary[];
  const stays = via.map(staySeconds);
  const total = its.reduce((a, it) => a + it.durationS, 0) + stays.reduce((a, s) => a + s, 0);
  const arriveBy = !!(variables.dateTime as { latestArrival?: string } | undefined)?.latestArrival;
  let t = arriveBy ? Date.parse(its.at(-1)!.end) - total * 1000 : Date.parse(its[0]!.start);

  const legs: Itinerary["legs"] = [];
  its.forEach((it, k) => {
    const shift = t - Date.parse(it.start);
    const at = (iso: string) => new Date(Date.parse(iso) + shift).toISOString();
    it.legs.forEach((l, j) => {
      legs.push({
        ...l,
        start: at(l.start),
        end: at(l.end),
        from: k > 0 && j === 0 ? { ...l.from, via: true } : l.from,
        to: k < its.length - 1 && j === it.legs.length - 1 ? { ...l.to, via: true } : l.to,
      });
    });
    t += it.durationS * 1000 + (stays[k] ?? 0) * 1000;
  });

  const sum = (f: (it: Itinerary) => number) => its.reduce((a, it) => a + f(it), 0);
  const joined: Itinerary & { cursor: string } = {
    id: its.map((it) => it.id).join("+"),
    cursor: "",
    start: legs[0]!.start,
    end: legs.at(-1)!.end,
    durationS: total,
    walkDistanceM: sum((it) => it.walkDistanceM),
    bikeDistanceM: sum((it) => it.bikeDistanceM),
    carDistanceM: sum((it) => it.carDistanceM),
    transfers: 0,
    waitingS: stays.reduce((a, s) => a + s, 0),
    generalizedCost: sum((it) => it.generalizedCost),
    legs,
    otpNotices: [],
  };
  return { ...base, itineraries: [joined], routingErrors: [] };
}
