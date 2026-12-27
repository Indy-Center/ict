<script lang="ts">
	import { Button, EmptyState, Icon, Panel, Switch } from '@indy-center/centerline-svelte';
	import { mdiAirplaneCheck } from '@mdi/js';
	import { canReturn, type Override, type ValidRow } from '$lib/routing/overrides';
	import FlightRow from './FlightRow.svelte';

	/* The departures that need nothing done, each with the route it's on (ict 0014). */
	let {
		flights,
		openAll = false,
		onchoose
	}: {
		flights: ValidRow[];
		/** Every row open from the start (the dev demo's `&open`). */
		openAll?: boolean;
		/** The controller's choice about a flight, or null to take it back. */
		onchoose: (flight: ValidRow, choice: Override | null) => void;
	} = $props();

	/** Which rows are open, by callsign, kept here so the 15-second refresh leaves them open. */
	let openRows = $state<Record<string, boolean>>({});

	/**
	 * What the row says beside the route's chip. The chip names the route the flight is on; these
	 * are the words that aren't a route. The only place a reason becomes words.
	 */
	function tags({ settlement: { reason, filed } }: ValidRow): string[] {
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

	/** The switch a controller turned on to put the flight here, for turning off. */
	const TICKED: Partial<Record<ValidRow['settlement']['reason'], string>> = {
		'kept-filed': "Keep the pilot's filed route",
		'cdr-coordinated': 'Coordinated with traffic management'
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
				{@const ticked = TICKED[reason]}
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
					{#snippet before()}
						{#if silent}
							<p class="text-sm">
								ERAM applies this route for its own track. There is no clearance change; amending
								the plan is optional.
							</p>
						{/if}
					{/snippet}
					{#if ticked}
						<Switch label={ticked} checked={true} onchange={() => onchoose(flight, null)} />
					{:else if canReturn(flight.settlement)}
						<Button size="sm" variant="secondary" onclick={() => onchoose(flight, 'returned')}>
							Assign ADAR route
						</Button>
					{/if}
				</FlightRow>
			{/each}
		</ul>
	{/if}
</Panel>
