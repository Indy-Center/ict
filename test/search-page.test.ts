// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { page } from '$app/state';
import { routeName } from '$lib/routing/wording';
import { load as loadRouting } from '../src/routes/routing/+page.server';
import RoutingPage from '../src/routes/routing/+page.svelte';
import { load } from '../src/routes/routing/search/+page.server';
import SearchPage from '../src/routes/routing/search/+page.svelte';

vi.mock('$app/state', () => ({ page: { url: new URL('https://tools.example/') } }));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidate: vi.fn() }));

/** Opens the search at this address, on the invented sample routes. */
async function shown(query: string) {
	const url = new URL(`https://tools.example/routing/search${query}`);
	page.url = url as typeof page.url;
	const data = (await load({ url, fetch, platform: undefined } as never))!;
	return { data, ...render(SearchPage, { props: { data } } as never) };
}
const show = async (query: string) => (await shown(query)).data;

describe('the route search page', () => {
	it('lists the routes found, each named as a row names a route, and says they are samples', async () => {
		const data = await show('?demo');
		expect(screen.getByRole('heading', { level: 1, name: 'Route search' })).toBeInTheDocument();
		expect(screen.getByText('Sample routes')).toBeInTheDocument();
		const table = screen.getByRole('table', { name: /^Routes 1 to/ });
		expect(within(table).getAllByRole('rowheader')).toHaveLength(data.routes.length);
		expect(within(table).getAllByText(routeName(data.routes[0]))[0]).toBeInTheDocument();
		expect(screen.getByText(/routes match$/)).toHaveTextContent(`${data.total} routes match`);
		// The demo's stand-in goes with every link.
		expect(screen.getByRole('link', { name: 'Back to Routing' })).toHaveAttribute(
			'href',
			'/routing?demo='
		);
	});

	it('opens a route in SkyVector: an ADR from its departure, a route of several airports once one is searched for', async () => {
		const sky = (text: string) => `https://skyvector.com/?fpl=${encodeURIComponent(text)}`;
		const link = (route: string) =>
			screen.queryByRole('link', { name: `${route} (opens in a new tab)` });
		const { unmount } = await shown('?demo&departure=KIND');
		// No arrival to end at.
		expect(link('SMPDP7 SMPGA')).toHaveAttribute('href', sky('KIND SMPDP7 SMPGA'));
		// It serves two arrivals, and the search names neither.
		expect(screen.getByText('SMPAA SMPAB SMPAR1')).toBeInTheDocument();
		expect(link('SMPAA SMPAB SMPAR1')).not.toBeInTheDocument();
		unmount();
		await shown('?demo&departure=KIND&arrival=MDW');
		expect(link('SMPAA SMPAB SMPAR1')).toHaveAttribute('href', sky('KIND SMPAA SMPAB SMPAR1 KMDW'));
	});

	it('copies the route a silent record gives, but never the word DIRECT', async () => {
		await show('?demo&arrival=KIND&source=adar');
		const row = (id: string) => within(screen.getByText(`ADAR ${id}`).closest('tr')!);
		const given = row('SAMPLE-CMH-IND-1');
		expect(given.getByRole('link', { name: /^SMPHA SMPHB SMPHC / })).toBeInTheDocument();
		expect(given.getByRole('button', { name: /^Copy/ })).toBeInTheDocument();
		const direct = row('SAMPLE-SDF-IND-1');
		expect(direct.getByRole('link', { name: /^DIRECT / })).toHaveAttribute(
			'href',
			`https://skyvector.com/?fpl=${encodeURIComponent('KSDF KIND')}`
		);
		expect(direct.queryByRole('button')).not.toBeInTheDocument();
	});

	it('names the classes of each route, an excluded one as not it', async () => {
		const data = await show('?demo&arrival=MDW&source=adar');
		const classesOf = (id: string) =>
			within(screen.getByText(`ADAR ${id}`).closest('tr')!).getAllByRole('cell')[4];
		expect(classesOf('SAMPLE-IND-MDW-1')).toHaveTextContent(/^Any, not SMPPROP$/);
		expect(classesOf('SAMPLE-IND-ORD-1')).toHaveTextContent(/^SMPJET$/);
		expect(classesOf('SAMPLE-IND-ORD-2')).toHaveTextContent(/^Any$/);

		cleanup();
		const classes = [
			{ facility: 'ZYY', id: 'SMPOUT1', isExcluded: true },
			{ facility: 'ZYY', id: 'SMPIN1', isExcluded: false },
			{ facility: 'ZYY', id: 'SMPIN2', isExcluded: false },
			{ facility: 'ZYY', id: 'SMPOUT2', isExcluded: true }
		];
		const routes = [{ ...data.routes[0], id: 'SMPBOTH', classes }];
		render(SearchPage, { props: { data: { ...data, routes } } } as never);
		expect(classesOf('SMPBOTH')).toHaveTextContent(/^SMPIN1 SMPIN2, not SMPOUT1, not SMPOUT2$/);
	});

	it("names each route's criteria by id, and a CDR's FAA equipment number, with no filter for either", async () => {
		const data = await show('?demo');
		expect(screen.queryByRole('combobox', { name: 'Navigation' })).not.toBeInTheDocument();
		cleanup();

		const one = (id: string, extra: object) => ({
			...data.routes[0],
			id,
			source: 'adar',
			...extra
		});
		const routes = [
			one('SMPTWO', { criteria: ['SMPQ 7', 'SMPN'], navEquipment: null }),
			one('SMPNONE', { criteria: [], navEquipment: null }),
			one('SMPCDR2', { source: 'cdr', label: 'SMPCDR2', criteria: [], navEquipment: 2 }),
			one('SMPCDR0', { source: 'cdr', label: 'SMPCDR0', criteria: [], navEquipment: null })
		];
		render(SearchPage, { props: { data: { ...data, routes } } } as never);
		const navigationOf = (name: string) =>
			within(screen.getByText(name).closest('tr')!).getAllByRole('cell')[5];
		expect(navigationOf('ADAR SMPTWO')).toHaveTextContent(/^SMPQ 7, SMPN$/);
		expect(navigationOf('ADAR SMPNONE')).toHaveTextContent(/^None$/);
		expect(navigationOf('CDR SMPCDR2')).toHaveTextContent(/^2$/);
		// The FAA's file doesn't say.
		expect(navigationOf('CDR SMPCDR0')).toHaveTextContent(/^None$/);
	});

	it("lists two centers' routes that are alike in all but whose they are", async () => {
		const data = await show('?demo&arrival=MDW&source=adar');
		cleanup();
		const routes = ['ZXX', 'ZYY'].map((artcc) => ({ ...data.routes[0], id: 'SMPSAME', artcc }));
		render(SearchPage, { props: { data: { ...data, routes } } } as never);
		expect(screen.getAllByText('ADAR SMPSAME')).toHaveLength(2);
	});

	it('fills the form from the address, and says when nothing fits', async () => {
		await show('?departure=sma&text=NOSUCHFIXANYWHERE&source=cdr&altitude=FL350');
		expect(screen.getByRole('textbox', { name: /^Departure/ })).toHaveValue('KSMA');
		expect(screen.getByRole('textbox', { name: /^Route contains/ })).toHaveValue(
			'NOSUCHFIXANYWHERE'
		);
		expect(screen.getByRole('combobox', { name: 'Source' })).toHaveValue('cdr');
		expect(screen.getByRole('textbox', { name: /^Altitude/ })).toHaveValue('FL350');
		expect(screen.getByRole('heading', { name: 'No routes match' })).toBeInTheDocument();
		expect(screen.queryByRole('table')).not.toBeInTheDocument();
	});
});

describe('the link to the route search', () => {
	it('is on /routing for a member on no position', async () => {
		const url = new URL('https://tools.example/routing?demo=none');
		page.url = url as typeof page.url;
		const cookies = { get: () => undefined };
		const depends = () => {};
		const event = { url, fetch, platform: undefined, locals: { session: null }, cookies, depends };
		render(RoutingPage, { props: { data: await loadRouting(event as never) } } as never);
		expect(screen.getByRole('link', { name: 'Route search' })).toHaveAttribute(
			'href',
			'/routing/search?demo'
		);
	});
});
