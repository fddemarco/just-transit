import type { LineOption, OtpRoute } from "../plan/routes.ts";
import { toLineOptions } from "../plan/routes.ts";

/* ---------- Raw OTP response (only the fields LINE_QUERY selects) ---------- */

export interface OtpLineStop {
  gtfsId: string;
  name: string;
  code: string | null;
  lat: number;
  lon: number;
}

export interface OtpPattern {
  code: string;
  name: string | null;
  headsign: string | null;
  directionId: number | null;
  patternGeometry: { points: string } | null;
  stops: OtpLineStop[] | null;
}

export interface OtpLineRoute extends OtpRoute {
  patterns: Array<OtpPattern | null> | null;
}

/* ---------- Normalized ---------- */

export interface LineStop {
  id: string;
  name: string;
  code: string | null;
  lat: number;
  lon: number;
}

/** One way the line runs: a direction, and within it a branch or a shorter service. */
export interface LinePattern {
  id: string;
  /** Where it goes: the headsign, else the last stop's name. */
  towards: string;
  /** 0 / 1 (GTFS direction_id), or null when the feed doesn't say. */
  direction: number | null;
  stops: LineStop[];
  /** Encoded polyline (Google format, precision 5); null when OTP has no shape. */
  geometry: string | null;
  /**
   * False for a shorter service whose stops all lie, in order, on another pattern of the same direction (a short
   * turn). Those are hidden by default so the map shows each street once.
   */
  main: boolean;
}

export interface LineDetail {
  line: LineOption;
  patterns: LinePattern[];
}

/** True when every stop of `a` appears in `b`, in the same order (a contiguous or gapped subsequence). */
function isSubsequence(a: readonly LineStop[], b: readonly LineStop[]): boolean {
  let j = 0;
  for (const s of b) if (j < a.length && a[j]!.id === s.id) j++;
  return j === a.length;
}

export function toLineDetail(r: OtpLineRoute): LineDetail | null {
  const line = toLineOptions([r])[0];
  if (!line) return null;
  const raw = (r.patterns ?? []).flatMap((p) => {
    const stops = (p?.stops ?? []).map((s) => ({ id: s.gtfsId, name: s.name, code: s.code, lat: s.lat, lon: s.lon }));
    if (!p || stops.length < 2) return [];
    return [
      {
        id: p.code,
        towards: p.headsign?.trim() || stops.at(-1)!.name,
        direction: p.directionId ?? null,
        stops,
        geometry: p.patternGeometry?.points ?? null,
        main: true,
      },
    ];
  });
  // Longest first, so a short turn is compared against the full services it is part of.
  raw.sort((a, b) => (a.direction ?? -1) - (b.direction ?? -1) || b.stops.length - a.stops.length);
  const patterns: LinePattern[] = [];
  for (const p of raw) {
    const twin = patterns.find(
      (q) => q.direction === p.direction && q.main && isSubsequence(p.stops, q.stops),
    );
    // An identical stop list (another timetable variant) adds nothing: drop it.
    if (twin && twin.stops.length === p.stops.length) continue;
    patterns.push({ ...p, main: !twin });
  }
  return { line, patterns };
}

/** Distance in metres on the sphere: good enough for "which stop is closest" and walking estimates. */
export function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * The stop of a pattern closest to a point, optionally only among the stops after index `after` (to get off
 * you must ride forward). Returns its index and the straight-line distance.
 */
export function nearestStop(
  p: LinePattern,
  to: { lat: number; lon: number },
  after = -1,
): { index: number; distanceM: number } | null {
  let best: { index: number; distanceM: number } | null = null;
  p.stops.forEach((s, i) => {
    if (i <= after) return;
    const d = distanceM(s, to);
    if (!best || d < best.distanceM) best = { index: i, distanceM: d };
  });
  return best;
}

/** The part of the pattern between two of its stops (inclusive), as [lat, lon] points. */
export function sliceBetweenStops(
  path: ReadonlyArray<readonly [number, number]>,
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
): Array<[number, number]> {
  if (path.length < 2) return [[from.lat, from.lon], [to.lat, to.lon]];
  const closest = (q: { lat: number; lon: number }, start: number) => {
    let bi = start;
    let bd = Infinity;
    for (let i = start; i < path.length; i++) {
      const d = distanceM({ lat: path[i]![0], lon: path[i]![1] }, q);
      if (d < bd) [bi, bd] = [i, d];
    }
    return bi;
  };
  const i = closest(from, 0);
  const j = closest(to, i);
  return [[from.lat, from.lon], ...path.slice(i + 1, j).map(([a, b]) => [a, b] as [number, number]), [to.lat, to.lon]];
}
