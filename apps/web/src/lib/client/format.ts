const TZ = "America/Argentina/Buenos_Aires";

export const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });

export const minutes = (s: number) => {
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
};

export const meters = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

/** "YYYY-MM-DDTHH:mm" in Buenos Aires local time, for <input type="datetime-local">. */
export function localInputValue(d = new Date()): string {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}

/** Interpret a local "YYYY-MM-DDTHH:mm" as Buenos Aires time (fixed −03:00, no DST since 2009). */
export const toBaIso = (local: string) => `${local}:00-03:00`;

/** "$1.234" (Argentine pesos, no cents). */
export const ars = (n: number) =>
  `$${Math.round(n).toLocaleString("es-AR")}`;

/** "+3 min" / "−5 min" / "same time". Minus sign, not hyphen. */
export const signedMinutes = (s: number) => {
  const m = Math.round(s / 60);
  return m === 0 ? "±0 min" : `${m > 0 ? "+" : "−"}${Math.abs(m)} min`;
};

export const signedArs = (n: number) => (Math.round(n) === 0 ? "±$0" : `${n > 0 ? "+" : "−"}${ars(Math.abs(n))}`);
