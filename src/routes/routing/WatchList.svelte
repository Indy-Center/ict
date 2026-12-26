<script lang="ts">
	import {
		Badge,
		Button,
		Chip,
		CopyButton,
		Disclosure,
		EmptyState,
		Fieldset,
		Icon,
		Panel,
		Radio,
		Switch
	} from '@indy-center/centerline-svelte';
	import { mdiAirplaneAlert } from '@mdi/js';
	import { amendCommand, loadCommand } from '$lib/routing/crc';
	import { formatAltitude } from '$lib/routing/flight';
	import {
		flightKey,
		type AttentionFlight,
		type Override,
		type Picks
	} from '$lib/routing/overrides';
	import type { NavState } from '$lib/routing/pbn';
	import type { Watch } from '$lib/server/watch';

	let {
		watch,
		openAll = false,
		hidden = [],
		onchoose,
		picks,
		onpick
	}: {
		watch: Omit<Watch, 'flights' | 'valid'> & { flights: AttentionFlight[] };
		/** The controller's choice about a flight. */
		onchoose: (flight: AttentionFlight, choice: Override | null) => void;
		/** The routes the controller picked, where a flight has several as good. */
		picks: Picks;
		onpick: (flight: AttentionFlight, id: string) => void;
		/** Every row open from the start (the dev demo's `&open`). */
		openAll?: boolean;
		/** Airports whose flights are left out: turned off, or staffed below the member. */
		hidden?: string[];
	} = $props();

	const NAV: Record<NavState, string> = {
		shown: 'shown by the plan',
		'ruled-out': 'ruled out by the plan',
		unsure: 'unsure from the plan'
	};

	type Flight = AttentionFlight;

	function rnav1({ departure, arrival }: Flight['navBasis']): string {
		if (departure === arrival) return NAV[departure];
		return `${NAV[departure]} for departures, ${NAV[arrival]} for arrivals`;
	}

	/**
	 * Flights whose pilot has confirmed RNAV, so their RNAV route shows. By `flightKey()`, so a
	 * refiled route, or a new flight under the callsign, is asked again (ict 0016).
	 */
	let confirmedRnav = $state<Record<string, boolean>>({});

	/**
	 * Which rows are open, by callsign. Kept here, not passed in, so the 15-second refresh
	 * leaves an open row open.
	 */
	let openRows = $state<Record<string, boolean>>({});

	/**
	 * The route a row is asking for: the one to ask the pilot about, once they've confirmed they
	 * can fly it or when there's no other, otherwise the one that needs no asking, or the
	 * controller's pick among those as good.
	 */
	function rerouteTo(flight: Flight) {
		const { route, askRoute } = flight.settlement;
		const asked =
			askRoute !== null && (confirmedRnav[flightKey(flight)] === true || route === null);
		if (asked) return { ...askRoute, asked };
		// A pick that's no longer an option is ignored.
		const picked = optionsFor(flight).find(({ id }) => id === picks[flightKey(flight)]) ?? route;
		return picked && { ...picked, asked };
	}

	/** The routes to pick from, best first; none when there's only the one to give. */
	function optionsFor({ settlement: { route, alternatives = [] } }: Flight) {
		return route && alternatives.length > 0 ? [route, ...alternatives] : [];
	}

	/** The flight's picked id, to bind its radios to: a group can't bind to a pair of functions. */
	function pickOf(flight: Flight) {
		return {
			get id() {
				return rerouteTo(flight)?.id;
			},
			set id(id) {
				if (id !== undefined) onpick(flight, id);
			}
		};
	}

	const count = $derived(watch.flights.length);
	/** The airports watched, where the member doesn't have all of Indy Center. */
	const airports = $derived(
		watch.scope.kind === 'session' || watch.scope.kind === 'pick'
			? watch.scope.airports.filter((code) => !hidden.includes(code))
			: null
	);
	/** Why the list is empty, when it's because no airport is watched; otherwise nothing. */
	const why = $derived.by(() => {
		if (airports?.length !== 0) return null;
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
		{#if why}
			<EmptyState title="Nothing needs attention" level={3} class="py-8">{why}</EmptyState>
		{:else}
			<EmptyState size="inline" class="px-4 py-3">Nothing needs attention.</EmptyState>
		{/if}
	{:else}
		<ul class="divide-border divide-y">
			{#each watch.flights as flight (flight.callsign)}
				{@const open = openRows[flight.callsign] ?? openAll}
				{@const coordinate = flight.settlement.issue === 'coordinate'}
				{@const target = coordinate ? null : rerouteTo(flight)}
				<li class="flex items-start gap-2 px-4">
					<Disclosure
						class="min-w-0 flex-1"
						bind:open={
							() => openRows[flight.callsign] ?? openAll,
							(open) => (openRows[flight.callsign] = open)
						}
					>
						{#snippet summary()}
							<!--
								No width of its own, then all of its parent's: Disclosure's wrapper would
								otherwise grow to the whole of a truncated line.
							-->
							<span class="flex w-0 min-w-full flex-wrap items-center gap-x-3 gap-y-1">
								<span class="font-mono font-semibold">{flight.callsign}</span>
								<span class="text-muted-foreground font-mono text-sm">
									{flight.departure}–{flight.arrival}
								</span>
								{#if coordinate}
									<Badge variant="yellow" size="sm">CDR: coordinate</Badge>
									<span class="min-w-0 truncate text-sm">
										Filed {flight.settlement.filed?.label}
									</span>
								{:else if target}
									<Badge variant="orange" size="sm">Reroute</Badge>
									{#if target.source === 'adr'}<Chip>ADR {target.id}</Chip>{/if}
									<span class="min-w-0 truncate text-sm">
										Amend route to {target.text}{flight.settlement.route ? '' : ' (if RNAV 1)'}
									</span>
								{/if}
							</span>
						{/snippet}

						<div class="space-y-3 pb-4">
							{#if coordinate}
								{@const { filed, route } = flight.settlement}
								<div class="border-border rounded-lg border p-3">
									<p class="text-sm">
										Filed CDR {filed?.label}, which needs coordination with traffic management
										before it is used.
									</p>
									{#if route}
										<p class="text-muted-foreground mt-3 text-sm font-medium">
											Or amend to the route that applies:
										</p>
										{@render amendTo(flight, route.text)}
									{/if}
									<p class="text-muted-foreground mt-2 text-sm">
										Filed route:
										<span class="font-mono break-words">{flight.filedRoute}</span>
									</p>
									<Switch
										label="Coordinated with traffic management"
										class="mt-2"
										checked={false}
										onchange={() => onchoose(flight, 'coordinated')}
									/>
								</div>
							{:else if target}
								{@const { route, askRoute, note } = flight.settlement}
								{@const options = optionsFor(flight)}
								{@const pick = pickOf(flight)}
								<div class="border-border rounded-lg border p-3">
									{#if note}<p class="mb-3 text-sm">{note}</p>{/if}
									<!-- They choose between the routes to give, so not while the asked one is shown. -->
									{#if !target.asked && options.length > 0}
										<Fieldset
											legend="Pick the departure for the runway in use"
											class="mb-3 min-w-0"
										>
											<!-- Mono from here: Radio's own class is for layout only. -->
											<div class="font-mono">
												{#each options as option (option.id)}
													<Radio
														label={option.text}
														name="departure-{flight.callsign}"
														value={option.id}
														bind:group={pick.id}
													/>
												{/each}
											</div>
										</Fieldset>
									{/if}
									<p class="text-muted-foreground text-sm font-medium">
										Amend the route to{target.asked ? ' (RNAV 1 route)' : ''}
									</p>
									{@render amendTo(flight, target.text)}
									<p class="text-muted-foreground mt-2 text-sm">
										Filed route:
										<span class="font-mono break-words">{flight.filedRoute || 'none filed'}</span>
									</p>
									<!-- Of the default criteria, a plan can only leave the RNAV 1 ones unsure. -->
									{#if askRoute && route}
										<Button
											size="sm"
											variant="secondary"
											class="mt-3"
											pressed={target.asked}
											onclick={() => (confirmedRnav[flightKey(flight)] = !target.asked)}
										>
											Pilot confirms RNAV 1
										</Button>
									{:else if askRoute}
										<p class="mt-2 text-sm">Only if the pilot confirms RNAV 1.</p>
									{/if}
									<!-- A returned flight was accepted on its CDR, so it goes back to that. -->
									{#if flight.returned}
										<Button
											size="sm"
											variant="secondary"
											class="mt-3"
											onclick={() => onchoose(flight, null)}
										>
											Accept CDR {flight.settlement.filed?.label}
										</Button>
									{:else}
										<Switch
											label="Keep the pilot's filed route"
											class="mt-2"
											checked={false}
											onchange={() => onchoose(flight, 'kept-filed')}
										/>
									{/if}
								</div>
							{/if}

							<p class="text-muted-foreground text-sm">
								<span class="font-mono">{flight.departure} → {flight.arrival}</span>
								· <span class="font-mono">{flight.aircraftType || 'no type'}</span>
								· {formatAltitude(flight.altitude)}
								· {flight.status === 'prefile' ? 'Prefiled' : 'On the ground'}
								· RNAV 1: {rnav1(flight.navBasis)}
							</p>
						</div>
					</Disclosure>
					<!-- The route the line names; the CRC commands need two steps, so they're inside. -->
					{#if target && !open}
						<CopyButton text={target.text} label="{flight.callsign}'s new route" class="shrink-0" />
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</Panel>
