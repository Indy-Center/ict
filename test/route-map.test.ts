// @vitest-environment jsdom
import tokens from '@indy-center/centerline-tokens/tokens.json';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from '../src/routes/routing/+page.svelte';
import { CHIME_DELAY_MS, chime } from '../src/lib/routing/alerts';
import type { RouteMapData } from '../src/lib/routing/path';

vi.mock('$app/state', () => ({ page: { url: new URL('https://tools.example/routing') } }));

// jsdom has no Web Audio: count the chimes instead of playing them.
vi.mock('../src/lib/routing/alerts', async (original) => ({
	...(await original<typeof import('../src/lib/routing/alerts')>()),
	chime: vi.fn()
}));

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.mocked(chime).mockClear();
	localStorage.clear();
	sessionStorage.clear();
});

// Invented values throughout.
const FILED = 'SMPQA SMPQB';
const GIVEN = 'SMPRA SMPRB';
const LOW = 'SMPSA SMPSB';
const CODED = 'SMPTA SMPTB';
const LINED = 'SMPUA SMPUB';

const FAILED = "The map couldn't be loaded.";

const others = [
	{ id: 'LOW', source: 'adar', label: null, text: LOW, notes: [] },
	{ id: 'SMPCODE1', source: 'cdr', label: 'SMPCODE1', text: CODED, notes: [] },
	{ id: 'SMPADRX', source: 'adr', label: 'SMPADRX · line DL950', text: LINED, notes: [] }
];

const flight = {
	callsign: 'TST9',
	departure: 'KIND',
	arrival: 'KORD',
	aircraftType: 'B738',
	altitude: 36000,
	filedRoute: FILED,
	status: 'ground',
	settlement: {
		kind: 'issue',
		issue: 'reroute',
		filed: null,
		route: { id: 'T', source: 'adar', text: GIVEN, label: null },
		note: null
	},
	navBasis: { departure: 'shown', arrival: 'shown', pointToPoint: 'shown' },
	unchecked: [],
	others
};
/** A flight with nothing to give: it goes in the Valid list. */
const valid = {
	...flight,
	settlement: { kind: 'valid', reason: 'no-route', filed: null, route: null }
};

/** A map with each route's names as its points, and one line the first route crosses. */
function mapOf(routes: string[]): RouteMapData {
	return {
		available: true,
		routes: routes.map((text, r) => ({
			points: text.split(' ').map((name, i) => ({
				name,
				latitude: 38 + i,
				longitude: -86 + r + i,
				inView: true,
				dashed: false
			})),
			missed: []
		})),
		lines: [
			{
				id: 'DL950',
				artcc: 'ZYY',
				adr: 'SMPADRX',
				points: [
					{ latitude: 38.5, longitude: -86 },
					{ latitude: 38.5, longitude: -85 }
				],
				crossing: { latitude: 38.5, longitude: -85.5 }
			}
		]
	};
}

/** `GET /routing/map`, stubbed: `asked` has the routes of each read, in order. */
function stubMap() {
	const asked: string[][] = [];
	const answer = { next: null as Promise<Response> | null };
	const stub = vi.fn((input: string) => {
		const url = new URL(input, 'https://tools.example');
		if (url.pathname !== '/routing/map') throw new Error(`Not stubbed: ${input}`);
		const routes = url.searchParams.getAll('route');
		asked.push(routes);
		const held = answer.next;
		answer.next = null;
		return held ?? Promise.resolve(Response.json(mapOf(routes)));
	});
	vi.stubGlobal('fetch', stub);
	return { asked, answer };
}

/** Opens or closes a disclosure as a press on its summary does in a browser. */
async function toggle(details: HTMLDetailsElement, open = true) {
	details.open = open;
	details.dispatchEvent(new Event('toggle'));
	await tick();
}
const rowOf = () => screen.getByText('TST9').closest('details')!;
const mapBox = () => screen.getByText('Route map').closest('details')!;

const propsFor = (shown: object, list: 'flights' | 'valid') =>
	({
		data: {
			signedIn: true,
			sample: false,
			watch: {
				scope: { kind: 'all', staffed: [] },
				flights: [],
				valid: [],
				cdrFile: { uploadedAt: null },
				[list]: [shown]
			}
		}
	}) as never;

/** The page with one flight, its row and its map open. */
async function open(shown: object = flight, list: 'flights' | 'valid' = 'flights') {
	const page = render(Page, { props: propsFor(shown, list) } as never);
	await toggle(rowOf());
	await toggle(mapBox());
	return page;
}

const drawing = () => within(mapBox()).findByRole('img');
/**
 * The picker of the route to draw. By way of `unknown`: the Workers runtime types add an `Element`
 * of their own to the browser's, and the two disagree.
 */
const picker = () =>
	within(mapBox()).getByRole('combobox', {
		name: 'Route to draw'
	}) as unknown as HTMLSelectElement;
const options = () => [...picker().options];
/** One of the flight's other routes in the picker, by its label. */
const option = (name: string) =>
	options().findLast((item) => item.value !== '' && item.text.trim() === name)!;
/** The first option: what the map draws with nothing picked. */
const standing = () => options()[0];
const choose = (item: HTMLOptionElement) =>
	fireEvent.change(picker(), { target: { value: item.value } });
/** The other route picked, by its label; none when the first option is chosen. */
const picked = () => (picker().value === '' ? [] : [picker().selectedOptions[0].text.trim()]);
const key = () =>
	within(mapBox())
		.getAllByRole('listitem')
		.map((item) => item.textContent?.trim().replace(/\s+/g, ' '));
/** The fixes named on the drawing. */
const drawn = (svg: HTMLElement) =>
	[...svg.querySelectorAll('text')].map((text) => text.textContent?.trim());
const spinner = () => within(mapBox()).queryByText('Loading the map');

describe('route map', () => {
	it('has no picker for a flight with no other routes', async () => {
		const { asked } = stubMap();
		await open({ ...flight, others: [] });
		await drawing();
		expect(within(mapBox()).queryByRole('combobox')).not.toBeInTheDocument();
		expect(asked).toEqual([[FILED, GIVEN]]);
	});

	it('lists the route to give, then each other route by its label, with none picked', async () => {
		stubMap();
		await open();
		const labels = () => options().map((item) => item.text.trim());
		const all = ['ADAR T', 'ADAR LOW', 'CDR SMPCODE1', 'ADR SMPADRX · line DL950'];
		// Before the first answer too, so the drawing arrives under it.
		expect(labels()).toEqual(all);
		await drawing();
		expect(labels()).toEqual(all);
		expect(picked()).toEqual([]);
		expect(key()).toEqual(['Filed', 'ADAR T']);
	});

	it('starts with "Filed only" for a flight with no route to give', async () => {
		stubMap();
		await open(valid, 'valid');
		await drawing();
		expect(standing().text.trim()).toBe('Filed only');
		expect(picked()).toEqual([]);
	});

	it('draws the picked route in place of the route to give, and names it in the key', async () => {
		const { asked } = stubMap();
		await open();
		const colorOf = (svg: HTMLElement) =>
			svg.querySelectorAll('polyline')[1].getAttribute('stroke');
		const given = colorOf(await drawing());
		await choose(option('CDR SMPCODE1'));
		await waitFor(() => expect(key()).toEqual(['Filed', `CDR SMPCODE1 ${CODED}`]));
		expect(asked).toEqual([
			[FILED, GIVEN],
			[FILED, CODED]
		]);
		expect(picked()).toEqual(['CDR SMPCODE1']);
		expect(drawn(await drawing())).toEqual(['SMPQA', 'SMPQB', 'SMPTA', 'SMPTB']);
		expect(colorOf(await drawing())).toBe(given);
		expect(
			within(mapBox()).getByRole('link', { name: `${CODED} (opens in a new tab)` })
		).toHaveAttribute('href', 'https://skyvector.com/?fpl=KIND%20SMPTA%20SMPTB%20KORD');
		// The row still gives the route it gave.
		expect(within(rowOf().querySelector('dl')!).getByText(GIVEN)).toBeInTheDocument();
		expect(within(rowOf().querySelector('summary')!).getByText('ADAR T')).toBeInTheDocument();
	});

	it('never chimes for a pick', async () => {
		vi.useFakeTimers();
		stubMap();
		await open();
		await drawing();
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		await vi.advanceTimersByTimeAsync(CHIME_DELAY_MS + 1000);
		expect(chime).not.toHaveBeenCalled();
	});

	it('names a picked route that is also the route to give, and links it', async () => {
		const { asked, answer } = stubMap();
		const same = { id: 'T', source: 'adar', label: null, text: GIVEN, notes: [] };
		await open({ ...flight, others: [same, ...others] });
		await drawing();
		await choose(option('ADAR T'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR T ${GIVEN}`]));
		expect(
			within(mapBox()).getByRole('link', { name: `${GIVEN} (opens in a new tab)` })
		).toBeInTheDocument();
		expect(asked).toHaveLength(1);
		// A pick that fails after it goes back to it.
		answer.next = Promise.reject(new Error('offline'));
		await choose(option('ADAR LOW'));
		await within(mapBox()).findByText(FAILED);
		expect(picked()).toEqual(['ADAR T']);
		expect(key()).toEqual(['Filed', `ADAR T ${GIVEN}`]);
		await choose(standing());
		await waitFor(() => expect(key()).toEqual(['Filed', 'ADAR T']));
		expect(within(mapBox()).queryByText(FAILED)).not.toBeInTheDocument();
	});

	it('names the routes as the latest refresh does', async () => {
		const { asked } = stubMap();
		const { rerender } = await open();
		await drawing();
		const route = { ...flight.settlement.route, id: 'U' };
		const renamed = { ...flight, settlement: { ...flight.settlement, route } };
		await rerender(propsFor(renamed, 'flights'));
		await waitFor(() => expect(key()).toEqual(['Filed', 'ADAR U']));
		expect((await drawing()).getAttribute('aria-label')).toContain('ADAR U');
		expect(asked).toHaveLength(1);
	});

	it('goes back to the route to give when the first option is chosen', async () => {
		const { asked } = stubMap();
		await open();
		await drawing();
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		await choose(standing());
		await waitFor(() => expect(key()).toEqual(['Filed', 'ADAR T']));
		expect(asked.at(-1)).toEqual([FILED, GIVEN]);
		expect(picked()).toEqual([]);
	});

	it('replaces the picked route when a second one is picked', async () => {
		const { asked } = stubMap();
		await open();
		await drawing();
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		await choose(option('CDR SMPCODE1'));
		await waitFor(() => expect(key()).toEqual(['Filed', `CDR SMPCODE1 ${CODED}`]));
		expect(asked.at(-1)).toEqual([FILED, CODED]);
		expect(picked()).toEqual(['CDR SMPCODE1']);
	});

	it('keeps the earlier drawing, and shows no spinner, while a picked route is read', async () => {
		const { answer } = stubMap();
		await open();
		expect(spinner()).toBeInTheDocument();
		const before = await drawing();
		expect(spinner()).not.toBeInTheDocument();

		const late = Promise.withResolvers<Response>();
		answer.next = late.promise;
		await choose(option('ADAR LOW'));
		expect(picked()).toEqual(['ADAR LOW']);
		expect(await drawing()).toBe(before);
		expect(drawn(before)).toEqual(['SMPQA', 'SMPQB', 'SMPRA', 'SMPRB']);
		expect(key()).toEqual(['Filed', 'ADAR T']);
		expect(spinner()).not.toBeInTheDocument();

		late.resolve(Response.json(mapOf([FILED, LOW])));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		// The same drawing, redrawn: never taken out of the page.
		expect(await drawing()).toBe(before);
	});

	it('draws the last route picked, whichever read answers last', async () => {
		const { answer } = stubMap();
		await open();
		await drawing();
		const slow = Promise.withResolvers<Response>();
		answer.next = slow.promise;
		await choose(option('ADAR LOW'));
		await choose(option('CDR SMPCODE1'));
		await waitFor(() => expect(key()).toEqual(['Filed', `CDR SMPCODE1 ${CODED}`]));
		slow.resolve(Response.json(mapOf([FILED, LOW])));
		await new Promise((done) => setTimeout(done));
		expect(key()).toEqual(['Filed', `CDR SMPCODE1 ${CODED}`]);
		expect(drawn(await drawing())).toContain('SMPTA');
	});

	it('leaves the earlier drawing and nothing picked when the read fails', async () => {
		const { asked, answer } = stubMap();
		await open();
		const before = await drawing();
		answer.next = Promise.resolve(new Response(null, { status: 500 }));
		await choose(option('ADAR LOW'));
		const words = await within(mapBox()).findByText("The map couldn't be loaded.");
		expect(await drawing()).toBe(before);
		expect(before.compareDocumentPosition(words)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
		expect(drawn(before)).toEqual(['SMPQA', 'SMPQB', 'SMPRA', 'SMPRB']);
		expect(key()).toEqual(['Filed', 'ADAR T']);
		expect(picked()).toEqual([]);
		// What is drawn is not read again.
		expect(asked).toHaveLength(2);

		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		expect(within(mapBox()).queryByText("The map couldn't be loaded.")).not.toBeInTheDocument();
	});

	it('says so when a pick made before the first map arrives fails, and draws the first', async () => {
		const { asked, answer } = stubMap();
		answer.next = new Promise(() => {});
		await open();
		const late = Promise.withResolvers<Response>();
		answer.next = late.promise;
		await choose(option('ADAR LOW'));
		late.reject(new Error('offline'));
		await drawing();
		expect(asked).toEqual([
			[FILED, GIVEN],
			[FILED, LOW],
			[FILED, GIVEN]
		]);
		expect(key()).toEqual(['Filed', 'ADAR T']);
		expect(picked()).toEqual([]);
		expect(within(mapBox()).getByText(FAILED)).toBeInTheDocument();
		// The next pick that works takes the words away.
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		expect(within(mapBox()).queryByText(FAILED)).not.toBeInTheDocument();
	});

	it('goes back to the pick whose route is still drawn when a second read fails', async () => {
		const { answer } = stubMap();
		await open();
		await drawing();
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		answer.next = Promise.reject(new Error('offline'));
		await choose(option('CDR SMPCODE1'));
		await within(mapBox()).findByText("The map couldn't be loaded.");
		expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]);
		expect(picked()).toEqual(['ADAR LOW']);
	});

	it('draws the picked route as the second line of a flight with no route to give', async () => {
		const { asked } = stubMap();
		await open(valid, 'valid');
		expect((await drawing()).querySelectorAll('polyline')).toHaveLength(1);
		expect(key()).toEqual(['Filed']);
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		expect((await drawing()).querySelectorAll('polyline')).toHaveLength(2);
		expect(asked).toEqual([[FILED], [FILED, LOW]]);
	});

	it('keeps the crossing lines on, and the ring, when a route is picked', async () => {
		stubMap();
		await open();
		await drawing();
		await fireEvent.click(
			within(mapBox()).getByRole('switch', { name: 'Show ADR crossing lines' })
		);
		expect((await drawing()).querySelector('[data-crossing="DL950"]')).toBeInTheDocument();
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		expect((await drawing()).querySelector('[data-crossing="DL950"]')).toBeInTheDocument();
	});

	it.each([
		['map', mapBox],
		['row', rowOf]
	])('forgets the pick when the %s is closed', async (_, box) => {
		stubMap();
		await open();
		await drawing();
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		await toggle(box(), false);
		await toggle(box(), true);
		await drawing();
		expect(picked()).toEqual([]);
		expect(key()).toEqual(['Filed', 'ADAR T']);
	});

	it('keeps the crossing lines on, but not the pick, when the row is closed', async () => {
		stubMap();
		await open();
		await drawing();
		const lines = () =>
			within(mapBox()).getByRole('switch', { name: 'Show ADR crossing lines' }) as HTMLInputElement;
		await fireEvent.click(lines());
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		await toggle(rowOf(), false);
		await toggle(rowOf(), true);
		expect((await drawing()).querySelector('[data-crossing="DL950"]')).toBeInTheDocument();
		expect(lines()).toBeChecked();
		expect(picked()).toEqual([]);
	});

	it('forgets the pick when the row is closed and the map cannot be read again', async () => {
		const { answer } = stubMap();
		await open();
		await drawing();
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		answer.next = Promise.reject(new Error('offline'));
		await toggle(rowOf(), false);
		await toggle(rowOf(), true);
		await within(mapBox()).findByText(FAILED);
		expect(picked()).toEqual([]);
		expect(within(mapBox()).queryByRole('img')).not.toBeInTheDocument();
	});

	it('keeps the pick, and reads nothing again, when the page refreshes', async () => {
		const { asked } = stubMap();
		const { rerender } = await open();
		await drawing();
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		await rerender(propsFor(structuredClone(flight), 'flights'));
		await tick();
		expect(picked()).toEqual(['ADAR LOW']);
		expect(asked).toHaveLength(2);
	});

	describe('a route with no fix in it', () => {
		const direct = { id: 'D', source: 'adar', label: null, text: '', notes: [] };

		it('is drawn as the route to give', async () => {
			const { asked } = stubMap();
			await open({ ...flight, settlement: { ...flight.settlement, route: direct } });
			await drawing();
			expect(asked).toEqual([[FILED, '']]);
			expect(key()).toEqual(['Filed', 'ADAR D']);
		});

		it('can be picked, named DIRECT in the key, and left again', async () => {
			const { asked } = stubMap();
			await open({ ...flight, others: [direct, ...others] });
			await drawing();
			await choose(option('ADAR D'));
			await waitFor(() => expect(key()).toEqual(['Filed', 'ADAR D DIRECT']));
			expect(picked()).toEqual(['ADAR D']);
			expect(asked.at(-1)).toEqual([FILED, '']);
			await choose(standing());
			await waitFor(() => expect(key()).toEqual(['Filed', 'ADAR T']));
		});

		it('is still picked when the next pick cannot be read', async () => {
			const { answer } = stubMap();
			await open({ ...flight, others: [direct, ...others] });
			await drawing();
			await choose(option('ADAR D'));
			await waitFor(() => expect(key()).toEqual(['Filed', 'ADAR D DIRECT']));
			answer.next = Promise.reject(new Error('offline'));
			await choose(option('ADAR LOW'));
			await within(mapBox()).findByText(FAILED);
			expect(picked()).toEqual(['ADAR D']);
		});
	});

	/** Each line of the drawing as its points. */
	const linesOf = (svg: HTMLElement) =>
		[...svg.querySelectorAll('polyline')].map((line) =>
			line
				.getAttribute('points')!
				.split(' ')
				.map((pair) => pair.split(',').map(Number))
		);
	const inBox = ([x, y]: number[]) => x >= 0 && x <= 640 && y >= 0 && y <= 400;
	const point = (name: string, latitude: number, longitude: number, inView = true) => ({
		name,
		latitude,
		longitude,
		inView,
		dashed: false
	});
	/** Answers the next read with these routes' points, and no crossing lines. */
	const answerWith = (...routes: ReturnType<typeof point>[][]) =>
		Promise.resolve(
			Response.json({
				available: true,
				routes: routes.map((points) => ({ points, missed: [] })),
				lines: []
			})
		);
	const near = [point('SMPNA', 38, -86), point('SMPNB', 39, -85)];

	it('fits the view to the points in view, and names no other', async () => {
		const { answer } = stubMap();
		answer.next = answerWith([...near, point('SMPFA', 45, -120, false)]);
		await open({ ...flight, others: [] });
		const svg = await drawing();
		const [[first, second, far]] = linesOf(svg);
		// The two in view span the drawing's height, less its edge.
		expect(Math.abs(first[1] - second[1])).toBeCloseTo(328, 0);
		expect([first, second].every(inBox)).toBe(true);
		// The line goes on to the far point, past the edge, which cuts it.
		expect(inBox(far)).toBe(false);
		expect(drawn(svg)).toEqual(['SMPNA', 'SMPNB']);
		expect(svg.querySelectorAll('circle')).toHaveLength(2);
	});

	it('fits a picked route by its points in view as well', async () => {
		const { answer } = stubMap();
		await open();
		await drawing();
		answer.next = answerWith(near, [point('SMPNC', 36, -86), point('SMPFB', 10, -40, false)]);
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
		const svg = await drawing();
		const [filed, pick] = linesOf(svg);
		expect([...filed, pick[0]].every(inBox)).toBe(true);
		expect(inBox(pick[1])).toBe(false);
		// From SMPNC in the south to SMPNB in the north: both routes' points, and no far one.
		expect(pick[0][1] - filed[1][1]).toBeCloseTo(328, 0);
		expect(drawn(svg)).toEqual(['SMPNA', 'SMPNB', 'SMPNC']);
	});

	it('is 100 nmi across around the only point in view', async () => {
		const { answer } = stubMap();
		// A degree of latitude, 60 nmi, due north of the point in view.
		answer.next = answerWith([point('SMPNA', 38, -86), point('SMPFA', 39, -86, false)]);
		await open({ ...flight, others: [] });
		const [[only, north]] = linesOf(await drawing());
		expect(only).toEqual([320, 200]);
		// 640 across for 100 nmi.
		expect(north[1]).toBeCloseTo(200 - 384, 0);
	});

	it('fits every point when none is in view', async () => {
		const { answer } = stubMap();
		answer.next = answerWith([point('SMPFA', 45, -120, false), point('SMPFB', 46, -119, false)]);
		await open({ ...flight, others: [] });
		const svg = await drawing();
		expect(linesOf(svg)[0].every(inBox)).toBe(true);
		expect(drawn(svg)).toEqual([]);
	});

	it('keeps the box of the drawing when nothing can be placed until a route is picked', async () => {
		const { answer } = stubMap();
		const nothing = { points: [], missed: ['SMPQA'] };
		answer.next = Promise.resolve(
			Response.json({ available: true, routes: [nothing, nothing], lines: [] })
		);
		await open();
		await within(mapBox()).findByText('None of these routes is in the navigation data.');
		const box = () => mapBox().querySelector('svg[viewBox="0 0 640 400"]');
		expect(box()).toBeInTheDocument();
		await choose(option('ADAR LOW'));
		await drawing();
		expect(box()).toBeInTheDocument();
	});

	/** Each route on the drawing: its title, its colours, and its lines with whether each is dashed. */
	const routesOf = (svg: HTMLElement) =>
		[...svg.querySelectorAll('g')].map((group) => {
			const lines = [...group.querySelectorAll('polyline')];
			return {
				title: group.querySelector('title')?.textContent,
				colors: [...new Set(lines.map((line) => line.getAttribute('stroke')))],
				lines: lines.map((line) => ({
					points: line.getAttribute('points')!.split(' ').length,
					dashed: line.hasAttribute('stroke-dasharray')
				}))
			};
		});
	/** Each entry of the key: its words, its swatch's colour and whether the swatch is dashed. */
	const swatches = () =>
		within(mapBox())
			.getAllByRole('listitem')
			.map((item) => {
				const line = item.querySelector('svg line')!;
				return {
					words: item.textContent?.trim().replace(/\s+/g, ' '),
					color: line.getAttribute('stroke'),
					dashed: line.hasAttribute('stroke-dasharray')
				};
			});
	/** A point whose leg in is one whose path isn't held. */
	const unheld = (name: string, latitude: number, longitude: number) => ({
		...point(name, latitude, longitude),
		dashed: true
	});
	const NOT_HELD = 'Path not held';

	it('draws two routes as solid lines of two colours, each with its name', async () => {
		stubMap();
		await open();
		const [filed, given] = routesOf(await drawing());
		expect(filed).toMatchObject({ title: 'Filed', lines: [{ points: 2, dashed: false }] });
		expect(given).toMatchObject({ title: 'ADAR T', lines: [{ points: 2, dashed: false }] });
		expect(filed.colors).toHaveLength(1);
		expect(given.colors).toHaveLength(1);
		expect(filed.colors).not.toEqual(given.colors);
		expect(swatches()).toEqual([
			{ words: 'Filed', color: filed.colors[0], dashed: false },
			{ words: 'ADAR T', color: given.colors[0], dashed: false }
		]);
	});

	it('dashes a leg to a dashed point and no other, in its route’s colour', async () => {
		const { answer } = stubMap();
		// A stand-in point has a dashed leg either side; an arrival's last leg is dashed.
		answer.next = answerWith(
			[...near, unheld('SMPNC', 40, -85), unheld('SMPND', 40, -84), point('SMPNE', 41, -84)],
			[...near, unheld('SMPNF', 41, -85)]
		);
		await open();
		const svg = await drawing();
		const [filed, given] = routesOf(svg);
		expect(filed.lines).toEqual([
			{ points: 2, dashed: false },
			{ points: 3, dashed: true },
			{ points: 2, dashed: false }
		]);
		expect(given.lines).toEqual([
			{ points: 2, dashed: false },
			{ points: 2, dashed: true }
		]);
		expect(filed.colors).toHaveLength(1);
		expect(given.colors).toHaveLength(1);
		// Each line starts where the one before it ends.
		const [first, second, third] = linesOf(svg);
		expect(second[0]).toEqual(first.at(-1));
		expect(third[0]).toEqual(second.at(-1));
		expect(drawn(svg)).toEqual(['SMPNA', 'SMPNB', 'SMPNC', 'SMPND', 'SMPNE', 'SMPNF']);
	});

	it('has "Path not held" in the key only while a leg drawn is dashed', async () => {
		const { answer } = stubMap();
		answer.next = answerWith(near, [...near, unheld('SMPNC', 40, -85)]);
		await open();
		const [filed] = routesOf(await drawing());
		expect(swatches().map(({ words, dashed }) => ({ words, dashed }))).toEqual([
			{ words: 'Filed', dashed: false },
			{ words: 'ADAR T', dashed: false },
			{ words: NOT_HELD, dashed: true }
		]);
		// The muted colour.
		expect(swatches()[2].color).toBe('var(--color-muted-foreground)');
		expect(filed.lines).toEqual([{ points: 2, dashed: false }]);
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
	});

	it('gives a picked route the colour of the route to give, dashed by the same rule', async () => {
		const { answer } = stubMap();
		await open();
		const given = routesOf(await drawing())[1];
		answer.next = answerWith(near, [...near, unheld('SMPNC', 40, -85)]);
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`, NOT_HELD]));
		expect(routesOf(await drawing())[1]).toEqual({
			title: 'ADAR LOW',
			colors: given.colors,
			lines: [
				{ points: 2, dashed: false },
				{ points: 2, dashed: true }
			]
		});
	});

	it('draws the route to give solid when the flight has no filed route text', async () => {
		stubMap();
		await open({ ...flight, filedRoute: '' });
		const routes = routesOf(await drawing());
		expect(routes).toMatchObject([{ title: 'ADAR T', lines: [{ points: 2, dashed: false }] }]);
		expect(swatches()).toEqual([{ words: 'ADAR T', color: routes[0].colors[0], dashed: false }]);
	});

	it('has a colour of its own for each of the four routes the endpoint can answer', async () => {
		const { answer } = stubMap();
		answer.next = answerWith(near, near, near, near);
		await open();
		const colors = routesOf(await drawing()).flatMap((route) => route.colors);
		expect(colors).toHaveLength(4);
		// By the values Centerline gives them: two of its tokens can have one value.
		for (const scheme of [tokens.light, tokens.dark]) {
			const values = new Map(
				Object.entries(scheme.color).map(([name, value]) => [`var(--color-${name})`, value])
			);
			const resolved = colors.map((color) => values.get(color!));
			expect(resolved).not.toContain(undefined);
			expect(new Set(resolved).size).toBe(4);
		}
	});

	it('shows and hides the crossing lines, with a ring only where one is crossed', async () => {
		const { answer } = stubMap();
		const map = mapOf([FILED, GIVEN]);
		const [crossed] = map.lines;
		map.lines = [crossed, { ...crossed, id: 'DL951', crossing: null }];
		answer.next = Promise.resolve(Response.json(map));
		await open();
		const svg = await drawing();
		const lines = () => svg.querySelectorAll('polyline[stroke-dasharray="2 4"]');
		const rings = () =>
			[...svg.querySelectorAll('[data-crossing]')].map((ring) =>
				ring.getAttribute('data-crossing')
			);
		const show = within(mapBox()).getByRole('switch', { name: 'Show ADR crossing lines' });
		expect(lines()).toHaveLength(0);
		expect(rings()).toEqual([]);
		await fireEvent.click(show);
		expect(lines()).toHaveLength(2);
		expect(rings()).toEqual(['DL950']);
		// A crossing line's dots aren't a path that isn't held.
		expect(key()).toEqual(['Filed', 'ADAR T']);
		await fireEvent.click(show);
		expect(lines()).toHaveLength(0);
		expect(rings()).toEqual([]);
	});

	it("draws two centers' lines, and their rings, that share an ADR's id and their own", async () => {
		const { answer } = stubMap();
		const map = mapOf([FILED, GIVEN]);
		const [line] = map.lines;
		map.lines = [line, { ...line, artcc: 'ZXX' }];
		answer.next = Promise.resolve(Response.json(map));
		await open();
		const svg = await drawing();
		const show = within(mapBox()).getByRole('switch', { name: 'Show ADR crossing lines' });
		await fireEvent.click(show);
		expect(svg.querySelectorAll('polyline[stroke-dasharray="2 4"]')).toHaveLength(2);
		expect(svg.querySelectorAll('[data-crossing]')).toHaveLength(2);
	});

	it('lists what is not drawn, beside its route, only when there is something', async () => {
		const { answer } = stubMap();
		const map = mapOf([FILED, GIVEN]);
		map.routes[1].missed = ['SMPZY', 'SMPZZ'];
		answer.next = Promise.resolve(Response.json(map));
		await open();
		await drawing();
		expect(key()).toEqual(['Filed', 'ADAR T Not drawn: SMPZY, SMPZZ.']);
		await choose(option('ADAR LOW'));
		await waitFor(() => expect(key()).toEqual(['Filed', `ADAR LOW ${LOW}`]));
	});

	it('says so when the CMS has no navigation data', async () => {
		const { answer } = stubMap();
		const nothing = { points: [], missed: [] };
		answer.next = Promise.resolve(
			Response.json({ available: false, routes: [nothing, nothing], lines: [] })
		);
		await open();
		await within(mapBox()).findByText('The CMS has no navigation data yet, so nothing is drawn.');
		expect(within(mapBox()).queryByRole('img')).not.toBeInTheDocument();
		expect(key()).toEqual(['Filed', 'ADAR T']);
	});
});
