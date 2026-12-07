#!/usr/bin/env bash
# Street data: OpenStreetMap cropped to the graph area (GRAPH_BBOX in _common.sh, CABA by default).
# Geofabrik's Argentina extract is first clipped to the AMBA bbox (amba.osm.pbf, what the data-mirror release keeps, so a
# fallback can still serve any area inside AMBA), then to GRAPH_BBOX (area.osm.pbf, what build-config.json reads).
# osmium runs in a throwaway container.
source "$(dirname "$0")/_common.sh"
AMBA_BBOX="${AMBA_BBOX:--59.3,-35.2,-57.8,-34.1}" # left,bottom,right,top
pbf="$DATA/argentina-latest.osm.pbf"
# osmium_extract <bbox> <in> <out>: file names relative to $DATA
osmium_extract() {
  docker run --rm -v "$DATA:/data" debian:bookworm-slim sh -c "
    apt-get update -qq && apt-get install -y -qq osmium-tool >/dev/null &&
    osmium extract --overwrite --strategy complete_ways --bbox $1 -o /data/$3 /data/$2 &&
    chown $(id -u):$(id -g) /data/$3"
}
# Geofabrik updates daily, so this is a fresh download each build: kept out of the CI-cached $CACHE.
# openstreetmap.fr publishes the same country extract. If both fail, the AMBA clip from the last CI build
# (data-mirror release) is used: an older street network beats no graph.
if CACHE="$DATA/osm-cache" download "$pbf" \
  https://download.geofabrik.de/south-america/argentina-latest.osm.pbf \
  https://download.openstreetmap.fr/extracts/south-america/argentina-latest.osm.pbf; then
  osmium_extract "$AMBA_BBOX" argentina-latest.osm.pbf amba.osm.pbf
else
  echo "::warning::no fresh OSM extract: using the AMBA clip from the data-mirror release"
  download "$DATA/amba.osm.pbf" "$MIRROR/amba.osm.pbf"
fi
mkdir -p "$DATA/mirror" && cp "$DATA/amba.osm.pbf" "$DATA/mirror/"
osmium_extract "$GRAPH_BBOX" amba.osm.pbf area.osm.pbf
ls -lh "$DATA/amba.osm.pbf" "$DATA/area.osm.pbf"
