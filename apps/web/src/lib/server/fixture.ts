import polyline from "@mapbox/polyline";
import type { OtpItinerary, OtpLeg, OtpPlanConnection, OtpRoute } from "@just-transit/core";

/**
 * SYNTHETIC demo data for building the UI before the OTP graph exists (OTP_URL=fixture).
 * Not real schedules. It does honor excluded lines and disabled modes from the request, so the
 * preference and "no disponible" flows can be exercised end to end.
 */

interface FxRoute extends OtpRoute {
  mode: "BUS" | "SUBWAY" | "RAIL" | "TRAM";
}

const R: Record<string, FxRoute> = {
  "152": { gtfsId: "FX:152", shortName: "152", longName: "Olivos – La Boca", mode: "BUS", color: "1E6FD9", textColor: "FFFFFF" },
  "39": { gtfsId: "FX:39", shortName: "39", longName: "Chacarita – Barracas", mode: "BUS", color: "C2410C", textColor: "FFFFFF" },
  "60": { gtfsId: "FX:60", shortName: "60", longName: "Constitución – Tigre", mode: "BUS", color: "0F766E", textColor: "FFFFFF" },
  "64": { gtfsId: "FX:64", shortName: "64", longName: "La Boca – Belgrano", mode: "BUS", color: "7C3AED", textColor: "FFFFFF" },
  D: { gtfsId: "FX:D", shortName: "D", longName: "Catedral – Congreso de Tucumán", mode: "SUBWAY", color: "02DB2E", textColor: "000000" },
  C: { gtfsId: "FX:C", shortName: "C", longName: "Retiro – Constitución", mode: "SUBWAY", color: "233AA8", textColor: "FFFFFF" },
  B: { gtfsId: "FX:B", shortName: "B", longName: "L. N. Alem – J. M. de Rosas", mode: "SUBWAY", color: "EB0909", textColor: "FFFFFF" },
  MIT: { gtfsId: "TRE:MIT", shortName: "Mitre", longName: "Retiro – Tigre", mode: "RAIL", color: "00A0E3", textColor: "FFFFFF" },
};

export function fixtureRoutes(): OtpRoute[] {
  return Object.values(R);
}

type Step = { walk: number } | { ride: keyof typeof R; min: number };
interface Template {
  steps: Step[];
  /** Extra generalized cost on top of duration (discomfort). */
  extra: number;
  tags?: string[];
  everyMin: number;
}

const TEMPLATES: Template[] = [
  { steps: [{ walk: 350 }, { ride: "152", min: 28 }, { walk: 250 }], extra: 400, everyMin: 8 },
  { steps: [{ walk: 200 }, { ride: "39", min: 10 }, { walk: 180 }, { ride: "D", min: 14 }, { walk: 150 }], extra: 700, everyMin: 12 },
  { steps: [{ walk: 1350 }, { ride: "D", min: 16 }, { walk: 120 }], extra: 300, everyMin: 5 },
  { steps: [{ walk: 400 }, { ride: "60", min: 22 }, { walk: 600 }], extra: 500, everyMin: 10 },
  { steps: [{ walk: 300 }, { ride: "C", min: 6 }, { walk: 200 }, { ride: "MIT", min: 18 }, { walk: 500 }], extra: 900, everyMin: 15 },
  { steps: [{ walk: 150 }, { ride: "64", min: 15 }, { ride: "B", min: 9 }, { ride: "D", min: 6 }, { walk: 100 }], extra: 2400, everyMin: 20, tags: ["transit-cost-filter"] },
];

const OTP_MODES: Record<FxRoute["mode"], string[]> = {
  BUS: ["BUS", "TROLLEYBUS"],
  SUBWAY: ["SUBWAY"],
  RAIL: ["RAIL"],
  TRAM: ["TRAM"],
};

/* eslint-disable @typescript-eslint/no-explicit-any */
export function fixturePlan(v: Record<string, any>): OtpPlanConnection {
  const page = v.after ? Number(String(v.after).replace("fx-page-", "")) || 0 : 0;
  const o = v.origin.location.coordinate;
  const d = v.destination.location.coordinate;
  // Intermediate stops: each segment between consecutive points is routed with the same template.
  const vias: Array<{ coordinate: Coord; stayS: number }> = (v.via ?? []).map((x: any) => ({
    coordinate: x.visit.coordinate,
    stayS: Number(/^PT(\d+)M$/.exec(x.visit.minimumWaitTime ?? "")?.[1] ?? 0) * 60,
  }));
  const chain: Coord[] = [o, ...vias.map((x) => x.coordinate), d];
  const stays = vias.map((x) => x.stayS);
  const excluded = new Set<string>(
    (v.preferences?.transit?.filters ?? []).flatMap((f: any) =>
      (f.exclude ?? []).flatMap((s: any) => s.routes ?? []),
    ),
  );
  const allowedModes: Set<string> | null = v.modes?.directOnly
    ? new Set()
    : v.modes?.transit?.transit
      ? new Set(v.modes.transit.transit.map((m: any) => m.mode))
      : null;
  const walkSpeed: number = v.preferences?.street?.walk?.speed ?? 1.33;
  const walkReluctance: number = v.preferences?.street?.walk?.reluctance ?? 2;
  const transferCost: number = v.preferences?.transit?.transfer?.cost ?? 300;

  const arrive = !!v.dateTime?.latestArrival;
  const base = new Date(v.dateTime?.earliestDeparture ?? v.dateTime?.latestArrival ?? Date.now());
  const windowStart = new Date(base.getTime() + (arrive ? -60 : 0) * 60_000 + page * 30 * 60_000);

  // Driving or cycling the whole way (a search of its own, see core planSearches): one trip along the chain.
  const directMode: string | undefined = v.modes?.directOnly ? v.modes.direct?.[0] : undefined;
  if (directMode === "CAR" || directMode === "BICYCLE" || directMode === "BICYCLE_RENTAL") {
    const it = direct(directMode, windowStart, chain, stays, v.preferences?.street);
    return {
      searchDateTime: windowStart.toISOString(),
      routingErrors: [],
      pageInfo: { endCursor: null, hasNextPage: false, searchWindowUsed: "PT30M" },
      edges: [{ cursor: "fx-direct", node: it }],
    };
  }

  const usable = TEMPLATES.filter((t) =>
    t.steps.every((s) => {
      if (!("ride" in s)) return true;
      const r = R[s.ride]!;
      return !excluded.has(r.gtfsId) && (!allowedModes || OTP_MODES[r.mode].some((m) => allowedModes.has(m)));
    }),
  );

  const items: OtpItinerary[] = [];
  usable.forEach((t, ti) => {
    // Two departures per template inside the 30-minute page window → "similar options".
    for (let k = 0; k < 2; k++) {
      const offsetMin = (ti * 3 + k * t.everyMin) % 30;
      const it = build(t, ti, new Date(windowStart.getTime() + offsetMin * 60_000), chain, stays, walkSpeed);
      const transfers = Math.max(0, it.legs.filter((l) => l!.transitLeg).length - 1);
      const walkS = it.legs.filter((l) => l!.mode === "WALK").reduce((a, l) => a + l!.duration, 0);
      it.generalizedCost = Math.round(
        it.duration + walkS * (walkReluctance - 1) + transfers * transferCost + t.extra,
      );
      it.systemNotices = [
        ...(t.tags ?? []),
        ...(k === 1 ? ["first-group-by-all-same-stations"] : []),
      ].map((tag) => ({ tag, text: `marked by ${tag}` }));
      items.push(it);
    }
  });

  return {
    searchDateTime: windowStart.toISOString(),
    routingErrors: usable.length ? [] : [{ code: "NO_TRANSIT_CONNECTION", description: "No connections (demo)" }],
    pageInfo: { endCursor: page < 3 ? `fx-page-${page + 1}` : null, hasNextPage: page < 3, searchWindowUsed: "PT30M" },
    edges: items.map((node, i) => ({ cursor: `fx-${page}-${i}`, node })),
  };
}

type Coord = { latitude: number; longitude: number };

function build(
  t: Template,
  ti: number,
  start: Date,
  chain: Coord[],
  stays: number[],
  walkSpeed: number,
): OtpItinerary {
  let clock = start.getTime();
  const legs: OtpLeg[] = [];
  for (let k = 0; k + 1 < chain.length; k++) {
    if (k > 0) clock += stays[k - 1]! * 1000; // time spent at the intermediate stop
    const seg = segment(t, ti, clock, chain[k]!, chain[k + 1]!, walkSpeed, k === 0, k + 2 === chain.length);
    // The walk into / out of an intermediate stop ends / starts at it.
    if (k > 0) seg[0]!.from = { ...seg[0]!.from, name: `Stop ${k}`, viaLocationType: "VISIT" };
    if (k + 2 < chain.length) seg.at(-1)!.to = { ...seg.at(-1)!.to, name: `Stop ${k + 1}`, viaLocationType: "VISIT" };
    legs.push(...seg);
    clock = new Date(seg.at(-1)!.end.scheduledTime).getTime();
  }
  return {
    start: legs[0]!.start.scheduledTime,
    end: legs.at(-1)!.end.scheduledTime,
    duration: Math.round((clock - start.getTime()) / 1000),
    generalizedCost: 0,
    numberOfTransfers: Math.max(0, legs.filter((l) => l.transitLeg).length - 1),
    waitingTime: 0,
    systemNotices: [],
    legs,
  };
}

function segment(
  t: Template,
  ti: number,
  startMs: number,
  o: Coord,
  d: Coord,
  walkSpeed: number,
  first: boolean,
  last: boolean,
): OtpLeg[] {
  const n = t.steps.length;
  // Waypoints along the straight line with a slight bend per template, so routes don't overlap on the map.
  // Each template bends its own way (up to about ±330 m at the middle), so a painted path can pick one.
  const bend = ((ti % 5) - 2) * 0.0015 + (ti >= 5 ? 0.0008 : 0);
  const pt = (i: number): [number, number] => {
    const f = i / n;
    const lat = o.latitude + (d.latitude - o.latitude) * f + Math.sin(Math.PI * f) * bend;
    const lon = o.longitude + (d.longitude - o.longitude) * f - Math.sin(Math.PI * f) * bend;
    return [lat, lon];
  };
  let clock = startMs;
  return t.steps.map((s, i) => {
    const [aLat, aLon] = pt(i);
    const [bLat, bLon] = pt(i + 1);
    const isWalk = "walk" in s;
    const route = isWalk ? null : R[s.ride]!;
    if (!isWalk && i > 0) clock += 3 * 60_000; // wait at the stop
    const duration = isWalk ? Math.round(s.walk / walkSpeed) : s.min * 60;
    const from = new Date(clock);
    clock += duration * 1000;
    const place = (lat: number, lon: number, name: string, stop: boolean) => ({
      name,
      lat,
      lon,
      viaLocationType: null,
      stop: stop ? { gtfsId: `FX:stop-${name}`, code: null } : null,
      vehicleRentalStation: null,
    });
    const stopName = (j: number) =>
      j === 0 && first ? "Origin" : j === n && last ? "Destination" : `Stop ${String.fromCharCode(65 + j)}`;
    return {
      mode: isWalk ? "WALK" : route!.mode,
      transitLeg: !isWalk,
      distance: isWalk ? s.walk : s.min * 450,
      duration,
      headsign: route ? route.longName!.split(" – ")[1]! : null,
      rentedBike: false,
      start: { scheduledTime: from.toISOString(), estimated: null },
      end: { scheduledTime: new Date(clock).toISOString(), estimated: null },
      from: place(aLat, aLon, stopName(i), !isWalk),
      to: place(bLat, bLon, stopName(i + 1), !isWalk),
      route,
      legGeometry: { points: polyline.encode([[aLat, aLon], [bLat, bLon]]) },
      // Buses carry their headway like the real graph's frequency runs (HEADWAY_PREFIX); rail uses nextLegs.
      trip: route?.mode === "BUS" ? { tripShortName: `headway:${t.everyMin * 60}` } : null,
      nextLegs: isWalk
        ? null
        : [{ start: { scheduledTime: new Date(from.getTime() + t.everyMin * 60_000).toISOString(), estimated: null } }],
    };
  });
}

/** Street speed in the demo: a car in city traffic ~22 km/h, a bike at the user's speed. */
function direct(
  mode: "CAR" | "BICYCLE" | "BICYCLE_RENTAL",
  start: Date,
  chain: Coord[],
  stays: number[],
  street: Record<string, any> | undefined,
): OtpItinerary {
  const car = mode === "CAR";
  const speed = car ? 22 / 3.6 : (street?.bicycle?.speed ?? 15 / 3.6);
  const reluctance = car ? (street?.car?.reluctance ?? 2) : (street?.bicycle?.reluctance ?? 2);
  let clock = start.getTime();
  const legs: OtpLeg[] = [];
  for (let k = 0; k + 1 < chain.length; k++) {
    if (k > 0) clock += stays[k - 1]! * 1000;
    const a = chain[k]!;
    const b = chain[k + 1]!;
    // Streets aren't straight: ~1.3× the straight-line distance.
    const meters = Math.round(1.3 * 111_320 * Math.hypot(b.latitude - a.latitude, (b.longitude - a.longitude) * Math.cos((a.latitude * Math.PI) / 180)));
    const duration = Math.round(meters / speed) + (car ? 120 : 0); // + parking / getting in
    const from = new Date(clock);
    clock += duration * 1000;
    const place = (c: Coord, name: string, via: boolean) => ({
      name,
      lat: c.latitude,
      lon: c.longitude,
      viaLocationType: via ? ("VISIT" as const) : null,
      stop: null,
      vehicleRentalStation: null,
    });
    legs.push({
      mode: car ? "CAR" : "BICYCLE",
      transitLeg: false,
      distance: meters,
      duration,
      headsign: null,
      rentedBike: mode === "BICYCLE_RENTAL",
      start: { scheduledTime: from.toISOString(), estimated: null },
      end: { scheduledTime: new Date(clock).toISOString(), estimated: null },
      from: place(a, k === 0 ? "Origin" : `Stop ${k}`, k > 0),
      to: place(b, k + 2 === chain.length ? "Destination" : `Stop ${k + 1}`, k + 2 < chain.length),
      route: null,
      legGeometry: { points: polyline.encode([[a.latitude, a.longitude], [b.latitude, b.longitude]]) },
      trip: null,
      nextLegs: null,
    });
  }
  const duration = Math.round((clock - start.getTime()) / 1000);
  return {
    start: legs[0]!.start.scheduledTime,
    end: legs.at(-1)!.end.scheduledTime,
    duration,
    generalizedCost: Math.round(duration * reluctance),
    numberOfTransfers: 0,
    waitingTime: 0,
    systemNotices: [],
    legs,
  };
}
