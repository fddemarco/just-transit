import type { Itinerary } from "../plan/types.ts";
import { decodePolyline, type LatLon } from "./geometry.ts";

/**
 * Street safety while walking and waiting, from the City's open data:
 *  - crimes against people on the street (robbery with violence, theft without violence, homicide),
 *    from the Ministry of Security "Delitos" dataset (Mapa del Delito), split day / night;
 *  - road traffic injuries and deaths, which mostly matter while walking (crossing streets).
 *
 * infra/safety/build_grid.py bins incidents into a grid of ~150 m cells and stores, per cell, how
 * many times the city's typical (median) cell rate it has: 1 = typical, 3 = three times as many
 * incidents. Only the City of Buenos Aires publishes point data; outside it the risk is unknown.
 */

export interface SafetyGrid {
  meta: {
    /** Human-readable source and years, shown in the UI. */
    source: string;
    years: string;
    license: string;
    /** Cell size in degrees. */
    dLat: number;
    dLon: number;
    lat0: number;
    lon0: number;
    /** True for synthetic demo data. */
    demo?: boolean;
    /** Coarse per-barrio source blended in, if any (described for the UI). */
    coarse?: string;
  };
  /**
   * "row,col" → [crime by day (07–19 h), crime by night, road injuries], each relative to the
   * median non-empty cell (1 = typical). Missing cells inside the covered area have no incidents.
   */
  cells: Record<string, [number, number, number]>;
  /** Grid cells covered by the source (the City); [minRow, maxRow, minCol, maxCol]. */
  bounds: [number, number, number, number];
  /** Cells at or above this crime level count as hotspots (the city's top 10%). */
  hotspot: number;
}

/** How much a road-injury hotspot weighs against a crime hotspot while walking. */
export const CRASH_WEIGHT = 0.5;

export interface CellRisk {
  /** Combined relative risk (1 = typical cell); null outside the covered area. */
  rel: number | null;
  crime: number;
  crash: number;
  hotspot: boolean;
}

const TZ_OFFSET_H = -3;

/** Daytime is 07:00–19:00 Buenos Aires time. */
export function isNight(iso: string): boolean {
  const h = (new Date(iso).getUTCHours() + 24 + TZ_OFFSET_H) % 24;
  return h < 7 || h >= 19;
}

export function cellRisk(grid: SafetyGrid, [lat, lon]: LatLon, night: boolean, walking: boolean): CellRisk {
  const r = Math.floor((lat - grid.meta.lat0) / grid.meta.dLat);
  const c = Math.floor((lon - grid.meta.lon0) / grid.meta.dLon);
  const [r0, r1, c0, c1] = grid.bounds;
  if (r < r0 || r > r1 || c < c0 || c > c1) return { rel: null, crime: 0, crash: 0, hotspot: false };
  const v = grid.cells[`${r},${c}`];
  const crime = v ? (night ? v[1] : v[0]) : 0;
  const crash = v ? v[2] : 0;
  // A floor: no reported incidents doesn't mean no risk.
  const rel = Math.max(0.2, crime + (walking ? CRASH_WEIGHT * crash : 0));
  return { rel, crime, crash, hotspot: crime >= grid.hotspot };
}

export interface SafetyExposure {
  /** Seconds on the street (walking + waiting at stops) weighted by relative risk. */
  exposureS: number;
  /** Seconds on the street, unweighted. */
  streetS: number;
  /** exposureS / streetS: 1 = as risky as the city's typical street. */
  avgRel: number;
  walkExposureS: number;
  waitExposureS: number;
  /** Walking/waiting spots in the city's top 10% for street crime. */
  hotspots: Array<{ lat: number; lon: number; what: "walk" | "wait" }>;
  /** Share of street time inside the area the data covers (the City). */
  coverage: number;
  night: boolean;
}

/** Points every ~step meters along a polyline, with the share of the line's length each stands for. */
function samples(points: LatLon[], step = 30): LatLon[] {
  if (points.length < 2) return points.slice();
  const out: LatLon[] = [];
  const kx = Math.cos((points[0]![0] * Math.PI) / 180) * 111_320;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const d = Math.hypot((b[1] - a[1]) * kx, (b[0] - a[0]) * 110_540);
    const n = Math.max(1, Math.round(d / step));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * (k + 0.5)) / n, a[1] + ((b[1] - a[1]) * (k + 0.5)) / n]);
  }
  return out;
}

export function safetyExposure(it: Itinerary, grid: SafetyGrid): SafetyExposure {
  let walkExposureS = 0;
  let waitExposureS = 0;
  let streetS = 0;
  let coveredS = 0;
  const hotspots: SafetyExposure["hotspots"] = [];
  const night = isNight(it.start);
  const add = (p: LatLon, seconds: number, walking: boolean) => {
    const risk = cellRisk(grid, p, night, walking);
    streetS += seconds;
    if (risk.rel === null) {
      // Outside the data: count it as typical so it neither helps nor hurts.
      (walking ? (walkExposureS += seconds) : (waitExposureS += seconds));
      return;
    }
    coveredS += seconds;
    if (walking) walkExposureS += seconds * risk.rel;
    else waitExposureS += seconds * risk.rel;
    if (risk.hotspot) {
      const near = hotspots.some((h) => Math.abs(h.lat - p[0]) < grid.meta.dLat && Math.abs(h.lon - p[1]) < grid.meta.dLon);
      if (!near) hotspots.push({ lat: p[0], lon: p[1], what: walking ? "walk" : "wait" });
    }
  };
  it.legs.forEach((l, i) => {
    if (l.mode === "WALK") {
      const pts = samples(l.geometry ? decodePolyline(l.geometry) : [[l.from.lat, l.from.lon], [l.to.lat, l.to.lon]]);
      for (const p of pts) add(p, l.durationS / pts.length, true);
    } else if (l.transit) {
      // Waiting at the stop before boarding.
      const prev = it.legs[i - 1];
      const waitS = prev ? Math.max(0, (Date.parse(l.start) - Date.parse(prev.end)) / 1000) : 0;
      if (waitS > 0) add([l.from.lat, l.from.lon], waitS, false);
    }
  });
  const exposureS = walkExposureS + waitExposureS;
  return {
    exposureS: Math.round(exposureS),
    streetS: Math.round(streetS),
    avgRel: streetS ? exposureS / streetS : 0,
    walkExposureS: Math.round(walkExposureS),
    waitExposureS: Math.round(waitExposureS),
    hotspots,
    coverage: streetS ? coveredS / streetS : 1,
    night,
  };
}
