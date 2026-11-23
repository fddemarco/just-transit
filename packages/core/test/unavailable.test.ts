import { describe, expect, it } from "vitest";
import {
  endOfLocalDay,
  markUnavailable,
  pruneUnavailable,
  removeUnavailable,
  splitUnavailable,
} from "../src/prefs/unavailable.ts";

const subwayC = { kind: "line" as const, line: { id: "AR:C", label: "C", mode: "subway" as const } };
const trains = { kind: "mode" as const, mode: "train" as const };

describe("endOfLocalDay (Buenos Aires)", () => {
  it("uses the local date, not the UTC date", () => {
    // 01:30 UTC on the 25th is still 22:30 on the 24th in Buenos Aires.
    expect(endOfLocalDay(new Date("2026-11-25T01:30:00Z"))).toBe("2026-11-25T00:00:00-03:00");
  });
  it("rolls over months and years", () => {
    expect(endOfLocalDay(new Date("2026-11-30T15:00:00-03:00"))).toBe("2026-12-01T00:00:00-03:00");
    expect(endOfLocalDay(new Date("2026-12-31T23:59:00-03:00"))).toBe("2027-01-01T00:00:00-03:00");
  });
});

describe("unavailable entries", () => {
  const morning = new Date("2026-11-24T08:00:00-03:00");

  it("'today' expires at local midnight, 'durable' never", () => {
    let list = markUnavailable([], subwayC, "today", morning);
    list = markUnavailable(list, trains, "durable", morning);
    expect(splitUnavailable(list, new Date("2026-11-24T23:59:00-03:00")).active).toHaveLength(2);
    const next = splitUnavailable(list, new Date("2026-11-25T00:00:01-03:00"));
    expect(next.active.map((e) => e.id)).toEqual(["mode:train"]);
    expect(next.recent.map((e) => e.id)).toEqual(["line:AR:C"]);
  });

  it("marking the same target again replaces it (e.g. extend today → durable)", () => {
    let list = markUnavailable([], subwayC, "today", morning);
    list = markUnavailable(list, subwayC, "durable", morning);
    expect(list).toHaveLength(1);
    expect(list[0]!.expiresAt).toBeNull();
  });

  it("keeps expired entries 7 days for re-activation, then prunes them", () => {
    const list = markUnavailable([], subwayC, "today", morning);
    expect(pruneUnavailable(list, new Date("2026-11-30T12:00:00-03:00"))).toHaveLength(1);
    expect(pruneUnavailable(list, new Date("2026-12-03T12:00:00-03:00"))).toHaveLength(0);
  });

  it("removes by id", () => {
    const list = markUnavailable([], subwayC, "today", morning);
    expect(removeUnavailable(list, "line:AR:C")).toEqual([]);
  });
});
