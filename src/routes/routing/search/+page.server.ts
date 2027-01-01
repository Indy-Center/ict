import { dev } from '$app/environment';
import { readFilters, searchRoutes } from '$lib/routing/search';
import { routeData } from '$lib/server/routes-api';
import type { PageServerLoad } from './$types';

const PAGE_SIZE = 50;

/**
 * `GET /routing/search`: every route ICT holds that the address's filters fit, 50 to a page. For
 * signed-in members, as all of `/routing` is (the gate in `hooks.server.ts`); it needs no
 * position. `failed` when the routes can't be read.
 */
export const load: PageServerLoad = async ({ fetch, platform, url }) => {
	const filters = readFilters(url.searchParams);
	// The dev demo has no CMS: it searches the invented sample routes, as its list is drawn from.
	const demo = dev && url.searchParams.has('demo');
	const env = demo ? undefined : platform?.env;
	const sample = demo || env?.ROUTES_SOURCE !== 'cms';
	const none = { filters, sample, routes: [], total: 0, page: 1, pageCount: 1 };
	try {
		const found = searchRoutes(await routeData(fetch, env), filters);
		const pageCount = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
		const asked = Number.parseInt(url.searchParams.get('page') ?? '', 10) || 1;
		const page = Math.min(Math.max(1, asked), pageCount);
		const routes = found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
		return { ...none, failed: false, routes, total: found.length, page, pageCount };
	} catch (error) {
		console.error('Routes unavailable for the search', error);
		return { ...none, failed: true };
	}
};
