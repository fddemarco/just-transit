import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, type Prefs } from "../src/prefs/schema.ts";
import { normalizePlan } from "../src/plan/normalize.ts";
import { evaluatePlan } from "../src/plan/evaluate.ts";
import { describeReason } from "../src/plan/rules.ts";
import { connection, itin, ride, walk } from "./helpers.ts";

const clone = () => structuredClone(DEFAULT_PREFS) as Prefs;

const direct152 = itin([walk(300), ride("152", "BUS"), walk(200)], { generalizedCost: 3000 });
const later152 = itin([walk(300), ride("152", "BUS", "2026-11-24T08:13:00-03:00"), walk(200)], {
  generalizedCost: 3100,
  start: "2026-11-24T08:08:00-03:00",
  tags: ["first-group-by-all-same-stations"],
});
const busSubte = itin([walk(100), ride("39", "BUS"), walk(150), ride("D", "SUBWAY"), walk(100)], {
  generalizedCost: 3300,
});
const longWalk = itin([walk(1400), ride("D", "SUBWAY"), walk(100)], { generalizedCost: 3200 });
const worse = itin([walk(100), ride("12", "BUS"), ride("64", "BUS"), ride("A", "SUBWAY"), walk(50)], {
  generalizedCost: 6000,
  tags: ["transit-cost-filter"],
});
const outside = itin([walk(100), ride("152", "BUS", "2026-11-24T09:30:00-03:00")], {
  tags: ["outside-search-window"],
});

const plan = normalizePlan(connection([direct152, later152, busSubte, longWalk, worse, outside]));

describe("evaluatePlan", () => {
  it("groups similar departures, hides OTP-worse ones with a reason, drops out-of-window ones", () => {
    const ev = evaluatePlan(plan.itineraries, clone());
    expect(ev.groups.map((g) => g.label.join(" → "))).toEqual(["152", "D", "39 → D"]);
    expect(ev.groups[0]!.similar).toHaveLength(1);
    expect(ev.hidden).toHaveLength(1);
    expect(describeReason(ev.hidden[0]!.reasons[0]!)).toMatch(/más lento/);
    expect(ev.outsideWindow).toBe(1);
  });

  it("hard limits hide routes with a reason and a one-click relax value", () => {
    const p = clone();
    p.transfers.max = 0;
    p.walk.maxTotalMeters = 1000;
    const ev = evaluatePlan(plan.itineraries, p);
    expect(ev.groups.map((g) => g.label.join(" → "))).toEqual(["152"]);
    const reasons = ev.hidden.flatMap((h) => h.reasons);
    expect(reasons).toContainEqual(
      expect.objectContaining({ kind: "maxTransfers", relax: { pref: "transfers.max", value: 1 } }),
    );
    expect(reasons).toContainEqual(
      expect.objectContaining({ kind: "maxWalk", actual: 1500, relax: { pref: "walk.maxTotalMeters", value: 1500 } }),
    );
    expect(ev.applied.map((a) => a.pref)).toEqual(
      expect.arrayContaining(["transfers.max", "walk.maxTotalMeters"]),
    );
  });

  it("avoided and preferred lines re-rank and the breakdown says by how much", () => {
    const p = clone();
    p.lines.avoided = [{ id: "AR:152", label: "152", mode: "colectivo" }];
    p.lines.preferred = [{ id: "AR:39", label: "39", mode: "colectivo" }];
    const ev = evaluatePlan(plan.itineraries, p);
    expect(ev.groups[0]!.label).toEqual(["39", "D"]);
    expect(ev.groups[0]!.best.score).toMatchObject({ base: 3300, preferredBonus: 300, adjusted: 3000 });
  });

  it("optimizeFor=leastWalking orders by walking distance", () => {
    const p = clone();
    p.ranking.optimizeFor = "leastWalking";
    const ev = evaluatePlan(plan.itineraries, p);
    expect(ev.groups.at(-1)!.label).toEqual(["D"]);
  });

  it("dedupes itineraries repeated across pages", () => {
    const twice = [...plan.itineraries, ...normalizePlan(connection([direct152])).itineraries];
    expect(evaluatePlan(twice, clone()).groups[0]!.similar).toHaveLength(1);
  });
});
