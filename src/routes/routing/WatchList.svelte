<script lang="ts">
	import { Badge, Chip, EmptyState, Icon, Panel } from '@indy-center/centerline-svelte';
	import { mdiAirplaneAlert } from '@mdi/js';
	import { MANUALLY_ASSIGNED, routeName, SWEATBOXES } from '$lib/routing/wording';
	import type { Snippet } from 'svelte';
	import type { Watch, WatchedFlight } from '$lib/routing/listed';
	import Choice from './Choice.svelte';
	import FlightRow from './FlightRow.svelte';

	let {
		watch,
		openAll = false,
		hidden = [],
		rowEnd
	}: {
		watch: Omit<Watch, 'valid'>;
		/** Every row open from the start (the dev demo's `&open`). */
		openAll?: boolean;
		/** Airports whose flights are left out: turned off, or staffed below the member. */
		hidden?: string[];
		/** After each flight's line: an instructor's Delete on a sweatbox. */
		rowEnd?: Snippet<[WatchedFlight]>;
	} = $props();

	/**
	 * Which rows are open, by callsign. Kept here, not passed in, so the 15-second refresh
	 * leaves an open row open.
	 */
	let openRows = $state<Record<string, boolean>>({});

	const count = $derived(watch.flights.length);
	/** The badge beside the chip: a route a controller assigned says so here as in "Valid". */
	const tags = (flight: WatchedFlight) =>
		flight.choice?.kind === 'assigned' ? [MANUALLY_ASSIGNED] : [];
	/** The airports watched, where the member doesn't have all of Indy Center. */
	const airports = $derived(
		watch.scope.kind === 'session' || watch.scope.kind === 'pick'
			? watch.scope.airports.filter((code) => !hidden.includes(code))
			: null
	);
	/** The airports to show: none for one who picks theirs in Settings. */
	const chips = $derived(watch.scope.kind === 'session' ? (airports ?? []) : []);
	/** The sweatbox the member is on, null on the live network. */
	const sweatbox = $derived('universe' in watch.scope ? SWEATBOXES[watch.scope.universe] : null);
	/** The member is observing the position: they can't make a choice about its flights. */
	const observing = $derived('observer' in watch.scope && watch.scope.observer);
	/** Why the list is empty, when it's because no airport is watched; otherwise nothing. */
	const why = $derived.by(() => {
		if (airports?.length !== 0) return null;
		return watch.scope.kind === 'pick'
			? 'Every departure airport is turned off in Settings.'
			: 'Every airport you cover is staffed below you. Settings can show their flights too.';
	});
</script>

<Panel title="Needs attention ({count})" level={2} flush>
	{#snippet icon()}<Icon path={mdiAirplaneAlert} />{/snippet}
	<!--
		The departure airports watched, when the member is controlling below center. Center has all
		of Indy Center, and everyone else picks theirs in Settings: no chips. On a sweatbox, which
		one comes first, whatever the position.
	-->
	{#if sweatbox || observing || chips.length}
		<div class="border-border flex flex-wrap items-center gap-2 border-b px-4 py-3">
			{#if sweatbox}<Badge variant="orange" pill>{sweatbox}</Badge>{/if}
			<!-- Why an observer's buttons are disabled. -->
			{#if observing}<Badge pill>Observing</Badge>{/if}
			{#if chips.length}
				<ul class="flex flex-wrap gap-2" aria-label="Departure airports watched">
					{#each chips as airport (airport)}
						<li><Chip>{airport}</Chip></li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}

	{#if count === 0}
		{#if why}
			<EmptyState title="Nothing needs attention" level={3} class="py-8">{why}</EmptyState>
		{:else}
			<EmptyState size="inline" class="px-4 py-3">Nothing needs attention.</EmptyState>
		{/if}
	{:else}
		<ul class="divide-border divide-y">
			{#each watch.flights as flight (flight.callsign)}
				{#if flight.settlement.issue === 'coordinate'}
					{@const { filed, route } = flight.settlement}
					<FlightRow
						{flight}
						status="coordinate"
						named={filed}
						amend={route}
						actionLine={route
							? 'Coordinate the filed route, or amend to'
							: 'Coordinate the filed route'}
						copyClosed
						bind:open={
							() => openRows[flight.callsign] ?? openAll,
							(open) => (openRows[flight.callsign] = open)
						}
					>
						{#snippet end()}{@render rowEnd?.(flight)}{/snippet}
						{#snippet before()}
							<p class="text-sm">
								Filed CDR {filed?.label}, which needs coordination with traffic management before it
								is used.
							</p>
							{#if route}
								<p class="text-muted-foreground text-sm font-medium">
									Or amend to the route that applies:
								</p>
							{/if}
						{/snippet}
						<div class="flex flex-wrap gap-2">
							<Choice {flight} action="coordinated" label="Coordinated with traffic management" />
							{#if route}
								<!-- The rules' own route for the flight, so giving it is nothing to coordinate. -->
								<Choice
									{flight}
									action="assign"
									label="Assign {routeName(route)}"
									route={{ ...route, name: routeName(route), needsCoordination: false }}
								/>
							{/if}
						</div>
					</FlightRow>
				{:else}
					{@const { route, note, alternatives } = flight.settlement}
					<FlightRow
						{flight}
						status="reroute"
						amend={route}
						tags={tags(flight)}
						{alternatives}
						copyClosed
						bind:open={
							() => openRows[flight.callsign] ?? openAll,
							(open) => (openRows[flight.callsign] = open)
						}
					>
						{#snippet end()}{@render rowEnd?.(flight)}{/snippet}
						{#snippet before()}
							{#if note}<p class="text-sm">{note}</p>{/if}
						{/snippet}
						<!-- A returned flight was accepted on its CDR, so it goes back to that. -->
						{#if flight.returned}
							<Choice {flight} action="undo" label="Accept CDR {flight.settlement.filed?.label}" />
						{:else if flight.validAsFiled}
							<!--
								No Undo buttons (the user, 2026-12-28): a choice is changed by making another.
								Here the filed route is fine by the rules, so keeping it only takes back the
								route a controller gave, and there is nothing to coordinate.
							-->
							<Choice {flight} action="undo" label="Keep the pilot's filed route" />
						{:else if flight.cdrToCoordinate}
							<!-- Given a route in place of its filed CDR: the CDR can still be coordinated. -->
							<Choice {flight} action="coordinated" label="Coordinated with traffic management" />
						{:else}
							<Choice {flight} action="keep" label="Keep the pilot's filed route" />
						{/if}
					</FlightRow>
				{/if}
			{/each}
		</ul>
	{/if}
</Panel>
