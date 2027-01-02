<script lang="ts">
	import { EmptyState, Field, Select, Spinner, Switch } from '@indy-center/centerline-svelte';
	import { untrack, type Snippet } from 'svelte';
	import type { MapPoint, RouteMapData } from '$lib/routing/path';
	import { routeWords } from '$lib/routing/wording';

	type Route = { label: string; text: string };

	/*
	 * The routes of one flight, drawn (ict 0020): ICT's own SVG, with no base map and no outline
	 * (the user, 2026-12-26), so only fixes, routes and ADR crossing lines. Neither Centerline nor
	 * the tech docs covers maps. Drawn as far as the CMS's navigation data goes, with the view
	 * fitted to the part near the departure airport (ict 0027); the row's routes link to SkyVector
	 * for the whole of one. The colour says which route a line is, and dashes that the path of a leg
	 * isn't held; the key says both in words.
	 *
	 * One of the flight's other routes can be picked, to see it in place of the route to give. The
	 * pick is this map's alone: nothing outside it changes, and it goes when the map or its row is
	 * closed. Nothing above the key moves on a pick: the drawing stays until the next one is read.
	 */
	let {
		rowOpen,
		departure,
		arrival,
		filed,
		given,
		others = [],
		routeLink
	}: {
		/** Whether the flight's row is open: closing it forgets the pick, and nothing else here. */
		rowOpen: boolean;
		departure: string;
		arrival: string;
		filed: Route;
		/** The route to give, its text empty for one with no fix in it; null when there is none. */
		given: Route | null;
		/** The other routes the controller could give, no two with the same text. */
		others?: Route[];
		/** A route's text as the row shows it: a link to the whole of it in SkyVector. */
		routeLink: Snippet<[string]>;
	} = $props();

	const WIDTH = 640;
	const HEIGHT = 400;
	const EDGE = 36;
	/** How wide the view is around a single point, in nautical miles: 60 to a degree of latitude. */
	const ALONE_ACROSS = 100;
	/** The drawing's box, the same whether or not anything is in it. */
	const FRAME = 'border-border bg-background w-full rounded-md border';
	/**
	 * A route's colour, by its place among those drawn: the first is quiet, the next stands out.
	 * Four values in light and in dark, which `info` or `link` would break: both are `primary`'s in
	 * light.
	 */
	const COLORS = [
		'var(--color-muted-foreground)',
		'var(--color-primary)',
		'var(--color-foreground)',
		'var(--color-success)'
	];
	/** The dashes of a leg whose path isn't held, on the drawing and in the key. */
	const DASHES = '6 5';
	const colorOf = (place: number) => COLORS[Math.min(place, COLORS.length - 1)];

	let showLines = $state(false);

	/** The other route picked to draw, in the words the row shows it in: never empty. */
	let picked = $state<string | null>(null);
	const pick = $derived(others.find(({ text }) => routeWords(text) === picked) ?? null);

	/** A filed route with no text is one not filed; a route to give with none is flown direct. */
	const drawable = $derived(
		[filed.text.trim() ? filed : null, pick ?? given].filter((route) => route !== null)
	);
	const address = $derived.by(() => {
		if (drawable.length === 0) return null;
		const query = new URLSearchParams({ from: departure, to: arrival });
		for (const { text } of drawable) query.append('route', text);
		// The dev demo page has no session: its address says so, and so must this one.
		const page = new URLSearchParams(location.search);
		if (page.has('demo')) query.set('demo', '');
		// And who the demo's member is: `&auditor` stands in for the role that sees crossing lines.
		if (page.has('demo') && page.has('auditor')) query.set('auditor', '');
		return `/routing/map?${query}`;
	});

	async function read(url: string): Promise<RouteMapData> {
		const response = await fetch(url);
		if (!response.ok) throw new Error(`The map answered ${response.status}`);
		return response.json();
	}

	/** The last map read, with the routes on it: what the drawing and the key show. */
	let shown = $state.raw<{
		address: string;
		routes: Route[];
		pick: Route | null;
		map: RouteMapData;
	} | null>(null);
	let reading = $state(false);
	let failed = $state(false);
	/** The address gone back to after a pick failed: reading it doesn't take the error words away. */
	let fallback: string | null = null;

	/** Picks another route to draw, or goes back to the first option with null. */
	function choose(words: string | null) {
		picked = words;
		// What is drawn already is what was asked for, so no read will clear an earlier failure.
		if (shown?.address === address) failed = false;
	}

	// Read when the address changes, and only then: the page's refresh gives new objects each time.
	$effect(() => {
		const url = address;
		return untrack(() => {
			const retreat = url !== null && url === fallback;
			fallback = null;
			if (url === null) shown = null;
			// Picked back before the next one was read, or after it failed: it's still drawn.
			if (url === null || url === shown?.address) return;
			let latest = true;
			const current = () => latest && url === address;
			reading = true;
			if (!retreat) failed = false;
			read(url).then(
				(map) => {
					if (!current()) return;
					reading = false;
					shown = { address: url, routes: drawable, pick, map };
				},
				() => {
					if (!current()) return;
					reading = false;
					failed = true;
					// The picker says what is drawn, and that hasn't changed.
					picked = shown?.pick ? routeWords(shown.pick.text) : null;
					if (address !== url) fallback = address;
				}
			);
			return () => {
				latest = false;
			};
		});
	});

	// The same map can come to stand for other routes without a read: a pick whose text is the route
	// to give's, or a refresh that names a route anew.
	$effect(() => {
		const now = { routes: drawable, pick };
		const url = address;
		untrack(() => {
			if (shown && shown.address === url) shown = { ...shown, ...now };
		});
	});

	$effect(() => {
		if (rowOpen) return;
		untrack(() => {
			if (picked === null) return;
			picked = null;
			// The pick's drawing goes with it, so a failed read can't bring it back.
			if (shown?.address !== address) shown = null;
		});
	});

	/** By center too: two centers' ADRs can share an id, and their lines one as well. */
	const keyOf = ({ artcc, adr, id }: RouteMapData['lines'][number]) => `${artcc} ${adr} ${id}`;

	type Position = { latitude: number; longitude: number };

	/**
	 * Fits these points in the frame, east-west shortened for the latitude. What lies past them is
	 * drawn past the frame, which cuts it.
	 */
	function projection(points: Position[]) {
		const latitudes = points.map(({ latitude }) => latitude);
		const south = Math.min(...latitudes);
		const north = Math.max(...latitudes);
		const squeeze = Math.cos((((south + north) / 2) * Math.PI) / 180);
		const easts = points.map(({ longitude }) => longitude * squeeze);
		const west = Math.min(...easts);
		const east = Math.max(...easts);
		const alone = east === west && north === south;
		const scale = alone
			? WIDTH / (ALONE_ACROSS / 60)
			: Math.min(
					(WIDTH - 2 * EDGE) / Math.max(east - west, 0.01),
					(HEIGHT - 2 * EDGE) / Math.max(north - south, 0.01)
				);
		const left = (WIDTH - (east - west) * scale) / 2;
		const top = (HEIGHT - (north - south) * scale) / 2;
		return ({ latitude, longitude }: Position) => ({
			x: left + (longitude * squeeze - west) * scale,
			y: top + (north - latitude) * scale
		});
	}

	const path = (points: { x: number; y: number }[]) =>
		points.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

	/**
	 * A route as the lines to draw, end to end: a new one wherever the legs change between solid and
	 * dashed, a leg being dashed when the point it ends at is.
	 */
	function stretches(points: MapPoint[]) {
		const found: { dashed: boolean; points: MapPoint[] }[] = [];
		for (const [i, point] of points.slice(1).entries()) {
			const last = found.at(-1);
			if (last?.dashed === point.dashed) last.points.push(point);
			else found.push({ dashed: point.dashed, points: [points[i], point] });
		}
		return found;
	}
</script>

{#snippet swatch(color: string, dashed: boolean)}
	<svg viewBox="0 0 24 8" class="h-2 w-6 shrink-0" aria-hidden="true">
		<line
			x1="0"
			y1="4"
			x2="24"
			y2="4"
			stroke={color}
			stroke-width="3"
			stroke-dasharray={dashed ? DASHES : undefined}
		/>
	</svg>
{/snippet}

<!--
	Here before the map is, so it arrives under it. A Select, not FilterChips, whose off state is
	struck through and read as ruled out (the user, 2026-12-27).
-->
{#if others.length > 0}
	<Field label="Route to draw">
		{#snippet children(control)}
			<Select
				{...control}
				class="sm:w-auto"
				bind:value={() => (pick ? routeWords(pick.text) : ''), (words) => choose(words || null)}
			>
				<!-- What the map draws with nothing picked: the route to give, or the filed one alone. -->
				<option value="">{given?.label ?? 'Filed only'}</option>
				{#each others as other (other.text)}
					<option value={routeWords(other.text)}>{other.label}</option>
				{/each}
			</Select>
		{/snippet}
	</Field>
{/if}
{#if shown}
	{@const { map } = shown}
	{@const lines = showLines ? map.lines : []}
	{@const all = [
		...map.routes.flatMap(({ points }) => points),
		...lines.flatMap(({ points }) => points)
	]}
	{#if !map.available}
		<EmptyState size="inline">The CMS has no navigation data yet, so nothing is drawn.</EmptyState>
	{:else if all.length === 0}
		{#if others.length > 0}
			<!-- The drawing's box, empty: a route picked next may fill it, and the key stays put. -->
			<div class="relative">
				<svg viewBox="0 0 {WIDTH} {HEIGHT}" class={FRAME} aria-hidden="true"></svg>
				<EmptyState size="inline" class="absolute inset-0 grid place-items-center p-4">
					None of these routes is in the navigation data.
				</EmptyState>
			</div>
		{:else}
			<EmptyState size="inline">None of these routes is in the navigation data.</EmptyState>
		{/if}
	{:else}
		{@const seen = map.routes.flatMap(({ points }) => points).filter(({ inView }) => inView)}
		{@const fitted = [...seen, ...lines.flatMap(({ points }) => points)]}
		<!-- With nothing in view and no lines, there is nothing to hold to: every point. -->
		{@const place = projection(fitted.length > 0 ? fitted : all)}
		{@const names = [...new Map(seen.map((point) => [point.name, point])).values()]}
		<svg
			viewBox="0 0 {WIDTH} {HEIGHT}"
			class={FRAME}
			role="img"
			aria-label="Map of {shown.routes
				.map(({ label }) => label)
				.join(' and ')}, {departure} to {arrival}"
		>
			{#each lines as line (keyOf(line))}
				<polyline
					points={path(line.points.map(place))}
					fill="none"
					stroke="var(--color-warning)"
					stroke-width="1.5"
					stroke-dasharray="2 4"
				/>
			{/each}
			{#each map.routes as route, i (i)}
				<g>
					<title>{shown.routes[i]?.label}</title>
					{#each stretches(route.points) as { points, dashed }, s (s)}
						<polyline
							points={path(points.map(place))}
							fill="none"
							stroke={colorOf(i)}
							stroke-width={i === 0 ? 2 : 3}
							stroke-dasharray={dashed ? DASHES : undefined}
							stroke-linejoin="round"
							stroke-linecap={dashed ? 'butt' : 'round'}
						/>
					{/each}
				</g>
			{/each}
			{#each lines as line (keyOf(line))}
				{#if line.crossing}
					{@const { x, y } = place(line.crossing)}
					<circle
						cx={x}
						cy={y}
						r="6"
						fill="none"
						stroke="var(--color-warning)"
						stroke-width="2"
						data-crossing={line.id}
					>
						<title>The filed route crosses line {line.id} of ADR {line.adr}</title>
					</circle>
				{/if}
			{/each}
			{#each names as point (point.name)}
				{@const { x, y } = place(point)}
				<circle cx={x} cy={y} r="3" fill="var(--color-foreground)" />
				<text x={x + 6} y={y - 6} font-size="11" fill="var(--color-foreground)" class="font-mono">
					{point.name}
				</text>
			{/each}
		</svg>
	{/if}
	<ul class="space-y-1 text-sm">
		{#each shown.routes as route, i (i)}
			{@const missed = map.routes[i]?.missed ?? []}
			<li class="flex flex-wrap items-center gap-x-2">
				{@render swatch(colorOf(i), false)}
				<span>{route.label}</span>
				{#if route === shown.pick}
					<span class="min-w-0 font-mono break-words">{@render routeLink(route.text)}</span>
				{/if}
				{#if map.available && missed.length > 0}
					<span class="text-muted-foreground">Not drawn: {missed.join(', ')}.</span>
				{/if}
			</li>
		{/each}
		{#if map.routes.some(({ points }) => stretches(points).some(({ dashed }) => dashed))}
			<li class="flex flex-wrap items-center gap-x-2">
				{@render swatch('var(--color-muted-foreground)', true)}
				<span>Path not held</span>
			</li>
		{/if}
	</ul>
	{#if map.lines.length > 0}
		<Switch label="Show ADR crossing lines" bind:checked={showLines} />
	{/if}
{:else if address === null}
	<EmptyState size="inline">No route to draw.</EmptyState>
{:else if reading}
	<Spinner label="Loading the map" />
{/if}
{#if failed}
	<EmptyState size="inline">The map couldn't be loaded.</EmptyState>
{/if}
