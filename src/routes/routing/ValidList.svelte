<script lang="ts">
	import { EmptyState, Icon, Panel } from '@indy-center/centerline-svelte';
	import { mdiAirplaneCheck } from '@mdi/js';
	import type { Snippet } from 'svelte';
	import { canReturn } from '$lib/routing/overrides';
	import type { ValidFlight } from '$lib/server/watch';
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
	function tags({ settlement: { reason, filed } }: ValidFlight): string[] {
		switch (reason) {
			case 'as-filed':
			// Nothing applies, or the plan rules out every ADR that matched: a row with no chip says
			// so (the user, 2026-12-27).
			case 'no-route':
				return [];
			// Taken when filed and never given: a CDR, or a silent ADR (ict 0020).
			case 'accepted':
				return filed?.source === 'adr' ? ['Silent'] : [];
			case 'kept-filed':
				return ['Kept as filed'];
			case 'cdr-coordinated':
				return ['Coordinated'];
			case 'assigned':
				return ['Assigned'];
		}
	}

	/** The button that takes back the choice that put the flight here, named as its badge is. */
	const UNDO: Partial<Record<ValidFlight['settlement']['reason'], string>> = {
		'kept-filed': 'Undo kept as filed',
		'cdr-coordinated': 'Undo coordinated',
		assigned: 'Undo assignment'
	};
</script>

<Panel title="Valid ({flights.length})" level={2} flush>
	{#snippet icon()}<Icon path={mdiAirplaneCheck} />{/snippet}
	{#if flights.length === 0}
		<EmptyState size="inline" class="px-4 py-3">No valid departures.</EmptyState>
	{:else}
		<ul class="divide-border divide-y">
			{#each flights as flight (flight.callsign)}
				{@const { reason, filed } = flight.settlement}
				{@const undo = UNDO[reason]}
				{@const silent = reason === 'accepted' && filed?.source === 'adr'}
				<FlightRow
					{flight}
					named={filed}
					tags={tags(flight)}
					copyable={silent}
					bind:open={
						() => openRows[flight.callsign] ?? openAll, (open) => (openRows[flight.callsign] = open)
					}
				>
					{#snippet end()}{@render rowEnd?.(flight)}{/snippet}
					{#snippet before()}
						{#if silent}
							<p class="text-sm">
								ERAM applies this route for its own track. There is no clearance change; amending
								the plan is optional.
							</p>
						{/if}
					{/snippet}
					{#if undo}
						<Choice {flight} action="undo" label={undo} />
					{:else if canReturn(flight.settlement)}
						<Choice {flight} action="return" label="Assign ADAR route" />
					{/if}
				</FlightRow>
			{/each}
		</ul>
	{/if}
</Panel>
