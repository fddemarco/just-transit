import { readFileSync } from "node:fs";
import { buildSchema, parse, validate, type OperationDefinitionNode } from "graphql";
import { getVariableValues } from "graphql/execution/values";
import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, type Prefs } from "../src/prefs/schema.ts";
import { markUnavailable } from "../src/prefs/unavailable.ts";
import { HEALTH_QUERY, PLAN_QUERY, ROUTES_QUERY } from "../src/plan/query.ts";
import { toOtp } from "../src/plan/toOtp.ts";

// Pinned to the OTP version we build and serve with (infra/otp/OTP_IMAGE).
const schema = buildSchema(
  readFileSync(new URL("./otp-2.10.0.schema.graphqls", import.meta.url), "utf8"),
);
const doc = parse(PLAN_QUERY);
const op = doc.definitions.find((d) => d.kind === "OperationDefinition") as OperationDefinitionNode;
const now = new Date("2026-11-24T12:00:00-03:00");
const q = {
  from: { lat: -34.6037, lon: -58.3816, label: "Obelisco" },
  to: { lat: -34.5428, lon: -58.4422 },
  dateTime: { type: "depart" as const, at: "2026-11-24T08:00:00-03:00" },
};

function prefsWith(patch: (p: Prefs) => void): Prefs {
  const p = structuredClone(DEFAULT_PREFS);
  patch(p);
  return p;
}

describe("OTP 2.10 schema compatibility", () => {
  it("ROUTES_QUERY is valid", () => {
    expect(validate(schema, parse(ROUTES_QUERY)).map((e) => e.message)).toEqual([]);
  });

  it("HEALTH_QUERY is valid", () => {
    expect(validate(schema, parse(HEALTH_QUERY)).map((e) => e.message)).toEqual([]);
  });

  it("PLAN_QUERY is valid", () => {
    expect(validate(schema, doc).map((e) => e.message)).toEqual([]);
  });

  it("rejects variables the schema doesn't know (guards the check itself)", () => {
    const loc = { location: { coordinate: { latitude: -34.6, longitude: -58.4 } } };
    const res = getVariableValues(schema, op.variableDefinitions ?? [], {
      origin: loc,
      destination: loc,
      preferences: { transit: { transfer: { maxTransfers: 2 } } },
    });
    expect("errors" in res && res.errors?.length).toBeTruthy();
  });

  const cases: Record<string, Prefs> = {
    defaults: DEFAULT_PREFS,
    ownBike: prefsWith((p) => (p.bike.kind = "own")),
    ecobici: prefsWith((p) => (p.bike.kind = "ecobici")),
    wheelchair: prefsWith((p) => (p.accessibility.wheelchair = true)),
    noTransit: prefsWith((p) => (p.modes = { bus: false, subway: false, train: false, tram: false })),
    exclusions: prefsWith((p) => {
      p.lines.banned = [{ id: "AR:60", label: "60", mode: "bus" }];
      p.unavailable = markUnavailable([], { kind: "line", line: { id: "AR:C", label: "C", mode: "subway" } }, "today", now);
    }),
  };

  for (const [name, prefs] of Object.entries(cases)) {
    it(`variables coerce: ${name}`, () => {
      const { variables } = toOtp(prefs, { ...q, after: name === "defaults" ? "cursor" : undefined }, now);
      const res = getVariableValues(schema, op.variableDefinitions ?? [], variables);
      expect("errors" in res ? res.errors?.map((e) => e.message) : []).toEqual([]);
    });

    it(`variables coerce with intermediate stops: ${name}`, () => {
      const via = [
        { lat: -34.59, lon: -58.4, label: "Pharmacy", stayMinutes: 15 },
        { lat: -34.57, lon: -58.42 },
      ];
      const { variables } = toOtp(prefs, { ...q, via }, now);
      const res = getVariableValues(schema, op.variableDefinitions ?? [], variables);
      expect("errors" in res ? res.errors?.map((e) => e.message) : []).toEqual([]);
    });
  }
});
