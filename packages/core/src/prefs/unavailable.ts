import type { UnavailableEntry, UnavailableTarget } from "./schema.ts";

/**
 * User-declared unavailability ("no disponible"): the user marks a line or a whole mode as not
 * running. The user owns the accuracy of this data; we only make sure it is always visible,
 * expires when promised, and is applied consistently.
 */

export const TIMEZONE = "America/Argentina/Buenos_Aires";
/** Argentina has had no DST since 2009; a fixed offset keeps the day boundary simple and exact. */
const BA_OFFSET = "-03:00";
/** Expired entries stay visible this long under "Recientes" so they can be re-activated. */
export const RECENT_DAYS = 7;

/** Next 00:00 in Buenos Aires after `now`, as an ISO string with offset. */
export function endOfLocalDay(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  // Date.UTC normalizes day overflow (e.g. Jan 31 + 1 → Feb 1).
  const next = new Date(Date.UTC(get("year"), get("month") - 1, get("day") + 1));
  const ymd = next.toISOString().slice(0, 10);
  return `${ymd}T00:00:00${BA_OFFSET}`;
}

export function sameTarget(a: UnavailableTarget, b: UnavailableTarget): boolean {
  if (a.kind === "mode" && b.kind === "mode") return a.mode === b.mode;
  if (a.kind === "line" && b.kind === "line") return a.line.id === b.line.id;
  return false;
}

export function isActive(e: UnavailableEntry, now: Date): boolean {
  return e.expiresAt === null || new Date(e.expiresAt).getTime() > now.getTime();
}

/**
 * Add (or replace) an entry for a target. Marking the same target again replaces the previous
 * entry instead of stacking duplicates.
 */
export function markUnavailable(
  list: UnavailableEntry[],
  target: UnavailableTarget,
  scope: "today" | "durable",
  now: Date,
  note?: string,
): UnavailableEntry[] {
  const entry: UnavailableEntry = {
    id: `${target.kind}:${target.kind === "line" ? target.line.id : target.mode}`,
    target,
    scope,
    createdAt: now.toISOString(),
    expiresAt: scope === "today" ? endOfLocalDay(now) : null,
    ...(note ? { note } : {}),
  };
  return [...list.filter((e) => !sameTarget(e.target, target)), entry];
}

export function removeUnavailable(list: UnavailableEntry[], id: string): UnavailableEntry[] {
  return list.filter((e) => e.id !== id);
}

/** Split entries into what is applied right now and what recently expired (for re-activation). */
export function splitUnavailable(
  list: UnavailableEntry[],
  now: Date,
): { active: UnavailableEntry[]; recent: UnavailableEntry[] } {
  const cutoff = now.getTime() - RECENT_DAYS * 24 * 3600 * 1000;
  const active: UnavailableEntry[] = [];
  const recent: UnavailableEntry[] = [];
  for (const e of list) {
    if (isActive(e, now)) active.push(e);
    else if (new Date(e.expiresAt!).getTime() >= cutoff) recent.push(e);
  }
  return { active, recent };
}

/** Drop entries that expired more than RECENT_DAYS ago. Call before persisting. */
export function pruneUnavailable(list: UnavailableEntry[], now: Date): UnavailableEntry[] {
  const { active, recent } = splitUnavailable(list, now);
  return [...active, ...recent];
}
