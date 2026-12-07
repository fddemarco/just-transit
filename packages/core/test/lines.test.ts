import { readFileSync } from "node:fs";
import { buildSchema, parse, validate, type OperationDefinitionNode } from "graphql";
import { getVariableValues } from "graphql/execution/values";
import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS } from "../src/prefs/schema.ts";
import { PLAN_QUERY } from "../src/plan/query.ts";
import { LINE_QUERY, NEARBY_LINES_QUERY } from "../src/lines/query.ts";
import { toNearbyLines } from "../src/lines/nearby.ts";
import {
  distanceM,
  nearestStop,
  sliceBetweenStops,
  toLineDetail,
  type OtpLineRoute,
  type OtpLineStop,
} from "../src/lines/detail.ts";
import { composedVias, toOtpCompose, type ComposedLeg } from "../src/lines/compose.ts";

const schema = buildSchema(readFileSync(new URL("./otp-2.10.0.schema.graphqls", import.meta.url), "utf8"));
const now = new Date("2026-11-24T12:00:00-03:00");

const stop = (n: number): OtpLineStop => ({ gtfsId: `COL:s${n}`, name: `Stop ${n}`, code: null, lat: -34.6 + n * 0.005, lon: -58.4 });
const stops = (...ns: number[]) => ns.map(stop);

const route = (patterns: OtpLineRoute["patterns"]): OtpLineRoute => ({
  gtfsId: "COL:152",
  shortName: "152",
  longName: "Olivos – La Boca",
  mode: "BUS",
  color: "1E6FD9",
  textColor: "FFFFFF",
  patterns,
});

describe("LINE_QUERY", () => {
  it("is valid against OTP 2.10", () => {
    expect(validate(schema, parse(LINE_QUERY)).map((e) => e.message)).toEqual([]);
  });
});

describe("NEARBY_LINES_QUERY", () => {
  it("is valid against OTP 2.10", () => {
    expect(validate(schema, parse(NEARBY_LINES_QUERY)).map((e) => e.message)).toEqual([]);
  });

  it("keeps each line once, at its closest stop, nearest first", () => {
    const r = (id: string, mode = "BUS") => ({ gtfsId: id, shortName: id.split(":")[1]!, longName: null, mode, color: null, textColor: null });
    const out = toNearbyLines({
      edges: [
        { node: { distance: 250, stop: { gtfsId: "s1", name: "Far", routes: [r("COL:152"), r("COL:39")] } } },
        { node: { distance: 80, stop: { gtfsId: "s2", name: "Near", routes: [r("COL:152"), r("X:boat", "FERRY")] } } },
        null,
        { node: { distance: 120, stop: null } },
      ],
    });
    expect(out.map((n) => [n.line.label, n.stop.name, n.distanceM])).toEqual([
      ["152", "Near", 80],
      ["39", "Far", 250],
    ]);
  });
});

describe("toLineDetail", () => {
  it("keeps each direction and marks short turns as not main", () => {
    const d = toLineDetail(
      route([
        { code: "p-short", name: null, headsign: "Plaza Italia", directionId: 0, patternGeometry: null, stops: stops(2, 3, 4) },
        { code: "p-full", name: null, headsign: "La Boca", directionId: 0, patternGeometry: { points: "abc" }, stops: stops(1, 2, 3, 4, 5) },
        { code: "p-back", name: null, headsign: null, directionId: 1, patternGeometry: null, stops: stops(5, 4, 3, 2, 1) },
        { code: "p-dup", name: null, headsign: "La Boca", directionId: 0, patternGeometry: null, stops: stops(1, 2, 3, 4, 5) },
        { code: "p-branch", name: null, headsign: "Retiro", directionId: 0, patternGeometry: null, stops: stops(1, 2, 9) },
        null,
      ]),
    )!;
    expect(d.line).toMatchObject({ id: "COL:152", label: "152", mode: "bus", color: "#1E6FD9" });
    expect(d.patterns.map((p) => [p.id, p.main])).toEqual([
      ["p-full", true],
      ["p-short", false],
      ["p-branch", true],
      ["p-back", true],
    ]);
    // No headsign: named after the last stop.
    expect(d.patterns.find((p) => p.id === "p-back")!.towards).toBe("Stop 1");
  });

  it("drops lines of modes the app doesn't route", () => {
    expect(toLineDetail({ ...route([]), mode: "FERRY" })).toBeNull();
  });
});

describe("stops and geometry helpers", () => {
  const p = toLineDetail(
    route([{ code: "p", name: null, headsign: "x", directionId: 0, patternGeometry: null, stops: stops(0, 1, 2, 3) }]),
  )!.patterns[0]!;

  it("measures distance", () => {
    expect(distanceM({ lat: -34.6, lon: -58.4 }, { lat: -34.61, lon: -58.4 })).toBeCloseTo(1112, -1);
  });

  it("finds the nearest stop, only ahead when asked", () => {
    expect(nearestStop(p, { lat: -34.6, lon: -58.4 })!.index).toBe(0);
    expect(nearestStop(p, { lat: -34.6, lon: -58.4 }, 1)!.index).toBe(2);
    expect(nearestStop(p, { lat: -34.6, lon: -58.4 }, 3)).toBeNull();
  });

  it("slices a path between two stops", () => {
    const path: Array<[number, number]> = [0, 1, 2, 3, 4].map((i) => [-34.6 + i * 0.005, -58.4]);
    expect(sliceBetweenStops(path, { lat: -34.595, lon: -58.4 }, { lat: -34.585, lon: -58.4 })).toEqual([
      [-34.595, -58.4],
      [-34.59, -58.4],
      [-34.585, -58.4],
    ]);
  });
});

describe("toOtpCompose", () => {
  const s = (n: number) => ({ id: `COL:s${n}`, name: `Stop ${n}`, lat: -34.6 + n * 0.005, lon: -58.4 });
  const legs: ComposedLeg[] = [
    { line: { id: "COL:152", label: "152", mode: "bus" }, patternId: "p1", board: s(1), alight: s(4) },
    { line: { id: "SUB:D", label: "D", mode: "subway" }, patternId: "p2", board: s(5), alight: s(9) },
  ];
  const vars = toOtpCompose(DEFAULT_PREFS, { legs, departAt: "2026-11-24T08:00:00-03:00" }, now);

  it("produces variables valid for PLAN_QUERY", () => {
    const op = parse(PLAN_QUERY).definitions.find((d) => d.kind === "OperationDefinition") as OperationDefinitionNode;
    const res = getVariableValues(schema, op.variableDefinitions ?? [], vars);
    expect("errors" in res ? res.errors?.map((e) => e.message) : []).toEqual([]);
  });

  it("only allows the chosen lines and modes, from the first stop to the last", () => {
    expect(vars.origin).toEqual({ label: "Stop 1", location: { stopLocation: { stopLocationId: "COL:s1" } } });
    expect(vars.destination).toMatchObject({ location: { stopLocation: { stopLocationId: "COL:s9" } } });
    expect((vars.preferences as any).transit.filters).toEqual([{ include: [{ routes: ["COL:152", "SUB:D"] }] }]);
    expect((vars.modes as any).transitOnly).toBe(true);
    expect((vars.modes as any).transit.transit).toEqual([{ mode: "BUS" }, { mode: "TROLLEYBUS" }, { mode: "SUBWAY" }]);
    expect(vars.via).toEqual(["COL:s1", "COL:s4", "COL:s5", "COL:s9"].map((id) => ({ visit: { stopLocationIds: [id] } })));
  });

  it("ignores the user's bans for lines picked by hand", () => {
    const prefs = structuredClone(DEFAULT_PREFS);
    prefs.lines.banned = [{ id: "COL:152", label: "152", mode: "bus" }];
    prefs.modes.subway = false;
    const v = toOtpCompose(prefs, { legs, departAt: "2026-11-24T08:00:00-03:00" }, now);
    expect((v.preferences as any).transit.filters).toEqual([{ include: [{ routes: ["COL:152", "SUB:D"] }] }]);
    expect((v.modes as any).transit.transit).toContainEqual({ mode: "SUBWAY" });
  });

  it("merges a shared transfer stop and stays within the via budget", () => {
    const three: ComposedLeg[] = [
      { ...legs[0]!, board: s(1), alight: s(2) },
      { ...legs[1]!, board: s(2), alight: s(3) },
      { ...legs[0]!, board: s(4), alight: s(5) },
    ];
    // s1 s2 s3 s4 s5 → 5 points: fits.
    expect(composedVias(three)).toEqual(["COL:s1", "COL:s2", "COL:s3", "COL:s4", "COL:s5"]);
    three[1]!.board = s(6);
    // s1 s2 s6 s3 s4 s5 → 6: the ends are already the origin and destination.
    expect(composedVias(three)).toEqual(["COL:s2", "COL:s6", "COL:s3", "COL:s4"]);
  });

  it("refuses an empty or too long trip", () => {
    expect(() => toOtpCompose(DEFAULT_PREFS, { legs: [], departAt: "2026-11-24T08:00:00-03:00" }, now)).toThrow();
    expect(() =>
      toOtpCompose(DEFAULT_PREFS, { legs: [...legs, ...legs], departAt: "2026-11-24T08:00:00-03:00" }, now),
    ).toThrow();
  });
});
