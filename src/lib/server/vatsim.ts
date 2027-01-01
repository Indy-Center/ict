import type { VatsimFlightPlan } from '$lib/routing/flight';
import { cached } from './cache';

/** VATSIM's v3 data feed: everyone connected, and prefiled flight plans. */
export const VATSIM_FEED = 'https://data.vatsim.net/v3/vatsim-data.json';

/** The feed refreshes about every 15 seconds; reading it more often gains nothing. */
const FEED_TTL = 15 * 1000;

type FeedPilot = {
	callsign: string;
	flight_plan: VatsimFlightPlan | null;
	groundspeed?: number;
	latitude?: number;
	longitude?: number;
	last_updated?: string;
};
type Feed = { pilots: FeedPilot[]; prefiles: FeedPilot[] };

/** A connected pilot or a prefile. */
export type FeedFlight = {
	callsign: string;
	/** Null where a pilot is connected but hasn't filed. */
	plan: VatsimFlightPlan | null;
	/** Knots; null for a prefile, which isn't connected. */
	groundspeed: number | null;
	/** Where a connected pilot is, in decimal degrees. A prefile has none, nor a sweatbox flight. */
	position?: { latitude: number; longitude: number };
	/** A prefile's only: when it was filed or last changed, as VATSIM writes it. */
	lastUpdated?: string;
};

/** Callsign to flight. Connected pilots win over prefiles of the same callsign. */
export type FeedIndex = Map<string, FeedFlight>;

export function indexFeed(feed: Feed): FeedIndex {
	const flights: FeedIndex = new Map();
	for (const entry of feed.prefiles ?? []) {
		const callsign = entry.callsign.toUpperCase();
		flights.set(callsign, {
			callsign,
			plan: entry.flight_plan,
			groundspeed: null,
			lastUpdated: entry.last_updated
		});
	}
	for (const entry of feed.pilots ?? []) {
		const callsign = entry.callsign.toUpperCase();
		flights.set(callsign, {
			callsign,
			plan: entry.flight_plan,
			groundspeed: entry.groundspeed ?? 0,
			...(typeof entry.latitude === 'number' && typeof entry.longitude === 'number'
				? { position: { latitude: entry.latitude, longitude: entry.longitude } }
				: {})
		});
	}
	return flights;
}

const feedCache = cached<FeedIndex>(FEED_TTL);

/** key keeps a stand-in feed, such as the dev demo's, apart from the real one. */
export function readFeed(fetcher: typeof fetch, key = 'feed'): Promise<FeedIndex> {
	return feedCache(key, async () => indexFeed(await fetchFeed(fetcher)));
}

/**
 * The feed as it is now, with no earlier copy standing in for it: this throws when it can't be
 * read. An answer in another shape is a failed read too, or every flight would look gone.
 */
export async function readFeedNow(fetcher: typeof fetch): Promise<FeedIndex> {
	const feed = await fetchFeed(fetcher);
	if (!Array.isArray(feed.pilots) || !Array.isArray(feed.prefiles)) {
		throw new Error('VATSIM sent no lists of pilots and prefiles');
	}
	return indexFeed(feed);
}

async function fetchFeed(fetcher: typeof fetch): Promise<Feed> {
	const res = await fetcher(VATSIM_FEED);
	if (!res.ok) throw new Error(`VATSIM feed answered ${res.status}`);
	return (await res.json()) as Feed;
}
