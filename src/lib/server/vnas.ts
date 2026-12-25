import type { OnlineController } from '@indy-center/identity';
import { ARTCC } from '$lib/routing/coverage';
import { cached } from './cache';

/** vNAS's controller feed: everyone controlling, with the positions they're working. */
export const VNAS_FEED = 'https://live.env.vnas.vatsim.net/data-feed/controllers.json';

const FEED_TTL = 15 * 1000;

/** Older than this, the feed no longer says who's on: someone may have signed off since. */
const STALE = 2 * 60 * 1000;

type Feed = { updatedAt: string; controllers: OnlineController[] };

const feedCache = cached<Feed>(FEED_TTL);

/** Indy Center's controllers online now. Throws when vNAS can't say. */
export async function readControllers(
	fetcher: typeof fetch,
	now: Date,
	key = 'feed'
): Promise<OnlineController[]> {
	const feed = await feedCache(key, async () => {
		const res = await fetcher(VNAS_FEED);
		if (!res.ok) throw new Error(`vNAS controller feed answered ${res.status}`);
		const { updatedAt, controllers } = (await res.json()) as Feed;
		return { updatedAt, controllers: controllers.filter((c) => c.artccId === ARTCC) };
	});
	if (!(now.getTime() - Date.parse(feed.updatedAt) < STALE)) {
		throw new Error(`vNAS controller feed is from ${feed.updatedAt}`);
	}
	return feed.controllers;
}
