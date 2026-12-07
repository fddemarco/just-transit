
export interface GeoResult {
  label: string;
  detail: string;
  lat: number;
  lon: number;
  source: "usig" | "photon";
}

/** The area the routing graph covers: CABA plus ~1.5 km (GRAPH_BBOX in infra/otp/scripts/_common.sh). Clips the fallback geocoder. */
const GRAPH_BBOX = [-58.55, -34.72, -58.32, -34.51] as const;

/** USIG (Gobierno de la Ciudad): the best source for CABA street addresses; also covers many AMBA partidos. */
async function usig(q: string): Promise<GeoResult[]> {
  const url = new URL("https://servicios.usig.buenosaires.gob.ar/normalizar/");
  url.searchParams.set("direccion", q);
  url.searchParams.set("geocodificar", "true");
  url.searchParams.set("maxOptions", "6");
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return [];
  const body = (await res.json()) as {
    direccionesNormalizadas?: Array<{
      direccion: string;
      nombre_localidad?: string;
      nombre_partido?: string;
      coordenadas?: { x: string | number; y: string | number };
    }>;
  };
  return (body.direccionesNormalizadas ?? []).flatMap((d) =>
    d.coordenadas
      ? [
          {
            label: d.direccion,
            detail: [...new Set([d.nombre_localidad, d.nombre_partido].filter(Boolean))].join(", "),
            lat: Number(d.coordenadas.y),
            lon: Number(d.coordenadas.x),
            source: "usig" as const,
          },
        ]
      : [],
  );
}

/** Photon (OSM): places, stations and landmarks that USIG doesn't know (e.g. "Obelisco", "Retiro station"). */
async function photon(q: string): Promise<GeoResult[]> {
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", q);
  url.searchParams.set("limit", "6");
  url.searchParams.set("bbox", GRAPH_BBOX.join(","));
  url.searchParams.set("lat", "-34.60");
  url.searchParams.set("lon", "-58.44");
  const res = await fetch(url, {
    signal: AbortSignal.timeout(5000),
    headers: { "user-agent": "just-transit (open source trip planner)" },
  });
  if (!res.ok) return [];
  const body = (await res.json()) as {
    features: Array<{
      geometry: { coordinates: [number, number] };
      properties: { name?: string; street?: string; housenumber?: string; city?: string; district?: string; state?: string };
    }>;
  };
  return body.features.map((f) => {
    const p = f.properties;
    const street = [p.street, p.housenumber].filter(Boolean).join(" ");
    return {
      label: p.name ?? street,
      detail: [p.name ? street : null, p.district, p.city].filter(Boolean).join(", "),
      lon: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
      source: "photon" as const,
    };
  });
}

export async function geocode(q: string): Promise<GeoResult[]> {
  const [a, b] = await Promise.allSettled([usig(q), photon(q)]);
  const results = [
    ...(a.status === "fulfilled" ? a.value : []),
    ...(b.status === "fulfilled" ? b.value : []),
  ].filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon) && r.label);
  const seen = new Set<string>();
  return results
    .filter((r) => {
      const k = `${r.lat.toFixed(4)},${r.lon.toFixed(4)}`;
      return seen.has(k) ? false : (seen.add(k), true);
    })
    .slice(0, 8);
}
