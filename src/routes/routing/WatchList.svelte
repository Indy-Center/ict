<script lang="ts">
	import {
		Badge,
		Button,
		CopyButton,
		Disclosure,
		EmptyState,
		Field,
		Icon,
		Panel
	} from '@indy-center/centerline-svelte';
	import { mdiAirplaneAlert } from '@mdi/js';
	import { CHIME_DELAY_MS, DEFAULT_VOLUME, type Volume } from '$lib/routing/alerts';
	import { formatAltitude } from '$lib/routing/flight';
	import type { IssueKind } from '$lib/routing/review';
	import type { Watch } from '$lib/server/watch';

	let {
		watch,
		openAll = false,
		volume = $bindable<Volume>(DEFAULT_VOLUME),
		onvolume
	}: {
		watch: Watch;
		/** Every row open from the start (the dev demo's `&open`). */
		openAll?: boolean;
		volume?: Volume;
		onvolume?: (volume: Volume) => void;
	} = $props();

	const LABELS: Record<IssueKind, { text: string; variant: 'orange' }> = {
		reroute: { text: 'Reroute', variant: 'orange' }
	};

	const NAV: Record<string, string> = {
		pbn: 'filed PBN/',
		equipment: 'equipment only, no PBN/',
		none: 'none shown'
	};

	type Flight = Watch['flights'][number];

	/** Flights whose pilot has confirmed RNAV, so their RNAV route shows. */
	let confirmedRnav = $state<Record<string, boolean>>({});

	/**
	 * Which rows are open, by callsign. Kept here, not passed in, so the 15-second refresh
	 * leaves an open row open.
	 */
	let openRows = $state<Record<string, boolean>>({});

	const has = (flight: Flight, kind: IssueKind) => flight.issues.some((i) => i.kind === kind);

	/** What to do, in a few words, for the row's one line. */
	function action(flight: Flight): string {
		const parts: string[] = [];
		if (has(flight, 'reroute')) {
			const confirmed = confirmedRnav[flight.callsign] === true;
			if (flight.rnavRoute && flight.route && confirmed) {
				parts.push(`Amend route to ${flight.rnavRoute.text}`);
			} else if (flight.route) parts.push(`Amend route to ${flight.route.text}`);
			else if (flight.rnavRoute) {
				parts.push(`Amend route to ${flight.rnavRoute.text} (if ${flight.rnavRoute.needs})`);
			}
		}
		return parts.join(' · ');
	}

	const count = $derived(watch.flights.length);
</script>

<Panel title="Needs attention ({count})" level={2} flush>
	{#snippet icon()}<Icon path={mdiAirplaneAlert} />{/snippet}
	<div class="border-border flex flex-col gap-2 border-b px-4 py-3 sm:flex-row sm:items-center">
		<p class="text-muted-foreground flex-1 text-sm">
			{#if watch.scope.kind === 'session'}
				Departures from the airports you're working{watch.scope.callsigns.length
					? ` as ${watch.scope.callsigns.join(', ')}`
					: ''}: {watch.scope.airports.join(', ')}.
			{:else}
				Departures from all of Indy Center, because you aren't controlling.
			{/if}
			Prefiled and on the ground; updates every 15 seconds.
		</p>
		<Field
			label="Sound"
			hint="Chimes {CHIME_DELAY_MS / 1000} seconds after a new flight"
			class="sm:w-56"
		>
			{#snippet children(control)}
				<!--
					Not Centerline: it has no slider. A native range input, approved by Hayden on
					2026-12-24, in Centerline's roles: the primary accent and the ring on focus.
				-->
				<span class="flex items-center gap-3">
					<input
						{...control}
						type="range"
						min="0"
						max="100"
						step="5"
						bind:value={volume}
						onchange={() => onvolume?.(volume)}
						aria-valuetext={volume === 0 ? 'Off' : `${volume}%`}
						class="accent-primary focus-visible:outline-ring h-11 min-w-0 flex-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
					/>
					<span
						class="text-muted-foreground w-10 text-right text-sm tabular-nums"
						aria-hidden="true"
					>
						{volume === 0 ? 'Off' : `${volume}%`}
					</span>
				</span>
			{/snippet}
		</Field>
	</div>

	{#if count === 0}
		<EmptyState title="Nothing needs attention" level={3} class="py-8">
			Every departure has filed the route that applies to it.
		</EmptyState>
	{:else}
		<ul class="divide-border divide-y">
			{#each watch.flights as flight (flight.callsign)}
				<li class="px-4">
					<Disclosure
						bind:open={
							() => openRows[flight.callsign] ?? openAll,
							(open) => (openRows[flight.callsign] = open)
						}
					>
						{#snippet summary()}
							<span class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
								<span class="font-mono font-semibold">{flight.callsign}</span>
								<span class="text-muted-foreground font-mono text-sm">
									{flight.departure}–{flight.arrival}
								</span>
								{#each flight.issues as issue (issue.kind)}
									<Badge variant={LABELS[issue.kind].variant} size="sm">
										{LABELS[issue.kind].text}
									</Badge>
								{/each}
								<span class="min-w-0 truncate text-sm">{action(flight)}</span>
							</span>
						{/snippet}

						<div class="space-y-3 pb-4">
							{#if has(flight, 'reroute')}
								{@const confirmed =
									flight.route !== null && confirmedRnav[flight.callsign] === true}
								{@const rnav = flight.rnavRoute !== null && (confirmed || flight.route === null)}
								{@const shown = rnav ? flight.rnavRoute : flight.route}
								{#if shown}
									<div class="border-border rounded-lg border p-3">
										<p class="text-muted-foreground text-sm font-medium">
											Amend the route to{rnav ? ` (${flight.rnavRoute?.needs} route)` : ''}
										</p>
										<div class="mt-1 flex items-start gap-2">
											<p class="min-w-0 flex-1 font-mono text-lg font-semibold break-words">
												{shown.text}
											</p>
											<CopyButton text={shown.text} label="{flight.callsign}'s new route" />
										</div>
										<p class="text-muted-foreground mt-2 text-sm">
											Filed route:
											<span class="font-mono break-words">{flight.filedRoute || 'none filed'}</span>
										</p>
										{#if flight.rnavRoute}
											{#if flight.route}
												<Button
													size="sm"
													variant="secondary"
													class="mt-3"
													pressed={confirmed}
													onclick={() => (confirmedRnav[flight.callsign] = !confirmed)}
												>
													Pilot confirms {flight.rnavRoute.needs}
												</Button>
											{:else}
												<p class="mt-2 text-sm">
													Only if the pilot confirms {flight.rnavRoute.needs}.
												</p>
											{/if}
										{/if}
									</div>
								{/if}
							{/if}
							<p class="text-muted-foreground text-sm">
								<span class="font-mono">{flight.departure} → {flight.arrival}</span>
								· <span class="font-mono">{flight.aircraftType || 'no type'}</span>
								· {formatAltitude(flight.altitude)}
								· {flight.status === 'prefile' ? 'Prefiled' : 'On the ground'}
								· RNAV: {NAV[flight.navBasis]}
							</p>
						</div>
					</Disclosure>
				</li>
			{/each}
		</ul>
	{/if}
</Panel>
