<script lang="ts">
	import { EmptyState, Spinner, Switch } from '@indy-center/centerline-svelte';
	import type { RouteMapData } from '$lib/routing/path';

	/*
	 * The routes of one flight, drawn (ict 0020): ICT's own SVG, with no base map and no outline
	 * (the user, 2026-12-26), so only fixes, routes and ADR crossing lines. Neither Centerline nor
	 * the tech docs covers maps. Drawn as far as the CMS's navigation data goes; the row's routes
	 * link to SkyVector for the rest.
	 */
	let {
		departure,
		arrival,
		routes
	}: {
		departure: string;
		arrival: string;
		/** The first is the filed route; any after it are routes to give. */
		routes: { label: string; text: string }[];
	} = $props();

	const WIDTH = 640;
	const HEIGHT = 400;
	const EDGE = 36;
	/** A route's colour, by its place: the filed one is quiet, the one to give stands out. */
	const COLORS = ['var(--color-muted-foreground)', 'var(--color-primary)', 'var(--color-info)'];
	const colorOf = (place: number) => COLORS[Math.min(place, COLORS.length - 1)];

	let showLines = $state(false);

	const drawable = $derived(routes.filter(({ text }) => text.trim() !== ''));
	const address = $derived.by(() => {
		const query = new URLSearchParams({ from: departure, to: arrival });
		for (const { text } of drawable) query.append('route', text);
		// The dev demo page has no session: its address says so, and so must this one.
		if (new URLSearchParams(location.search).has('demo')) query.set('demo', '');
		return `/routing/map?${query}`;
	});

	async function read(url: string): Promise<RouteMapData> {
		const response = await fetch(url);
		if (!response.ok) throw new Error(`The map answered ${response.status}`);
		return response.json();
	}
	const loading = $derived(drawable.length > 0 ? read(address) : null);

	type Position = { latitude: number; longitude: number };

	/** Fits every point in the frame, east-west shortened for the latitude. */
	function projection(points: Position[]) {
		const latitudes = points.map(({ latitude }) => latitude);
		const south = Math.min(...latitudes);
		const north = Math.max(...latitudes);
		const squeeze = Math.cos((((south + north) / 2) * Math.PI) / 180);
		const easts = points.map(({ longitude }) => longitude * squeeze);
		const west = Math.min(...easts);
		const east = Math.max(...easts);
		const scale = Math.min(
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
</script>

{#if !loading}
	<EmptyState size="inline">No route to draw.</EmptyState>
{:else}
	{#await loading}
		<Spinner label="Loading the map" />
	{:then map}
		{@const lines = showLines ? map.lines : []}
		{@const all = [
			...map.routes.flatMap(({ points }) => points),
			...lines.flatMap(({ points }) => points)
		]}
		{#if !map.available}
			<EmptyState size="inline">
				The CMS has no navigation data yet, so nothing is drawn.
			</EmptyState>
		{:else if all.length === 0}
			<EmptyState size="inline">None of these routes is in the navigation data.</EmptyState>
		{:else}
			{@const place = projection(all)}
			{@const names = [
				...new Map(
					map.routes.flatMap(({ points }) => points).map((point) => [point.name, point])
				).values()
			]}
			<svg
				viewBox="0 0 {WIDTH} {HEIGHT}"
				class="border-border bg-background w-full rounded-md border"
				role="img"
				aria-label="Map of {drawable
					.map(({ label }) => label)
					.join(' and ')}, {departure} to {arrival}"
			>
				{#each lines as line (line.adr + line.id)}
					<polyline
						points={path(line.points.map(place))}
						fill="none"
						stroke="var(--color-warning)"
						stroke-width="1.5"
						stroke-dasharray="2 4"
					/>
				{/each}
				{#each map.routes as route, i (i)}
					<polyline
						points={path(route.points.map(place))}
						fill="none"
						stroke={colorOf(i)}
						stroke-width={i === 0 ? 2 : 3}
						stroke-dasharray={i === 0 ? '6 5' : undefined}
						stroke-linejoin="round"
						stroke-linecap="round"
					/>
				{/each}
				{#each lines as line (line.adr + line.id)}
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
			{#each drawable as route, i (i)}
				{@const missed = map.routes[i]?.missed ?? []}
				<li class="flex flex-wrap items-center gap-x-2">
					<svg viewBox="0 0 24 8" class="h-2 w-6 shrink-0" aria-hidden="true">
						<line
							x1="0"
							y1="4"
							x2="24"
							y2="4"
							stroke={colorOf(i)}
							stroke-width="3"
							stroke-dasharray={i === 0 ? '6 5' : undefined}
						/>
					</svg>
					<span>{route.label}</span>
					{#if map.available && missed.length > 0}
						<span class="text-muted-foreground">Not drawn: {missed.join(', ')}.</span>
					{/if}
				</li>
			{/each}
		</ul>
		{#if map.lines.length > 0}
			<Switch label="Show ADR crossing lines" bind:checked={showLines} />
		{/if}
	{:catch}
		<EmptyState size="inline">The map couldn't be loaded.</EmptyState>
	{/await}
{/if}
