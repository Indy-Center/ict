<script lang="ts">
	import {
		Alert,
		Button,
		Chip,
		CopyButton,
		EmptyState,
		Field,
		Input,
		Link,
		PageHeader,
		Pagination,
		Select,
		Table,
		Th
	} from '@indy-center/centerline-svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { formatAltitude } from '$lib/routing/flight';
	import { NAVIGATIONS, SOURCES, type FoundRoute, type Navigation } from '$lib/routing/search';
	import { COPIED_ON_LEFT, DIRECT, NEW_TAB, routeName, skyVectorUrl } from '$lib/routing/wording';
	import { APP } from '$lib/tools';

	/*
	 * The route search (the user, 2026-12-27): every route ICT holds, found by whatever is known of
	 * it, for planning an event or researching routes. A page of its own, not a Modal: Centerline
	 * keeps Modal for a short task, and a search's filters belong in an address that can be linked.
	 */
	let { data } = $props();

	const PATH = '/routing/search';

	const SOURCE: Record<(typeof SOURCES)[number], string> = {
		event: 'TMU',
		adar: 'ADAR',
		manual: 'Manual',
		rmt: 'RMT',
		cdr: 'CDR',
		adr: 'ADR'
	};
	const NAVIGATION: Record<Navigation, string> = {
		rnav: 'RNAV',
		'point-to-point': 'General RNAV',
		conventional: 'Conventional'
	};

	/** The dev demo's `?demo`, kept in every link so it isn't lost. */
	const standIn = $derived(
		['demo', 'auditor'].filter((name) => page.url.searchParams.has(name)).map((name) => [name, ''])
	);
	const back = $derived(`/routing${standIn.length ? `?${new URLSearchParams(standIn)}` : ''}`);

	const first = $derived((data.page - 1) * 50 + 1);

	function turnTo(wanted: number) {
		const there = new URLSearchParams(page.url.searchParams);
		there.set('page', String(wanted));
		goto(`${PATH}?${there}`, { keepFocus: true });
	}

	/** The one airport to draw a route from or to: its only one, or the one searched for. */
	const one = (airports: string[], searched?: string) =>
		airports.length === 1 ? airports[0] : airports.find((airport) => airport === searched);

	/**
	 * Where a route opens in SkyVector, or nothing when its airports can't be told. An ADR has no
	 * arrival, so it is drawn from its departure as far as it goes (the user, 2026-12-27).
	 */
	function skyVector(route: FoundRoute): string | null {
		const departure = one(route.departures, data.filters.departure);
		const arrival = route.arrivals.length ? one(route.arrivals, data.filters.arrival) : '';
		if (departure === undefined || arrival === undefined) return null;
		return skyVectorUrl(departure, route.route, arrival).replace(/%20$/, '');
	}

	/** 99,900 ft is the sources' "no upper limit". */
	function altitudes({ altitudes }: FoundRoute): string {
		if (!altitudes) return 'Any';
		const { lower, upper } = altitudes;
		if (lower <= 0 && upper >= 99900) return 'Any';
		if (upper >= 99900) return `${formatAltitude(lower)} and above`;
		if (lower <= 0) return `${formatAltitude(upper)} and below`;
		return `${formatAltitude(lower)} to ${formatAltitude(upper)}`;
	}

	/** The classes it is for, then those it excludes (ict 0034): "Any, not SMPPROP". */
	function classes({ classes }: FoundRoute): string {
		const ids = (excluded: boolean) =>
			classes.filter(({ isExcluded }) => isExcluded === excluded).map(({ id }) => id);
		return [ids(false).join(' ') || 'Any', ...ids(true).map((id) => `not ${id}`)].join(', ');
	}
</script>

<svelte:head>
	<title>Route search | {APP.label} | Indy Center</title>
</svelte:head>

<div class="mx-auto max-w-6xl space-y-6 px-4 py-8">
	<PageHeader title="Route search">
		Every route the routing tool holds. Fill in as much or as little as you know.
		{#snippet actions()}
			<Button variant="secondary" href={back}>Back to Routing</Button>
		{/snippet}
	</PageHeader>

	{#if data.sample}
		<Alert level="caution" title="Sample routes">
			This copy isn't reading the CMS, so these routes are invented. Don't issue them.
		</Alert>
	{/if}

	<!-- A plain GET form: the filters are the address. A new search starts from the first page. -->
	<form
		method="get"
		action={PATH}
		data-sveltekit-keepfocus
		data-sveltekit-noscroll
		class="space-y-4"
	>
		{#each standIn as [name, value] (name)}<input type="hidden" {name} {value} />{/each}
		<div class="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4">
			<Field label="Departure" hint="Such as KIND or IND.">
				{#snippet children(control)}
					<Input {...control} name="departure" value={data.filters.departure ?? ''} />
				{/snippet}
			</Field>
			<Field label="Arrival" hint="Such as KORD or ORD.">
				{#snippet children(control)}
					<Input {...control} name="arrival" value={data.filters.arrival ?? ''} />
				{/snippet}
			</Field>
			<Field
				label="Route contains"
				hint="A fix, airway, procedure or route id. Several words must all be there."
				class="sm:col-span-2"
			>
				{#snippet children(control)}
					<Input {...control} name="text" value={data.filters.text ?? ''} />
				{/snippet}
			</Field>
			<Field label="Source">
				{#snippet children(control)}
					<Select {...control} name="source" value={data.filters.source ?? ''}>
						<option value="">All sources</option>
						{#each SOURCES as source (source)}<option value={source}>
								{SOURCE[source]}
							</option>{/each}
					</Select>
				{/snippet}
			</Field>
			<Field label="Navigation">
				{#snippet children(control)}
					<Select {...control} name="navigation" value={data.filters.navigation ?? ''}>
						<option value="">Any navigation</option>
						{#each NAVIGATIONS as navigation (navigation)}
							<option value={navigation}>{NAVIGATION[navigation]}</option>
						{/each}
					</Select>
				{/snippet}
			</Field>
			<Field label="Aircraft type" hint="Such as B738.">
				{#snippet children(control)}
					<Input {...control} name="aircraft" value={data.filters.aircraft ?? ''} />
				{/snippet}
			</Field>
			<Field label="Altitude" hint="Feet or a flight level.">
				{#snippet children(control)}
					<Input {...control} name="altitude" value={data.filters.altitude ?? ''} />
				{/snippet}
			</Field>
		</div>
		<div class="flex flex-wrap gap-2">
			<Button type="submit">Search</Button>
			<Button
				variant="secondary"
				href="{PATH}{standIn.length ? `?${new URLSearchParams(standIn)}` : ''}"
			>
				Clear
			</Button>
		</div>
	</form>

	{#if data.failed}
		<Alert level="danger">
			We couldn't load the routes. They'll come back when the CMS answers; try again in a minute.
		</Alert>
	{:else}
		<p class="sr-only" role="status">
			{data.total}
			{data.total === 1 ? 'route matches' : 'routes match'}
		</p>

		{#if data.total === 0}
			<EmptyState title="No routes match" level={2}>
				No route fits all of that. Take something out and search again.
			</EmptyState>
		{:else}
			<Table>
				{#snippet caption()}
					Routes {first} to {first + data.routes.length - 1} of {data.total}
				{/snippet}
				<thead>
					<tr>
						<Th scope="col">Route</Th>
						<Th scope="col">From</Th>
						<Th scope="col">To</Th>
						<Th scope="col">Route text</Th>
						<Th scope="col">Altitudes</Th>
						<Th scope="col">Aircraft classes</Th>
						<Th scope="col">Navigation</Th>
					</tr>
				</thead>
				<tbody>
					<!-- By its center too: an id is unique only within one (ict 0034). -->
					{#each data.routes as route (`${route.source} ${route.artcc} ${route.id} ${route.route} ${route.departures}`)}
						{@const name = routeName(route)}
						<tr>
							<Th scope="row"><Chip>{name}</Chip></Th>
							<td class="font-mono">{route.departures.join(' ')}</td>
							<td class="font-mono">{route.arrivals.join(' ') || 'Any'}</td>
							<td>
								{#if route.route}
									{@const link = skyVector(route)}
									<div class="flex min-w-48 items-start gap-2">
										<p class="min-w-0 flex-1 font-mono break-words">
											{#if link}
												<Link
													href={link}
													title="Open in SkyVector"
													aria-label={NEW_TAB(route.route)}
													target="_blank"
													rel="noopener"
												>
													{route.route}
												</Link>
											{:else}
												{route.route}
											{/if}
										</p>
										<!-- DIRECT is a word to read, not a route to paste (ict 0034). -->
										{#if route.route !== DIRECT}
											<CopyButton
												text={route.route}
												label={name}
												class={['shrink-0', COPIED_ON_LEFT]}
											/>
										{/if}
									</div>
								{:else}
									None
								{/if}
								{#each route.notes as note (note)}
									<p class="text-muted-foreground text-sm">{note}</p>
								{/each}
							</td>
							<td class="whitespace-nowrap">{altitudes(route)}</td>
							<td class="font-mono">{classes(route)}</td>
							<td class="whitespace-nowrap">{NAVIGATION[route.navigation]}</td>
						</tr>
					{/each}
				</tbody>
			</Table>
			<Pagination
				page={data.page}
				pageCount={data.pageCount}
				onchange={turnTo}
				label="Route pages"
				class="justify-center"
			/>
		{/if}
	{/if}
</div>
