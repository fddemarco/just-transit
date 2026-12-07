import type { OtpItinerary, OtpLeg, OtpPlanConnection } from "../src/plan/types.ts";

/** Builders for OTP-shaped responses. Synthetic until the data spike records real fixtures. */

const place = (name: string, stop?: string, via = false) => ({
  name,
  lat: -34.6,
  lon: -58.4,
  viaLocationType: via ? ("VISIT" as const) : null,
  stop: stop ? { gtfsId: stop, code: null } : null,
  vehicleRentalStation: null,
});

/** A walk to (`to`) or from (`from`) one of the requested intermediate stops. */
export function walkVia(meters: number, side: "to" | "from", name = "Pharmacy"): OtpLeg {
  const l = walk(meters);
  if (side === "to") l.to = place(name, undefined, true);
  else l.from = place(name, undefined, true);
  return l;
}

export function walk(meters: number, at = "2026-11-24T08:00:00-03:00"): OtpLeg {
  return {
    mode: "WALK",
    transitLeg: false,
    distance: meters,
    duration: Math.round(meters / 1.3),
    headsign: null,
    rentedBike: false,
    start: { scheduledTime: at, estimated: null },
    end: { scheduledTime: at, estimated: null },
    from: place("A"),
    to: place("B"),
    route: null,
    legGeometry: null,
  };
}

export function ride(
  route: string,
  mode: "BUS" | "SUBWAY" | "RAIL" | "TRAM",
  at = "2026-11-24T08:05:00-03:00",
  feed = "AR",
): OtpLeg {
  return {
    mode,
    transitLeg: true,
    distance: 3000,
    duration: 900,
    headsign: "Downtown",
    rentedBike: false,
    start: { scheduledTime: at, estimated: null },
    end: { scheduledTime: at, estimated: null },
    from: place("Stop", `${feed}:${route}-stop`),
    to: place("Stop 2"),
    route: {
      gtfsId: `${feed}:${route}`,
      shortName: route,
      longName: null,
      color: "FF0000",
      textColor: "FFFFFF",
      mode,
    },
    legGeometry: { points: "abc" },
  };
}

export function itin(
  legs: OtpLeg[],
  opts: Partial<Pick<OtpItinerary, "generalizedCost" | "start" | "end">> & { tags?: string[] } = {},
): OtpItinerary {
  const transit = legs.filter((l) => l.transitLeg).length;
  return {
    start: opts.start ?? "2026-11-24T08:00:00-03:00",
    end: opts.end ?? "2026-11-24T08:40:00-03:00",
    duration: 2400,
    generalizedCost: opts.generalizedCost ?? 3000,
    numberOfTransfers: Math.max(0, transit - 1),
    waitingTime: 0,
    systemNotices: (opts.tags ?? []).map((tag) => ({ tag, text: `removed by ${tag}` })),
    legs,
  };
}

export function connection(items: OtpItinerary[], next: string | null = "c2"): OtpPlanConnection {
  return {
    searchDateTime: "2026-11-24T08:00:00-03:00",
    routingErrors: [],
    pageInfo: { endCursor: next, hasNextPage: next !== null, searchWindowUsed: "PT40M" },
    edges: items.map((node, i) => ({ cursor: `c${i}`, node })),
  };
}

/** A car leg: driving, or a taxi / lift (OTP mode CAR). */
export function drive(meters: number, at = "2026-11-24T08:00:00-03:00"): OtpLeg {
  return { ...walk(meters, at), mode: "CAR", duration: Math.round(meters / 8) };
}
