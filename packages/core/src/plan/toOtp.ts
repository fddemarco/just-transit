import type { Prefs, TransitModeKey, LineRef, VehicleKind } from "../prefs/schema.ts";
import { splitUnavailable } from "../prefs/unavailable.ts";
import { MAX_VIA_STOPS, type PlanQuery, type ViaStop } from "./types.ts";

/**
 * Where a preference takes effect. Shown in the "Why these routes?" panel so the user can see
 * exactly how each setting is used:
 *  - router:  sent to OTP; it changes which routes are searched (excluded lines never appear at all)
 *  - filter:  applied by us after routing; violating routes go to the "hidden" tray with the reason
 *  - ranking: applied by us after routing; only changes the order
 */
export type AppliedWhere = "router" | "filter" | "ranking";

export interface Applied {
  where: AppliedWhere;
  /** Path in Prefs, so the UI can link straight to the setting. */
  pref: string;
  label: string;
  value: string;
  /** OTP input field it maps to, when where === "router". */
  otpField?: string;
}

export const OTP_TRANSIT_MODES: Record<TransitModeKey, string[]> = {
  bus: ["BUS", "TROLLEYBUS"],
  subway: ["SUBWAY"],
  train: ["RAIL"],
  tram: ["TRAM"],
};

export const MODE_LABEL: Record<TransitModeKey, string> = {
  bus: "Bus",
  subway: "Subway",
  train: "Train",
  tram: "Tram",
};

export const VEHICLE_LABEL: Record<VehicleKind, string> = { ...MODE_LABEL, car: "Car" };

const kmh = (v: number) => `${v.toLocaleString("en")} km/h`;
const lineList = (ls: LineRef[]) => ls.map((l) => l.label).join(", ");

export interface OtpRequest {
  /** The main search: transit plus walking (or the only search when no transit mode is usable). */
  variables: Record<string, unknown>;
  /**
   * More searches to run next to the main one, each with the same variables but these `modes`, and merged into one
   * result (see mergePlans). OTP takes one direct street mode per search, so cycling or driving the whole way is a
   * search of its own, and a transit leg's access or egress takes at most two modes (WALK + one), so a car next to a
   * bike gets its own transit search. Not used for "load more": a cursor only continues the main search.
   */
  extraSearches: ExtraSearch[];
  applied: Applied[];
}

export interface ExtraSearch {
  name: "bike" | "car" | "carTransit";
  modes: Record<string, unknown>;
}

const BIKE_DIRECT = { own: "BICYCLE", ecobici: "BICYCLE_RENTAL" } as const;
const BIKE_ACCESS = { own: ["BICYCLE_PARKING"], ecobici: ["BICYCLE_RENTAL"] } as const;
const BIKE_EGRESS = { own: [], ecobici: ["BICYCLE_RENTAL"] } as const;
/**
 * Ride: dropped off at the first stop / picked up at the last. Own car: no park-and-ride (CAR_PARKING): the CABA graph
 * has a single car park tagged park_ride in OSM, so every such route drove to it, and it crowded out the plain transit
 * routes. Driving the whole way is the "car" direct search.
 */
const CAR_ACCESS = { own: [], ride: ["CAR_DROP_OFF"] } as const;
const CAR_EGRESS = { own: [], ride: ["CAR_PICKUP"] } as const;

/**
 * The OTP searches for these preferences: the main one first (transit + walking, or walking only), then the extra
 * ones. Keeps to what OTP 2.10 accepts at run time, which the GraphQL schema doesn't say (checkOtpModes).
 */
export function planSearches(
  prefs: Prefs,
  modeKeys: TransitModeKey[],
): Array<{ name: "main" | ExtraSearch["name"]; modes: Record<string, unknown> }> {
  const bike = prefs.bike.kind;
  const car = prefs.car.kind;
  const transit = modeKeys.flatMap((m) => OTP_TRANSIT_MODES[m]).map((mode) => ({ mode }));
  const transitModes = (access: readonly string[], egress: readonly string[]) => ({
    access: ["WALK", ...access],
    egress: ["WALK", ...egress],
    transfer: ["WALK"],
    transit,
  });
  const bikeAccess = bike === "none" ? [] : BIKE_ACCESS[bike];
  const bikeEgress = bike === "none" ? [] : BIKE_EGRESS[bike];
  const carAccess = car === "none" ? [] : CAR_ACCESS[car];
  const carEgress = car === "none" ? [] : CAR_EGRESS[car];
  // WALK + one more mode per leg: the bike takes the main search, and a car that needs a transit search of its own
  // (taxi to / from the stops) gets one.
  const carInMain = bike === "none";

  const out: ReturnType<typeof planSearches> = [];
  if (modeKeys.length === 0) {
    out.push({ name: "main", modes: { directOnly: true, direct: ["WALK"] } });
  } else {
    out.push({
      name: "main",
      modes: {
        direct: ["WALK"],
        transit: carInMain ? transitModes(carAccess, carEgress) : transitModes(bikeAccess, bikeEgress),
      },
    });
  }
  if (bike !== "none") out.push({ name: "bike", modes: { directOnly: true, direct: [BIKE_DIRECT[bike]] } });
  if (car !== "none") {
    out.push({ name: "car", modes: { directOnly: true, direct: ["CAR"] } });
    if (!carInMain && carAccess.length && modeKeys.length) {
      out.push({ name: "carTransit", modes: { transitOnly: true, transit: transitModes(carAccess, carEgress) } });
    }
  }
  return out;
}

/**
 * Rules OTP 2.10 enforces when it runs a search (BadRequestError), beyond the GraphQL schema. Returns the problems.
 */
export function checkOtpModes(modes: Record<string, any>): string[] {
  const out: string[] = [];
  const direct: string[] = modes.direct ?? [];
  if (direct.length > 1) out.push(`only one direct mode per search, got ${direct.join(", ")}`);
  for (const leg of ["access", "egress", "transfer"] as const) {
    const ms: string[] = modes.transit?.[leg] ?? [];
    if (ms.length > 2) out.push(`at most two ${leg} modes, got ${ms.join(", ")}`);
    if (ms.length === 2 && !ms.includes("WALK")) out.push(`${leg} modes must include WALK: ${ms.join(", ")}`);
    if (ms.includes("CAR_PICKUP") && !ms.includes("WALK")) out.push("CAR_PICKUP needs WALK");
  }
  return out;
}

export function toOtp(prefs: Prefs, q: PlanQuery, now: Date): OtpRequest {
  const applied: Applied[] = [];
  const { active: unavailable } = splitUnavailable(prefs.unavailable, now);

  /* Transit modes: enabled in settings and not marked unavailable. */
  const unavailableModes = new Set(
    unavailable.flatMap((e) => (e.target.kind === "mode" ? [e.target.mode] : [])),
  );
  const modeKeys = (Object.keys(OTP_TRANSIT_MODES) as TransitModeKey[]).filter(
    (m) => prefs.modes[m] && !unavailableModes.has(m),
  );
  const disabledBySettings = (Object.keys(OTP_TRANSIT_MODES) as TransitModeKey[]).filter(
    (m) => !prefs.modes[m],
  );
  if (disabledBySettings.length) {
    applied.push({
      where: "router",
      pref: "modes",
      label: "Disabled modes",
      value: disabledBySettings.map((m) => MODE_LABEL[m]).join(", "),
      otpField: "modes.transit.transit",
    });
  }
  for (const m of unavailableModes) {
    applied.push({
      where: "router",
      pref: "unavailable",
      label: "Marked unavailable",
      value: MODE_LABEL[m],
      otpField: "modes.transit.transit",
    });
  }

  /* Street modes: walking always; bike and car add their own access/egress and direct searches (planSearches). */
  const searches = planSearches(prefs, modeKeys);
  if (prefs.bike.kind !== "none") {
    applied.push({
      where: "router",
      pref: "bike.kind",
      label: "Bike",
      value:
        prefs.bike.kind === "own"
          ? "Own bike: ride to a station and park it, or ride the whole way"
          : "Ecobici: pick up and drop off at docks",
      otpField: "modes.transit.access / egress, modes.direct",
    });
  }
  if (prefs.car.kind !== "none") {
    applied.push({
      where: "router",
      pref: "car.kind",
      label: "Car",
      value:
        prefs.car.kind === "own"
          ? "Own car: drive the whole way"
          : "Taxi, remis or a lift: the whole way, or dropped off at the first stop / picked up at the last",
      otpField: "modes.transit.access / egress, modes.direct",
    });
  }
  const modes = searches[0]!.modes;
  if (modeKeys.length === 0) {
    applied.push({
      where: "router",
      pref: "modes",
      label: "No public transport",
      value: "All modes are disabled or unavailable: only walking, cycling or driving trips are searched",
      otpField: "modes.directOnly",
    });
  }

  /* Excluded lines: banned by the user + marked unavailable. */
  const unavailableLines = unavailable.flatMap((e) =>
    e.target.kind === "line" ? [e.target.line] : [],
  );
  const excluded = [...new Set([...prefs.lines.banned, ...unavailableLines].map((l) => l.id))];
  if (prefs.lines.banned.length) {
    applied.push({
      where: "router",
      pref: "lines.banned",
      label: "Lines I never use",
      value: lineList(prefs.lines.banned),
      otpField: "preferences.transit.filters.exclude.routes",
    });
  }
  if (unavailableLines.length) {
    applied.push({
      where: "router",
      pref: "unavailable",
      label: "Lines marked unavailable",
      value: lineList(unavailableLines),
      otpField: "preferences.transit.filters.exclude.routes",
    });
  }

  /* Soft weights. */
  const walk = { speed: prefs.walk.speedKmh / 3.6, reluctance: prefs.walk.reluctance };
  applied.push(
    {
      where: "router",
      pref: "walk.speedKmh",
      label: "Walking speed",
      value: kmh(prefs.walk.speedKmh),
      otpField: "preferences.street.walk.speed",
    },
    {
      where: "router",
      pref: "walk.reluctance",
      label: "Walking reluctance",
      value: `×${prefs.walk.reluctance}`,
      otpField: "preferences.street.walk.reluctance",
    },
    {
      where: "router",
      pref: "transfers.costSeconds",
      label: "Cost per transfer",
      value: `worth ${Math.round(prefs.transfers.costSeconds / 60)} extra min`,
      otpField: "preferences.transit.transfer.cost",
    },
  );

  const street: Record<string, unknown> = { walk };
  if (prefs.bike.kind !== "none") {
    street.bicycle = { speed: prefs.bike.speedKmh / 3.6, reluctance: prefs.bike.reluctance };
    applied.push(
      {
        where: "router",
        pref: "bike.speedKmh",
        label: "Cycling speed",
        value: kmh(prefs.bike.speedKmh),
        otpField: "preferences.street.bicycle.speed",
      },
      {
        where: "router",
        pref: "bike.reluctance",
        label: "Cycling reluctance",
        value: `×${prefs.bike.reluctance}`,
        otpField: "preferences.street.bicycle.reluctance",
      },
    );
  }

  if (prefs.car.kind !== "none") {
    street.car = { reluctance: prefs.car.reluctance };
    applied.push({
      where: "router",
      pref: "car.reluctance",
      label: "Car reluctance",
      value: `×${prefs.car.reluctance}`,
      otpField: "preferences.street.car.reluctance",
    });
  }

  const transit: Record<string, unknown> = {
    transfer: { cost: prefs.transfers.costSeconds },
  };
  if (excluded.length) transit.filters = [{ exclude: [{ routes: excluded }] }];

  const preferences: Record<string, unknown> = { street, transit };
  if (prefs.accessibility.wheelchair) {
    preferences.accessibility = { wheelchair: { enabled: true } };
    applied.push({
      where: "router",
      pref: "accessibility.wheelchair",
      label: "Wheelchair accessible",
      value: "Yes",
      otpField: "preferences.accessibility.wheelchair.enabled",
    });
  }

  const location = (p: PlanQuery["from"]) => ({
    ...(p.label ? { label: p.label } : {}),
    location: { coordinate: { latitude: p.lat, longitude: p.lon } },
  });

  const variables: Record<string, unknown> = {
    origin: location(q.from),
    destination: location(q.to),
    dateTime:
      q.dateTime.type === "depart"
        ? { earliestDeparture: q.dateTime.at }
        : { latestArrival: q.dateTime.at },
    first: prefs.results.perPage,
    modes,
    preferences,
    // Ask OTP to return the itineraries its filter chain would remove, tagged with the reason,
    // instead of dropping them. This is what feeds the "hidden alternatives" tray.
    itineraryFilter: { itineraryFilterDebugProfile: "LIMIT_TO_SEARCH_WINDOW" },
  };
  if (q.after) variables.after = q.after;
  if (q.via?.length) variables.via = toOtpVia(q.via);

  const extraSearches = searches.slice(1) as ExtraSearch[];
  return { variables, extraSearches, applied };
}

/**
 * Intermediate stops → OTP `via` visits, in order. A coordinate visit means the traveller really goes
 * there (walks/cycles to the point between transit legs); riding past it on board does not count.
 */
export function toOtpVia(via: ViaStop[]): Array<Record<string, unknown>> {
  if (via.length > MAX_VIA_STOPS) {
    throw new RangeError(`At most ${MAX_VIA_STOPS} intermediate stops are supported (got ${via.length}).`);
  }
  return via.map((v) => {
    const stay = Math.max(0, Math.round(v.stayMinutes ?? 0));
    return {
      visit: {
        ...(v.label ? { label: v.label } : {}),
        coordinate: { latitude: v.lat, longitude: v.lon },
        ...(stay ? { minimumWaitTime: `PT${stay}M` } : {}),
      },
    };
  });
}

/**
 * Fingerprint of everything in prefs that affects the OTP request. When it changes, already
 * loaded results are stale and must be re-fetched; when only filter/ranking settings change,
 * evaluatePlan can re-run locally on the loaded itineraries.
 */
export function routerKey(prefs: Prefs, now: Date): string {
  const probe: PlanQuery = {
    from: { lat: 0, lon: 0 },
    to: { lat: 0, lon: 0 },
    dateTime: { type: "depart", at: "1970-01-01T00:00:00Z" },
  };
  const { variables, extraSearches } = toOtp(prefs, probe, now);
  const { modes, preferences, first } = variables;
  return JSON.stringify({ modes, preferences, first, extra: extraSearches });
}
