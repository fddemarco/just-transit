#!/usr/bin/env bash
# Street data. Only needed when refreshing the street graph (occasionally).
source "$(dirname "$0")/_common.sh"
# BBBike's Buenos Aires extract (~40 MB). Verify in the spike that it covers all AMBA partidos you need;
# otherwise clip Geofabrik's Argentina extract with `osmium extract --bbox -59.3,-35.2,-57.8,-34.1`.
curl -fL --retry 3 -o "$DATA/amba.osm.pbf" https://download.bbbike.org/osm/bbbike/BuenosAires/BuenosAires.osm.pbf
ls -lh "$DATA/amba.osm.pbf"
