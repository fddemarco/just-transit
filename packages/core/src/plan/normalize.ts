import type { TransitModeKey } from "../prefs/schema.ts";
import type { Itinerary, Leg, OtpFeed, OtpLeg, OtpPlace, OtpPlanConnection, Place } from "./types.ts";

const MODE_KEY: Record<string, TransitModeKey> = {
  BUS: "bus",
  TROLLEYBUS: "bus",
  SUBWAY: "subway",
  RAIL: "train",
  TRAM: "tram",
};

/**
 * infra/otp/scripts/roll-gtfs-calendar.py appends this to feed_info's feed_version when it replays an expired
 * timetable on current dates; OTP serves it as Feed.version. Route and stops are real, times are not.
 */
export const ROLLED_FEED_MARKER = "+rolled-";

/**
 * Used when the router didn't report its feeds (fixture data, older responses). TRE: the only public AMBA train
 * feed is a 2020 timetable, so it is always rolled.
 */
export const DEFAULT_APPROXIMATE_FEEDS: ReadonlySet<string> = new Set(["TRE"]);

/**
 * GTFS feed ids (build-config.json `feedId`) whose timetables are replayed from an old feed rather than current:
 * always TRE today, plus COL / SUB when the graph was built from the City's open-data fallback instead of
 * API Transporte (infra/otp/scripts/fetch-gtfs.sh).
 */
export function approximateFeedsOf(feeds: ReadonlyArray<OtpFeed | null> | null | undefined): ReadonlySet<string> {
  if (!feeds) return DEFAULT_APPROXIMATE_FEEDS;
  return new Set(feeds.flatMap((f) => (f?.version?.includes(ROLLED_FEED_MARKER) ? [f.feedId] : [])));
}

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

/**
 * The graph build stores evenly spaced bus runs as GTFS frequencies and tags each run's trip with its headway in
 * trip_short_name (infra/otp/scripts/freq-gtfs.py). OTP's nextLegs skips frequency departures, so this is the only
 * source of the headway for those legs.
 */
export const HEADWAY_PREFIX = "headway:";

function frequencyHeadwayOf(l: OtpLeg): number | null {
  const name = l.trip?.tripShortName;
  if (!l.transitLeg || !name?.startsWith(HEADWAY_PREFIX)) return null;
  const s = Number(name.slice(HEADWAY_PREFIX.length));
  return Number.isInteger(s) && s > 0 ? s : null;
}

/** Gap to the next departure of the same leg: the run's frequency, else OTP's nextLegs; null if there is none. */
function headwayOf(l: OtpLeg): number | null {
  const fromFrequency = frequencyHeadwayOf(l);
  if (fromFrequency !== null) return fromFrequency;
  const next = l.nextLegs?.[0];
  if (!l.transitLeg || !next) return null;
  const s = (Date.parse(next.start.scheduledTime) - Date.parse(l.start.scheduledTime)) / 1000;
  return s > 0 ? s : null;
}

function leg(l: OtpLeg, approximateFeeds: ReadonlySet<string>): Leg {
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
    approximateTimes: !!l.route && approximateFeeds.has(feedIdOf(l.route.gtfsId)),
    durationS: l.duration,
    distanceM: l.distance,
    geometry: l.legGeometry?.points ?? null,
    rentedBike: !!l.rentedBike,
    headwayS: headwayOf(l),
    runsEvery: frequencyHeadwayOf(l) !== null,
  };
}

export interface NormalizedPlan {
  itineraries: Array<Itinerary & { cursor: string }>;
  nextCursor: string | null;
  hasNextPage: boolean;
  routingErrors: Array<{ code: string; description: string }>;
  /** Feed ids whose legs have approximate times (see approximateFeedsOf). */
  approximateFeeds: string[];
}

/**
 * OTP counts every change of vehicle as a transfer, including getting off at an intermediate stop the user asked to
 * visit and boarding again afterwards. That is part of the trip, not a transfer: a trip with one stop and one ride on
 * each side has 0 transfers, so "max 0 transfers" still allows it.
 */
export function transfersOf(otpTransfers: number, legs: readonly Leg[]): number {
  let stopsBetweenRides = 0;
  let seenRide = false;
  let atStop = false;
  for (const l of legs) {
    if (l.transit) {
      if (seenRide && atStop) stopsBetweenRides++;
      seenRide = true;
      atStop = false;
    }
    if (seenRide && l.to.via) atStop = true;
  }
  return Math.max(0, otpTransfers - stopsBetweenRides);
}

export function normalizePlan(
  pc: OtpPlanConnection,
  approximateFeeds: ReadonlySet<string> = DEFAULT_APPROXIMATE_FEEDS,
): NormalizedPlan {
  const itineraries = (pc.edges ?? []).flatMap((e) => {
    if (!e) return [];
    const legs = e.node.legs.filter((l): l is OtpLeg => !!l).map((l) => leg(l, approximateFeeds));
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
        carDistanceM: sum((l) => l.mode === "CAR"),
        transfers: transfersOf(e.node.numberOfTransfers, legs),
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
    approximateFeeds: [...approximateFeeds].sort(),
  };
}

/**
 * One result from the main search and the extra ones (OtpRequest.extraSearches): itineraries of all, without
 * duplicates; paging (the cursor) and the routing errors of the main search, which is the one "load more" continues.
 * An extra search's errors only matter when nothing was found at all, e.g. NO_DIRECT_MODE_CONNECTION for a car
 * trip next to transit results is not worth showing.
 */
export function mergePlans(main: NormalizedPlan, extras: readonly NormalizedPlan[]): NormalizedPlan {
  const seen = new Set<string>();
  const itineraries = [main, ...extras]
    .flatMap((p) => p.itineraries)
    .filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
  const codes = new Set(main.routingErrors.map((e) => e.code));
  const routingErrors = itineraries.length
    ? main.routingErrors
    : [...main.routingErrors, ...extras.flatMap((p) => p.routingErrors.filter((e) => !codes.has(e.code) && (codes.add(e.code), true)))];
  return { ...main, itineraries, routingErrors };
}
