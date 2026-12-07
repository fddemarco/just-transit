import { toLineOptions, type LineOption, type OtpRoute } from "../plan/routes.ts";

export interface OtpStopsByRadius {
  edges: Array<{
    node: { distance: number | null; stop: { gtfsId: string; name: string; routes: OtpRoute[] | null } | null } | null;
  } | null> | null;
}

export interface NearbyLine {
  line: LineOption;
  /** The closest stop of that line, and the walk to it along streets. */
  stop: { id: string; name: string };
  distanceM: number;
}

/** One entry per line, at its closest stop, nearest first. */
export function toNearbyLines(r: OtpStopsByRadius | null): NearbyLine[] {
  const best = new Map<string, NearbyLine>();
  for (const e of r?.edges ?? []) {
    const n = e?.node;
    if (!n?.stop) continue;
    for (const line of toLineOptions(n.stop.routes ?? [])) {
      const d = n.distance ?? 0;
      const prev = best.get(line.id);
      if (!prev || d < prev.distanceM) best.set(line.id, { line, stop: { id: n.stop.gtfsId, name: n.stop.name }, distanceM: d });
    }
  }
  return [...best.values()].sort((a, b) => a.distanceM - b.distanceM);
}
