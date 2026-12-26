<script lang="ts">
	import {
		Alert,
		Badge,
		Button,
		CopyButton,
		Disclosure,
		EmptyState,
		Icon,
		Panel,
		Switch,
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

	/** Why the flight is fine, for its badge. The only place a reason and source become words. */
	function why({ settlement: { reason, filed }, adrTried, adrsRuledOut }: ValidRow): string {
		switch (reason) {
			case 'as-filed':
				return 'As filed';
			case 'no-route':
				if (adrsRuledOut) return 'ADR ruled out';
				return adrTried ? 'No ADR matched' : 'No route on file';
			// Taken when filed and never given: a CDR, or a silent ADR (ict 0020).
			case 'accepted':
				return filed?.source === 'adr' ? `Silent ADR ${filed.id}` : `CDR ${filed?.label}`;
			case 'kept-filed':
				return 'Kept as filed';
			case 'cdr-coordinated':
				return `CDR ${filed?.label}, coordinated`;
		}
	}

	/** The switch a controller turned on to put the flight here, for turning off. */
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
		<Badge variant="gray" size="sm" pill>{why(flight)}</Badge>
	</span>
{/snippet}

<Panel title="Valid ({flights.length})" level={2} flush>
	{#snippet icon()}<Icon path={mdiAirplaneCheck} />{/snippet}
	{#if flights.length === 0}
		<EmptyState title="No departures on the ground" level={3} class="py-8">
			IFR departures on the ground at the airports you watch are listed here once their route needs
			no change.
		</EmptyState>
	{:else}
		<ul class="divide-border divide-y">
			{#each flights as flight (flight.callsign)}
				{@const { reason, filed } = flight.settlement}
				{@const ticked = TICKED[reason]}
				{@const silent = reason === 'accepted' && filed?.source === 'adr' ? filed : null}
				{#if reason === 'accepted' || ticked}
					<li class="px-4">
						<Disclosure
							bind:open={
								() => openRows[flight.callsign] ?? openAll,
								(open) => (openRows[flight.callsign] = open)
							}
						>
							{#snippet summary()}{@render line(flight)}{/snippet}
							{#if silent}
								<p class="text-sm">
									ERAM applies this route for its own track. There is no clearance change; amending
									the plan is optional.
								</p>
								<div class="mt-1 mb-2 flex items-start gap-2">
									<p class="min-w-0 flex-1 font-mono text-lg font-semibold break-words">
										{silent.text}
									</p>
									<CopyButton text={silent.text} label="{flight.callsign}'s silent ADR route" />
								</div>
							{/if}
							<p class="text-muted-foreground pb-2 text-sm">
								Filed route:
								<span class="font-mono break-words">{flight.filedRoute || 'none filed'}</span>
							</p>
							{#if ticked}
								<Switch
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
			<Alert level="caution">
				The CDR list was loaded on <Time value={uploadedAt} show="date" /> and may be out of date.
			</Alert>
		{:else}
			<p class="text-muted-foreground text-sm">
				CDR list loaded on <Time value={uploadedAt} show="date" />.
			</p>
		{/if}
	</div>
</Panel>
