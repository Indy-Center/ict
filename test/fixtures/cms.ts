// A fake CMS for the tests of what the server reads from it: an invented token and invented data,
// in the shapes the CMS serves.
import { vi } from 'vitest';
import type { NavCriteria } from '$lib/routing/pbn';
import { controller, pilot } from './feed';
import { now, positions } from './watch';

/** An invented criteria in the CMS's shape, asking for nothing but what a test gives it. */
export function criteriaNamed(criteria: string, extra: Partial<NavCriteria> = {}): NavCriteria {
	return {
		criteria,
		equipmentAnyOf: [],
		equipmentAllOf: [],
		surveillanceAnyOf: [],
		qualificationJoin: 'all',
		qualifications: [],
		...extra
	};
}

export const ROUTING = 'https://cms.flyindycenter.com/api/routing/v1/';
const adar = {
	id: 'SMP-1',
	source: 'manual',
	routeString: '..SMPCA..',
	departures: ['KIND'],
	arrivals: ['KORD'],
	lowerAltitude: 0,
	upperAltitude: 99900,
	aircraftClasses: [],
	navRequirements: [],
	order: 1,
	event: null
};
export const airport = { code: 'KSMC', name: 'Sample City', latitude: 37, longitude: -87 };
/** What the CMS serves for each routing read, by its name: one route, one airport. */
export const bodies: Record<string, unknown> = {
	adars: { release: {}, adars: [adar] },
	'aircraft-classes': [],
	'nav-criteria': { release: {}, criteria: [] },
	adrs: { release: {}, adrs: [] },
	cdrs: { file: { uploadedAt: null }, cdrs: [] },
	airways: { airways: [] },
	'departure-procedures': { procedures: [] },
	'arrival-procedures': { procedures: [] },
	airports: { airports: [airport] }
};
const pilots = [pilot('TST1', { route: 'SMPXX' })];
/** Traffic management at Indy, who the reads are made for. */
export const session = { roles: [], activeSession: controller('1', 'IND_TMU') } as never;

/** A CMS that notes what it was asked, and answers the routing reads with `routing`. */
export function cms(routing: (name: string) => Response) {
	const asked: { url: string; authorization: string | null }[] = [];
	const fetcher = (async (url: string, init?: RequestInit) => {
		if (url.includes('vatsim')) return Response.json({ pilots, prefiles: [] });
		if (url.includes('vnas'))
			return Response.json({ updatedAt: now.toISOString(), controllers: [] });
		asked.push({ url, authorization: new Headers(init?.headers).get('authorization') });
		if (url.endsWith('/api/public/v1/positions')) return Response.json(positions);
		return url.startsWith(ROUTING)
			? routing(url.slice(ROUTING.length))
			: new Response('', { status: 404 });
	}) as typeof fetch;
	return { asked, fetcher };
}
/** Every read answered as `bodies` has it, and fixes asked for by name with none. */
export const served = (name: string) =>
	Response.json(name.startsWith('fixes?ids=') ? { fixes: [] } : bodies[name]);
/** Every read refused, as with a token the CMS doesn't know. */
export const refused = () => new Response('', { status: 401 });

/** The watch list and the page's loader, with nothing cached yet. */
export async function fresh() {
	vi.resetModules();
	const { watch } = await import('$lib/server/watch');
	const { navigation } = await import('$lib/server/routes-api');
	const { load } = await import('../../src/routes/routing/+page.server');
	const page = (fetcher: typeof fetch, env: object) =>
		load({
			fetch: fetcher,
			platform: { env },
			locals: { session },
			cookies: { get: () => undefined },
			depends: () => {},
			url: new URL('https://tools.flyindycenter.com/routing')
		} as never) as Promise<{ signedIn: boolean; sample: boolean; watch: unknown }>;
	return { watch, navigation, page };
}
/** Everything logged as an error, as text. A test that calls it restores the mocks after. */
export function logged() {
	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	return () =>
		error.mock.calls
			.flat()
			.map((part) => (part instanceof Error ? `${part.message} ${part.stack}` : String(part)))
			.join('\n');
}
