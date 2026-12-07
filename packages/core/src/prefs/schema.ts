import { z } from "zod";

/**
 * User preferences. This is the single source of truth for everything the user can configure:
 * the settings UI is generated from it field by field, and every value that affects routing is
 * reported back in the plan explanation. Nothing that changes results may live outside this schema.
 */

export const PREFS_VERSION = 1 as const;

/** Local names for transit modes, mapped to OTP's TransitMode in toOtp. */
export const TRANSIT_MODES = ["bus", "subway", "train", "tram"] as const;
export const TransitModeKey = z.enum(TRANSIT_MODES);
export type TransitModeKey = z.infer<typeof TransitModeKey>;

/**
 * Kinds of vehicle a trip can ride, for the "maximum kinds of vehicle" limit: the transit modes plus a car (driving
 * your own, or a taxi, remis, app ride or lift). Bikes and walking don't count.
 */
export const VEHICLE_KINDS = [...TRANSIT_MODES, "car"] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

/** A transit line as identified by OTP (`feedId:routeId`) plus what we show to the user. */
export const LineRef = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  mode: TransitModeKey,
});
export type LineRef = z.infer<typeof LineRef>;

/**
 * A preference with a soft part (a weight sent to the router) and an optional hard limit
 * (applied by us after routing; violations are shown in the filtered tray, never silently dropped).
 */
const hardLimit = z.number().int().positive().nullable();

export const UnavailableTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("line"), line: LineRef }),
  z.object({ kind: z.literal("mode"), mode: TransitModeKey }),
]);
export type UnavailableTarget = z.infer<typeof UnavailableTarget>;

export const UnavailableEntry = z.object({
  id: z.string(),
  target: UnavailableTarget,
  /** "today": expires at the next local midnight in Buenos Aires. "durable": until removed. */
  scope: z.enum(["today", "durable"]),
  createdAt: z.iso.datetime({ offset: true }),
  /** null when durable. */
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
  note: z.string().max(200).optional(),
});
export type UnavailableEntry = z.infer<typeof UnavailableEntry>;

export const Prefs = z.object({
  version: z.literal(PREFS_VERSION),
  modes: z.object({
    bus: z.boolean(),
    subway: z.boolean(),
    train: z.boolean(),
    tram: z.boolean(),
  }),
  lines: z.object({
    /** Ranked higher by our re-ranking layer (OTP's planConnection has no preferred-routes input). */
    preferred: z.array(LineRef),
    /** Ranked lower by our re-ranking layer, but still shown. */
    avoided: z.array(LineRef),
    /** Never used: excluded in the OTP query itself. */
    banned: z.array(LineRef),
  }),
  walk: z.object({
    speedKmh: z.number().min(2).max(7),
    /** 1 = walking is as good as riding; higher = avoid walking. Sent to OTP. */
    reluctance: z.number().min(1).max(10),
    /** Hard limit on total walking per trip, in meters. */
    maxTotalMeters: hardLimit,
    /**
     * Hard limit on each walk between two rides (a transfer), in meters. The walks to the first
     * stop and from the last stop are covered by maxTotalMeters only. Defaulted so profiles saved
     * before this field existed still load.
     */
    maxPerTransferMeters: hardLimit.default(null),
  }),
  transfers: z.object({
    /** Extra cost per transfer, in seconds-equivalent. Sent to OTP. */
    costSeconds: z.number().int().min(0).max(1800),
    /** Hard limit on the number of transfers. */
    max: z.number().int().min(0).max(6).nullable(),
    /**
     * Hard limit on how many different kinds of vehicle (bus, subway, train, tram) one trip uses.
     * 1 = single mode (e.g. bus only, any number of buses). Defaulted for older saved profiles.
     */
    maxVehicleTypes: z.number().int().min(1).max(VEHICLE_KINDS.length).nullable().default(null),
    /**
     * Whether walking between two stops counts as a transfer of its own. Off (default): a transfer is a change of
     * vehicle, so bus → walk → bus is 1 transfer, the same as changing buses at one stop. On: that walk is one more
     * transfer (bus → walk → bus = 2), in the transfer limit, the "fewest transfers" order, the cost per transfer and
     * the counts shown. Walks to the first stop, from the last stop and to/from an intermediate stop never count.
     * Applied after searching (not sent to OTP). Defaulted for older saved profiles.
     */
    countWalking: z.boolean().default(false),
  }),
  bike: z.object({
    /** none: no bike. own: ride your bike (park at a station or ride all the way). ecobici: rent. */
    kind: z.enum(["none", "own", "ecobici"]),
    speedKmh: z.number().min(8).max(30),
    reluctance: z.number().min(1).max(10),
    maxTotalMeters: hardLimit,
  }),
  /**
   * none: no car. own: drive your own car the whole way (no park-and-ride: the graph has almost no mapped car parks).
   * ride: someone else drives (taxi, remis, app ride, a lift): the whole way, or dropped off at a stop / picked up at
   * the last one. Defaulted so profiles saved before this existed still load.
   */
  car: z
    .object({
      kind: z.enum(["none", "own", "ride"]),
      /** 1 = a minute in a car is as good as a minute on transit; higher = use the car only when it saves a lot. */
      reluctance: z.number().min(1).max(10),
    })
    .default({ kind: "none", reluctance: 2 }),
  accessibility: z.object({
    wheelchair: z.boolean(),
  }),
  ranking: z.object({
    /** How the shown results are ordered. */
    optimizeFor: z.enum(["balanced", "fastest", "fewestTransfers", "leastWalking"]),
    /** Seconds-equivalent bonus per preferred-line leg. */
    preferredLineBonusSeconds: z.number().int().min(0).max(1800),
    /** Seconds-equivalent penalty per avoided-line leg. */
    avoidedLinePenaltySeconds: z.number().int().min(0).max(3600),
  }),
  unavailable: z.array(UnavailableEntry),
  results: z.object({
    perPage: z.number().int().min(1).max(20),
  }),
});
export type Prefs = z.infer<typeof Prefs>;

export const DEFAULT_PREFS: Prefs = {
  version: PREFS_VERSION,
  modes: { bus: true, subway: true, train: true, tram: true },
  lines: { preferred: [], avoided: [], banned: [] },
  walk: { speedKmh: 4.8, reluctance: 2, maxTotalMeters: null, maxPerTransferMeters: null },
  transfers: { costSeconds: 300, max: null, maxVehicleTypes: null, countWalking: false },
  bike: { kind: "none", speedKmh: 15, reluctance: 2, maxTotalMeters: null },
  car: { kind: "none", reluctance: 2 },
  accessibility: { wheelchair: false },
  ranking: {
    optimizeFor: "balanced",
    preferredLineBonusSeconds: 300,
    avoidedLinePenaltySeconds: 600,
  },
  unavailable: [],
  results: { perPage: 6 },
};

/** Named profiles ("daily", "with bike", "night"). Stored as a whole in localStorage. */
export const Profile = z.object({ id: z.string(), name: z.string().min(1).max(40), prefs: Prefs });
export type Profile = z.infer<typeof Profile>;

export const ProfileStore = z.object({
  version: z.literal(PREFS_VERSION),
  activeId: z.string(),
  profiles: z.array(Profile).min(1),
});
export type ProfileStore = z.infer<typeof ProfileStore>;

export function defaultProfileStore(): ProfileStore {
  return {
    version: PREFS_VERSION,
    activeId: "default",
    profiles: [{ id: "default", name: "Daily", prefs: structuredClone(DEFAULT_PREFS) }],
  };
}

/**
 * Parse untrusted stored/imported data. Invalid data never throws into the UI: the caller gets
 * the defaults plus the list of problems so the UI can say what was discarded.
 */
export function parseProfileStore(
  raw: unknown,
): { store: ProfileStore; ok: true } | { store: ProfileStore; ok: false; issues: string[] } {
  const res = ProfileStore.safeParse(raw);
  if (res.success) {
    const store = res.data;
    if (!store.profiles.some((p) => p.id === store.activeId)) {
      store.activeId = store.profiles[0]!.id;
    }
    return { store, ok: true };
  }
  return {
    store: defaultProfileStore(),
    ok: false,
    issues: res.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
  };
}
