import { describe, expect, it } from "vitest";
import { assistStroke, metersPerPixel } from "../src/paint/assist.ts";
import { lengthM, maxDeviationM, type LatLon } from "../src/paint/geometry.ts";

const A: LatLon = [-34.6037, -58.3816]; // Obelisco
const kx = Math.cos((A[0] * Math.PI) / 180) * 111_320;
const ky = 110_540;
/** A point `x` m east and `y` m north of A. */
const at = (x: number, y: number): LatLon => [A[0] + y / ky, A[1] + x / kx];

/** Deterministic hand wobble of up to ±`amp` m across the line. */
const wobble = (k: number, amp: number) => amp * Math.sin(k * 1.7) * Math.cos(k * 0.37);

function angleAt(a: LatLon, v: LatLon, b: LatLon): number {
  const p = (q: LatLon): [number, number] => [(q[1] - A[1]) * kx, (q[0] - A[0]) * ky];
  const [pa, pv, pb] = [p(a), p(v), p(b)];
  const u = [pa[0] - pv[0], pa[1] - pv[1]];
  const w = [pb[0] - pv[0], pb[1] - pv[1]];
  return (Math.acos((u[0]! * w[0]! + u[1]! * w[1]!) / (Math.hypot(u[0]!, u[1]!) * Math.hypot(w[0]!, w[1]!))) * 180) / Math.PI;
}

describe("assisted painting", () => {
  it("turns a shaky straight stroke into one straight segment with the same ends", () => {
    const raw = Array.from({ length: 200 }, (_, k) => at(k * 15, wobble(k, 40)));
    const s = assistStroke(raw, { toleranceM: 60 });
    expect(s).toHaveLength(2);
    expect(s[0]).toEqual(raw[0]);
    expect(s[1]).toEqual(raw.at(-1));
  });

  it("an L-shaped stroke becomes two segments with an exact right angle", () => {
    const east = Array.from({ length: 100 }, (_, k) => at(k * 20, wobble(k, 30)));
    // Turns a bit more than 90° (about 97°), as a hand would.
    const north = Array.from({ length: 100 }, (_, k) => at(2000 - k * 2.5 + wobble(k, 30), (k + 1) * 20));
    const s = assistStroke([...east, ...north], { toleranceM: 60 });
    expect(s).toHaveLength(3);
    expect(angleAt(s[0]!, s[1]!, s[2]!)).toBeCloseTo(90, 3);
    expect(maxDeviationM(s, [...east, ...north])).toBeLessThan(150);
  });

  it("keeps real bends that are not right angles", () => {
    const a = Array.from({ length: 60 }, (_, k) => at(k * 20, 0));
    const b = Array.from({ length: 60 }, (_, k) => at(1200 + (k + 1) * 14, (k + 1) * 14)); // 45° turn
    const s = assistStroke([...a, ...b], { toleranceM: 40 });
    expect(s).toHaveLength(3);
    expect(Math.abs(angleAt(s[0]!, s[1]!, s[2]!) - 135)).toBeLessThan(2);
  });

  it("trims the flick at the end of a stroke", () => {
    const line = Array.from({ length: 100 }, (_, k) => at(k * 20, 0));
    const flick = [at(1990, 30), at(1985, 60), at(1980, 90)];
    const s = assistStroke([...line, ...flick], { toleranceM: 50 });
    expect(s).toHaveLength(2);
    expect(s[0]).toEqual(line[0]);
    expect(lengthM(s)).toBeGreaterThan(1900);
  });

  it("leaves tiny strokes alone and works without a tolerance", () => {
    expect(assistStroke([A, at(100, 0)])).toEqual([A, at(100, 0)]);
    const raw = Array.from({ length: 50 }, (_, k) => at(k * 40, wobble(k, 25)));
    expect(assistStroke(raw)).toHaveLength(2);
  });

  it("knows how many meters a pixel covers", () => {
    // MapLibre zoom 13 (512 px world at zoom 0) at Buenos Aires: about 7.9 m per CSS pixel.
    expect(metersPerPixel(13, -34.6)).toBeCloseTo(7.86, 1);
  });
});

describe("assisted painting: tremor", () => {
  it("removes zigzags larger than the tolerance when they are short", () => {
    // ±40 m every 60 m (beyond a 50 m tolerance): a strong tremor along a straight 2 km line.
    const raw = Array.from({ length: 34 }, (_, k) => at(k * 60, k % 2 ? 40 : -40));
    raw.push(at(2040, 0));
    raw.unshift(at(-60, 0));
    expect(assistStroke(raw, { toleranceM: 50 })).toHaveLength(2);
  });
});
