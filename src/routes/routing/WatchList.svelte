<script lang="ts">
	import {
		Badge,
		Button,
		Chip,
		CopyButton,
		Disclosure,
		EmptyState,
		Icon,
		Panel
	} from '@indy-center/centerline-svelte';
	import { mdiAirplaneAlert } from '@mdi/js';
	import { amendCommand, loadCommand } from '$lib/routing/crc';
	import { formatAltitude } from '$lib/routing/flight';
	import type { IssueKind } from '$lib/routing/review';
	import type { Watch } from '$lib/server/watch';

	let {
		watch,
		openAll = false,
		hidden = []
	}: {
		watch: Watch;
		/** Every row open from the start (the dev demo's `&open`). */
		openAll?: boolean;
		/** Airports whose flights are left out: turned off, or staffed below the member. */
		hidden?: string[];
	} = $props();

	const LABELS: Record<IssueKind, { text: string; variant: 'orange' | 'yellow' }> = {
		reroute: { text: 'Reroute', variant: 'orange' },
		'confirm-rnav': { text: 'Confirm RNAV', variant: 'yellow' }
	};

	const NAV: Record<string, string> = {
		pbn: 'R in Item 10, PBN/ codes decide',
		equipment: 'G but no R: ask the pilot',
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

	/**
	 * The route a row is asking for. A reroute: the RNAV one once the pilot has confirmed it (or
	 * when there's no other), otherwise the one that needs no confirming. A Confirm RNAV row: the
	 * conventional route, until the pilot confirms and the filed route stands. Null otherwise.
	 */
	function rerouteTo(flight: Flight): string | null {
		const confirmed = confirmedRnav[flight.callsign] === true;
		if (has(flight, 'reroute')) {
			if (flight.rnavRoute && (confirmed || !flight.route)) return flight.rnavRoute.text;
			return flight.route?.text ?? null;
		}
		if (has(flight, 'confirm-rnav') && !confirmed) return flight.route?.text ?? null;
		return null;
	}

	/** What to do, in a few words, for the row's one line. */
	function action(flight: Flight): string {
		const target = rerouteTo(flight);
		if (target) {
			const onlyIf =
				has(flight, 'reroute') && !flight.route && flight.rnavRoute
					? ` (if ${flight.rnavRoute.needs})`
					: '';
			return `Amend route to ${target}${onlyIf}`;
		}
		if (has(flight, 'confirm-rnav') && flight.rnavRoute) {
			const needs = flight.rnavRoute.needs;
			if (confirmedRnav[flight.callsign]) return `${needs} confirmed: filed route is correct`;
			return `Ask: ${needs}? Filed route needs it`;
		}
		return '';
	}

	const count = $derived(watch.flights.length);
	/** The airports watched, where the member doesn't have all of Indy Center. */
	const airports = $derived(
		watch.scope.kind === 'session' || watch.scope.kind === 'pick'
			? watch.scope.airports.filter((code) => !hidden.includes(code))
			: null
	);
	const why = $derived.by(() => {
		if (airports?.length !== 0) {
			return 'Every departure you watch has filed the route that applies to it.';
		}
		return watch.scope.kind === 'pick'
			? 'Every departure airport is turned off in Settings.'
			: 'Every airport you cover is staffed below you. Settings can show their flights too.';
	});
</script>

<!--
	The route to amend to, then, once the aircraft has connected, the two CRC commands that amend
	it, in order: `.fp` loads the plan into the Flight Plan Editor, `.am RTE` sets its route.
	Prefiles get the route only (the user's call).
-->
{#snippet amendTo(flight: Flight, text: string)}
	<div class="mt-1 flex items-start gap-2">
		<p class="min-w-0 flex-1 font-mono text-lg font-semibold break-words">{text}</p>
		<CopyButton {text} label="{flight.callsign}'s new route" />
	</div>
	{#if flight.status === 'ground'}
		{@render crcSteps(flight, text)}
	{/if}
{/snippet}

{#snippet crcSteps(flight: Flight, text: string)}
	<p class="text-muted-foreground mt-3 text-sm font-medium">In CRC's Messages window</p>
	<ol class="mt-1 space-y-1">
		<li class="flex items-center gap-2">
			<span class="text-muted-foreground w-4 text-sm">1</span>
			<p class="min-w-0 flex-1 font-mono break-words">{loadCommand(flight.callsign)}</p>
			<CopyButton
				text={loadCommand(flight.callsign)}
				label="{flight.callsign}'s Flight Plan Editor command"
			/>
		</li>
		<li class="flex items-center gap-2">
			<span class="text-muted-foreground w-4 text-sm">2</span>
			<p class="min-w-0 flex-1 font-mono break-words">{amendCommand(text)}</p>
			<CopyButton text={amendCommand(text)} label="{flight.callsign}'s route amendment command" />
		</li>
	</ol>
{/snippet}

<Panel title="Needs attention ({count})" level={2} flush>
	{#snippet icon()}<Icon path={mdiAirplaneAlert} />{/snippet}
	<!--
		The departure airports watched, when the member is controlling below center. Center has all
		of Indy Center, and everyone else picks theirs in Settings: no chips.
	-->
	{#if watch.scope.kind === 'session' && airports?.length}
		<ul
			class="border-border flex flex-wrap gap-2 border-b px-4 py-3"
			aria-label="Departure airports watched"
		>
			{#each airports as airport (airport)}
				<li><Chip>{airport}</Chip></li>
			{/each}
		</ul>
	{/if}

	{#if count === 0}
		<EmptyState title="Nothing needs attention" level={3} class="py-8">
			{why}
		</EmptyState>
	{:else}
		<ul class="divide-border divide-y">
			{#each watch.flights as flight (flight.callsign)}
				{@const open = openRows[flight.callsign] ?? openAll}
				{@const target = rerouteTo(flight)}
				<li class="flex items-start gap-2 px-4">
					<Disclosure
						class="min-w-0 flex-1"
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
										{@render amendTo(flight, shown.text)}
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
							{#if has(flight, 'confirm-rnav') && flight.rnavRoute}
								{@const confirmed = confirmedRnav[flight.callsign] === true}
								{@const needs = flight.rnavRoute.needs}
								<!-- Laid out like a reroute row's box, with the confirm button deciding it. -->
								<div class="border-border rounded-lg border p-3">
									{#if confirmed}
										<p class="text-muted-foreground text-sm font-medium">{needs} confirmed</p>
										<p class="mt-1 font-semibold">The filed route is correct. No amendment.</p>
									{:else if flight.route}
										<p class="text-muted-foreground text-sm font-medium">Amend the route to</p>
										{@render amendTo(flight, flight.route.text)}
									{:else}
										<p class="text-muted-foreground text-sm font-medium">Ask the pilot</p>
										<p class="mt-1 font-semibold">
											Are you {needs} capable? If not, no route fits; they keep the filed route.
										</p>
									{/if}
									<p class="text-muted-foreground mt-2 text-sm">
										Filed route:
										<span class="font-mono break-words">{flight.filedRoute}</span>
									</p>
									<Button
										size="sm"
										variant="secondary"
										class="mt-3"
										pressed={confirmed}
										onclick={() => (confirmedRnav[flight.callsign] = !confirmed)}
									>
										Pilot confirms {needs}
									</Button>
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
					<!-- The route the line names; the CRC commands need two steps, so they're inside. -->
					{#if target && !open}
						<CopyButton text={target} label="{flight.callsign}'s new route" class="shrink-0" />
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</Panel>
