import { describe, expect, it } from "vitest";
import { normalizePlan } from "../src/plan/normalize.ts";
import { connection, itin, ride, walk } from "./helpers.ts";

describe("normalizePlan: approximate timetables", () => {
  const plan = normalizePlan(
    connection([itin([walk(200), ride("Mitre", "RAIL", undefined, "TRE"), ride("D", "SUBWAY", undefined, "SUB")])]),
  );
  const [w, train, subte] = plan.itineraries[0]!.legs;

  it("flags legs from a rolled-forward feed (TRE)", () => {
    expect(train!.approximateTimes).toBe(true);
  });

  it("leaves current feeds and non-transit legs alone", () => {
    expect(subte!.approximateTimes).toBe(false);
    expect(w!.approximateTimes).toBe(false);
  });
});
