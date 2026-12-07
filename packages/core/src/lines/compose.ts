import type { Prefs, LineRef } from "../prefs/schema.ts";
import { OTP_TRANSIT_MODES, toOtp } from "../plan/toOtp.ts";
import { MAX_VIA_STOPS, type Itinerary } from "../plan/types.ts";

/**
 * A trip the user builds by hand: ride this line from this stop to that one, then that line, and so on. The
 * walks between rides are implied (from where you get off to where you board next).
 *
 * OTP is used only to put times on it: the search may only use the chosen lines (transit filter `include`),
 * must board and get off at the chosen stops (via visits with stop ids, in order), and starts at the first
 * boarding stop and ends at the last stop. That way the walking between rides, the waits and the departures
 * come from the real timetable and street network.
 */

/** More rides than this need more via points than the router handles well; nobody plans 4+ by hand anyway. */
export const MAX_COMPOSED_LEGS = 3;

export interface ComposedLeg {
  line: LineRef;
  /** Pattern (direction / branch) the stops were picked from. Only informative for the router. */
  patternId: string;
  board: { id: string; name: string; lat: number; lon: number };
  alight: { id: string; name: string; lat: number; lon: number };
}

export interface ComposeQuery {
  legs: ComposedLeg[];
  /** ISO datetime with offset: leave the first stop at or after this. */
  departAt: string;
}

/**
 * The stops the trip must touch, in order (board, get off, board, …), merging a get-off and the next boarding
 * when they are the same stop. If that is more than the router's via budget, the first and last are left to
 * the origin and destination, which are those very stops.
 */
export function composedVias(legs: readonly ComposedLeg[]): string[] {
  const ids: string[] = [];
  for (const l of legs) for (const id of [l.board.id, l.alight.id]) if (ids.at(-1) !== id) ids.push(id);
  return ids.length > MAX_VIA_STOPS ? ids.slice(1, -1) : ids;
}

export function toOtpCompose(prefs: Prefs, q: ComposeQuery, now: Date): Record<string, unknown> {
  if (!q.legs.length) throw new RangeError("A trip needs at least one ride.");
  if (q.legs.length > MAX_COMPOSED_LEGS) throw new RangeError(`At most ${MAX_COMPOSED_LEGS} rides.`);
  const first = q.legs[0]!.board;
  const last = q.legs.at(-1)!.alight;
  // Walking speed and reluctance, transfer cost, wheelchair: the user's own. Lines and modes: only the chosen ones,
  // even a line they banned or a mode they switched off (picking it by hand overrides that).
  const { variables } = toOtp(
    prefs,
    {
      from: { lat: first.lat, lon: first.lon },
      to: { lat: last.lat, lon: last.lon },
      dateTime: { type: "depart", at: q.departAt },
    },
    now,
  );
  const preferences = structuredClone(variables.preferences) as { transit: Record<string, unknown> };
  preferences.transit.filters = [{ include: [{ routes: [...new Set(q.legs.map((l) => l.line.id))] }] }];
  const transitModes = [...new Set(q.legs.flatMap((l) => OTP_TRANSIT_MODES[l.line.mode]))];
  return {
    ...variables,
    origin: { label: first.name, location: { stopLocation: { stopLocationId: first.id } } },
    destination: { label: last.name, location: { stopLocation: { stopLocationId: last.id } } },
    modes: {
      transitOnly: true,
      transit: { access: ["WALK"], egress: ["WALK"], transfer: ["WALK"], transit: transitModes.map((mode) => ({ mode })) },
    },
    preferences,
    via: composedVias(q.legs).map((id) => ({ visit: { stopLocationIds: [id] } })),
    // Several departures, so the UI can say when the next ones leave.
    first: 5,
  };
}

/** Does this itinerary ride exactly the chosen lines, in order? (The router may find nothing better than a walk.) */
export function followsComposition(it: Itinerary, legs: readonly ComposedLeg[]): boolean {
  const rides = it.legs.filter((l) => l.transit).map((l) => l.route?.id);
  return rides.length === legs.length && rides.every((id, i) => id === legs[i]!.line.id);
}
