import polyline from '@mapbox/polyline';
import {
	distanceM,
	sliceBetweenStops,
	toLineDetail,
	type ComposeQuery,
	type LineDetail,
	type NearbyLine,
	type OtpLeg,
	type OtpLineRoute,
	type OtpPattern,
	type OtpPlanConnection
} from '@just-transit/core';
import { fixtureRoutes } from './fixture.ts';

/**
 * SYNTHETIC line shapes and stops for the demo data (OTP_URL=fixture). Each line runs roughly between its real
 * terminals, but streets, stops and times are made up.
 */

type P = [number, number];
const ENDS: Record<string, { a: P; b: P; bend: number; stops: number; branch?: P }> = {
	'FX:152': { a: [-34.508, -58.487], b: [-34.636, -58.364], bend: 0.006, stops: 26 },
	'FX:39': { a: [-34.587, -58.454], b: [-34.645, -58.38], bend: -0.004, stops: 18 },
	'FX:60': { a: [-34.627, -58.381], b: [-34.53, -58.47], bend: 0.005, stops: 22, branch: [-34.545, -58.5] },
	'FX:64': { a: [-34.636, -58.364], b: [-34.562, -58.456], bend: -0.006, stops: 20 },
	'FX:D': { a: [-34.6075, -58.3735], b: [-34.5553, -58.4625], bend: 0.003, stops: 16 },
	'FX:C': { a: [-34.5915, -58.3745], b: [-34.6275, -58.3815], bend: 0.001, stops: 9 },
	'FX:B': { a: [-34.603, -58.37], b: [-34.5743, -58.4867], bend: -0.002, stops: 17 },
	'TRE:MIT': { a: [-34.5915, -58.3745], b: [-34.423, -58.58], bend: 0.01, stops: 14 }
};
const STREETS = [
	'Av. Santa Fe',
	'Av. Corrientes',
	'Av. Córdoba',
	'Av. Rivadavia',
	'Av. Cabildo',
	'Av. Las Heras',
	'Av. Callao',
	'Av. Pueyrredón',
	'Av. Belgrano',
	'Av. Independencia',
	'Av. Entre Ríos',
	'Av. Scalabrini Ortiz'
];

function path(a: P, b: P, bend: number, n = 60): P[] {
	return Array.from({ length: n + 1 }, (_, i) => {
		const f = i / n;
		const s = Math.sin(Math.PI * f) * bend;
		return [a[0] + (b[0] - a[0]) * f + s, a[1] + (b[1] - a[1]) * f + s * 0.6] as P;
	});
}

function pattern(id: string, code: string, dir: number, pts: P[], nStops: number, towards: string, side: number): OtpPattern {
	// Stops sit just off the line, on the side of travel; the way back has its own stops across the street.
	const stops = Array.from({ length: nStops }, (_, i) => {
		const k = Math.round((i / (nStops - 1)) * (pts.length - 1));
		const [lat, lon] = pts[k]!;
		const n = dir === 0 ? i : nStops - 1 - i;
		return {
			gtfsId: `${id}:${dir}:${n}`,
			name: `${STREETS[(n + id.length) % STREETS.length]} ${(n + 1) * 300}`,
			code: null,
			lat: lat + side * 0.0002,
			lon: lon + side * 0.0002
		};
	});
	return { code, name: null, headsign: towards, directionId: dir, patternGeometry: { points: polyline.encode(pts) }, stops };
}

function route(id: string): OtpLineRoute | null {
	const r = fixtureRoutes().find((x) => x.gtfsId === id);
	const e = ENDS[id];
	if (!r || !e) return null;
	const [fromName, toName] = (r.longName ?? 'A – B').split(' – ') as [string, string];
	const there = path(e.a, e.b, e.bend);
	const back = there.toReversed();
	const patterns: OtpPattern[] = [
		pattern(id, `${id}:0:01`, 0, there, e.stops, toName, 1),
		pattern(id, `${id}:1:01`, 1, back, e.stops, fromName, -1)
	];
	// A shorter service on the bus 152 (a short turn) and a branch on the 60, like the real lines have.
	if (id === 'FX:152') {
		const p = pattern(id, `${id}:0:02`, 0, there, e.stops, toName, 1);
		p.stops = p.stops!.slice(0, 14);
		p.headsign = p.stops.at(-1)!.name;
		p.patternGeometry = { points: polyline.encode(there.slice(0, 33)) };
		patterns.push(p);
	}
	if (e.branch) {
		const main = there.slice(0, 40);
		const tail = path(main.at(-1)!, e.branch, 0.002, 20).slice(1);
		patterns.push(pattern(id, `${id}:0:03`, 0, [...main, ...tail], e.stops, 'Ramal Tigre', 1));
	}
	return { ...r, patterns };
}

export function fixtureLine(id: string): LineDetail | null {
	const r = route(id);
	return r ? toLineDetail(r) : null;
}

const SPEED_MS: Record<string, number> = { bus: 5, subway: 8.5, train: 11, tram: 5 };
const EVERY_MIN: Record<string, number> = { bus: 8, subway: 5, train: 15, tram: 12 };

/** A trip built by hand, timed with made-up speeds and frequencies; same shape as OTP's answer. */
export function fixtureCompose(q: ComposeQuery, walkSpeed: number): OtpPlanConnection {
	const details = new Map(q.legs.map((l) => [l.line.id, fixtureLine(l.line.id)]));
	const t0 = new Date(q.departAt).getTime();
	const departures = [0, 1, 2].map((k) => {
		let clock = t0 + k * EVERY_MIN[q.legs[0]!.line.mode]! * 60_000;
		const legs: OtpLeg[] = [];
		const place = (s: { id: string; name: string; lat: number; lon: number }, via: boolean) => ({
			name: s.name,
			lat: s.lat,
			lon: s.lon,
			viaLocationType: via ? ('VISIT' as const) : null,
			stop: { gtfsId: s.id, code: null },
			vehicleRentalStation: null
		});
		q.legs.forEach((l, i) => {
			const prev = q.legs[i - 1];
			if (prev && prev.alight.id !== l.board.id) {
				const d = Math.round(distanceM(prev.alight, l.board) * 1.25);
				const dur = Math.round(d / walkSpeed);
				legs.push({
					mode: 'WALK',
					transitLeg: false,
					distance: d,
					duration: dur,
					headsign: null,
					rentedBike: false,
					start: { scheduledTime: new Date(clock).toISOString(), estimated: null },
					end: { scheduledTime: new Date(clock + dur * 1000).toISOString(), estimated: null },
					from: place(prev.alight, true),
					to: place(l.board, true),
					route: null,
					legGeometry: { points: polyline.encode([[prev.alight.lat, prev.alight.lon], [l.board.lat, l.board.lon]]) }
				});
				clock += dur * 1000;
			}
			const every = EVERY_MIN[l.line.mode]!;
			clock += Math.round(every / 2) * 60_000; // wait at the stop
			const d = details.get(l.line.id);
			const pat = d?.patterns.find((p) => p.id === l.patternId) ?? d?.patterns[0];
			const pts = pat?.geometry ? (polyline.decode(pat.geometry) as Array<[number, number]>) : [];
			const shape = sliceBetweenStops(pts, l.board, l.alight);
			let dist = 0;
			for (let j = 1; j < shape.length; j++)
				dist += distanceM({ lat: shape[j - 1]![0], lon: shape[j - 1]![1] }, { lat: shape[j]![0], lon: shape[j]![1] });
			const dur = Math.round(dist / SPEED_MS[l.line.mode]!);
			const r = fixtureRoutes().find((x) => x.gtfsId === l.line.id)!;
			legs.push({
				mode: r.mode!,
				transitLeg: true,
				distance: Math.round(dist),
				duration: dur,
				headsign: pat?.towards ?? null,
				rentedBike: false,
				start: { scheduledTime: new Date(clock).toISOString(), estimated: null },
				end: { scheduledTime: new Date(clock + dur * 1000).toISOString(), estimated: null },
				from: place(l.board, i > 0),
				to: place(l.alight, i < q.legs.length - 1),
				route: r,
				legGeometry: { points: polyline.encode(shape) },
				trip: l.line.mode === 'bus' ? { tripShortName: `headway:${every * 60}` } : null,
				nextLegs: [{ start: { scheduledTime: new Date(clock + every * 60_000).toISOString(), estimated: null } }]
			});
			clock += dur * 1000;
		});
		const start = legs[0]!.start.scheduledTime;
		const end = legs.at(-1)!.end.scheduledTime;
		const duration = Math.round((new Date(end).getTime() - t0 - k * EVERY_MIN[q.legs[0]!.line.mode]! * 60_000) / 1000);
		return {
			start,
			end,
			duration,
			generalizedCost: duration,
			numberOfTransfers: q.legs.length - 1,
			waitingTime: 0,
			systemNotices: [],
			legs
		};
	});
	return {
		searchDateTime: q.departAt,
		routingErrors: [],
		pageInfo: { endCursor: null, hasNextPage: false, searchWindowUsed: null },
		edges: departures.map((node, i) => ({ cursor: `fx-compose-${i}`, node }))
	};
}

export function fixtureNearby(lat: number, lon: number, radius: number): NearbyLine[] {
	const out: NearbyLine[] = [];
	for (const id of Object.keys(ENDS)) {
		const d = fixtureLine(id);
		if (!d) continue;
		let best: NearbyLine | null = null;
		for (const p of d.patterns)
			for (const s of p.stops) {
				const m = Math.round(distanceM(s, { lat, lon }) * 1.25);
				if (m <= radius && (!best || m < best.distanceM)) best = { line: d.line, stop: { id: s.id, name: s.name }, distanceM: m };
			}
		if (best) out.push(best);
	}
	return out.sort((a, b) => a.distanceM - b.distanceM);
}
