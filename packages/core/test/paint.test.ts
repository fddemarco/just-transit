import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, type Prefs } from "../src/prefs/schema.ts";
import { normalizePlan } from "../src/plan/normalize.ts";
import type { OtpLeg } from "../src/plan/types.ts";
import {
  decodePolyline,
  encodePolyline,
  similarity,
  simplifyStroke,
  type LatLon,
} from "../src/paint/geometry.ts";
import { estimateFare, FARES, inCity } from "../src/paint/fare.ts";
import { enhanceRoute, inCommon, matchDrawing } from "../src/paint/enhance.ts";
import { cellRisk, isNight, safetyExposure, type SafetyGrid } from "../src/paint/safety.ts";
import { stability } from "../src/paint/stability.ts";
import { connection, itin } from "./helpers.ts";

const clone = () => structuredClone(DEFAULT_PREFS) as Prefs;

/** Obelisco → Plaza Italia along Santa Fe (roughly), and a parallel corridor 1.5 km south. */
const OBELISCO: LatLon = [-34.6037, -58.3816];
const PLAZA_ITALIA: LatLon = [-34.5814, -58.4209];
const lerp = (a: LatLon, b: LatLon, f: number): LatLon => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
const shift = (p: LatLon, dLat: number): LatLon => [p[0] + dLat, p[1]];

let clock = Date.parse("2026-12-07T08:00:00-03:00");
function leg(
  mode: "WALK" | "BUS" | "SUBWAY" | "RAIL",
  a: LatLon,
  b: LatLon,
  minutes: number,
  opts: { line?: string; startAt?: number; meters?: number; stop?: string } = {},
): OtpLeg {
  const start = opts.startAt ?? clock;
  const end = start + minutes * 60_000;
  clock = end;
  const place = (p: LatLon, name: string) => ({
    name,
    lat: p[0],
    lon: p[1],
    viaLocationType: null,
    stop: mode === "WALK" ? null : { gtfsId: `X:${name}`, code: null },
    vehicleRentalStation: null,
  });
  return {
    mode,
    transitLeg: mode !== "WALK",
    distance: opts.meters ?? 1000,
    duration: minutes * 60,
    headsign: null,
    rentedBike: false,
    start: { scheduledTime: new Date(start).toISOString(), estimated: null },
    end: { scheduledTime: new Date(end).toISOString(), estimated: null },
    from: place(a, opts.stop ?? `${a[0]},${a[1]}`),
    to: place(b, `${b[0]},${b[1]}`),
    route: opts.line
      ? { gtfsId: `X:${opts.line}`, shortName: opts.line, longName: null, color: null, textColor: null, mode }
      : null,
    legGeometry: { points: encodePolyline([a, lerp(a, b, 0.5), b]) },
  };
}
const at = (hhmm: string) => Date.parse(`2026-12-07T${hhmm}:00-03:00`);
function trip(legs: OtpLeg[]) {
  return itin(legs, { start: legs[0]!.start.scheduledTime, end: legs.at(-1)!.end.scheduledTime });
}

const mid = lerp(OBELISCO, PLAZA_ITALIA, 0.5);
// 1. Bus 152 the whole way along the drawing.
const bus152 = trip([
  leg("WALK", OBELISCO, OBELISCO, 2, { startAt: at("08:00") }),
  leg("BUS", OBELISCO, PLAZA_ITALIA, 30, { line: "152", startAt: at("08:04"), meters: 4500 }),
]);
// 2. Same corridor by subte D: faster, but pricier.
const subteD = trip([
  leg("WALK", OBELISCO, OBELISCO, 3, { startAt: at("08:00") }),
  leg("SUBWAY", OBELISCO, PLAZA_ITALIA, 14, { line: "D", startAt: at("08:05"), meters: 4500 }),
  leg("WALK", PLAZA_ITALIA, PLAZA_ITALIA, 2),
]);
// 3. 152 half way, then a 20-minute walk: shares line 152, cheaper than 152 the whole way? same fare; more walking.
const busThenWalk = trip([
  leg("BUS", OBELISCO, mid, 15, { line: "152", startAt: at("08:04"), meters: 2200 }),
  leg("WALK", mid, PLAZA_ITALIA, 25, { meters: 2300 }),
]);
// 4. A detour 3 km south: nothing in common.
const south = trip([
  leg("BUS", OBELISCO, shift(mid, -0.03), 15, { line: "60", startAt: at("08:02"), meters: 4000 }),
  leg("BUS", shift(mid, -0.03), PLAZA_ITALIA, 12, { line: "39", startAt: at("08:20"), meters: 4000 }),
]);

const plan = normalizePlan(connection([bus152, subteD, busThenWalk, south]));
const [i152, iD, iHalf, iSouth] = plan.itineraries as [any, any, any, any];
const drawing: LatLon[] = [0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => lerp(OBELISCO, PLAZA_ITALIA, f));

describe("geometry", () => {
  it("polyline round-trips", () => {
    const pts: LatLon[] = [OBELISCO, [-34.59255, -58.40125], PLAZA_ITALIA];
    expect(decodePolyline(encodePolyline(pts))).toEqual(pts);
  });

  it("a route along the drawing scores high; a detour scores low", () => {
    const along = similarity([OBELISCO, PLAZA_ITALIA], drawing);
    expect(along.score).toBeGreaterThan(0.95);
    const away = similarity([OBELISCO, shift(mid, -0.03), PLAZA_ITALIA], drawing);
    expect(away.score).toBeLessThan(0.3);
  });

  it("simplifies a dense pointer stroke but keeps both ends", () => {
    const dense = Array.from({ length: 500 }, (_, k) => lerp(OBELISCO, PLAZA_ITALIA, k / 499));
    const s = simplifyStroke(dense, 50);
    expect(s.length).toBeLessThan(120);
    expect(s[0]).toEqual(dense[0]);
    expect(s.at(-1)).toEqual(dense.at(-1));
  });
});

describe("fares", () => {
  it("knows the City from the Province", () => {
    expect(inCity(...OBELISCO)).toBe(true);
    expect(inCity(-34.75, -58.4)).toBe(false); // Lomas de Zamora
  });

  it("prices by distance section and applies Red SUBE to later rides", () => {
    const f = estimateFare(iD);
    expect(f.total).toBe(FARES.subway);
    const two = estimateFare(iSouth);
    expect(two.legs.map((l) => l.discount)).toEqual([0, 0.5]);
    expect(two.legs[0]!.base).toBe(861.66); // 4 km: national 3–6 km section
    expect(two.total).toBeCloseTo(861.66 * 1.5, 2);
  });

  it("no discount on the subte after a train", () => {
    const t = normalizePlan(
      connection([
        trip([
          leg("RAIL", [-34.5, -58.5], OBELISCO, 30, { line: "Mitre", startAt: at("08:00"), meters: 20000 }),
          leg("SUBWAY", OBELISCO, PLAZA_ITALIA, 14, { line: "D", startAt: at("08:35") }),
        ]),
      ]),
    ).itineraries[0]!;
    const f = estimateFare(t);
    expect(f.legs.map((l) => l.base)).toEqual([689, FARES.subway]);
    expect(f.legs[1]!.discount).toBe(0);
  });
});

describe("paint → enhance", () => {
  it("picks the route that follows the drawing", () => {
    const m = matchDrawing(plan.itineraries, drawing);
    expect(m[0]!.itinerary.id).toBe(i152.id);
  });

  it("similar = something in common and doesn't stray", () => {
    expect(inCommon(iD, i152)).toMatchObject({ similar: true, sharedLines: [] });
    expect(inCommon(iD, i152).corridorShare).toBeGreaterThan(0.9);
    expect(inCommon(iHalf, i152)).toMatchObject({ similar: true, sharedLines: ["152"] });
    const s = inCommon(iSouth, i152);
    expect(s.similar).toBe(false);
    expect(s.why).toMatch(/Nothing in common|Strays/);
  });

  it("ranks faster, cheaper and nicer alternatives and leaves out unrelated ones", () => {
    const e = enhanceRoute(i152, plan.itineraries, clone());
    expect(e.notSimilar).toBe(1);
    expect(e.faster.map((s) => s.itinerary.id)).toEqual([iD.id]);
    expect(e.faster[0]!.delta.arrivalS).toBe(-(34 - 21) * 60);
    // Subte costs more than the bus; riding the 152 only 2.2 km falls in the cheaper 0–3 km section.
    expect(e.cheaper.map((s) => s.itinerary.id)).toEqual([iHalf.id]);
    expect(e.cheaper[0]!.delta.fare).toBeCloseTo(742.81 - 861.66, 2);
    expect(e.hasSafety).toBe(false);
    expect(e.safer).toEqual([]);
  });

  it("a cheaper option shows up when yours costs more", () => {
    const e = enhanceRoute(iD, plan.itineraries, clone());
    expect(e.cheaper.map((s) => s.itinerary.id)).toEqual([iHalf.id, i152.id]);
    expect(e.cheaper.every((s) => s.delta.fare < 0)).toBe(true);
  });

});

describe("safety", () => {
  // A hotspot (3×3 cells) right at mid-route; everything else typical.
  const grid: SafetyGrid = {
    meta: { source: "test", years: "2025", license: "CC BY", dLat: 0.0015, dLon: 0.0018, lat0: -34.75, lon0: -58.55 },
    cells: {},
    bounds: [0, 200, 0, 200],
    hotspot: 3,
  };
  const cellOf = ([lat, lon]: LatLon) => `${Math.floor((lat + 34.75) / 0.0015)},${Math.floor((lon + 58.55) / 0.0018)}`;
  for (const dl of [-0.0015, 0, 0.0015]) for (const dn of [-0.0018, 0, 0.0018]) grid.cells[cellOf([mid[0] + dl, mid[1] + dn])] = [6, 10, 2];

  it("walking through a hotspot costs more than walking elsewhere, more at night", () => {
    const through = safetyExposure(iHalf, grid); // walks from mid to Plaza Italia
    const clear = safetyExposure(iD, grid);
    expect(through.hotspots.length).toBeGreaterThan(0);
    expect(through.avgRel).toBeGreaterThan(clear.avgRel);
    expect(isNight("2026-12-07T21:00:00-03:00")).toBe(true);
    expect(isNight("2026-12-07T08:00:00-03:00")).toBe(false);
    expect(cellRisk(grid, mid, true, false).rel).toBeGreaterThan(cellRisk(grid, mid, false, false).rel!);
    expect(cellRisk(grid, [-30, -60], false, true).rel).toBeNull();
  });

  it("a route that avoids the hotspot is listed as safer", () => {
    const e = enhanceRoute(iHalf, plan.itineraries, clone(), grid);
    expect(e.hasSafety).toBe(true);
    expect(e.safer.map((s) => s.itinerary.id)).toContain(i152.id);
    expect(e.safer[0]!.delta.exposureS).toBeLessThan(0);
  });
});

describe("stability", () => {
  it("a bus ride spreads more than the same time on the subte", () => {
    expect(stability(i152).sdS).toBeGreaterThan(stability(iD).sdS);
    expect(stability(i152).guessedHeadways).toBe(true);
  });

  it("a tight transfer risks a miss; a relaxed one barely does", () => {
    const mk = (gapMin: number) =>
      normalizePlan(
        connection([
          trip([
            leg("BUS", OBELISCO, mid, 20, { line: "152", startAt: at("08:00") }),
            leg("SUBWAY", mid, PLAZA_ITALIA, 10, { line: "D", startAt: at("08:20") + gapMin * 60_000 }),
          ]),
        ]),
      ).itineraries[0]!;
    const tight = stability(mk(1));
    const relaxed = stability(mk(15));
    expect(tight.missRisk).toBeGreaterThan(0.3);
    expect(relaxed.missRisk).toBeLessThan(0.05);
    expect(tight.sdS).toBeGreaterThan(relaxed.sdS);
  });

  it("reads a bus run's headway from its frequency tag, not from nextLegs", () => {
    const l = leg("BUS", OBELISCO, PLAZA_ITALIA, 30, { line: "152", startAt: at("08:00") });
    l.trip = { tripShortName: "headway:450" };
    // OTP's nextLegs skips frequency departures and can point hours ahead.
    l.nextLegs = [{ start: { scheduledTime: new Date(at("20:00")).toISOString(), estimated: null } }];
    const out = normalizePlan(connection([trip([l])])).itineraries[0]!.legs[0]!;
    expect(out.headwayS).toBe(450);
    expect(out.runsEvery).toBe(true);
  });

  it("ignores trip short names that aren't a headway tag", () => {
    const l = leg("RAIL", OBELISCO, PLAZA_ITALIA, 30, { line: "Mitre", startAt: at("08:00") });
    l.trip = { tripShortName: "3104" };
    l.nextLegs = [{ start: { scheduledTime: new Date(at("08:15")).toISOString(), estimated: null } }];
    const out = normalizePlan(connection([trip([l])])).itineraries[0]!.legs[0]!;
    expect(out.headwayS).toBe(900);
    expect(out.runsEvery).toBe(false);
  });

  it("uses the timetable headway when the router gives one", () => {
    const l = leg("BUS", OBELISCO, PLAZA_ITALIA, 30, { line: "152", startAt: at("08:00") });
    l.nextLegs = [{ start: { scheduledTime: new Date(at("08:20")).toISOString(), estimated: null } }];
    const it = normalizePlan(connection([trip([l])])).itineraries[0]!;
    expect(it.legs[0]!.headwayS).toBe(1200);
    const s = stability(it);
    expect(s.guessedHeadways).toBe(false);
    // Uniform wait over 20 min (sd ≈ 346 s) and 20% of a 30 min ride (360 s).
    expect(s.sdS).toBe(Math.round(Math.sqrt(1200 ** 2 / 12 + 360 ** 2)));
  });
});

describe("paint search", () => {
  it("three searches, merged without duplicates and with comparable costs", async () => {
    const { paintSearchPrefs, mergePaintResults } = await import("../src/paint/search.ts");
    const p = clone();
    const v = paintSearchPrefs(p);
    expect(v.map((x) => x.name)).toEqual(["yours", "direct", "quick"]);
    expect(v[1]!.prefs.walk.reluctance).toBeGreaterThan(p.walk.reluctance);
    expect(v[2]!.prefs.transfers.costSeconds).toBe(0);
    expect(v[1]!.prefs.lines).toEqual(p.lines);
    const merged = mergePaintResults([[i152, iD], [iD, iHalf]], p);
    expect(merged.map((i) => i.id)).toEqual([i152.id, iD.id, iHalf.id]);
    expect(merged[0]!.generalizedCost).not.toBe(i152.generalizedCost);
  });
});
