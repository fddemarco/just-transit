/**
 * Live smoke test: runs real trips through a deployed web app (and the OTP server behind it) and checks the
 * things fixture data can't: every feed answers, filters and limits act on real itineraries, stops route through.
 *
 *   node --experimental-strip-types scripts/smoke-live.mts [http://localhost:5173]
 *
 * Exits 1 if any check fails. Trips are planned for the next weekday at 09:00 Buenos Aires time.
 */
import { DEFAULT_PREFS, evaluatePlan, type Itinerary, type Prefs } from "../packages/core/src/index.ts";

const base = (process.argv[2] ?? "http://localhost:5173").replace(/\/$/, "");
const P = {
  obelisco: { lat: -34.6037, lon: -58.3816, label: "Obelisco" },
  belgrano: { lat: -34.5627, lon: -58.4566, label: "Belgrano (Juramento)" },
  plazaItalia: { lat: -34.5814, lon: -58.4209, label: "Plaza Italia" },
  congreso: { lat: -34.6098, lon: -58.3925, label: "Congreso" },
  constitucion: { lat: -34.6277, lon: -58.3806, label: "Constitución" },
  laPlata: { lat: -34.9046, lon: -57.9545, label: "La Plata station" },
};
const day = new Date(Date.now() - 3 * 3600e3); // calendar date in Buenos Aires (UTC-3, no DST)
do day.setUTCDate(day.getUTCDate() + 1); while ([0, 6].includes(day.getUTCDay()));
const at = `${day.toISOString().slice(0, 10)}T09:00:00-03:00`;

let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`  ${ok ? "✓" : "✗"} ${what}`);
  if (!ok) failures++;
};
const prefs = (edit: (p: Prefs) => void = () => {}) => {
  const p = structuredClone(DEFAULT_PREFS);
  edit(p);
  return p;
};
const describe = (it: Itinerary) =>
  `${Math.round(it.durationS / 60)} min, ${it.transfers} transfers: ` +
  it.legs.map((l) => (l.transit ? `${l.route?.modeKey} ${l.route?.shortName}${l.approximateTimes ? "~" : ""}` : `${l.mode.toLowerCase()} ${Math.round(l.distanceM)} m`)).join(" › ");

async function plan(name: string, p: Prefs, from: object, to: object, extra: { via?: object[]; paint?: boolean } = {}) {
  console.log(`\n■ ${name}`);
  const t0 = Date.now();
  const res = await fetch(`${base}/api/plan`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prefs: p, query: { from, to, via: extra.via, dateTime: { type: "depart", at } }, paint: extra.paint }),
  });
  const body = (await res.json().catch(() => ({}))) as { itineraries?: Itinerary[]; source?: string; error?: string };
  check(res.ok, `HTTP ${res.status} in ${((Date.now() - t0) / 1000).toFixed(1)} s${body.error ? `: ${body.error}` : ""}`);
  if (!res.ok || !body.itineraries) return null;
  check(body.source === "otp", `served by OTP (source: ${body.source})`);
  const ev = evaluatePlan(body.itineraries, p);
  console.log(`    ${ev.groups.length} groups shown, ${ev.hidden.length} hidden`);
  for (const g of ev.groups.slice(0, 3)) console.log(`    ${describe(g.best)}`);
  return ev;
}

const shown = (ev: Awaited<ReturnType<typeof plan>>) => ev?.groups.flatMap((g) => [g.best, ...g.similar]) ?? [];
const modes = (it: Itinerary) => it.legs.flatMap((l) => (l.route?.modeKey ? [l.route.modeKey] : []));

let ev = await plan("Ranking: Obelisco → Belgrano", prefs(), P.obelisco, P.belgrano);
check(shown(ev).some((it) => it.legs.some((l) => l.transit)), "at least one transit option");

ev = await plan("Mode filter: no buses (expects subte D)", prefs((p) => (p.modes.bus = false)), P.obelisco, P.belgrano);
check(shown(ev).some((it) => modes(it).includes("subway")), "a subte option on a weekday");
check(shown(ev).every((it) => !modes(it).includes("bus")), "no bus legs");

ev = await plan("Trains: Constitución → La Plata, trains only", prefs((p) => Object.assign(p.modes, { bus: false, subway: false, tram: false })), P.constitucion, P.laPlata);
check(shown(ev).some((it) => it.legs.some((l) => l.route?.shortName === "Roca")), "a Roca train");

ev = await plan("Hard limit: max 0 transfers", prefs((p) => (p.transfers.max = 0)), P.obelisco, P.belgrano);
check(shown(ev).every((it) => it.transfers === 0), "every shown option has 0 transfers");
check(
  (ev?.hidden ?? []).every((h) => h.itinerary.transfers === 0 || h.reasons.some((r) => JSON.stringify(r).includes("transfers.max"))),
  "options with transfers are hidden with the limit as their reason",
);

ev = await plan("Walk limit: 300 m per transfer", prefs((p) => (p.walk.maxPerTransferMeters = 300)), P.obelisco, P.belgrano);
check(
  shown(ev).every((it) => it.legs.every((l, i) => l.transit || i === 0 || i === it.legs.length - 1 || l.distanceM <= 300)),
  "no shown transfer walk over 300 m",
);

ev = await plan("Vehicle types: at most 1", prefs((p) => (p.transfers.maxVehicleTypes = 1)), P.obelisco, P.laPlata);
check(shown(ev).every((it) => new Set(modes(it)).size <= 1), "every shown option uses one vehicle type");

ev = await plan("1 stop: via Congreso (10 min)", prefs(), P.obelisco, P.belgrano, { via: [{ ...P.congreso, stayMinutes: 10 }] });
check(shown(ev).length > 0 && shown(ev).every((it) => it.legs.some((l) => l.to.via)), "every option passes the stop");
const rides = (it: Itinerary) => it.legs.filter((l) => l.transit).length;
check(
  shown(ev).every((it) => it.transfers === Math.max(0, rides(it) - 2)),
  "getting off at the stop is not counted as a transfer",
);

ev = await plan("2 stops: via Congreso and Plaza Italia", prefs(), P.obelisco, P.belgrano, {
  via: [{ ...P.congreso, stayMinutes: 0 }, { ...P.plazaItalia, stayMinutes: 5 }],
});
check(shown(ev).length > 0 && shown(ev).every((it) => it.legs.filter((l) => l.to.via).length >= 2), "every option passes both stops");

ev = await plan("Paint: 3 weightings merged", prefs(), P.obelisco, P.belgrano, { paint: true });
check(shown(ev).length > 0, "painted search returns options");

console.log("\n■ Lines and geocoding");
const lines = await fetch(`${base}/api/lines`).then((r) => r.json()).catch(() => null);
const kinds = new Set<string>((lines?.lines ?? []).map((l: { mode: string }) => l.mode));
check(["bus", "subway", "train"].every((m) => kinds.has(m)), `lines list covers bus, subway and train (${[...kinds].join(", ")})`);
const geo = await fetch(`${base}/api/geocode?q=${encodeURIComponent("Corrientes 1000")}`).then((r) => r.json()).catch(() => null);
check((geo?.results ?? []).length > 0, `geocoder answers (${geo?.results?.[0]?.label ?? "nothing"})`);

console.log(`\n${failures ? `✗ ${failures} check(s) failed` : "✓ all checks passed"}`);
process.exit(failures ? 1 : 0);
