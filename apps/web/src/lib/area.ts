/**
 * The area the routing graph covers: CABA plus ~1.5 km, as [west, south, east, north].
 * Keep in sync with GRAPH_BBOX in infra/otp/scripts/_common.sh. Safe to import from client and server code.
 */
export const GRAPH_BBOX = [-58.55, -34.72, -58.32, -34.51] as const;

export const inServiceArea = (lat: number, lon: number) =>
	lon >= GRAPH_BBOX[0] && lat >= GRAPH_BBOX[1] && lon <= GRAPH_BBOX[2] && lat <= GRAPH_BBOX[3];
