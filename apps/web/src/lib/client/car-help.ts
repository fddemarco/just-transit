/**
 * Plain-language explanations for the car settings, shown under each setting and meant for its (i) tooltip too, so
 * both say the same thing.
 */
export const CAR_HELP = {
	kind: '“I drive”: one option drives the whole way, next to the transit routes (park-and-ride is not offered: almost no car parks in the City are mapped for it). “Taxi, remis or a lift”: someone else drives, the whole way, or drops you at the first stop or picks you up at the last. Car trips are compared with transit in the same list; the fare estimate does not include the taxi or fuel and parking.',
	reluctance: 'How much you dislike the car compared with riding transit. At ×1 a minute in a car counts the same as a minute on board; higher values use the car only when it saves a lot of time.',
	layer: 'Car parts of the selected route: driving, or a taxi or lift.'
} as const;
