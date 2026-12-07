/**
 * One line (GTFS route) with all its stop patterns: each direction and branch, with its shape and stops in order.
 * Validated against the pinned OTP schema in test/otp-schema.test.ts.
 */
export const LINE_QUERY = /* GraphQL */ `
  query Line($id: String!) {
    route(id: $id) {
      gtfsId
      shortName
      longName
      mode
      color
      textColor
      patterns {
        code
        name
        headsign
        directionId
        patternGeometry {
          points
        }
        stops {
          gtfsId
          name
          code
          lat
          lon
        }
      }
    }
  }
`;

/** Stops within walking distance of a point and the lines that serve them: "what can I take from here?". */
export const NEARBY_LINES_QUERY = /* GraphQL */ `
  query NearbyLines($lat: Float!, $lon: Float!, $radius: Int!) {
    stopsByRadius(lat: $lat, lon: $lon, radius: $radius, first: 80) {
      edges {
        node {
          distance
          stop {
            gtfsId
            name
            routes {
              gtfsId
              shortName
              longName
              mode
              color
              textColor
            }
          }
        }
      }
    }
  }
`;
