<script lang="ts">
	import { EmptyState, Icon, Panel } from '@indy-center/centerline-svelte';
	import { mdiAirplaneCheck } from '@mdi/js';
	import type { Snippet } from 'svelte';
	import { canReturn } from '$lib/routing/overrides';
	import { MANUALLY_ASSIGNED, routeName } from '$lib/routing/wording';
	import type { ValidFlight } from '$lib/routing/listed';
	import Choice from './Choice.svelte';
	import FlightRow from './FlightRow.svelte';

	/* The departures that need nothing done, each with the route it's on (ict 0014). */
	let {
		flights,
		openAll = false,
		rowEnd
	}: {
		flights: ValidFlight[];
		/** Every row open from the start (the dev demo's `&open`). */
		openAll?: boolean;
		/** After each flight's line: an instructor's Delete on a sweatbox. */
		rowEnd?: Snippet<[ValidFlight]>;
	} = $props();

	/** Which rows are open, by callsign, kept here so the 15-second refresh leaves them open. */
	let openRows = $state<Record<string, boolean>>({});

	/**
	 * What the row says beside the route's chip. The chip names the route the flight is on; these
	 * are the words that aren't a route. The only place a reason becomes words.
	 */
	function tags({ settlement: { reason } }: ValidFlight): string[] {
		switch (reason) {
			case 'as-filed':
			// Nothing applies, or the plan rules out every ADR that matched: a row with no chip says
			// so (the user, 2026-12-27).
			case 'no-route':
				return [];
			// Taken when filed and never given: a CDR, which its chip names.
			case 'accepted':
				return [];
			case 'kept-filed':
				return ['Kept as filed'];
			case 'cdr-coordinated':
				return ['Coordinated'];
			case 'assigned':
				return [MANUALLY_ASSIGNED];
		}
	}
</script>

<Panel title="Valid ({flights.length})" level={2} flush>
	{#snippet icon()}<Icon path={mdiAirplaneCheck} />{/snippet}
	{#if flights.length === 0}
		<EmptyState size="inline" class="px-4 py-3">No valid departures.</EmptyState>
	{:else}
		<ul class="divide-border divide-y">
			{#each flights as flight (flight.callsign)}
				{@const { reason, filed } = flight.settlement}
				<!--
					A silent record, ADAR or ADR, with no clearance text, which ERAM applies for its own track, leaves
					the controller nothing to do, so the row says nothing of it (ict 0034): no chip, as a
					flight nothing applies to has none. Only it and a CDR are ever accepted.
				-->
				{@const silent = reason === 'accepted' && filed?.source !== 'cdr'}
				<FlightRow
					{flight}
					named={silent ? null : filed}
					tags={tags(flight)}
					bind:open={
						() => openRows[flight.callsign] ?? openAll, (open) => (openRows[flight.callsign] = open)
					}
				>
					{#snippet end()}{@render rowEnd?.(flight)}{/snippet}
					<!--
						No Undo for a kept, coordinated or assigned flight (the user, 2026-12-28): a
						controller who wants otherwise assigns one of the routes under "More routes".
					-->
					{#if canReturn(flight.settlement)}
						<!-- Named as the route is, whatever its source: it was "Assign ADAR route" for all. -->
						{@const applies = flight.settlement.route}
						<Choice
							{flight}
							action="return"
							label={applies ? `Assign ${routeName(applies)}` : 'Assign the route that applies'}
						/>
					{/if}
				</FlightRow>
			{/each}
		</ul>
	{/if}
</Panel>
