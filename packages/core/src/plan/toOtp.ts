import type { Prefs, TransitModeKey, LineRef } from "../prefs/schema.ts";
import { splitUnavailable } from "../prefs/unavailable.ts";
import type { PlanQuery } from "./types.ts";

/**
 * Where a preference takes effect. Shown in the "¿Por qué estas rutas?" panel so the user can see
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
  colectivo: ["BUS", "TROLLEYBUS"],
  subte: ["SUBWAY"],
  tren: ["RAIL"],
  premetro: ["TRAM"],
};

export const MODE_LABEL: Record<TransitModeKey, string> = {
  colectivo: "Colectivo",
  subte: "Subte",
  tren: "Tren",
  premetro: "Premetro",
};

const kmh = (v: number) => `${v.toLocaleString("es-AR")} km/h`;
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
      label: "Medios desactivados",
      value: disabledBySettings.map((m) => MODE_LABEL[m]).join(", "),
      otpField: "modes.transit.transit",
    });
  }
  for (const m of unavailableModes) {
    applied.push({
      where: "router",
      pref: "unavailable",
      label: "Marcado como no disponible",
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
      label: "Bicicleta",
      value:
        prefs.bike.kind === "own"
          ? "Propia: ir pedaleando hasta una estación y dejarla, o hacer todo el viaje en bici"
          : "Ecobici: retirar y devolver en estaciones",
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
      label: "Sin transporte público",
      value: "Todos los medios están desactivados o no disponibles: solo se buscan viajes a pie o en bici",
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
      label: "Líneas que nunca uso",
      value: lineList(prefs.lines.banned),
      otpField: "preferences.transit.filters.exclude.routes",
    });
  }
  if (unavailableLines.length) {
    applied.push({
      where: "router",
      pref: "unavailable",
      label: "Líneas marcadas como no disponibles",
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
      label: "Velocidad al caminar",
      value: kmh(prefs.walk.speedKmh),
      otpField: "preferences.street.walk.speed",
    },
    {
      where: "router",
      pref: "walk.reluctance",
      label: "Cuánto evitar caminar",
      value: `×${prefs.walk.reluctance}`,
      otpField: "preferences.street.walk.reluctance",
    },
    {
      where: "router",
      pref: "transfers.costSeconds",
      label: "Costo de cada transbordo",
      value: `equivale a ${Math.round(prefs.transfers.costSeconds / 60)} min extra`,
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
        label: "Velocidad en bici",
        value: kmh(prefs.bike.speedKmh),
        otpField: "preferences.street.bicycle.speed",
      },
      {
        where: "router",
        pref: "bike.reluctance",
        label: "Cuánto evitar pedalear",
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
      label: "Accesible en silla de ruedas",
      value: "Sí",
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

  return { variables, applied };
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
