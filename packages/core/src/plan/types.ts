import type { TransitModeKey } from "../prefs/schema.ts";

/* ---------- Raw OTP 2.10 GTFS GraphQL response (only the fields PLAN_QUERY selects) ---------- */

export interface OtpLegTime {
  scheduledTime: string;
  estimated: { time: string; delay: string } | null;
}

export interface OtpPlace {
  name: string | null;
  lat: number;
  lon: number;
  /** Set when this place is one of the requested via locations (OTP 2.9+). */
  viaLocationType?: "VISIT" | "PASS_THROUGH" | null;
  stop: { gtfsId: string; code: string | null } | null;
  vehicleRentalStation: { name: string } | null;
}

export interface OtpLeg {
  mode: string;
  transitLeg: boolean;
  distance: number;
  duration: number;
  headsign: string | null;
  rentedBike: boolean | null;
  start: OtpLegTime;
  end: OtpLegTime;
  from: OtpPlace;
  to: OtpPlace;
  route: {
    gtfsId: string;
    shortName: string | null;
    longName: string | null;
    color: string | null;
    textColor: string | null;
    mode: string | null;
  } | null;
  legGeometry: { points: string } | null;
  /** The next departures of the same leg (same stops), to know the headway. Transit legs only. */
  nextLegs?: Array<{ start: OtpLegTime }> | null;
  /** tripShortName is "headway:<seconds>" on trips the build stored as frequencies (see HEADWAY_PREFIX). */
  trip?: { tripShortName: string | null } | null;
}

export interface OtpItinerary {
  start: string;
  end: string;
  duration: number;
  generalizedCost: number | null;
  numberOfTransfers: number;
  waitingTime: number | null;
  systemNotices: Array<{ tag: string | null; text: string | null } | null>;
  legs: Array<OtpLeg | null>;
}

/** Root `feeds` field, requested next to planConnection. */
export interface OtpFeed {
  feedId: string;
  version: string | null;
}

export interface OtpPlanConnection {
  searchDateTime: string | null;
  routingErrors: Array<{ code: string; description: string }>;
  pageInfo: { endCursor: string | null; hasNextPage: boolean; searchWindowUsed: string | null };
  edges: Array<{ cursor: string; node: OtpItinerary } | null> | null;
}

/* ---------- Normalized model used by rules, grouping and the UI ---------- */

export interface Place {
  name: string;
  lat: number;
  lon: number;
  stopId: string | null;
  /** True when this place is one of the stops the user asked to go through. */
  via: boolean;
}

export interface Leg {
  mode: string;
  transit: boolean;
  route: {
    id: string;
    shortName: string;
    longName: string | null;
    color: string | null;
    textColor: string | null;
    modeKey: TransitModeKey | null;
  } | null;
  headsign: string | null;
  from: Place;
  to: Place;
  start: string;
  end: string;
  /** False when OTP gave a real-time estimate for this leg. Always true in v1 (no GTFS-RT). */
  scheduled: boolean;
  /** True when the leg's timetable is known to be stale (see approximateFeedsOf): route and stops are real, times are not. */
  approximateTimes: boolean;
  durationS: number;
  distanceM: number;
  /** Encoded polyline (Google format, precision 5). */
  geometry: string | null;
  rentedBike: boolean;
  /** Seconds until the next departure of the same leg, from the timetable; null if unknown. */
  headwayS: number | null;
  /** The line runs at that headway around this time (a frequency in the timetable), so show "every N min". */
  runsEvery: boolean;
}

export interface Itinerary {
  /** Stable across pages and requests: derived from the legs, used for de-duplication. */
  id: string;
  start: string;
  end: string;
  durationS: number;
  walkDistanceM: number;
  bikeDistanceM: number;
  /** Driving, or riding in a taxi / lift (CAR legs). */
  carDistanceM: number;
  transfers: number;
  waitingS: number;
  generalizedCost: number;
  legs: Leg[];
  /** Notices from OTP's itinerary filter chain (debug mode): non-empty means OTP would have removed it. */
  otpNotices: Array<{ tag: string; text: string }>;
}

/** Most intermediate stops a trip can have. Each one adds a routing pass in OTP, so keep it small. */
export const MAX_VIA_STOPS = 5;

/** A place the trip must physically visit, in order, between origin and destination. */
export interface ViaStop {
  lat: number;
  lon: number;
  label?: string;
  /** Minimum time to stay there before continuing. 0 or missing: just pass by. */
  stayMinutes?: number;
}

export interface PlanQuery {
  from: { lat: number; lon: number; label?: string };
  to: { lat: number; lon: number; label?: string };
  /** 0 to MAX_VIA_STOPS stops to visit on the way, in order. */
  via?: ViaStop[];
  /** ISO datetime with offset. */
  dateTime: { type: "depart" | "arrive"; at: string };
  /** Cursor from a previous response, for "load more". */
  after?: string;
}
