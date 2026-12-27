<script lang="ts">
	import {
		Badge,
		Chip,
		CopyButton,
		DescriptionList,
		Disclosure,
		Link
	} from '@indy-center/centerline-svelte';
	import type { Snippet } from 'svelte';
	import { formatAltitude } from '$lib/routing/flight';
	import type { AttentionFlight } from '$lib/routing/overrides';
	import { remark } from '$lib/routing/remark';
	import { shownRoute } from '$lib/routing/route-text';
	import type { SettledRoute } from '$lib/routing/settle';
	import RouteMap from './RouteMap.svelte';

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
		> &
			Partial<Pick<AttentionFlight, 'others'>>;
		open?: boolean;
		/** What the flight needs, for a flight that needs something. */
		status?: 'reroute' | 'coordinate';
		/** The route the flight is on, for its chip. Left out, the chip names `amend`. */
		named?: SettledRoute | null;
		/** The route to give: the only one the rows show, with its strip remark. */
		amend?: SettledRoute | null;
		/** Words about the flight that aren't a route, each a badge: "No adapted route". */
		tags?: string[];
		/** What the closed row says after its chips. */
		line?: string;
		/** Show the route the flight is on, to copy: a silent ADR's, which the plan doesn't have. */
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

	const STATUS = {
		reroute: { text: 'Reroute', variant: 'orange' },
		coordinate: { text: 'CDR: coordinate', variant: 'yellow' }
	} as const;

	const others = $derived(flight.others ?? []);

	let mapOpen = $state(false);
	/** A route for the map, named as a chip names it. */
	const mapped = (route: SettledRoute) => ({
		label: `${SOURCE[route.source]} ${route.label ?? route.id}`,
		text: route.text
	});
	/** What the map draws after the filed route: the route to give or a silent ADR's. */
	const secondRoute = $derived(amend ?? (copyable ? named : null));

	/** The filed route without DCT and speed and level groups, as it's shown and linked. */
	const filedShown = $derived(shownRoute(flight.filedRoute));

	/** The route the chip names. */
	const chip = $derived(named ?? amend);
	const given = $derived(amend ? remark(flight, amend.text) : null);

	/** The best navigation the plan allows, by phase where the two differ. */
	const navigation = $derived.by(() => {
		const { departure, arrival, pointToPoint } = flight.navBasis;
		const spec = {
			shown: 'RNAV 1',
			// Neither shown nor ruled out: taken as RNAV 1, and marked (the user, 2026-12-26).
			unsure: 'RNAV 1',
			'ruled-out': pointToPoint === 'shown' ? 'Point-to-point' : 'Conventional'
		};
		if (spec[departure] === spec[arrival]) return spec[departure];
		return `${spec[departure]} on departure, ${spec[arrival]} on arrival`;
	});
	const navigationAssumed = $derived(
		flight.navBasis.departure === 'unsure' || flight.navBasis.arrival === 'unsure'
	);
	/** The route on the line needs RNAV 1 the plan only lets us assume. */
	const routeAssumed = $derived((amend ?? named)?.assumed === true);
</script>

<!-- A route's text, opening the whole route in SkyVector (the user, 2026-12-26). -->
{#snippet onSkyVector(text: string)}
	<Link
		href="https://skyvector.com/?fpl={encodeURIComponent(
			`${flight.departure} ${text} ${flight.arrival}`
		)}"
		target="_blank"
		rel="noopener"
		title="Open in SkyVector"
	>
		{text}
	</Link>
{/snippet}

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
				{#if routeAssumed}<Badge variant="gray" size="sm" pill>RNAV 1 assumed</Badge>{/if}
				{#each tags as tag (tag)}
					<Badge variant="gray" size="sm" pill>{tag}</Badge>
				{/each}
				{#if line}<span class="min-w-0 truncate text-sm">{line}</span>{/if}
			</span>
		{/snippet}

		<div class="space-y-3 pb-4">
			{@render before?.()}
			<DescriptionList terms="fit">
				{#if amend && given}
					<div>
						<dt>Reroute</dt>
						<dd class="flex items-center gap-2">
							<p class="min-w-0 flex-1 font-mono font-semibold break-words">
								{@render onSkyVector(amend.text)}
							</p>
							<CopyButton text={amend.text} label="{flight.callsign}'s new route" />
						</dd>
					</div>
					<div>
						<dt>Remarks</dt>
						<dd class="flex items-center gap-2">
							<p class="min-w-0 flex-1 font-mono font-semibold break-words">{given}</p>
							<CopyButton text={given} label="{flight.callsign}'s remarks" />
						</dd>
					</div>
				{:else if copyable && named}
					<div>
						<dt>ADR route</dt>
						<dd class="flex items-center gap-2">
							<p class="min-w-0 flex-1 font-mono font-semibold break-words">
								{@render onSkyVector(named.text)}
							</p>
							<CopyButton text={named.text} label="{flight.callsign}'s route" />
						</dd>
					</div>
				{/if}
				<div>
					<dt>Filed</dt>
					<dd class="font-mono break-words">
						{#if filedShown}{@render onSkyVector(filedShown)}{:else}none filed{/if}
					</dd>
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
					<dt>Navigation</dt>
					<dd class="flex flex-wrap items-center gap-2">
						{navigation}
						{#if navigationAssumed}<Badge variant="gray" size="sm" pill>Assumed</Badge>{/if}
					</dd>
				</div>
			</DescriptionList>
			{@render children?.()}
			{#if others.length > 0}
				<Disclosure>
					{#snippet summary()}More routes ({others.length}){/snippet}
					<ul class="divide-border divide-y pt-1">
						{#each others as other (other.source + other.id + other.text)}
							<li class="flex items-center gap-3 py-2">
								<div class="min-w-0 flex-1 space-y-1">
									<div class="flex flex-wrap items-center gap-2">
										<Chip>{SOURCE[other.source]} {other.label ?? other.id}</Chip>
										{#if other.assumed}
											<Badge variant="gray" size="sm" pill>RNAV 1 assumed</Badge>
										{/if}
									</div>
									<p class="font-mono break-words">{@render onSkyVector(other.text)}</p>
									{#each other.notes as note (note)}
										<p class="text-muted-foreground text-sm">{note}</p>
									{/each}
								</div>
								<CopyButton
									text={other.text}
									label="{SOURCE[other.source]} {other.label ?? other.id} for {flight.callsign}"
								/>
							</li>
						{/each}
					</ul>
				</Disclosure>
			{/if}
			<Disclosure bind:open={mapOpen}>
				{#snippet summary()}Route map{/snippet}
				<!--
					Read only once it's opened: every row has one. Gone when the row closes too, and the
					route picked on it with it (ict 0020).
				-->
				{#if open && mapOpen}
					<div class="space-y-3 pt-1">
						<RouteMap
							departure={flight.departure}
							arrival={flight.arrival}
							filed={{ label: 'Filed', text: flight.filedRoute }}
							given={secondRoute && mapped(secondRoute)}
							others={others.map(mapped)}
							routeLink={onSkyVector}
						/>
					</div>
				{/if}
			</Disclosure>
		</div>
	</Disclosure>
	<!-- The route the line names, without opening the row. -->
	{#if amend && copyClosed && !open}
		<CopyButton text={amend.text} label="{flight.callsign}'s new route" class="shrink-0" />
	{/if}
</li>
