<script lang="ts">
	import {
		Badge,
		Button,
		CopyButton,
		Disclosure,
		EmptyState,
		Icon,
		Panel,
		Switch
	} from '@indy-center/centerline-svelte';
	import { mdiAirplaneAlert } from '@mdi/js';
	import { formatAltitude } from '$lib/routing/altitude';
	import type { IssueKind } from '$lib/routing/review';
	import type { Watch } from '$lib/server/watch';

	let {
		watch,
		openAll = false,
		sound = $bindable(true),
		onsound
	}: {
		watch: Watch;
		/** Every row open from the start (the dev demo's &open). */
		openAll?: boolean;
		sound?: boolean;
		onsound?: (on: boolean) => void;
	} = $props();

	const LABELS: Record<IssueKind, { text: string; variant: 'orange' | 'yellow' }> = {
		reroute: { text: 'Reroute', variant: 'orange' },
		altitude: { text: 'Altitude', variant: 'yellow' }
	};

	const NAV: Record<string, string> = {
		pbn: 'filed PBN/',
		equipment: 'equipment only, no PBN/',
		none: 'none shown'
	};

	type Flight = Watch['flights'][number];

	/** Flights whose pilot has confirmed RNAV, so their RNAV route shows. */
	let confirmedRnav = $state<Record<string, boolean>>({});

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
		if (flight.altitudeCheck?.status === 'wrong') {
			parts.push(`Altitude ${flight.altitudeCheck.suggestions.map(formatAltitude).join(' or ')}`);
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
		<Switch label="Sound" bind:checked={sound} onchange={() => onsound?.(sound)}>
			A quiet chime for each new flight
		</Switch>
	</div>

	{#if count === 0}
		<EmptyState title="Nothing needs attention" level={3} class="py-8">
			Every departure has its route and an altitude right for its direction.
		</EmptyState>
	{:else}
		<ul class="divide-border divide-y">
			{#each watch.flights as flight (flight.callsign)}
				<li class="px-4">
					<Disclosure open={openAll}>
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
							{#if flight.altitudeCheck?.status === 'wrong'}
								<div class="border-border rounded-lg border p-3">
									<p class="text-muted-foreground text-sm font-medium">Change the altitude to</p>
									<p class="mt-1 font-mono text-lg font-semibold">
										{flight.altitudeCheck.suggestions.map(formatAltitude).join(' or ')}
									</p>
									<p class="text-muted-foreground mt-2 text-sm">
										Filed {formatAltitude(flight.altitude)}; {flight.altitudeCheck.eastbound
											? 'eastbound'
											: 'westbound'}
										{String(Math.round(flight.altitudeCheck.course)).padStart(3, '0')}° magnetic.
									</p>
								</div>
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
