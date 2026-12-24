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
};
type Feed = { pilots: FeedPilot[]; prefiles: FeedPilot[] };

/** A connected pilot or a prefile. */
export type FeedFlight = {
	callsign: string;
	/** Null where a pilot is connected but hasn't filed. */
	plan: VatsimFlightPlan | null;
	/** Knots; null for a prefile, which isn't connected. */
	groundspeed: number | null;
};

/** Callsign to flight. Connected pilots win over prefiles of the same callsign. */
export type FeedIndex = Map<string, FeedFlight>;

export function indexFeed(feed: Feed): FeedIndex {
	const flights: FeedIndex = new Map();
	for (const entry of feed.prefiles ?? []) {
		const callsign = entry.callsign.toUpperCase();
		flights.set(callsign, { callsign, plan: entry.flight_plan, groundspeed: null });
	}
	for (const entry of feed.pilots ?? []) {
		const callsign = entry.callsign.toUpperCase();
		flights.set(callsign, {
			callsign,
			plan: entry.flight_plan,
			groundspeed: entry.groundspeed ?? 0
		});
	}
	return flights;
}

const feedCache = cached<FeedIndex>(FEED_TTL);

/** key keeps a stand-in feed, such as the dev demo's, apart from the real one. */
export function readFeed(fetcher: typeof fetch, key = 'feed'): Promise<FeedIndex> {
	return feedCache(key, async () => {
		const res = await fetcher(VATSIM_FEED);
		if (!res.ok) throw new Error(`VATSIM feed answered ${res.status}`);
		return indexFeed((await res.json()) as Feed);
	});
}
