import type { TransitModeKey } from "../prefs/schema.ts";
import type { Itinerary, Leg } from "../plan/types.ts";

/**
 * SUBE fare ESTIMATE for a Buenos Aires itinerary, in ARS, with a registered SUBE card.
 *
 * Fares change almost monthly, and the GTFS feeds carry no fare data, so this is a table we
 * maintain by hand (FARES below, with the date and source of each figure). What it can't know:
 *  - Bus jurisdiction. The City's own lines (about 30, since 2024) cost more than national lines;
 *    the feed doesn't say which is which, so a bus leg is priced as a national line unless both its
 *    ends are outside the City (then as a Province line).
 *  - Subte frequency discounts (cheaper after 20 trips in the month): the first-tier fare is used.
 *  - Social fares (Tarifa Social), unregistered cards and bank card / QR payments.
 */

export interface FareTable {
  /** When these figures were last checked. */
  asOf: string;
  currency: "ARS";
  /** Distance-section prices: [up to km, price]. The last entry covers anything longer. */
  busNational: Array<[number, number]>;
  busProvince: Array<[number, number]>;
  busCity: Array<[number, number]>;
  train: Array<[number, number]>;
  subway: number;
  tram: number;
  /** Red SUBE: discount on the 2nd and on the 3rd+ ride started within `windowMin` of the first. */
  redSube: { second: number; thirdOnward: number; windowMin: number };
  sources: string[];
}

export const FARES: FareTable = {
  asOf: "2026-12-06",
  currency: "ARS",
  // National-jurisdiction lines, from 15 Jul 2026 (unchanged in the December City/Province increase).
  busNational: [
    [3, 742.81],
    [6, 861.66],
    [12, 1002.8],
    [Infinity, 1151.36],
  ],
  // Province of Buenos Aires lines, from 1 Dec 2026.
  busProvince: [
    [3, 1348.71],
    [6, 1517.29],
    [12, 1685.88],
    [Infinity, 2023.06],
  ],
  // City of Buenos Aires lines, from 1 Dec 2026 (not used until lines can be told apart).
  busCity: [
    [3, 996.6],
    [6, 1107.39],
    [12, 1192.68],
    [Infinity, 1278.05],
  ],
  // Metropolitan trains, same scheme on every line, from Sep 2026: section 1 ≤12 km, 2 ≤24 km, 3 beyond.
  train: [
    [12, 530],
    [24, 689],
    [Infinity, 848],
  ],
  subway: 1966,
  tram: 688.1,
  redSube: { second: 0.5, thirdOnward: 0.75, windowMin: 120 },
  sources: [
    "https://www.lanacion.com.ar/sociedad/aumento-el-colectivo-y-el-subte-cuanto-cuesta-el-boleto-ahora-nid01122026/",
    "https://www.iprofesional.com/servicios/460024-aumentaron-los-colectivos-del-amba-y-crece-la-diferencia-de-precios-con-ciudad-y-provincia",
    "https://www.iprofesional.com/actualidad/454597-aumentan-tren-amba-cuanto-costara-boleto-sube-mayo-hasta-septiembre-2026",
    "https://www.c5n.com/economia/red-sube-eliminan-un-descuento-utilizado-miles-personas-todos-los-dias-n245621",
  ],
};

/** Coarse outline of the City of Buenos Aires (General Paz, Riachuelo, river), [lat, lon]. */
const CABA: Array<[number, number]> = [
  [-34.536, -58.462],
  [-34.548, -58.497],
  [-34.585, -58.53],
  [-34.615, -58.531],
  [-34.65, -58.529],
  [-34.66, -58.503],
  [-34.705, -58.461],
  [-34.672, -58.424],
  [-34.66, -58.39],
  [-34.648, -58.36],
  [-34.636, -58.335],
  [-34.6, -58.345],
  [-34.585, -58.355],
  [-34.565, -58.4],
  [-34.545, -58.44],
];

export function inCity(lat: number, lon: number): boolean {
  let inside = false;
  for (let i = 0, j = CABA.length - 1; i < CABA.length; j = i++) {
    const [yi, xi] = CABA[i]!;
    const [yj, xj] = CABA[j]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export type FareKind = "busNational" | "busProvince" | "subway" | "train" | "tram";

export interface LegFare {
  /** Index into itinerary.legs. */
  leg: number;
  kind: FareKind;
  line: string;
  base: number;
  /** 0, 0.5 or 0.75. */
  discount: number;
  paid: number;
  note: string | null;
}

export interface FareEstimate {
  total: number;
  /** Total without Red SUBE discounts. */
  full: number;
  legs: LegFare[];
  currency: "ARS";
  asOf: string;
  /** Always true: see the caveats at the top of fare.ts. */
  estimate: true;
}

const bySection = (table: Array<[number, number]>, km: number) =>
  table.find(([upTo]) => km <= upTo)![1];

function kindOf(l: Leg): FareKind {
  const mode: TransitModeKey = l.route?.modeKey ?? "bus";
  if (mode === "subway") return "subway";
  if (mode === "train") return "train";
  if (mode === "tram") return "tram";
  return !inCity(l.from.lat, l.from.lon) && !inCity(l.to.lat, l.to.lon) ? "busProvince" : "busNational";
}

/** Rides that board within the Red SUBE window of the first one get the discount (with exceptions). */
export function estimateFare(it: Itinerary, fares: FareTable = FARES): FareEstimate {
  const legs: LegFare[] = [];
  let firstBoard: number | null = null;
  let discounted = 0;
  let prevKind: FareKind | null = null;
  it.legs.forEach((l, i) => {
    if (!l.transit) return;
    const kind = kindOf(l);
    const km = l.distanceM / 1000;
    const base =
      kind === "subway"
        ? fares.subway
        : kind === "tram"
          ? fares.tram
          : bySection(kind === "train" ? fares.train : kind === "busProvince" ? fares.busProvince : fares.busNational, km);
    const at = new Date(l.start).getTime();
    let discount = 0;
    let note: string | null = null;
    if (firstBoard === null) firstBoard = at;
    else if (at - firstBoard <= fares.redSube.windowMin * 60_000) {
      if (kind === "busProvince") note = "Province bus lines don't get the Red SUBE discount";
      else if (kind === "subway" && prevKind === "train") note = "No Red SUBE discount on the subte after a train (since Aug 2026)";
      else {
        discount = discounted === 0 ? fares.redSube.second : fares.redSube.thirdOnward;
        discounted++;
        note = `Red SUBE −${Math.round(discount * 100)}%`;
      }
    } else note = `More than ${fares.redSube.windowMin / 60} h after the first ride: full fare`;
    const paid = Math.round(base * (1 - discount) * 100) / 100;
    legs.push({ leg: i, kind, line: l.route?.shortName ?? l.mode, base, discount, paid, note });
    prevKind = kind;
  });
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    total: round(legs.reduce((a, l) => a + l.paid, 0)),
    full: round(legs.reduce((a, l) => a + l.base, 0)),
    legs,
    currency: fares.currency,
    asOf: fares.asOf,
    estimate: true,
  };
}
