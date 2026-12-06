import type { TransitModeKey } from "../prefs/schema.ts";
import type { Itinerary, Leg, OtpLeg, OtpPlace, OtpPlanConnection, Place } from "./types.ts";

const MODE_KEY: Record<string, TransitModeKey> = {
  BUS: "bus",
  TROLLEYBUS: "bus",
  SUBWAY: "subway",
  RAIL: "train",
  TRAM: "tram",
};

/**
 * GTFS feed ids (build-config.json `feedId`) whose timetables are replayed from an old feed rather than current.
 * TRE: the only public AMBA train feed is a 2020 timetable, rolled onto current dates by
 * infra/otp/scripts/roll-gtfs-calendar.py. Remove it here once a current train feed is wired in.
 */
export const APPROXIMATE_TIME_FEEDS: ReadonlySet<string> = new Set(["TRE"]);

export function feedIdOf(gtfsId: string): string {
  return gtfsId.split(":", 1)[0]!;
}

export function modeKeyOf(otpMode: string | null | undefined): TransitModeKey | null {
  return (otpMode && MODE_KEY[otpMode]) || null;
}

/** FNV-1a, 32-bit, base36. Good enough for de-duplicating itineraries across pages. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function place(p: OtpPlace): Place {
  return {
    name: p.vehicleRentalStation?.name ?? p.name ?? "",
    lat: p.lat,
    lon: p.lon,
    stopId: p.stop?.gtfsId ?? null,
    via: !!p.viaLocationType,
  };
}

function leg(l: OtpLeg): Leg {
  return {
    mode: l.mode,
    transit: l.transitLeg,
    route: l.route
      ? {
          id: l.route.gtfsId,
          shortName: l.route.shortName ?? l.route.longName ?? l.route.gtfsId,
          longName: l.route.longName,
          color: l.route.color ? `#${l.route.color}` : null,
          textColor: l.route.textColor ? `#${l.route.textColor}` : null,
          modeKey: modeKeyOf(l.route.mode ?? l.mode),
        }
      : null,
    headsign: l.headsign,
    from: place(l.from),
    to: place(l.to),
    start: l.start.estimated?.time ?? l.start.scheduledTime,
    end: l.end.estimated?.time ?? l.end.scheduledTime,
    scheduled: !l.start.estimated,
    approximateTimes: !!l.route && APPROXIMATE_TIME_FEEDS.has(feedIdOf(l.route.gtfsId)),
    durationS: l.duration,
    distanceM: l.distance,
    geometry: l.legGeometry?.points ?? null,
    rentedBike: !!l.rentedBike,
  };
}

export interface NormalizedPlan {
  itineraries: Array<Itinerary & { cursor: string }>;
  nextCursor: string | null;
  hasNextPage: boolean;
  routingErrors: Array<{ code: string; description: string }>;
}

export function normalizePlan(pc: OtpPlanConnection): NormalizedPlan {
  const itineraries = (pc.edges ?? []).flatMap((e) => {
    if (!e) return [];
    const legs = e.node.legs.filter((l): l is OtpLeg => !!l).map(leg);
    const sum = (pred: (l: Leg) => boolean) =>
      Math.round(legs.filter(pred).reduce((acc, l) => acc + l.distanceM, 0));
    const id = hash(
      legs.map((l) => `${l.mode}|${l.route?.id ?? ""}|${l.from.stopId ?? ""}|${l.start}`).join(";"),
    );
    return [
      {
        id,
        cursor: e.cursor,
        start: e.node.start,
        end: e.node.end,
        durationS: e.node.duration,
        walkDistanceM: sum((l) => l.mode === "WALK"),
        bikeDistanceM: sum((l) => l.mode === "BICYCLE"),
        transfers: e.node.numberOfTransfers,
        waitingS: e.node.waitingTime ?? 0,
        generalizedCost: e.node.generalizedCost ?? e.node.duration,
        legs,
        otpNotices: e.node.systemNotices.flatMap((n) =>
          n?.tag ? [{ tag: n.tag, text: n.text ?? "" }] : [],
        ),
      },
    ];
  });
  return {
    itineraries,
    nextCursor: pc.pageInfo.endCursor,
    hasNextPage: pc.pageInfo.hasNextPage,
    routingErrors: pc.routingErrors,
  };
}
