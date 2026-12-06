import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, type Prefs } from "../src/prefs/schema.ts";
import { markUnavailable } from "../src/prefs/unavailable.ts";
import { routerKey, toOtp, toOtpVia } from "../src/plan/toOtp.ts";
import { MAX_VIA_STOPS } from "../src/plan/types.ts";

const now = new Date("2026-11-24T12:00:00-03:00");
const q = {
  from: { lat: -34.6, lon: -58.38 },
  to: { lat: -34.54, lon: -58.44 },
  dateTime: { type: "arrive" as const, at: "2026-11-24T09:00:00-03:00" },
};
const clone = () => structuredClone(DEFAULT_PREFS) as Prefs;
const transitModes = (v: Record<string, any>) =>
  v.modes.transit?.transit.map((m: { mode: string }) => m.mode) ?? [];

describe("toOtp", () => {
  it("maps arrive-by and walk speed", () => {
    const { variables: v } = toOtp(clone(), q, now);
    expect(v.dateTime).toEqual({ latestArrival: q.dateTime.at });
    expect((v.preferences as any).street.walk.speed).toBeCloseTo(4.8 / 3.6);
  });

  it("removes modes marked unavailable today, and restores them after midnight", () => {
    const p = clone();
    p.unavailable = markUnavailable([], { kind: "mode", mode: "train" }, "today", now);
    expect(transitModes(toOtp(p, q, now).variables)).not.toContain("RAIL");
    const tomorrow = new Date("2026-11-25T07:00:00-03:00");
    expect(transitModes(toOtp(p, q, tomorrow).variables)).toContain("RAIL");
  });

  it("excludes banned and unavailable lines and reports both", () => {
    const p = clone();
    p.lines.banned = [{ id: "AR:60", label: "60", mode: "bus" }];
    p.unavailable = markUnavailable(
      [],
      { kind: "line", line: { id: "AR:C", label: "C", mode: "subway" } },
      "durable",
      now,
    );
    const { variables, applied } = toOtp(p, q, now);
    expect((variables.preferences as any).transit.filters).toEqual([
      { exclude: [{ routes: ["AR:60", "AR:C"] }] },
    ]);
    expect(applied.map((a) => a.pref)).toEqual(expect.arrayContaining(["lines.banned", "unavailable"]));
  });

  it("falls back to direct-only when no transit mode is usable", () => {
    const p = clone();
    p.modes = { bus: false, subway: false, train: false, tram: false };
    expect(toOtp(p, q, now).variables.modes).toMatchObject({ directOnly: true });
  });

  it("uses park-and-ride for an own bike and rental for Ecobici", () => {
    const own = clone();
    own.bike.kind = "own";
    expect((toOtp(own, q, now).variables.modes as any).transit.access).toEqual(["WALK", "BICYCLE_PARKING"]);
    const eco = clone();
    eco.bike.kind = "ecobici";
    expect((toOtp(eco, q, now).variables.modes as any).transit.egress).toEqual(["WALK", "BICYCLE_RENTAL"]);
  });

  it("routerKey ignores filter/ranking-only settings", () => {
    const a = clone();
    const b = clone();
    b.transfers.max = 1;
    b.ranking.optimizeFor = "leastWalking";
    expect(routerKey(a, now)).toBe(routerKey(b, now));
    b.walk.reluctance = 4;
    expect(routerKey(a, now)).not.toBe(routerKey(b, now));
  });

  it("sends no via when the trip has no intermediate stops", () => {
    expect(toOtp(clone(), q, now).variables).not.toHaveProperty("via");
    expect(toOtp(clone(), { ...q, via: [] }, now).variables).not.toHaveProperty("via");
  });

  it("maps intermediate stops to ordered coordinate visits with an optional stay", () => {
    const via = [
      { lat: -34.59, lon: -58.4, label: "Pharmacy", stayMinutes: 10 },
      { lat: -34.57, lon: -58.42 },
    ];
    expect(toOtp(clone(), { ...q, via }, now).variables.via).toEqual([
      {
        visit: {
          label: "Pharmacy",
          coordinate: { latitude: -34.59, longitude: -58.4 },
          minimumWaitTime: "PT10M",
        },
      },
      { visit: { coordinate: { latitude: -34.57, longitude: -58.42 } } },
    ]);
  });

  it("rejects more than MAX_VIA_STOPS stops", () => {
    const stop = { lat: -34.59, lon: -58.4 };
    expect(() => toOtpVia(Array(MAX_VIA_STOPS).fill(stop))).not.toThrow();
    expect(() => toOtpVia(Array(MAX_VIA_STOPS + 1).fill(stop))).toThrow(RangeError);
  });
});
