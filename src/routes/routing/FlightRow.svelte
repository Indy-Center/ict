<script lang="ts">
	import {
		Badge,
		Chip,
		CopyButton,
		DescriptionList,
		Disclosure
	} from '@indy-center/centerline-svelte';
	import type { Snippet } from 'svelte';
	import { formatAltitude } from '$lib/routing/flight';
	import type { AttentionFlight } from '$lib/routing/overrides';
	import type { NavState } from '$lib/routing/pbn';
	import { amendment } from '$lib/routing/remark';
	import type { SettledRoute } from '$lib/routing/settle';

	/*
	 * One flight's line in either list, and what it opens to: the same rows in the same order for
	 * every flight (the user, 2026-12-26). The lists say what the flight is; this is the only place
	 * that lays it out.
	 */
	let {
		flight,
		open = $bindable(false),
		status,
		named = null,
		amend = null,
		routeNote,
		tags = [],
		line,
		copyable = false,
		copyClosed = false,
		before,
		children
	}: {
		flight: Pick<
			AttentionFlight,
			| 'callsign'
			| 'departure'
			| 'arrival'
			| 'aircraftType'
			| 'altitude'
			| 'filedRoute'
			| 'status'
			| 'navBasis'
		>;
		open?: boolean;
		/** What the flight needs, for a flight that needs something. */
		status?: 'reroute' | 'coordinate';
		/** The route the flight is on, for its chip. Left out, the chip names `amend`. */
		named?: SettledRoute | null;
		/** The route to give: it gets the strip remark, a copy button and the line to read. */
		amend?: SettledRoute | null;
		/** A few words after the route, such as "RNAV 1 route". */
		routeNote?: string;
		/** Words about the flight that aren't a route, each a badge: "No adapted route". */
		tags?: string[];
		/** What the closed row says after its chips. */
		line?: string;
		/** A route that isn't given but may be copied (a silent ADR's). */
		copyable?: boolean;
		/** Whether the route to give can be copied beside the closed row. */
		copyClosed?: boolean;
		/** Above the rows: why, and anything that chooses the route. */
		before?: Snippet;
		/** Below the rows: the controller's switches and buttons. */
		children?: Snippet;
	} = $props();

	const SOURCE: Record<SettledRoute['source'], string> = {
		event: 'Event',
		adar: 'ADAR',
		manual: 'Manual',
		rmt: 'RMT',
		cdr: 'CDR',
		adr: 'ADR'
	};

	const NAV: Record<NavState, string> = {
		shown: 'shown by the plan',
		'ruled-out': 'ruled out by the plan',
		unsure: 'unsure from the plan'
	};

	const STATUS = {
		reroute: { text: 'Reroute', variant: 'orange' },
		coordinate: { text: 'CDR: coordinate', variant: 'yellow' }
	} as const;

	/** The route the chip names, and the one the Route row shows. */
	const chip = $derived(named ?? amend);
	const route = $derived(amend ?? named);
	const given = $derived(amend ? amendment(flight, amend.text) : null);

	const rnav1 = $derived.by(() => {
		const { departure, arrival } = flight.navBasis;
		if (departure === arrival) return NAV[departure];
		return `${NAV[departure]} for departures, ${NAV[arrival]} for arrivals`;
	});
</script>

<li class="flex items-start gap-2 px-4">
	<Disclosure class="min-w-0 flex-1" bind:open>
		{#snippet summary()}
			<!--
				No width of its own, then all of its parent's: Disclosure's wrapper would otherwise grow
				to the whole of a truncated line.
			-->
			<span class="flex w-0 min-w-full flex-wrap items-center gap-x-3 gap-y-1">
				<span class="font-mono font-semibold">{flight.callsign}</span>
				<span class="text-muted-foreground font-mono text-sm">
					{flight.departure}–{flight.arrival}
				</span>
				{#if status}
					<Badge variant={STATUS[status].variant} size="sm">{STATUS[status].text}</Badge>
				{/if}
				{#if chip}<Chip>{SOURCE[chip.source]} {chip.label ?? chip.id}</Chip>{/if}
				{#each tags as tag (tag)}
					<Badge variant="gray" size="sm" pill>{tag}</Badge>
				{/each}
				{#if line}<span class="min-w-0 truncate text-sm">{line}</span>{/if}
			</span>
		{/snippet}

		<div class="space-y-3 pb-4">
			{@render before?.()}
			<DescriptionList terms="fit">
				{#if given}
					<div>
						<dt>Remarks</dt>
						<dd class="flex items-center gap-2">
							<p class="min-w-0 flex-1 font-mono font-semibold break-words">{given.remark}</p>
							<CopyButton text={given.remark} label="{flight.callsign}'s remarks" />
						</dd>
					</div>
				{/if}
				<div>
					<dt>Route</dt>
					<dd class="flex items-center gap-2">
						{#if route}
							<p class="min-w-0 flex-1 font-mono font-semibold break-words">{route.text}</p>
							{#if routeNote}<span class="text-muted-foreground shrink-0">{routeNote}</span>{/if}
							{#if amend}
								<CopyButton text={route.text} label="{flight.callsign}'s new route" />
							{:else if copyable}
								<CopyButton text={route.text} label="{flight.callsign}'s route" />
							{/if}
						{:else}
							None
						{/if}
					</dd>
				</div>
				{#if given}
					<div>
						<dt>Read</dt>
						<dd>{given.read}</dd>
					</div>
				{/if}
				<div>
					<dt>Filed</dt>
					<dd class="font-mono break-words">{flight.filedRoute || 'none filed'}</dd>
				</div>
				<div>
					<dt>Flight</dt>
					<dd>
						<span class="font-mono">{flight.aircraftType || 'no type'}</span>
						· {formatAltitude(flight.altitude)}
						· {flight.status === 'prefile' ? 'Prefiled' : 'On the ground'}
					</dd>
				</div>
				<div>
					<dt>RNAV 1</dt>
					<dd>{rnav1}</dd>
				</div>
			</DescriptionList>
			{@render children?.()}
		</div>
	</Disclosure>
	<!-- The route the line names, without opening the row. -->
	{#if amend && copyClosed && !open}
		<CopyButton text={amend.text} label="{flight.callsign}'s new route" class="shrink-0" />
	{/if}
</li>
