/**
 * The single GraphQL document sent to OTP 2.10 (`/otp/gtfs/v1`).
 * Validated against the pinned schema in test/otp-schema.test.ts — keep them in sync when upgrading OTP.
 */
export const PLAN_QUERY = /* GraphQL */ `
  query Plan(
    $origin: PlanLabeledLocationInput!
    $destination: PlanLabeledLocationInput!
    $dateTime: PlanDateTimeInput
    $first: Int
    $after: String
    $modes: PlanModesInput
    $preferences: PlanPreferencesInput
    $itineraryFilter: PlanItineraryFilterInput
    $via: [PlanViaLocationInput!]
  ) {
    planConnection(
      origin: $origin
      destination: $destination
      dateTime: $dateTime
      first: $first
      after: $after
      modes: $modes
      preferences: $preferences
      itineraryFilter: $itineraryFilter
      via: $via
    ) {
      searchDateTime
      routingErrors {
        code
        description
      }
      pageInfo {
        endCursor
        hasNextPage
        searchWindowUsed
      }
      edges {
        cursor
        node {
          start
          end
          duration
          generalizedCost
          numberOfTransfers
          waitingTime
          systemNotices {
            tag
            text
          }
          legs {
            mode
            transitLeg
            distance
            duration
            headsign
            rentedBike
            start {
              scheduledTime
              estimated {
                time
                delay
              }
            }
            end {
              scheduledTime
              estimated {
                time
                delay
              }
            }
            from {
              ...PlaceFields
            }
            to {
              ...PlaceFields
            }
            route {
              gtfsId
              shortName
              longName
              color
              textColor
              mode
            }
            legGeometry {
              points
            }
            # Bus runs stored as frequencies carry their headway here ("headway:<s>", infra/otp/scripts/freq-gtfs.py):
            # OTP's nextLegs skips frequency departures.
            trip {
              tripShortName
            }
            # Next departures of the same leg: the headway, for the stability estimate.
            nextLegs(numberOfLegs: 1) {
              start {
                scheduledTime
              }
            }
          }
        }
      }
    }
    # Which feeds are served from an older timetable rolled onto current dates (see approximateFeedsOf).
    feeds {
      feedId
      version
    }
  }

  fragment PlaceFields on Place {
    name
    lat
    lon
    viaLocationType
    stop {
      gtfsId
      code
    }
    vehicleRentalStation {
      name
    }
  }
`;

/** All lines, for the line picker (preferred / avoided / banned / unavailable). */
export const ROUTES_QUERY = /* GraphQL */ `
  query Routes {
    routes {
      gtfsId
      shortName
      longName
      mode
      color
      textColor
    }
  }
`;

/**
 * Health probe: the cheapest query that needs a loaded graph. OTP only answers GraphQL once the graph is loaded, and
 * the range says whether the timetables still cover today (an expired range plans walking-only trips).
 */
export const HEALTH_QUERY = /* GraphQL */ `
  query Health {
    serviceTimeRange {
      start
      end
    }
  }
`;
