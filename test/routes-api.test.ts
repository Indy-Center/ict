import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routeData } from '../src/lib/server/routes-api';
import {
	ROUTING,
	airport,
	bodies,
	cms,
	criteriaNamed,
	fresh,
	logged,
	refused,
	served,
	session,
	urlOf
} from './fixtures/cms';
import { CMS_ENV } from './fixtures/feed';
import { now } from './fixtures/watch';

describe('routeData', () => {
	it('serves only the sample routes until the CMS is switched on', async () => {
		const fetcher = vi.fn();
		const data = await routeData(fetcher, undefined);
		expect(data.sample).toBe(true);
		expect(data.adars.length).toBeGreaterThan(0);
		expect(fetcher).not.toHaveBeenCalled();
	});

	it('asks the CMS for every route when switched on', async () => {
		const fetcher = vi.fn(async (url: string) => {
			if (url.includes('/adars')) return Response.json({ release: {}, adars: [] });
			if (url.includes('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [] });
			if (url.includes('/nav-criteria')) return Response.json({ release: {}, criteria: [] });
			if (url.includes('/adrs')) return Response.json({ release: {}, adrs: [] });
			return Response.json({ classes: [] });
		});
		const data = await routeData(fetcher as never, CMS_ENV);
		expect(data).toEqual({
			adars: [],
			classes: [],
			cdrs: [],
			cdrsByPair: new Map(),
			cdrFile: { uploadedAt: null },
			navCriteria: [],
			adrs: [],
			sample: false
		});
		// The four that are ERAM's records at v2, the CDRs at v1.
		const at = 'https://cms.flyindycenter.com/api/routing/';
		expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual([
			`${at}v1/cdrs`,
			`${at}v2/adars`,
			`${at}v2/adrs`,
			`${at}v2/aircraft-classes`,
			`${at}v2/nav-criteria`
		]);
		expect(fetcher).toHaveBeenCalledWith(`${at}v2/adars`, {
			headers: { Authorization: 'Bearer smp-invented-token' }
		});
	});

	it('has a sample route that excludes a class', async () => {
		const { adars, classes } = await routeData(vi.fn(), undefined);
		const excluded = adars.flatMap((r) => r.classCriteria).filter((named) => named.isExcluded);
		expect(excluded).toHaveLength(1);
		expect(classes.map(({ id }) => id)).toContain(excluded[0].id);
	});

	it('serves invented CDRs with the sample routes', async () => {
		const data = await routeData(vi.fn(), undefined);
		expect(data.cdrs.some((c) => c.coordinationRequired)).toBe(true);
		expect(data.cdrs.some((c) => !c.coordinationRequired)).toBe(true);
		expect(data.cdrFile.uploadedAt).toEqual(expect.any(String));
	});

	/** `routeData` with nothing cached yet, against a CMS that answers this. */
	async function freshRead(answer: (url: string) => Response) {
		vi.resetModules();
		const fresh = await import('../src/lib/server/routes-api');
		return fresh.routeData(
			(async (url: string) => {
				if (url.endsWith('/nav-criteria')) return criteriaAnswer(url);
				return url.endsWith('/adrs') ? adrAnswer() : answer(url);
			}) as typeof fetch,
			CMS_ENV
		);
	}
	/** What `freshRead`'s CMS says for the criteria: none uploaded, unless a test sets it. */
	let criteriaAnswer: (url: string) => Response;
	/** The same, for the ADRs. */
	let adrAnswer: () => Response;
	beforeEach(() => {
		criteriaAnswer = () => Response.json({ release: {}, criteria: [] });
		adrAnswer = () => Response.json({ release: {}, adrs: [] });
	});
	const served = { id: 'SMP-1' };
	const invented = { code: 'SMPAAAA1' };
	const record = { id: 'SMPADR9' };

	it("reads the CDRs and their file's date from the CMS", async () => {
		const file = { uploadedAt: '2026-06-01T00:00:00Z' };
		const data = await freshRead((url) => {
			if (url.endsWith('/adars')) return Response.json({ adars: [served] });
			if (url.endsWith('/cdrs')) return Response.json({ file, cdrs: [invented] });
			return Response.json({ classes: [] });
		});
		expect(data.cdrs).toEqual([invented]);
		expect(data.cdrFile).toEqual(file);
	});

	it('indexes the CDRs by airport pair once, when they are read', async () => {
		vi.resetModules();
		const fresh = await import('../src/lib/server/routes-api');
		const coded = { code: 'SMPAAAA1', departure: 'KSMA', arrival: 'KSMB' };
		const fetcher = (async (url: string) => {
			if (url.endsWith('/cdrs'))
				return Response.json({ file: { uploadedAt: null }, cdrs: [coded] });
			if (url.endsWith('/adars')) return Response.json({ adars: [] });
			if (url.endsWith('/adrs')) return adrAnswer();
			return url.endsWith('/nav-criteria') ? criteriaAnswer(url) : Response.json({ classes: [] });
		}) as typeof fetch;
		const first = await fresh.routeData(fetcher, CMS_ENV);
		const second = await fresh.routeData(fetcher, CMS_ENV);
		expect([...first.cdrsByPair.values()]).toEqual([[coded]]);
		// The same index, not one built again for each reader.
		expect(second.cdrsByPair).toBe(first.cdrsByPair);
	});

	it('carries on with no CDRs when that read fails, and logs it', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const other = criteriaNamed('smp-rule');
		criteriaAnswer = () => Response.json({ release: {}, criteria: [other] });
		adrAnswer = () => Response.json({ release: {}, adrs: [record] });
		const data = await freshRead((url) => {
			if (url.endsWith('/adars')) return Response.json({ adars: [served] });
			if (url.endsWith('/cdrs')) return new Response('down', { status: 500 });
			return Response.json({ classes: [] });
		});
		expect(data.adars).toEqual([served]);
		expect(data.navCriteria).toEqual([other]);
		expect(data.adrs).toEqual([record]);
		expect(data.cdrs).toEqual([]);
		expect(data.cdrFile).toEqual({ uploadedAt: null });
		expect(error).toHaveBeenCalledOnce();
		error.mockRestore();
	});

	it("carries on with no CDRs when the answer isn't a CDR list", async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const data = await freshRead((url) =>
			Response.json(url.endsWith('/adars') ? { adars: [served] } : { classes: [] })
		);
		expect(data.adars).toEqual([served]);
		expect(data.cdrs).toEqual([]);
		error.mockRestore();
	});

	it('uses the served criteria as they are, and no others', async () => {
		const departure = criteriaNamed('SMP-UP', { icaoCommNavList: ['Z'] });
		const other = criteriaNamed('smp-rule', { icaoSurvList: 'SMPSMP' });
		criteriaAnswer = () => Response.json({ release: {}, criteria: [departure, other] });
		const data = await freshRead((url) =>
			Response.json(url.endsWith('/adars') ? { adars: [] } : { classes: [] })
		);
		expect(data.navCriteria).toEqual([departure, other]);
	});

	it('skips a record with neither route string, and keeps a silent one', async () => {
		const strings = (id: string, routeString: string | null, silentRouteString: string | null) => ({
			id,
			routeString,
			silentRouteString
		});
		const all = [
			strings('SMPNONE', null, null),
			strings('SMPSILENT', null, '..SMPAA..'),
			strings('SMPROUTE', '..SMPAA..', null)
		];
		adrAnswer = () => Response.json({ releases: [], adrs: all });
		const data = await freshRead((url) =>
			Response.json(url.endsWith('/adars') ? { adars: all } : { classes: [] })
		);
		expect(data.adars.map(({ id }) => id)).toEqual(['SMPSILENT', 'SMPROUTE']);
		expect(data.adrs.map(({ id }) => id)).toEqual(['SMPSILENT', 'SMPROUTE']);
	});

	it("throws when the answer isn't a class list", async () => {
		await expect(
			freshRead((url) => Response.json(url.endsWith('/adars') ? { adars: [] } : []))
		).rejects.toThrow('CMS sent no class list');
	});

	it.each([
		['fails', () => new Response('down', { status: 500 })],
		["isn't a criteria list", () => Response.json([])]
	])(
		'throws when the criteria read %s and no copy is held, and serves one that is',
		async (_, bad) => {
			const answer = (url: string) => {
				if (url.endsWith('/adars')) return Response.json({ adars: [served] });
				if (url.endsWith('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [] });
				return Response.json({ classes: [] });
			};
			criteriaAnswer = bad;
			await expect(freshRead(answer)).rejects.toThrow(/nav-criteria|criteria list/);

			vi.useFakeTimers({ toFake: ['Date'], now });
			const other = criteriaNamed('smp-rule');
			criteriaAnswer = () => Response.json({ release: {}, criteria: [other] });
			await freshRead(answer);
			// Past the five minutes it is kept, so it is asked for again.
			vi.setSystemTime(now.getTime() + 6 * 60 * 1000);
			criteriaAnswer = bad;
			const again = await import('../src/lib/server/routes-api');
			const fetcher = (async (url: string) => {
				if (url.endsWith('/nav-criteria')) return criteriaAnswer(url);
				return url.endsWith('/adrs') ? adrAnswer() : answer(url);
			}) as typeof fetch;
			const data = await again.routeData(fetcher, CMS_ENV);
			vi.useRealTimers();
			expect(data.navCriteria).toEqual([other]);
			expect(data).not.toHaveProperty('partial');
		}
	);

	it('serves invented ADRs with the sample routes, for a pair no route serves', async () => {
		const { adrs, adars: routes } = await routeData(vi.fn(), undefined);
		expect(adrs.length).toBeGreaterThan(0);
		expect(adrs.every((adr) => adr.airports.includes('KIND'))).toBe(true);
		expect(routes.some((r) => r.departures.includes('KIND') && r.arrivals.includes('KMEM'))).toBe(
			false
		);
	});

	it('reads the ADRs from the CMS', async () => {
		adrAnswer = () => Response.json({ release: {}, adrs: [{ id: 'SMPADR9' }] });
		const data = await freshRead((url) =>
			Response.json(url.endsWith('/adars') ? { adars: [] } : { classes: [] })
		);
		expect(data.adrs).toEqual([{ id: 'SMPADR9' }]);
	});

	it('drops the parked ADRs, whose altitudes are a band of 1,000 feet or less', async () => {
		const band = (id: string, lowerAltitude: number, upperAltitude: number) => ({
			id,
			lowerAltitude,
			upperAltitude
		});
		const served = [
			band('SMPPARK1', 0, 1),
			band('SMPPARK2', 0, 100),
			band('SMPPARK3', 5000, 6000),
			band('SMPREAL1', 5000, 6100),
			band('SMPREAL2', 0, 99900)
		];
		adrAnswer = () => Response.json({ release: {}, adrs: served });
		const data = await freshRead((url) =>
			Response.json(url.endsWith('/adars') ? { adars: [] } : { classes: [] })
		);
		expect(data.adrs.map(({ id }) => id)).toEqual(['SMPREAL1', 'SMPREAL2']);
		// The sample routes hold one, and it isn't served either.
		const sample = await routeData(vi.fn(), undefined);
		expect(sample.adrs.map(({ id }) => id)).not.toContain('SMPADR7');
	});

	it.each([
		['fails', () => new Response('down', { status: 500 })],
		["isn't an ADR list", () => Response.json([])]
	])('carries on with no ADRs when their read %s, and logs it', async (_, answer) => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		adrAnswer = answer;
		const other = criteriaNamed('smp-rule');
		criteriaAnswer = () => Response.json({ release: {}, criteria: [other] });
		const data = await freshRead((url) => {
			if (url.endsWith('/adars')) return Response.json({ adars: [served] });
			if (url.endsWith('/cdrs'))
				return Response.json({ file: { uploadedAt: null }, cdrs: [invented] });
			return Response.json({ classes: [] });
		});
		expect(data.adrs).toEqual([]);
		expect(data.adars).toEqual([served]);
		expect(data.cdrs).toEqual([invented]);
		expect(data.navCriteria).toEqual([other]);
		expect(error).toHaveBeenCalledOnce();
		error.mockRestore();
	});
});

describe('reading the CMS', () => {
	const env = CMS_ENV;
	const TOKEN = env.CMS_API_TOKEN;
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('asks every routing read once, at the guarded path with the token, and nothing else', async () => {
		const { asked, fetcher } = cms(served);
		const { watch, navigation } = await fresh();
		const { flights } = await watch(fetcher, env, session, now, 'reads');
		const index = await navigation(fetcher, env);

		expect(flights[0]?.settlement).toMatchObject({ issue: 'reroute', route: { id: 'SMP-1' } });
		expect(index.airports.get('KSMC')).toEqual(airport);
		const byUrl = (a: { url: string }, b: { url: string }) => (a.url < b.url ? -1 : 1);
		expect(asked.sort(byUrl)).toEqual(
			// The fix the one route names is asked for as the navigation data is read, and the one the
			// flight files before it is listed.
			[...Object.keys(bodies), 'fixes?ids=SMPCA', 'fixes?ids=SMPXX']
				.map((name) => ({ url: urlOf(name), authorization: `Bearer ${TOKEN}` }))
				.sort(byUrl)
		);
	});

	describe('the airports read', () => {
		/** A Worker just started, whose airports read answers as `airports` says by then. */
		async function started() {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(now);
			const state = { airports: () => served('airports') };
			const { fetcher } = cms((name) => (name === 'airports' ? state.airports() : served(name)));
			const { watch, navigation, page } = await fresh();
			return {
				state,
				lists: () => watch(fetcher, env, session, new Date(), 'airports'),
				held: async () => [...(await navigation(fetcher, env)).airports.keys()],
				page: () => page(fetcher, env)
			};
		}
		const down = () => new Response('', { status: 500 });

		it('serves the copy kept when it fails after an hour', async () => {
			logged();
			const { state, lists } = await started();
			const first = await lists();
			expect(first.flights).toHaveLength(1);
			state.airports = down;
			vi.setSystemTime(now.getTime() + 61 * 60 * 1000);
			expect((await lists()).flights).toEqual(first.flights);
		});

		it('leaves the page without flights when it fails with nothing kept', async () => {
			logged();
			const { state, lists, page } = await started();
			state.airports = down;
			await expect(lists()).rejects.toThrow(`500 for ${ROUTING}airports`);
			expect(await page()).toMatchObject({ signedIn: true, watch: null });
		});

		it('gives the map its airports once it answers, without waiting for the hour', async () => {
			logged();
			const { state, held } = await started();
			state.airports = down;
			expect(await held()).toEqual([]);
			state.airports = () => served('airports');
			expect(await held()).toEqual(['KSMC', 'KIND']);
		});
	});

	it('fails the load when the token is missing, with no sample routes, and says so in the log', async () => {
		const log = logged();
		const { asked, fetcher } = cms(served);
		const { watch, page } = await fresh();
		const noToken = { ROUTES_SOURCE: 'cms' };

		await expect(watch(fetcher, noToken, session, now, 'no-token')).rejects.toThrow(
			'CMS_API_TOKEN'
		);
		// What the page shows "We couldn't load the flights to watch" for.
		expect(await page(fetcher, noToken)).toEqual({
			signedIn: true,
			openAll: false,
			sample: false,
			watch: null,
			searchLink: '/routing/search'
		});
		expect(log()).toContain('CMS_API_TOKEN is not set');
		expect(asked.filter(({ url }) => url.includes('/api/routing/'))).toEqual([]);
	});

	it('fails the load when the token is refused and no copy is held, without logging the token', async () => {
		const log = logged();
		const { fetcher } = cms(refused);
		const { watch, page } = await fresh();

		await expect(watch(fetcher, env, session, now, 'refused')).rejects.toThrow('401');
		expect(await page(fetcher, env)).toMatchObject({ sample: false, watch: null });
		expect(log()).toContain('CMS refused CMS_API_TOKEN (401)');
		expect(log()).not.toContain(TOKEN);
	});

	const LOOKUP = `${ROUTING}fixes?ids=`;
	/** The names each lookup sent asked for, in order of name. */
	const lookups = (asked: { url: string }[]) =>
		asked
			.filter(({ url }) => url.startsWith(LOOKUP))
			.map(({ url }) => decodeURIComponent(url.slice(LOOKUP.length)).split(',').sort());
	/** An invented ADAR, ADR with a crossing line, and CDR, with an airway and a procedure. */
	const ref = (fix: string) => ({ fix, region: 'X1' });
	const named: Record<string, unknown> = {
		adars: { adars: [{ routeString: '..SMPRA..SMPRB.SMPV7.SMPRE..' }] },
		adrs: {
			adrs: [
				{
					lowerAltitude: 0,
					upperAltitude: 99900,
					routeString: '.SMPDP7.SMPRA..SMPRG..',
					silentRouteString: null,
					transitionFixes: [{ fix: 'SMPRH' }],
					crossingLines: [
						{
							transitionFix: 'SMPRI',
							routeList: { kind: 'required', routes: [{ type: 'DP', id: 'SMPDP5' }] }
						}
					]
				}
			]
		},
		cdrs: { file: { uploadedAt: null }, cdrs: [{ routeString: 'KIND SMPRZ KORD' }] },
		airways: { airways: [{ id: 'SMPV7', fixes: ['SMPRB', 'SMPRC', 'SMPRE'].map(ref) }] },
		'departure-procedures': {
			procedures: [{ id: 'SMPDP5', commonRoute: [ref('SMPRJ')], transitions: [] }]
		}
	};
	const naming = (name: string) => (name in named ? Response.json(named[name]) : served(name));

	it('asks for the fixes the routes name, once an hour, and reads no fix list', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(now);
		const { asked, fetcher } = cms(naming);
		const { navigation } = await fresh();
		await navigation(fetcher, env);
		await navigation(fetcher, env);

		const wanted = [
			// Filed as a procedure's name, which nothing holds, and the fix it is named for.
			['SMPDP', 'SMPDP7'],
			// The ADAR's, with the fix its airway passes.
			['SMPRA', 'SMPRB', 'SMPRC', 'SMPRE'],
			// The ADR's own, its transition fix, and its line's fix.
			['SMPRG', 'SMPRH', 'SMPRI'],
			// The procedure its line's route list names: its fix, and the one it is named for.
			['SMPRJ']
		];
		// `SMPDP` is also what `SMPDP5` is named for. The CDR's `SMPRZ` is not asked for.
		expect(lookups(asked)).toEqual([wanted.flat().sort()]);
		expect(asked.filter(({ url }) => url.includes('inArea'))).toEqual([]);

		vi.setSystemTime(now.getTime() + 61 * 60 * 1000);
		await navigation(fetcher, env);
		expect(lookups(asked)).toHaveLength(2);
	});

	it('leaves the names of a failed first lookup to be asked again', async () => {
		logged();
		vi.spyOn(console, 'log').mockImplementation(() => {});
		let down = true;
		const { asked, fetcher } = cms((name) =>
			down && name.startsWith('fixes?') ? new Response('', { status: 500 }) : naming(name)
		);
		const { navigation } = await fresh();
		const { lookUpFixes } = await import('../src/lib/server/routes-api');
		const index = await navigation(fetcher, env);
		down = false;
		await lookUpFixes(fetcher, env, index, ['SMPRA']);

		expect(lookups(asked).at(-1)).toEqual(['SMPRA']);
	});

	it('reads the rest of the navigation data when the routes cannot be read', async () => {
		const log = logged();
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const { asked, fetcher } = cms((name) =>
			name === 'adars' ? new Response('', { status: 500 }) : served(name)
		);
		const { navigation } = await fresh();
		const index = await navigation(fetcher, env);

		expect(index.airports.get('KSMC')).toEqual(airport);
		expect(lookups(asked)).toEqual([]);
		expect(log()).toContain('Routes unavailable');
	});

	it('reads the routes once when the watch list reads them beside it', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const { asked, fetcher } = cms(served);
		const { watch } = await fresh();
		// The ADARs come last, after the navigation data's own reads are in.
		const slow = (async (url: string, init?: RequestInit) => {
			if (url.endsWith('/adars')) await new Promise((resolve) => setTimeout(resolve));
			return fetcher(url, init);
		}) as typeof fetch;
		await watch(slow, env, session, now, 'once');

		expect(asked.filter(({ url }) => url === urlOf('adars'))).toHaveLength(1);
	});

	it('draws without airports when only that read fails', async () => {
		const log = logged();
		const fix = { fix: 'SMPCA', region: 'X1', kind: 'WAYPOINT', latitude: 38, longitude: -86 };
		const { fetcher } = cms((name) => {
			if (name === 'airports') return new Response('', { status: 500 });
			return name === 'fixes?ids=SMPCA' ? Response.json({ fixes: [fix] }) : served(name);
		});
		const { navigation } = await fresh();
		const index = await navigation(fetcher, env);

		expect(index.named.get('SMPCA')).toEqual([fix]);
		expect(index.airports.size).toBe(0);
		expect(log()).toContain('Airports unavailable');
	});

	it('keeps the last good copy when the token is refused later, and logs the refusal', async () => {
		const log = logged();
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(now);
		let answer = served;
		const { fetcher } = cms((name) => answer(name));
		const { watch } = await fresh();
		const first = await watch(fetcher, env, session, now, 'copy');

		answer = refused;
		vi.setSystemTime(now.getTime() + 6 * 60 * 1000);
		const later = await watch(fetcher, env, session, new Date(), 'copy');

		expect(first.flights[0]?.settlement).toMatchObject({ route: { id: 'SMP-1' } });
		expect(later.flights).toEqual(first.flights);
		expect(log()).toContain('CMS refused CMS_API_TOKEN (401)');
		expect(log()).not.toContain(TOKEN);
	});
});
