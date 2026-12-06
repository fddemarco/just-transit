import { describe, expect, it } from "vitest";
import { approximateFeedsOf, DEFAULT_APPROXIMATE_FEEDS, normalizePlan } from "../src/plan/normalize.ts";
import { connection, itin, ride, walk } from "./helpers.ts";

const trip = connection([
  itin([walk(200), ride("Mitre", "RAIL", undefined, "TRE"), ride("D", "SUBWAY", undefined, "SUB"), ride("152", "BUS", undefined, "COL")]),
]);

describe("normalizePlan: approximate timetables", () => {
  const plan = normalizePlan(trip);
  const [w, train, subte, bus] = plan.itineraries[0]!.legs;

  it("flags legs from a rolled-forward feed (TRE) by default", () => {
    expect(train!.approximateTimes).toBe(true);
    expect(plan.approximateFeeds).toEqual(["TRE"]);
  });

  it("leaves current feeds and non-transit legs alone", () => {
    expect(subte!.approximateTimes).toBe(false);
    expect(bus!.approximateTimes).toBe(false);
    expect(w!.approximateTimes).toBe(false);
  });
});

describe("approximateFeedsOf: open-data fallback", () => {
  it("flags the feeds the build rolled forward", () => {
    const feeds = approximateFeedsOf([
      { feedId: "COL", version: "+rolled-361w" },
      { feedId: "SUB", version: "2024-06+rolled-12w" },
      { feedId: "TRE", version: "+rolled-347w" },
      { feedId: "TT", version: null },
    ]);
    expect([...feeds].sort()).toEqual(["COL", "SUB", "TRE"]);
    const [, train, subte, bus] = normalizePlan(trip, feeds).itineraries[0]!.legs;
    expect([train, subte, bus].map((l) => l!.approximateTimes)).toEqual([true, true, true]);
  });

  it("trusts current API Transporte feeds", () => {
    const feeds = approximateFeedsOf([
      { feedId: "COL", version: "20261201" },
      { feedId: "SUB", version: null },
      { feedId: "TRE", version: "+rolled-347w" },
    ]);
    expect([...feeds]).toEqual(["TRE"]);
  });

  it("falls back to the default when the router reports no feeds", () => {
    expect(approximateFeedsOf(null)).toBe(DEFAULT_APPROXIMATE_FEEDS);
  });
});
