import type { LatLon } from "./geometry.ts";

/**
 * "Assisted" painting: turn a shaky hand-drawn stroke into what the person most likely meant, a few
 * straight runs joined by clean corners. Like shape correction in drawing apps, it assumes you are
 * going in a straight line most of the time:
 *
 * 1. Ramer–Douglas–Peucker keeps only the points the stroke really bends at (wobble under
 *    `toleranceM` disappears).
 * 2. Corners that barely turn (< `mergeDeg`) are dropped, so a long street stays one segment.
 * 3. Zigzags (a corner between two short segments that sits close to the line joining its
 *    neighbours) are tremor, not turns, and are removed.
 * 4. Short hooks at either end (the flick when you lift a finger) are trimmed.
 * 5. Corners close to a right angle (± `rightAngleDeg`) are made exactly 90°, as on a street grid.
 *
 * Both ends stay where they were drawn (unless a hook is trimmed), since they are the trip's start and
 * end. Pure and cheap: it runs on every pointer move to preview the corrected path.
 */
export interface AssistOptions {
  /** Wobble smaller than this is noise, in meters. Pass ~12 screen pixels' worth from the map. */
  toleranceM?: number;
  /** Corners turning less than this (degrees) are straightened out. */
  mergeDeg?: number;
  /** Corners within this many degrees of 90° are squared. 0 disables it. */
  rightAngleDeg?: number;
}

type XY = [number, number];

function projector(ref: LatLon) {
  const kx = Math.cos((ref[0] * Math.PI) / 180) * 111_320;
  const ky = 110_540;
  return {
    to: ([lat, lon]: LatLon): XY => [(lon - ref[1]) * kx, (lat - ref[0]) * ky],
    from: ([x, y]: XY): LatLon => [ref[0] + y / ky, ref[1] + x / kx],
  };
}

const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function pointToSegment(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return dist(p, [a[0] + t * dx, a[1] + t * dy]);
}

/** Indices of the points Ramer–Douglas–Peucker keeps (iterative, so long strokes can't overflow). */
function rdp(pts: XY[], tol: number): number[] {
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let worst = -1;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const d = pointToSegment(pts[k]!, pts[i]!, pts[j]!);
      if (d > worst) [worst, at] = [d, k];
    }
    if (worst > tol) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return [...keep.keys()].filter((k) => keep[k]);
}

/** How much the path turns at `b`, in degrees (0 = straight on, 180 = U-turn). */
function turnDeg(a: XY, b: XY, c: XY): number {
  const h1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const h2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
  let d = Math.abs(h2 - h1) % (2 * Math.PI);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return (d * 180) / Math.PI;
}

/** Drop corners that barely turn, gentlest first, re-checking neighbours after each removal. */
function mergeStraight(pts: XY[], mergeDeg: number): XY[] {
  const out = pts.slice();
  for (;;) {
    let best = -1;
    let bestTurn = mergeDeg;
    for (let k = 1; k < out.length - 1; k++) {
      const t = turnDeg(out[k - 1]!, out[k]!, out[k + 1]!);
      if (t < bestTurn) [best, bestTurn] = [k, t];
    }
    if (best < 0) return out;
    out.splice(best, 1);
  }
}

/**
 * Remove zigzag corners: a corner whose shorter side is under `shortM` and that sits within `devM` of
 * the line joining its neighbours. Smallest deviation first, re-checking neighbours after each removal.
 */
function dropZigzags(pts: XY[], shortM: number, devM: number): XY[] {
  const out = pts.slice();
  for (;;) {
    let best = -1;
    let bestDev = devM;
    for (let k = 1; k < out.length - 1; k++) {
      const [a, v, b] = [out[k - 1]!, out[k]!, out[k + 1]!];
      if (Math.min(dist(a, v), dist(v, b)) >= shortM) continue;
      const d = pointToSegment(v, a, b);
      if (d < bestDev) [best, bestDev] = [k, d];
    }
    if (best < 0) return out;
    out.splice(best, 1);
  }
}

/** Trim a short, sharp end segment: the flick when you start or lift the finger. */
function trimHooks(pts: XY[], tol: number): XY[] {
  const out = pts.slice();
  const hookM = tol * 2.5;
  if (out.length >= 3 && dist(out[0]!, out[1]!) < hookM && turnDeg(out[0]!, out[1]!, out[2]!) > 60) out.shift();
  const n = out.length;
  if (n >= 3 && dist(out[n - 1]!, out[n - 2]!) < hookM && turnDeg(out[n - 3]!, out[n - 2]!, out[n - 1]!) > 60) out.pop();
  return out;
}

/**
 * Square corners that are nearly right angles. The corner moves to the closest point that makes an
 * exact 90° with its neighbours (on the circle whose diameter joins them), so the neighbours (and
 * both ends of the stroke) stay put.
 */
function squareCorners(pts: XY[], rightAngleDeg: number): XY[] {
  const out = pts.slice();
  for (let k = 1; k < out.length - 1; k++) {
    const [a, v, b] = [out[k - 1]!, out[k]!, out[k + 1]!];
    if (Math.abs(turnDeg(a, v, b) - 90) > rightAngleDeg) continue;
    const c: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const r = dist(a, b) / 2;
    const d = dist(v, c);
    if (d === 0 || r === 0) continue;
    out[k] = [c[0] + ((v[0] - c[0]) * r) / d, c[1] + ((v[1] - c[1]) * r) / d];
  }
  return out;
}

export function assistStroke(points: LatLon[], opts: AssistOptions = {}): LatLon[] {
  if (points.length < 3) return points.slice();
  const p = projector(points[0]!);
  const xy = points.map(p.to);
  let len = 0;
  for (let i = 1; i < xy.length; i++) len += dist(xy[i - 1]!, xy[i]!);
  // Without a zoom-based tolerance, call wobble anything under 3% of the stroke (30–300 m).
  const tol = opts.toleranceM ?? Math.max(30, Math.min(300, len * 0.03));
  const mergeDeg = opts.mergeDeg ?? 20;
  const rightAngleDeg = opts.rightAngleDeg ?? 15;

  let pts = rdp(xy, tol).map((i) => xy[i]!);
  pts = mergeStraight(pts, mergeDeg);
  pts = dropZigzags(pts, tol * 4, tol * 2);
  pts = mergeStraight(pts, mergeDeg);
  pts = trimHooks(pts, tol);
  pts = mergeStraight(pts, mergeDeg);
  if (rightAngleDeg > 0) pts = squareCorners(pts, rightAngleDeg);

  // Keep the drawn endpoints exactly (no projection round-off) unless a hook was trimmed off them.
  const out = pts.map(p.from);
  if (pts[0] === xy[0]) out[0] = points[0]!;
  if (pts.at(-1) === xy.at(-1)) out[out.length - 1] = points.at(-1)!;
  return out;
}

/** Meters per screen pixel for a web-mercator map (512 px tiles) at this zoom and latitude. */
export function metersPerPixel(zoom: number, lat: number): number {
  return (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}
