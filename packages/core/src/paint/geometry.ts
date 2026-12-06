import type { Itinerary } from "../plan/types.ts";

/** [lat, lon], the order polylines use. */
export type LatLon = [number, number];

/** Decode a Google encoded polyline (precision 5) to [lat, lon] pairs. */
export function decodePolyline(s: string): LatLon[] {
  const out: LatLon[] = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let shift = 0;
    let result = 0;
    let b: number;
    do {
      b = s.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < s.length) {
    lat += next();
    lon += next();
    out.push([lat / 1e5, lon / 1e5]);
  }
  return out;
}

/** Encode [lat, lon] pairs as a Google polyline (precision 5). */
export function encodePolyline(points: LatLon[]): string {
  let out = "";
  let pLat = 0;
  let pLon = 0;
  const put = (v: number) => {
    let x = v < 0 ? ~(v << 1) : v << 1;
    while (x >= 0x20) {
      out += String.fromCharCode((0x20 | (x & 0x1f)) + 63);
      x >>= 5;
    }
    out += String.fromCharCode(x + 63);
  };
  for (const [lat, lon] of points) {
    const a = Math.round(lat * 1e5);
    const b = Math.round(lon * 1e5);
    put(a - pLat);
    put(b - pLon);
    pLat = a;
    pLon = b;
  }
  return out;
}

type XY = [number, number];

/** Local equirectangular projection in meters: accurate to well under 1% across a metro area. */
function projector(ref: LatLon) {
  const kx = Math.cos((ref[0] * Math.PI) / 180) * 111_320;
  const ky = 110_540;
  return ([lat, lon]: LatLon): XY => [(lon - ref[1]) * kx, (lat - ref[0]) * ky];
}

const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function lengthM(points: LatLon[]): number {
  if (points.length < 2) return 0;
  const p = projector(points[0]!);
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += dist(p(points[i - 1]!), p(points[i]!));
  return sum;
}

/** Points every `step` meters along the line (always includes both ends). */
function densify(line: XY[], step: number): XY[] {
  if (line.length < 2) return line.slice();
  const out: XY[] = [line[0]!];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const d = dist(a, b);
    const n = Math.floor(d / step);
    for (let k = 1; k <= n; k++) {
      const f = (k * step) / d;
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
    if (d % step > 1e-6) out.push(b);
  }
  return out;
}

function pointToSegment(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return dist(p, [a[0] + t * dx, a[1] + t * dy]);
}

function pointToLine(p: XY, line: XY[]): number {
  if (line.length === 1) return dist(p, line[0]!);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) best = Math.min(best, pointToSegment(p, line[i - 1]!, line[i]!));
  return best;
}

/** Fraction of `a`'s length that lies within `tol` meters of `b`. */
function coverage(a: XY[], b: XY[], tol: number, step: number): number {
  const pts = densify(a, step);
  if (!pts.length || !b.length) return 0;
  return pts.filter((p) => pointToLine(p, b) <= tol).length / pts.length;
}

/** The whole path of an itinerary (every leg, walks included), in order. */
export function itineraryPath(it: Itinerary): LatLon[] {
  const out: LatLon[] = [];
  for (const l of it.legs) {
    const pts = l.geometry ? decodePolyline(l.geometry) : [];
    if (pts.length) out.push(...pts);
    else out.push([l.from.lat, l.from.lon], [l.to.lat, l.to.lon]);
  }
  return out;
}

export interface Similarity {
  /** Share of the drawing that the route follows (0–1). */
  drawingFollowed: number;
  /** Share of the route that stays on the drawing (0–1): low means it detours. */
  routeOnDrawing: number;
  /** Harmonic mean of the two: 1 = the route is the drawing. */
  score: number;
  /** Distance used as "on the drawing", in meters. */
  toleranceM: number;
}

/**
 * How closely a route follows a hand-drawn path. A finger or mouse stroke is imprecise, so "on the
 * drawing" means within a tolerance that grows with the drawing's length (150–400 m).
 */
export function similarity(route: LatLon[], drawing: LatLon[]): Similarity {
  const ref = drawing[0] ?? route[0] ?? [0, 0];
  const p = projector(ref);
  const d = drawing.map(p);
  const r = route.map(p);
  const len = lengthM(drawing);
  const toleranceM = Math.round(Math.max(150, Math.min(400, len * 0.04)));
  const step = Math.max(20, Math.min(100, len / 100));
  const drawingFollowed = coverage(d, r, toleranceM, step);
  const routeOnDrawing = coverage(r, d, toleranceM, step);
  const score =
    drawingFollowed + routeOnDrawing === 0
      ? 0
      : (2 * drawingFollowed * routeOnDrawing) / (drawingFollowed + routeOnDrawing);
  return { drawingFollowed, routeOnDrawing, score, toleranceM };
}

/**
 * Drop points closer than `minM` to the previous kept one: a pointer stroke produces hundreds of
 * points a few pixels apart. Keeps both ends.
 */
export function simplifyStroke(points: LatLon[], minM = 25): LatLon[] {
  if (points.length < 3) return points.slice();
  const p = projector(points[0]!);
  const out: LatLon[] = [points[0]!];
  let last = p(points[0]!);
  for (let i = 1; i < points.length - 1; i++) {
    const q = p(points[i]!);
    if (dist(q, last) >= minM) {
      out.push(points[i]!);
      last = q;
    }
  }
  out.push(points.at(-1)!);
  return out;
}

/** Farthest any point of `a` gets from line `b`, in meters (sampled every ~50 m). */
export function maxDeviationM(a: LatLon[], b: LatLon[]): number {
  const ref = b[0] ?? a[0] ?? [0, 0];
  const p = projector(ref);
  const bb = b.map(p);
  if (!bb.length) return Infinity;
  let worst = 0;
  for (const q of densify(a.map(p), 50)) worst = Math.max(worst, pointToLine(q, bb));
  return worst;
}

/** Share of `a`'s length within `tol` meters of `b` (0–1). */
export function overlapShare(a: LatLon[], b: LatLon[], tol = 150): number {
  const ref = b[0] ?? a[0] ?? [0, 0];
  const p = projector(ref);
  return coverage(a.map(p), b.map(p), tol, Math.max(20, Math.min(100, lengthM(a) / 100)));
}
