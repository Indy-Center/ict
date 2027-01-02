import type { OnlineController } from '@indy-center/identity';
import type { Facility } from '$lib/routing/coverage';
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

/** vNAS's own record of each center: its facilities and the airports under them. Public, no key. */
const CENTERS = 'https://data-api.vnas.vatsim.net/api/artccs';
const centerCache = cached<Facility>(60 * 60 * 1000);

/** What is read of a facility in that record, which is about 1 MB: only this much is kept. */
type FacilityRecord = {
	id: string;
	/** `Artcc`, `Tracon` or `Atct`, or one of the last two together, such as `AtctTracon`. */
	type: string;
	childFacilities: FacilityRecord[];
	/** A TRACON's: each area lists the airports under it. */
	starsConfiguration?: { areas?: { underlyingAirports?: string[] | null }[] | null } | null;
};

const facilityOf = (record: FacilityRecord): Facility => ({
	id: record.id,
	hasTower: record.type.startsWith('Atct'),
	airports: (record.starsConfiguration?.areas ?? []).flatMap((a) => a.underlyingAirports ?? []),
	children: record.childFacilities.map(facilityOf)
});

/**
 * vNAS's record of this center, by its id (`ZID`), kept an hour, the last good copy after that.
 * Throws when it can't be read and none is kept.
 */
export function readCenter(
	fetcher: typeof fetch,
	artccId: string,
	key = 'center'
): Promise<Facility> {
	return centerCache(`${key}:${artccId}`, async () => {
		const res = await fetcher(`${CENTERS}/${encodeURIComponent(artccId)}`);
		if (!res.ok) throw new Error(`vNAS answered ${res.status} for its record of ${artccId}`);
		const { facility } = (await res.json()) as { facility?: FacilityRecord };
		if (!facility) throw new Error(`vNAS sent no facilities for ${artccId}`);
		return facilityOf(facility);
	});
}
