import type { LayerId } from './layers.svelte.ts';

/**
 * Plain-language explanations shown in the (i) tooltips next to each search parameter and
 * preference. Keyed by the Prefs path where there is one, so the planner and the Preferences page
 * explain a setting with the same words.
 */
export const HELP = {
	// Trip form
	via: 'Places to visit on the way, in order. Routes go through each stop; drag them up or down with the arrows. Up to the maximum shown on the button.',
	stay: 'How long you stay at this stop before continuing. “Just pass by” means no waiting: the trip continues as soon as you get there.',
	when: '“Leave now” searches from the current time. “Leave at” finds routes departing after the time you pick. “Arrive by” finds routes that get you there before it.',
	paint: 'Draw on the map the way you would like to go. We find the transit routes that follow your drawing, estimate their cost and suggest faster, cheaper or safer ones. Assisted mode (the default) straightens your line into clean segments; Ctrl+Z after painting uses exactly what you drew.',

	// Profiles
	profile: 'A profile is a full set of preferences, such as “With bike” or “Night”. Switching profile changes every setting below at once.',

	// Transport modes
	modes: 'Kinds of transport the planner may use. Unticked modes are never part of a route. Walking is always allowed to reach stops.',
	unavailable: 'Lines or modes you said are not running (strike, works, broken down). They are left out of every search, today only or until you remove them.',

	// Lines
	'lines.preferred': 'Routes that use these lines move up the results, as if they were a few minutes shorter (see “Preferred line advantage”).',
	'lines.avoided': 'Routes that use these lines move down the results, but are still shown (see “Avoided line penalty”).',
	'lines.banned': 'These lines are never used. Routes that need them are not searched at all.',
	'ranking.preferredLineBonusSeconds': 'How many minutes a route using a preferred line “gains” when ordering results. A 40 min route on a preferred line with a 5 min advantage ranks like a 35 min route.',
	'ranking.avoidedLinePenaltySeconds': 'How many minutes a route using an avoided line “loses” when ordering results. It is never hidden for this.',

	// Walking and transfers
	'walk.speedKmh': 'How fast you walk. It changes how long walking parts take, and so which connections you can catch. 4.8 km/h is an average adult pace.',
	'walk.reluctance': 'How much you dislike walking compared with riding. At ×1 a minute walking counts the same as a minute on board; at ×3 the planner accepts a longer ride to save a minute of walking.',
	'walk.maxTotalMeters': 'The most you are willing to walk in the whole trip, adding up every walking part. Routes over it are hidden, with the reason and a one-click way to relax the limit.',
	'walk.maxPerTransferMeters': 'The most you are willing to walk between getting off one vehicle and getting on the next. Walking to the first stop and from the last stop does not count.',
	'transfers.costSeconds': 'How many extra minutes of travel you would accept to avoid one change of vehicle. Higher values favour direct routes.',
	'transfers.max': 'The most changes of vehicle allowed in one trip. 0 means direct routes only. Routes with more are hidden, with a button to relax the limit.',
	'transfers.maxVehicleTypes': 'The most different kinds of vehicle (bus, subway, train, tram, car) in one trip. For example 1 allows bus + bus, but not bus + subway or taxi + bus.',

	// Bike
	'bike.kind': 'Whether routes may include cycling. With your own bike, routes either ride to a station and park it, or go all the way by bike (bikes are not allowed on buses). Ecobici uses the city’s shared bikes and docks.',
	'bike.speedKmh': 'How fast you usually ride. It changes how long cycling parts take.',
	'bike.reluctance': 'How much you dislike cycling compared with riding transit. Higher values use the bike only when it saves a lot of time.',
	'bike.maxTotalMeters': 'The most you are willing to cycle in one trip. Routes over it are hidden, with a button to relax the limit.',

	// Car
	'car.kind': '“I drive”: one option drives the whole way, next to the transit routes (park-and-ride is not offered: almost no car parks in the City are mapped for it). “Taxi, remis or a lift”: someone else drives, the whole way, or drops you at the first stop or picks you up at the last. Car trips are compared with transit in the same list; the fare estimate does not include the taxi or fuel and parking.',
	'car.reluctance': 'How much you dislike the car compared with riding transit. At ×1 a minute in a car counts the same as a minute on board; higher values use the car only when it saves a lot of time.',

	// Accessibility and results
	'accessibility.wheelchair': 'Asks the planner for routes using stops, stations and trips marked as wheelchair accessible in the transit data.',
	'ranking.optimizeFor': 'How results are ordered. Balanced weighs time, walking, transfers and your preferred lines together. The others sort by a single thing and use Balanced to break ties.',
	'results.perPage': 'How many routes each search asks for. More routes give more choice but take a little longer.',

	// Results
	compare: 'Tick up to 3 routes to see them side by side in the Compare tab: times, transfers, walking and lines.',
	hidden: 'Routes that break one of your limits, or are clearly worse than another option. Each shows why, and you can relax the limit with one click.',
	why: 'Every preference that shaped these results and where it was applied. Click one to change it.',
	layers: 'Show or hide what is drawn on the map. Layers only change the map, never which routes are found.'
} as const;

export type HelpKey = keyof typeof HELP;

/** What each map layer shows, for the Layers panel. */
export const LAYER_HELP: Record<LayerId, string> = {
	walk: 'Walking parts of the selected route (dotted).',
	bike: 'Cycling parts of the selected route.',
	car: 'Car parts of the selected route: driving, or a taxi or lift.',
	bus: 'Bus rides of the selected route, in the line’s colour.',
	subway: 'Subway rides of the selected route, in the line’s colour.',
	train: 'Train rides of the selected route, in the line’s colour.',
	tram: 'Tram rides of the selected route.',
	stops: 'Where you get on and off, and your intermediate stops.',
	alternatives: 'Other options drawn faintly behind the selected one, so you can see where they differ. Click one to select it.',
	drawing: 'The route you painted on the map.',
	safety:
		"Shades the blocks with the most reported street crime (the city's top 10%), by day or by night depending on the trip's departure. Off by default: turn it on for any trip (painting a route turns it on). Source: the City's Mapa del Delito."
};
