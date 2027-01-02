<script lang="ts">
	import {
		Badge,
		Chip,
		CopyButton,
		DescriptionList,
		Disclosure,
		Link,
		Time
	} from '@indy-center/centerline-svelte';
	import type { Snippet } from 'svelte';
	import { formatAltitude } from '$lib/routing/flight';
	import { remark } from '$lib/routing/remark';
	import { shownRoute } from '$lib/routing/route-text';
	import type { SettledRoute } from '$lib/routing/settle';
	import {
		COPIED_ON_LEFT,
		NEW_TAB,
		routeName,
		routeWords,
		skyVectorUrl
	} from '$lib/routing/wording';
	import type { WatchedFlight } from '$lib/routing/listed';
	import Choice from './Choice.svelte';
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
		alternatives = [],
		tags = [],
		actionLine,
		copyClosed = false,
		before,
		end,
		children
	}: {
		flight: Pick<
			WatchedFlight,
			| 'callsign'
			| 'departure'
			| 'arrival'
			| 'aircraftType'
			| 'altitude'
			| 'filedRoute'
			| 'status'
			| 'assumedCriteria'
			| 'unchecked'
		> &
			Partial<Pick<WatchedFlight, 'others' | 'choice'>>;
		open?: boolean;
		/** What the flight needs, for a flight that needs something. */
		status?: 'reroute' | 'coordinate';
		/** The route the flight is on, for its chip. Left out, the chip names `amend`. */
		named?: SettledRoute | null;
		/** The route to give: the only one the rows show, with its strip remark. */
		amend?: SettledRoute | null;
		/** Others as good as `amend`, for the controller to assign instead (ict 0019). */
		alternatives?: Offered[];
		/** Words about the flight that aren't a route, each a badge: "Kept as filed". */
		tags?: string[];
		/**
		 * The action line's words, on the closed row's second line, before the route to give and its
		 * remark, which a flight with a `status` has there without any.
		 */
		actionLine?: string;
		/** Whether the route to give can be copied beside the closed row. */
		copyClosed?: boolean;
		/** Above the rows: why. */
		before?: Snippet;
		/** After the line, open or closed: an instructor's Delete on a sweatbox. */
		end?: Snippet;
		/** Below the rows: the controller's switches and buttons. */
		children?: Snippet;
	} = $props();

	const STATUS = {
		reroute: { text: 'Reroute', variant: 'orange' },
		coordinate: { text: 'CDR: coordinate', variant: 'yellow' }
	} as const;

	/** A route the controller can assign; only those under "More routes" can have notes. */
	type Offered = SettledRoute & { needsCoordination: boolean; notes?: string[] };

	/** What a controller chose, before whose choice it was (ict 0015). */
	const CHOSE: Record<NonNullable<WatchedFlight['choice']>['kind'], string> = {
		'kept-filed': 'Kept as filed',
		coordinated: 'Coordinated',
		// As its button says it, "Assign <route>": it read "Returned to the route that applies".
		returned: 'Assigned the route that applies',
		assigned: 'Assigned'
	};

	const others = $derived(flight.others ?? []);

	let mapOpen = $state(false);

	/** The size of what's after the line, so an open row's line can leave room for it. */
	let endWidth = $state(0);
	let endHeight = $state(0);
	/** Open, what's after the line sits over the line's end, not in a column beside the drawer. */
	const lifted = $derived(open && !!end);
	/** A route for the map, named as a chip names it. */
	const mapped = (route: SettledRoute) => ({ label: routeName(route), text: route.text });
	/** What the map draws after the filed route: the route to give. */
	const secondRoute = $derived(amend);

	/** The filed route without DCT and speed and level groups, as it's shown and linked. */
	const filedShown = $derived(shownRoute(flight.filedRoute));

	/** The route the chip names. */
	const chip = $derived(named ?? amend);
	const given = $derived(amend ? remark(flight, amend.text) : null);
</script>

<!--
	A route's text, opening the whole route in SkyVector (the user, 2026-12-26). One with no fix in it
	reads DIRECT, and has no copy button anywhere on the row (ict 0034).
-->
{#snippet onSkyVector(route: string)}
	{@const text = routeWords(route)}
	<Link
		href={skyVectorUrl(flight.departure, text, flight.arrival)}
		target="_blank"
		rel="noopener"
		title="Open in SkyVector"
		aria-label={NEW_TAB(text)}
	>
		{text}
	</Link>
{/snippet}

<!-- Routes the controller could give instead, each to copy or to assign for everyone (ict 0015). -->
{#snippet offer(routes: Offered[])}
	<!-- By center too: two centers' routes can share an id and a text. -->
	{#each routes as route (`${route.artcc} ${route.source} ${route.id} ${route.text}`)}
		{@const name = routeName(route)}
		<li class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
			<div class="min-w-0 flex-1 basis-48 space-y-1">
				<div class="flex flex-wrap items-center gap-2">
					<Chip>{name}</Chip>
					<!-- A badge beside the name, not a line under the route (the user, 2026-12-27). -->
					{#if route.needsCoordination}
						<Badge variant="yellow" size="sm" pill>Needs coordination</Badge>
					{/if}
					{#if route.assumed}
						<Badge variant="gray" size="sm" pill>RNAV 1 assumed</Badge>
					{/if}
				</div>
				<p class="font-mono break-words">{@render onSkyVector(route.text)}</p>
				{#each route.notes ?? [] as note (note)}
					<p class="text-muted-foreground text-sm">{note}</p>
				{/each}
			</div>
			<div class="flex items-center gap-2">
				{#if route.text}
					<CopyButton
						text={route.text}
						label="{name} for {flight.callsign}"
						class={COPIED_ON_LEFT}
					/>
				{/if}
				<Choice {flight} action="assign" label="Assign" route={{ ...route, name }} />
			</div>
		</li>
	{/each}
{/snippet}

<!-- A row with a button at its end gets room above and below it: the button is as tall as a line. -->
<li class={['relative flex items-center gap-2 px-4', end && 'py-2']}>
	<Disclosure class="min-w-0 flex-1" bind:open>
		{#snippet summary()}
			<!--
				No width of its own, then all of its parent's: Disclosure's wrapper would otherwise grow
				to the whole of a truncated line.
			-->
			<span
				class="flex w-0 min-w-full flex-wrap items-center gap-x-3 gap-y-1"
				style:padding-right={lifted ? `${endWidth + 8}px` : undefined}
				style:min-height={lifted ? `${endHeight}px` : undefined}
			>
				<span class="font-mono font-semibold">{flight.callsign}</span>
				<span class="text-muted-foreground font-mono text-sm">
					{flight.departure}–{flight.arrival}
				</span>
				{#if status}
					<Badge variant={STATUS[status].variant} size="sm">{STATUS[status].text}</Badge>
				{/if}
				{#if chip}<Chip>{routeName(chip)}</Chip>{/if}
				{#each tags as tag (tag)}
					<Badge variant="gray" size="sm" pill>{tag}</Badge>
				{/each}
				<!-- Records ICT can't evaluate are never left out silently (ict 0034): the open row names them. -->
				{#if flight.unchecked.length > 0}
					<Badge variant="gray" size="sm" pill>Not checked</Badge>
				{/if}
				<!--
					The action line: always a line of its own, the row's second (the user, 2026-12-27).
					Beside the chips it was there or not by the width left over, so no two rows read alike.
					It stays when the row is open (the user, 2026-12-27), so the line pressed doesn't change.
				-->
				{#if status && (actionLine || amend)}
					<!--
						The route to give and its strip remark, with no words naming either (the user,
						2026-12-28: what to do with them is plain, and the labels cluttered the row). Where
						both don't fit the remark goes under the route, which is cut short only at the row's
						whole width; the remark never is.
					-->
					<span class="flex w-full min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
						<span class="max-w-full min-w-0 truncate">
							{actionLine}
							{#if amend}<span class="font-mono">{routeWords(amend.text)}</span>{/if}
						</span>
						{#if given}
							<!-- A dot between the two (the user, 2026-12-28), which stays with the remark. -->
							<span class="text-muted-foreground shrink-0 font-mono">
								<span aria-hidden="true">·</span>
								{given}
							</span>
						{/if}
					</span>
				{/if}
			</span>
		{/snippet}

		<div class="space-y-3 pb-4">
			{@render before?.()}
			{#if alternatives.length > 0}
				<div>
					<p class="text-sm">
						These are as good as the route below. Assign the one for the runway in use:
					</p>
					<ul class="divide-border divide-y" aria-label="Routes as good as the one to give">
						{@render offer(alternatives)}
					</ul>
				</div>
			{/if}
			<DescriptionList terms="fit">
				{#if amend && given}
					<div>
						<dt>Reroute</dt>
						<dd class="flex items-center gap-2">
							<p class="min-w-0 flex-1 font-mono font-semibold break-words">
								{@render onSkyVector(amend.text)}
							</p>
							{#if amend.text}
								<CopyButton
									text={amend.text}
									label="{flight.callsign}'s new route"
									class={COPIED_ON_LEFT}
								/>
							{/if}
						</dd>
					</div>
					<div>
						<dt>Remarks</dt>
						<dd class="flex items-center gap-2">
							<p class="min-w-0 flex-1 font-mono font-semibold break-words">{given}</p>
							<CopyButton text={given} label="{flight.callsign}'s remarks" class={COPIED_ON_LEFT} />
						</dd>
					</div>
				{/if}
				{#if flight.choice}
					{@const { kind, position, at } = flight.choice}
					<div>
						<dt>Choice</dt>
						<!-- Zulu alone: controllers match it to what they say on frequency. -->
						<dd>
							{CHOSE[kind]}{position ? ` by ${position}` : ''}, <Time value={at} zone="zulu" />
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
				{#if flight.assumedCriteria.length > 0}
					<div>
						<dt>Navigation</dt>
						<!-- No key: two facilities' criteria can share an id. -->
						{#each flight.assumedCriteria as { id }}
							<dd class="flex flex-wrap items-center gap-2">
								{id}
								<Badge variant="gray" size="sm" pill>Assumed</Badge>
							</dd>
						{/each}
					</div>
				{/if}
				{#if flight.unchecked.length > 0}
					<div>
						<dt>Not checked</dt>
						<!-- No key: two centers' records can share an id, and a reason with it. -->
						{#each flight.unchecked as record}
							<dd class="break-words">{routeName(record)}: {record.reason}</dd>
						{/each}
					</div>
				{/if}
			</DescriptionList>
			{@render children?.()}
			{#if others.length > 0}
				<Disclosure>
					{#snippet summary()}More routes ({others.length}){/snippet}
					<ul class="divide-border divide-y pt-1">
						{@render offer(others)}
					</ul>
				</Disclosure>
			{/if}
			<Disclosure bind:open={mapOpen}>
				{#snippet summary()}Route map{/snippet}
				<!-- Read only once it's opened: every row has one. -->
				{#if mapOpen}
					<div class="space-y-3 pt-1">
						<RouteMap
							rowOpen={open}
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
	{#if amend?.text && copyClosed && !open}
		<CopyButton
			text={amend.text}
			label="{flight.callsign}'s new route"
			class={['shrink-0', COPIED_ON_LEFT]}
		/>
	{/if}
	<!--
		Beside the line. Open, it is lifted over the line's end, which leaves room for it: as a
		column of the row it took its width from everything the row opened to (the user, 2026-12-27).
	-->
	{#if end}
		<div
			class={['shrink-0', open && 'absolute top-2 right-4']}
			bind:clientWidth={endWidth}
			bind:clientHeight={endHeight}
		>
			{@render end()}
		</div>
	{/if}
</li>
