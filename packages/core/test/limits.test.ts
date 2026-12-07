import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, PREFS_VERSION, parseProfileStore, type Prefs } from "../src/prefs/schema.ts";
import { normalizePlan } from "../src/plan/normalize.ts";
import { evaluatePlan } from "../src/plan/evaluate.ts";
import { routerKey } from "../src/plan/toOtp.ts";
import {
  describeReason,
  describeRelax,
  hardRuleReasons,
  countTransfers,
  describeRules,
  transferWalksM,
  vehicleTypes,
  walkingTransfers,
} from "../src/plan/rules.ts";
import { connection, itin, ride, walk, walkVia } from "./helpers.ts";

const clone = () => structuredClone(DEFAULT_PREFS) as Prefs;
const norm = (...items: Parameters<typeof connection>[0]) => normalizePlan(connection(items)).itineraries;

// Long walks to/from the stops, short transfer: only the ends are long.
const [longEnds, longTransfer, splitTransfer, busOnly, busSubwayTrain] = norm(
  itin([walk(900), ride("39", "BUS"), walk(150), ride("D", "SUBWAY"), walk(800)]),
  itin([walk(100), ride("39", "BUS", "2026-11-24T08:20:00-03:00"), walk(620), ride("D", "SUBWAY"), walk(100)]),
  // OTP can split one transfer walk into several legs; they add up.
  itin([walk(100), ride("39", "BUS"), walk(200), walk(250), ride("64", "BUS"), walk(50)]),
  itin([walk(100), ride("39", "BUS"), ride("64", "BUS"), ride("152", "BUS"), walk(50)]),
  itin([walk(100), ride("39", "BUS"), walk(100), ride("D", "SUBWAY"), ride("Mitre", "RAIL"), walk(50)]),
);

describe("transferWalksM", () => {
  it("measures only walks between two rides, summing split legs", () => {
    expect(transferWalksM(longEnds!)).toEqual([150]);
    expect(transferWalksM(longTransfer!)).toEqual([620]);
    expect(transferWalksM(splitTransfer!)).toEqual([450]);
    expect(transferWalksM(busOnly!)).toEqual([0, 0]);
  });
  it("is empty for a trip with one ride", () => {
    expect(transferWalksM(norm(itin([walk(2000), ride("152", "BUS"), walk(900)]))[0]!)).toEqual([]);
  });
});

describe("vehicleTypes", () => {
  it("counts distinct kinds of vehicle, not vehicles", () => {
    expect(vehicleTypes(busOnly!)).toEqual(["bus"]);
    expect(vehicleTypes(busSubwayTrain!)).toEqual(["bus", "subway", "train"]);
  });
});

describe("walk.maxPerTransferMeters", () => {
  it("hides a route whose longest transfer walk exceeds the limit, not one with long end walks", () => {
    const p = clone();
    p.walk.maxPerTransferMeters = 500;
    expect(hardRuleReasons(longEnds!, p)).toEqual([]);
    const [r] = hardRuleReasons(longTransfer!, p);
    expect(r).toEqual({
      kind: "maxTransferWalk",
      limit: 500,
      actual: 620,
      relax: { pref: "walk.maxPerTransferMeters", value: 650 },
    });
    expect(describeReason(r!)).toBe("620 m walking at one transfer: your maximum per transfer is 500 m");
    expect(r!.kind !== "otp" && describeRelax(r!.relax)).toBe("Allow up to 650 m walking per transfer");
  });

  it("relaxing to the suggested value makes the route pass", () => {
    const p = clone();
    p.walk.maxPerTransferMeters = 400;
    const [r] = hardRuleReasons(splitTransfer!, p);
    if (r?.kind !== "maxTransferWalk") throw new Error("expected maxTransferWalk");
    expect(r.relax.value).toBe(450);
    p.walk.maxPerTransferMeters = r.relax.value;
    expect(hardRuleReasons(splitTransfer!, p)).toEqual([]);
  });
});

describe("transfers.maxVehicleTypes", () => {
  it("allows many vehicles of one kind but not more kinds than the limit", () => {
    const p = clone();
    p.transfers.maxVehicleTypes = 1;
    expect(hardRuleReasons(busOnly!, p)).toEqual([]);
    const [r] = hardRuleReasons(busSubwayTrain!, p);
    expect(r).toEqual({
      kind: "maxVehicleTypes",
      limit: 1,
      actual: 3,
      types: ["bus", "subway", "train"],
      relax: { pref: "transfers.maxVehicleTypes", value: 3 },
    });
    expect(describeReason(r!)).toBe("Uses 3 kinds of vehicle (bus, subway, train): your maximum is 1");
  });
});

describe("evaluatePlan with the new limits", () => {
  it("moves violating routes to hidden with reasons and lists the limits as applied filters", () => {
    const p = clone();
    p.walk.maxPerTransferMeters = 500;
    p.transfers.maxVehicleTypes = 2;
    const ev = evaluatePlan([longEnds!, longTransfer!, busOnly!, busSubwayTrain!], p);
    const shownIds = ev.groups.flatMap((g) => [g.best, ...g.similar]).map((i) => i.id);
    expect(shownIds.sort()).toEqual([longEnds!.id, busOnly!.id].sort());
    expect(ev.hidden.map((h) => h.reasons.map((r) => r.kind)).sort()).toEqual([
      ["maxTransferWalk"],
      ["maxVehicleTypes"],
    ]);
    expect(ev.applied).toContainEqual(
      expect.objectContaining({ where: "filter", pref: "walk.maxPerTransferMeters", value: "500 m" }),
    );
    expect(ev.applied).toContainEqual(
      expect.objectContaining({ where: "filter", pref: "transfers.maxVehicleTypes", value: "2" }),
    );
  });

  it("are off by default", () => {
    const ev = evaluatePlan([longTransfer!, busSubwayTrain!], clone());
    expect(ev.hidden).toEqual([]);
  });

  it("are filters only: changing them does not trigger a new search", () => {
    const now = new Date("2026-11-24T08:00:00-03:00");
    const p = clone();
    p.walk.maxPerTransferMeters = 300;
    p.transfers.maxVehicleTypes = 1;
    expect(routerKey(p, now)).toBe(routerKey(clone(), now));
  });
});

describe("profiles saved before these limits existed", () => {
  it("still load, with both limits off", () => {
    const old = structuredClone(DEFAULT_PREFS) as Record<string, any>;
    delete old.walk.maxPerTransferMeters;
    delete old.transfers.maxVehicleTypes;
    delete old.transfers.countWalking;
    const res = parseProfileStore({
      version: PREFS_VERSION,
      activeId: "default",
      profiles: [{ id: "default", name: "Daily", prefs: old }],
    });
    expect(res.ok).toBe(true);
    expect(res.store.profiles[0]!.prefs.walk.maxPerTransferMeters).toBeNull();
    expect(res.store.profiles[0]!.prefs.transfers.maxVehicleTypes).toBeNull();
    expect(res.store.profiles[0]!.prefs.transfers.countWalking).toBe(false);
  });

  it("reject out-of-range values", () => {
    const p = clone() as Record<string, any>;
    p.transfers.maxVehicleTypes = 0;
    const res = parseProfileStore({ version: PREFS_VERSION, activeId: "d", profiles: [{ id: "d", name: "D", prefs: p }] });
    expect(res.ok).toBe(false);
  });
});

describe("transfers.countWalking", () => {
  // bus → walk 150 m → subway, and bus → bus → bus at the same stops.
  const [walked, sameStop] = [longEnds!, busOnly!];
  const viaStop = norm(
    itin([walk(100), ride("152", "BUS"), walkVia(300, "to"), walkVia(300, "from"), ride("39", "BUS"), walk(100)]),
  )[0]!;

  it("is off by default: a walk between stops is part of one transfer", () => {
    expect(DEFAULT_PREFS.transfers.countWalking).toBe(false);
    expect(countTransfers(walked, clone())).toBe(1);
    expect(countTransfers(sameStop, clone())).toBe(2);
  });

  it("when on, each walk between two rides is one more transfer; end walks and intermediate stops never count", () => {
    const p = clone();
    p.transfers.countWalking = true;
    expect(walkingTransfers(walked)).toBe(1);
    expect(countTransfers(walked, p)).toBe(2);
    expect(countTransfers(sameStop, p)).toBe(2);
    expect(countTransfers(splitTransfer!, p)).toBe(2);
    expect(walkingTransfers(viaStop)).toBe(0);
    expect(countTransfers(viaStop, p)).toBe(0);
  });

  it("applies to the transfer limit, with the walking share in the reason", () => {
    const p = clone();
    p.transfers.max = 1;
    expect(hardRuleReasons(walked, p)).toEqual([]);
    p.transfers.countWalking = true;
    const [r] = hardRuleReasons(walked, p);
    expect(r).toEqual({ kind: "maxTransfers", limit: 1, actual: 2, walking: 1, relax: { pref: "transfers.max", value: 2 } });
    expect(describeReason(r!)).toBe("2 transfers (1 walking between stops): your maximum is 1");
  });

  it("changes the shown count, the cost and the fewest-transfers order, without a new search", () => {
    const p = clone();
    p.ranking.optimizeFor = "fewestTransfers";
    const items = [sameStop, walked];
    const off = evaluatePlan(items, p).groups.map((g) => g.best);
    expect(off.map((r) => [r.transfers, r.walkingTransfers, r.score.walkingTransferPenalty])).toEqual([
      [1, 1, 0],
      [2, 0, 0],
    ]);
    const on = { ...clone(), ranking: p.ranking, transfers: { ...p.transfers, countWalking: true } };
    const ranked = evaluatePlan(items, on).groups.map((g) => g.best);
    expect(ranked.map((r) => r.transfers)).toEqual([2, 2]);
    const w = ranked.find((r) => r.id === walked.id)!;
    expect(w.score.walkingTransferPenalty).toBe(on.transfers.costSeconds);
    expect(w.score.adjusted).toBe(w.score.base + on.transfers.costSeconds);
    expect(describeRules(on).some((a) => a.pref === "transfers.countWalking")).toBe(true);
    expect(routerKey(on, new Date())).toBe(routerKey(clone(), new Date()));
  });
});
