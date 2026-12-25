<script lang="ts">
	import {
		Badge,
		Button,
		Callout,
		Checkbox,
		Chip,
		Disclosure,
		EmptyState,
		Icon,
		Panel,
		Time
	} from '@indy-center/centerline-svelte';
	import { mdiAirplaneCheck } from '@mdi/js';
	import { canReturn, type Override, type ValidRow } from '$lib/routing/overrides';
	import type { Watch } from '$lib/server/watch';

	/* The departures that need nothing done, each with why, and how old the CDR list is (ict 0014). */
	let {
		flights,
		cdrFile,
		openAll = false,
		onchoose
	}: {
		flights: ValidRow[];
		cdrFile: Watch['cdrFile'];
		/** Every row that opens is open from the start (the dev demo's `&open`). */
		openAll?: boolean;
		/** The controller's choice about a flight, or null to take it back. */
		onchoose: (flight: ValidRow, choice: Override | null) => void;
	} = $props();

	/** The FAA's cycle for CDRs, as ict 0014 takes it. */
	const CDR_CYCLE_MS = 56 * 24 * 60 * 60 * 1000;

	const { uploadedAt } = $derived(cdrFile);
	const outOfDate = $derived(
		uploadedAt !== null && Date.now() - Date.parse(uploadedAt) > CDR_CYCLE_MS
	);

	/** Which rows are open, by callsign, kept here so the 15-second refresh leaves them open. */
	let openRows = $state<Record<string, boolean>>({});

	/** Why the flight is fine, for its chip. The only place a reason and source become words. */
	function why({ reason, filed }: ValidRow['settlement']): string {
		switch (reason) {
			case 'as-filed':
				return 'As filed';
			case 'no-route':
				return 'No route on file';
			// A CDR is the only source accepted when filed and never given.
			case 'accepted':
				return `CDR ${filed?.label}`;
			case 'kept-filed':
				return 'Kept as filed';
			case 'cdr-coordinated':
				return `CDR ${filed?.label}, coordinated`;
		}
	}

	/** The box a controller ticked to put the flight here, for unticking. */
	const TICKED: Partial<Record<ValidRow['settlement']['reason'], string>> = {
		'kept-filed': "Keep the pilot's filed route",
		'cdr-coordinated': 'Coordinated with traffic management'
	};
</script>

{#snippet line(flight: ValidRow)}
	<span class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
		<span class="font-mono font-semibold">{flight.callsign}</span>
		<span class="text-muted-foreground font-mono text-sm">{flight.aircraftType || 'no type'}</span>
		<span class="text-muted-foreground text-sm">{flight.departure} to {flight.arrival}</span>
		{#if flight.status === 'prefile'}<Badge variant="gray" size="sm">Prefile</Badge>{/if}
		<Chip>{why(flight.settlement)}</Chip>
	</span>
{/snippet}

<Panel title="Valid ({flights.length})" level={2} flush>
	{#snippet icon()}<Icon path={mdiAirplaneCheck} />{/snippet}
	{#if flights.length === 0}
		<EmptyState title="No departures on the ground" level={3} class="py-8">
			<!-- Centerline requires text here; the title says it all. -->
			{#snippet children()}{/snippet}
		</EmptyState>
	{:else}
		<ul class="divide-border divide-y">
			{#each flights as flight (flight.callsign)}
				{@const ticked = TICKED[flight.settlement.reason]}
				{#if flight.settlement.reason === 'accepted' || ticked}
					<li class="px-4">
						<Disclosure
							bind:open={
								() => openRows[flight.callsign] ?? openAll,
								(open) => (openRows[flight.callsign] = open)
							}
						>
							{#snippet summary()}{@render line(flight)}{/snippet}
							<p class="text-muted-foreground pb-2 text-sm">
								Filed route:
								<span class="font-mono break-words">{flight.filedRoute || 'none filed'}</span>
							</p>
							{#if ticked}
								<Checkbox
									label={ticked}
									class="mb-2"
									checked={true}
									onchange={() => onchoose(flight, null)}
								/>
							{:else if canReturn(flight.settlement)}
								<Button
									size="sm"
									variant="secondary"
									class="mb-3"
									onclick={() => onchoose(flight, 'returned')}
								>
									Return to ADAR route
								</Button>
							{/if}
						</Disclosure>
					</li>
				{:else}
					<!-- Padded past where a row that opens has its chevron, so the callsigns line up. -->
					<li class="flex min-h-11 items-center py-2 pr-4 pl-11">{@render line(flight)}</li>
				{/if}
			{/each}
		</ul>
	{/if}

	<div class="border-border border-t px-4 py-3">
		{#if uploadedAt === null}
			<p class="text-muted-foreground text-sm">No CDR list has been loaded yet.</p>
		{:else if outOfDate}
			<Callout level="caution">
				<p>
					The CDR list was loaded on <Time value={uploadedAt} show="date" /> and may be out of date.
				</p>
			</Callout>
		{:else}
			<p class="text-muted-foreground text-sm">
				CDR list loaded on <Time value={uploadedAt} show="date" />.
			</p>
		{/if}
	</div>
</Panel>
