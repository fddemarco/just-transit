import { readFileSync } from "node:fs";
import { buildSchema, parse, type OperationDefinitionNode } from "graphql";
import { getVariableValues } from "graphql/execution/values";
import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, VEHICLE_KINDS, parseProfileStore, type Prefs } from "../src/prefs/schema.ts";
import { PLAN_QUERY } from "../src/plan/query.ts";
import { checkOtpModes, routerKey, toOtp } from "../src/plan/toOtp.ts";
import { mergePlans, normalizePlan } from "../src/plan/normalize.ts";
import { directPartVariables, joinDirectParts } from "../src/plan/direct.ts";
import { evaluatePlan, groupKey } from "../src/plan/evaluate.ts";
import { describeReason, hardRuleReasons, vehicleTypes } from "../src/plan/rules.ts";
import { connection, drive, itin, ride, walk } from "./helpers.ts";

const now = new Date("2026-11-24T12:00:00-03:00");
const q = {
  from: { lat: -34.6037, lon: -58.3816 },
  to: { lat: -34.5428, lon: -58.4422 },
  dateTime: { type: "depart" as const, at: "2026-11-24T08:00:00-03:00" },
};
const prefsWith = (patch: (p: Prefs) => void): Prefs => {
  const p = structuredClone(DEFAULT_PREFS) as Prefs;
  patch(p);
  return p;
};
const schema = buildSchema(readFileSync(new URL("./otp-2.10.0.schema.graphqls", import.meta.url), "utf8"));
const op = parse(PLAN_QUERY).definitions.find((d) => d.kind === "OperationDefinition") as OperationDefinitionNode;

describe("car preferences", () => {
  it("loads profiles saved before the car setting existed", () => {
    const old = structuredClone(DEFAULT_PREFS) as Partial<Prefs>;
    delete old.car;
    const res = parseProfileStore({ version: 1, activeId: "a", profiles: [{ id: "a", name: "Old", prefs: old }] });
    expect(res.ok).toBe(true);
    expect(res.store.profiles[0]!.prefs.car).toEqual({ kind: "none", reluctance: 2 });
  });

  it("searches no car by default", () => {
    const r = toOtp(DEFAULT_PREFS, q, now);
    expect(r.extraSearches).toEqual([]);
    expect(JSON.stringify(r.variables)).not.toContain("CAR");
  });

  it("own car: transit as usual, plus a separate drive-all-the-way search", () => {
    const r = toOtp(prefsWith((p) => (p.car.kind = "own")), q, now);
    expect((r.variables.modes as any).transit.access).toEqual(["WALK"]);
    expect((r.variables.modes as any).transit.egress).toEqual(["WALK"]);
    expect((r.variables.modes as any).direct).toEqual(["WALK"]);
    expect(r.extraSearches).toEqual([{ name: "car", modes: { directOnly: true, direct: ["CAR"] } }]);
    expect((r.variables.preferences as any).street.car).toEqual({ reluctance: 2 });
    expect(r.applied.map((a) => a.pref)).toEqual(expect.arrayContaining(["car.kind", "car.reluctance"]));
  });

  it("ride: dropped off at the first stop, picked up at the last", () => {
    const m = toOtp(prefsWith((p) => (p.car.kind = "ride")), q, now).variables.modes as any;
    expect(m.transit.access).toEqual(["WALK", "CAR_DROP_OFF"]);
    expect(m.transit.egress).toEqual(["WALK", "CAR_PICKUP"]);
  });

  it("own bike and own car: one transit search, the bike's, and two direct ones", () => {
    const r = toOtp(prefsWith((p) => ((p.car.kind = "own"), (p.bike.kind = "own"))), q, now);
    expect((r.variables.modes as any).transit.access).toEqual(["WALK", "BICYCLE_PARKING"]);
    expect(r.extraSearches.map((s) => s.name)).toEqual(["bike", "car"]);
  });

  it("bike and a taxi together: the taxi gets its own transit search", () => {
    const r = toOtp(prefsWith((p) => ((p.car.kind = "ride"), (p.bike.kind = "ecobici"))), q, now);
    expect((r.variables.modes as any).transit.access).toEqual(["WALK", "BICYCLE_RENTAL"]);
    expect(r.extraSearches.map((s) => s.name)).toEqual(["bike", "car", "carTransit"]);
    expect(r.extraSearches[2]!.modes).toMatchObject({ transitOnly: true, transit: { access: ["WALK", "CAR_DROP_OFF"] } });
  });

  it("with no transit mode, still drives", () => {
    const r = toOtp(
      prefsWith((p) => ((p.car.kind = "own"), (p.modes = { bus: false, subway: false, train: false, tram: false }))),
      q,
      now,
    );
    expect(r.variables.modes).toEqual({ directOnly: true, direct: ["WALK"] });
    expect(r.extraSearches.map((s) => s.name)).toEqual(["car"]);
  });

  it("changing the car setting changes the router key", () => {
    const a = routerKey(DEFAULT_PREFS, now);
    expect(routerKey(prefsWith((p) => (p.car.kind = "own")), now)).not.toBe(a);
    expect(routerKey(prefsWith((p) => (p.car.reluctance = 4)), now)).toBe(a); // unused while there is no car
  });
});

describe("every bike × car × transit combination is a search OTP 2.10 accepts", () => {
  for (const bike of ["none", "own", "ecobici"] as const) {
    for (const car of ["none", "own", "ride"] as const) {
      for (const transit of [true, false]) {
        it(`bike ${bike}, car ${car}, transit ${transit}`, () => {
          const prefs = prefsWith((p) => {
            p.bike.kind = bike;
            p.car.kind = car;
            if (!transit) p.modes = { bus: false, subway: false, train: false, tram: false };
          });
          const { variables, extraSearches } = toOtp(prefs, q, now);
          for (const modes of [variables.modes as Record<string, unknown>, ...extraSearches.map((s) => s.modes)]) {
            expect(checkOtpModes(modes)).toEqual([]);
            const res = getVariableValues(schema, op.variableDefinitions ?? [], { ...variables, modes });
            expect("errors" in res ? res.errors?.map((e) => e.message) : []).toEqual([]);
          }
        });
      }
    }
  }

  it("checkOtpModes catches what OTP rejects at run time", () => {
    expect(checkOtpModes({ direct: ["WALK", "CAR"] })).toHaveLength(1);
    expect(checkOtpModes({ transit: { access: ["WALK", "CAR_PARKING", "CAR_DROP_OFF"] } })).toHaveLength(1);
    expect(checkOtpModes({ transit: { egress: ["CAR_PICKUP"] } })).toHaveLength(1);
  });
});

describe("car legs in results", () => {
  const [driveOnly, dropOff, busOnly] = normalizePlan(
    connection([
      itin([drive(6000)], { generalizedCost: 1500 }),
      itin([drive(2000), walk(50), ride("39", "BUS"), walk(100)]),
      itin([walk(100), ride("39", "BUS"), walk(100)]),
    ]),
  ).itineraries;

  it("measures driving and counts the car as a kind of vehicle", () => {
    expect(driveOnly!.carDistanceM).toBe(6000);
    expect(vehicleTypes(dropOff!)).toEqual(["car", "bus"]);
    expect(VEHICLE_KINDS).toContain("car");
  });

  it("the vehicle-kind limit hides car + bus at 1 kind, with the reason", () => {
    const prefs = prefsWith((p) => (p.transfers.maxVehicleTypes = 1));
    const [r] = hardRuleReasons(dropOff!, prefs);
    expect(describeReason(r!)).toBe("Uses 2 kinds of vehicle (car, bus): your maximum is 1");
    expect(hardRuleReasons(driveOnly!, prefs)).toEqual([]);
  });

  it("groups car trips apart from transit and ranks them with the rest", () => {
    expect(groupKey(driveOnly!).label).toEqual(["Car"]);
    expect(groupKey(dropOff!).label).toEqual(["Car", "39"]);
    const ev = evaluatePlan([busOnly!, dropOff!, driveOnly!], DEFAULT_PREFS);
    expect(ev.groups[0]!.best.id).toBe(driveOnly!.id); // lowest cost
  });

  it("merges the extra searches into one result, keeping the main search's paging", () => {
    const main = normalizePlan(connection([itin([walk(100), ride("39", "BUS"), walk(100)])], "next"));
    const car = normalizePlan({
      ...connection([itin([drive(6000)])], null),
      routingErrors: [],
    });
    const none = normalizePlan({ ...connection([], null), routingErrors: [{ code: "NO_DIRECT_MODE_CONNECTION", description: "" }] });
    const merged = mergePlans(main, [car, none, car]);
    expect(merged.itineraries).toHaveLength(2);
    expect(merged.nextCursor).toBe("next");
    expect(merged.routingErrors).toEqual([]);
    const empty = normalizePlan({ ...connection([], null), routingErrors: [{ code: "OUTSIDE_BOUNDS", description: "" }] });
    expect(mergePlans(empty, [none]).routingErrors.map((e) => e.code)).toEqual(["OUTSIDE_BOUNDS", "NO_DIRECT_MODE_CONNECTION"]);
  });
});

describe("driving the whole way with intermediate stops", () => {
  const via = [{ lat: -34.59, lon: -58.4, stayMinutes: 10 }];
  const { variables, extraSearches } = toOtp(prefsWith((p) => (p.car.kind = "own")), { ...q, via }, now);
  const car = extraSearches.find((s) => s.name === "car")!;

  it("splits the search into one per part, without via", () => {
    const parts = directPartVariables(variables, car.modes)!;
    expect(parts).toHaveLength(2);
    expect(parts[0]).not.toHaveProperty("via");
    expect((parts[0]!.destination as any).location.coordinate).toEqual({ latitude: -34.59, longitude: -58.4 });
    expect(parts[1]!.origin).toEqual(parts[0]!.destination);
    expect(directPartVariables(variables, variables.modes as Record<string, unknown>)).toBeNull(); // transit: OTP does via
  });

  it("joins the parts with the stay in between", () => {
    const part = (at: string, m: number) =>
      normalizePlan(connection([itin([drive(m, at)], { start: at, end: at })], null));
    // Both parts were searched at 08:00; the second one starts after the first plus the 10-minute stay.
    const a = part("2026-11-24T08:00:00-03:00", 4000);
    a.itineraries[0]!.durationS = 600;
    const b = part("2026-11-24T08:00:00-03:00", 2000);
    b.itineraries[0]!.durationS = 300;
    const [joined] = joinDirectParts([a, b], variables).itineraries;
    expect(joined!.durationS).toBe(600 + 600 + 300);
    expect(joined!.carDistanceM).toBe(6000);
    expect(joined!.legs[0]!.to.via).toBe(true);
    expect(joined!.legs[1]!.start).toBe("2026-11-24T11:20:00.000Z");
    expect(joinDirectParts([a, normalizePlan(connection([], null))], variables).itineraries).toEqual([]);
  });
});
