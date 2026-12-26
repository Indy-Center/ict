<script lang="ts">
	import {
		Button,
		Chip,
		EmptyState,
		Fieldset,
		Icon,
		Panel,
		Radio,
		Switch
	} from '@indy-center/centerline-svelte';
	import { mdiAirplaneAlert } from '@mdi/js';
	import {
		flightKey,
		type AttentionFlight,
		type Override,
		type Picks
	} from '$lib/routing/overrides';
	import type { Watch } from '$lib/server/watch';
	import FlightRow from './FlightRow.svelte';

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

	type Flight = AttentionFlight;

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
				{#if flight.settlement.issue === 'coordinate'}
					{@const { filed, route } = flight.settlement}
					<FlightRow
						{flight}
						status="coordinate"
						named={filed}
						amend={route}
						bind:open={
							() => openRows[flight.callsign] ?? openAll,
							(open) => (openRows[flight.callsign] = open)
						}
					>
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
						<Switch
							label="Coordinated with traffic management"
							checked={false}
							onchange={() => onchoose(flight, 'coordinated')}
						/>
					</FlightRow>
				{:else}
					{@const target = rerouteTo(flight)}
					{@const { route, askRoute, note } = flight.settlement}
					{@const options = optionsFor(flight)}
					{@const pick = pickOf(flight)}
					<FlightRow
						{flight}
						status="reroute"
						amend={target}
						routeNote={target?.asked ? 'RNAV 1 route' : undefined}
						line={target
							? `Amend route to ${target.text}${route ? '' : ' (if RNAV 1)'}`
							: undefined}
						copyClosed
						bind:open={
							() => openRows[flight.callsign] ?? openAll,
							(open) => (openRows[flight.callsign] = open)
						}
					>
						{#snippet before()}
							{#if note}<p class="text-sm">{note}</p>{/if}
							<!-- They choose between the routes to give, so not while the asked one is shown. -->
							{#if target && !target.asked && options.length > 0}
								<Fieldset legend="Pick the departure for the runway in use" class="min-w-0">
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
						{/snippet}
						<!-- Of the default criteria, a plan can only leave the RNAV 1 ones unsure. -->
						{#if askRoute && route}
							<Button
								size="sm"
								variant="secondary"
								pressed={target?.asked}
								onclick={() => (confirmedRnav[flightKey(flight)] = !target?.asked)}
							>
								Pilot confirms RNAV 1
							</Button>
						{:else if askRoute}
							<p class="text-sm">Only if the pilot confirms RNAV 1.</p>
						{/if}
						<!-- A returned flight was accepted on its CDR, so it goes back to that. -->
						{#if flight.returned}
							<Button size="sm" variant="secondary" onclick={() => onchoose(flight, null)}>
								Accept CDR {flight.settlement.filed?.label}
							</Button>
						{:else}
							<Switch
								label="Keep the pilot's filed route"
								checked={false}
								onchange={() => onchoose(flight, 'kept-filed')}
							/>
						{/if}
					</FlightRow>
				{/if}
			{/each}
		</ul>
	{/if}
</Panel>
