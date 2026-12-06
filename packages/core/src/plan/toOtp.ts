import type { Prefs, TransitModeKey, LineRef } from "../prefs/schema.ts";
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

const kmh = (v: number) => `${v.toLocaleString("en")} km/h`;
const lineList = (ls: LineRef[]) => ls.map((l) => l.label).join(", ");

export interface OtpRequest {
  variables: Record<string, unknown>;
  applied: Applied[];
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

  /* Street modes for access/egress/direct, depending on the bike setting. */
  const access = ["WALK"];
  const egress = ["WALK"];
  const direct = ["WALK"];
  if (prefs.bike.kind === "own") {
    // Own bike: ride to a station and park it (bikes generally can't ride colectivos), or ride all the way.
    access.push("BICYCLE_PARKING");
    direct.push("BICYCLE");
  } else if (prefs.bike.kind === "ecobici") {
    access.push("BICYCLE_RENTAL");
    egress.push("BICYCLE_RENTAL");
    direct.push("BICYCLE_RENTAL");
  }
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

  const modes: Record<string, unknown> =
    modeKeys.length === 0
      ? { directOnly: true, direct }
      : {
          direct,
          transit: {
            access,
            egress,
            transfer: ["WALK"],
            transit: modeKeys.flatMap((m) => OTP_TRANSIT_MODES[m]).map((mode) => ({ mode })),
          },
        };
  if (modeKeys.length === 0) {
    applied.push({
      where: "router",
      pref: "modes",
      label: "No public transport",
      value: "All modes are disabled or unavailable: only walking or cycling trips are searched",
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

  return { variables, applied };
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
  const { modes, preferences, first } = toOtp(prefs, probe, now).variables;
  return JSON.stringify({ modes, preferences, first });
}
