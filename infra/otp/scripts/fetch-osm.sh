#!/usr/bin/env bash
# Street data: AMBA clip of OpenStreetMap.
# BBBike's BuenosAires extract stops at ~-58.85/-34.85, missing La Plata, Pilar, Escobar, Luján, Cañuelas…
# so we clip Geofabrik's Argentina extract to the AMBA bbox instead (osmium runs in a throwaway container).
source "$(dirname "$0")/_common.sh"
AMBA_BBOX="${AMBA_BBOX:--59.3,-35.2,-57.8,-34.1}" # left,bottom,right,top
pbf="$DATA/argentina-latest.osm.pbf"
# Geofabrik updates daily, so this is a fresh download each week: kept out of the CI-cached $CACHE.
# openstreetmap.fr publishes the same country extract. If both fail, the AMBA clip from the last CI build
# (data-mirror release) is used: a week-old street network beats no graph.
if CACHE="$DATA/osm-cache" download "$pbf" \
  https://download.geofabrik.de/south-america/argentina-latest.osm.pbf \
  https://download.openstreetmap.fr/extracts/south-america/argentina-latest.osm.pbf; then
  docker run --rm -v "$DATA:/data" debian:bookworm-slim sh -c "
    apt-get update -qq && apt-get install -y -qq osmium-tool >/dev/null &&
    osmium extract --overwrite --strategy complete_ways --bbox $AMBA_BBOX \
      -o /data/amba.osm.pbf /data/argentina-latest.osm.pbf &&
    chown $(id -u):$(id -g) /data/amba.osm.pbf"
else
  echo "::warning::no fresh OSM extract: using the AMBA clip from the data-mirror release"
  download "$DATA/amba.osm.pbf" "$MIRROR/amba.osm.pbf"
fi
mkdir -p "$DATA/mirror" && cp "$DATA/amba.osm.pbf" "$DATA/mirror/"
ls -lh "$DATA/amba.osm.pbf"
