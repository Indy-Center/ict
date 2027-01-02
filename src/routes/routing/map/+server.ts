import { dev } from '$app/environment';
import { error, json } from '@sveltejs/kit';
import { lineCrossing } from '$lib/routing/crossing';
import { drawLegs, mapRoute, namesToLookUp, type RouteMapData } from '$lib/routing/path';
import { routeTokens } from '$lib/routing/route-text';
import { isAuditor } from '$lib/server/auditor';
import { isUnread, lookUpFixes, mapNavigation, routeData } from '$lib/server/routes-api';
import type { RequestHandler } from './$types';

const AIRPORT = /^[A-Z0-9]{3,4}$/;

/**
 * `GET /routing/map?from=KSMA&to=KSMB&route=…&route=…`: the routes as points, for the map on a
 * flight's row. Signed-in members only, as all of `/routing` is (the gate in `hooks.server.ts`).
 */
export const GET: RequestHandler = async ({ url, fetch, platform, locals }) => {
	const from = (url.searchParams.get('from') ?? '').toUpperCase();
	const to = (url.searchParams.get('to') ?? '').toUpperCase();
	const texts = url.searchParams.getAll('route');
	if (!AIRPORT.test(from) || !AIRPORT.test(to) || texts.length === 0 || texts.length > 4) {
		error(400, 'Give from, to and one to four routes');
	}
	// The dev demo page draws its invented flights against the sample data, as its list does.
	const demo = dev && url.searchParams.has('demo');
	const env = demo ? undefined : platform?.env;
	const reading = routeData(fetch, env);
	const [index, data] = await Promise.all([mapNavigation(fetch, env, () => reading), reading]);
	const routes = texts.map((text) => routeTokens(text, from, to));
	const names = routes.flatMap((tokens) => namesToLookUp(tokens, index));
	await lookUpFixes(fetch, env, index, names);
	// Where the first route, the filed one, crosses each line as ADR matching counts a crossing.
	// Only for staff, who check the matching with them (the user, 2026-12-27): anyone else is sent
	// none, so their map has no switch for them.
	const staff = isAuditor({ locals, url });
	const legs = drawLegs(routes[0], from, to, index);
	const lines = data.adrs
		.filter((adr) => staff && adr.airports.includes(from))
		.flatMap((adr) =>
			adr.crossingLines
				.filter((line) => line.points.length > 1)
				.map((line) => ({
					id: line.id,
					artcc: adr.artcc,
					adr: adr.id,
					points: line.points,
					crossing: lineCrossing(legs, line)?.point ?? null
				}))
		);
	const body: RouteMapData = {
		// A route that names no fix is drawn with none looked up.
		available: !isUnread(index),
		routes: texts.map((text) => mapRoute(text, from, to, index)),
		lines
	};
	// A member's page: never kept by a shared cache.
	return json(body, { headers: { 'cache-control': 'private, max-age=60' } });
};
