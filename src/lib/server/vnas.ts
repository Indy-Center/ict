import type { OnlineController } from '@indy-center/identity';
import type { Universe } from '$lib/routing/listed';
import { cached } from './cache';

/**
 * vNAS's controller feeds: everyone controlling, with the positions they're working. One for each
 * universe, the live network and the two sweatboxes for training. Nothing crosses between them.
 */
const CONTROLLER_FEEDS: Record<Universe, string> = {
	live: 'https://live.env.vnas.vatsim.net/data-feed/controllers.json',
	sweatbox1: 'https://sweatbox1.env.vnas.vatsim.net/data-feed/controllers.json',
	sweatbox2: 'https://sweatbox2.env.vnas.vatsim.net/data-feed/controllers.json'
};

const FEED_TTL = 15 * 1000;

/**
 * Older than this, the live feed no longer says who's on: someone may have signed off since. Only
 * the live one: vNAS writes it every few seconds, and a sweatbox's only when someone there signs on
 * or off, so an old sweatbox feed is still who is on (the user, 2026-12-27).
 */
const STALE = 2 * 60 * 1000;

type Feed = { updatedAt: string; controllers: OnlineController[] };

const feedCache = cached<Feed>(FEED_TTL);

/** Everyone online now in this universe, every ARTCC's. Throws when vNAS can't say. */
export async function readControllers(
	fetcher: typeof fetch,
	universe: Universe,
	now: Date,
	key = 'feed'
): Promise<OnlineController[]> {
	const feed = await feedCache(`${key}:${universe}`, async () => {
		const res = await fetcher(CONTROLLER_FEEDS[universe]);
		if (!res.ok) throw new Error(`vNAS ${universe} controller feed answered ${res.status}`);
		return (await res.json()) as Feed;
	});
	if (universe === 'live' && !(now.getTime() - Date.parse(feed.updatedAt) < STALE)) {
		throw new Error(`vNAS ${universe} controller feed is from ${feed.updatedAt}`);
	}
	return feed.controllers;
}
