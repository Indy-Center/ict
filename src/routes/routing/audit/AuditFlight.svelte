<script lang="ts">
	import { Badge, Chip, DescriptionList, Link, Time } from '@indy-center/centerline-svelte';
	import { formatAltitude, parseAltitude } from '$lib/routing/flight';
	import { shownRoute } from '$lib/routing/route-text';
	import {
		navigationAssumed,
		navigationName,
		NEW_TAB,
		routeName,
		skyVectorUrl
	} from '$lib/routing/wording';
	import type { AuditFlight } from '$lib/server/audit';

	/* Everything the audit shows of one flight, for its open row (ict 0015). */
	let { flight }: { flight: AuditFlight } = $props();

	const CHOICE: Record<NonNullable<AuditFlight['choiceKind']>, string> = {
		'kept-filed': 'Kept as filed',
		coordinated: 'Coordinated',
		returned: 'Gave the route that applies',
		assigned: 'Gave another route'
	};
	const LEVEL = { cab: 'tower cab', tracon: 'TRACON', center: 'center' };

	const altitude = $derived.by(() => {
		const feet = parseAltitude(flight.altitude);
		return feet === null ? flight.altitude || 'no altitude' : formatAltitude(feet);
	});
	/** Null until the flight is settled. */
	const navigation = $derived.by(() => {
		const { navDeparture, navArrival, navPointToPoint } = flight;
		if (!navDeparture || !navArrival || !navPointToPoint) return null;
		return { departure: navDeparture, arrival: navArrival, pointToPoint: navPointToPoint };
	});
	const coveredBy = $derived.by(() => {
		const { coverage, coverageCallsign, leftAt } = flight;
		if (coverage === 'none') return 'Nobody';
		if (coverage === 'unknown') return "Unknown: vNAS couldn't say";
		if (coverage) return `${coverageCallsign ?? 'Not recorded'} (${LEVEL[coverage]})`;
		return leftAt ? 'Not recorded: it never departed' : 'Recorded when it departs';
	});
	const at = (position: string | null) => (position ? `at ${position}` : 'on no position');
</script>

<!-- A route as a controller reads it, opening the whole of it in SkyVector. -->
{#snippet route(filed: string | null)}
	{@const text = shownRoute(filed ?? '')}
	<p class="font-mono break-words">
		{#if text}
			<Link
				href={skyVectorUrl(flight.departure, text, flight.arrival)}
				target="_blank"
				rel="noopener"
				title="Open in SkyVector"
				aria-label={NEW_TAB(text)}
			>
				{text}
			</Link>
		{:else}
			none filed
		{/if}
	</p>
{/snippet}

{#snippet zulu(value: Date)}<Time {value} show="datetime" zone="zulu" />{/snippet}

<DescriptionList terms="fit">
	<div>
		<dt>First filed</dt>
		<dd>{@render route(flight.firstRoute)}</dd>
	</div>
	<div>
		<dt>Assigned</dt>
		<dd class="space-y-1">
			{#if flight.assignedSource && flight.assignedId}
				<p class="flex flex-wrap items-center gap-2">
					<Chip>
						{routeName({
							source: flight.assignedSource,
							id: flight.assignedId,
							label: flight.assignedLabel
						})}
					</Chip>
					{#if flight.neededReroute}
						<Badge variant="orange" size="sm" pill>Needed a reroute</Badge>
					{/if}
				</p>
				{@render route(flight.assignedRoute)}
			{:else}
				{flight.settlementKind ? 'No route fits' : 'Not settled'}
				{#if flight.neededReroute}
					<Badge variant="orange" size="sm" pill>Needed a reroute</Badge>
				{/if}
			{/if}
		</dd>
	</div>
	{#if flight.adrMatch}
		<div>
			<dt>Matched</dt>
			<dd>{flight.adrMatch === 'line' ? 'By a crossing line' : 'By a transition fix'}</dd>
		</div>
	{/if}
	<div>
		<dt>Navigation</dt>
		<dd class="flex flex-wrap items-center gap-2">
			{#if navigation}
				{navigationName(navigation)}
				{#if navigationAssumed(navigation)}
					<Badge variant="gray" size="sm" pill>Assumed</Badge>
				{/if}
			{:else}
				Not recorded
			{/if}
		</dd>
	</div>
	<div>
		<dt>Flight</dt>
		<dd><span class="font-mono">{flight.aircraftShort || 'no type'}</span> · {altitude}</dd>
	</div>
	<div>
		<dt>Equipment</dt>
		<dd class="font-mono break-words">{flight.aircraft || 'none filed'}</dd>
	</div>
	<div>
		<dt>Departed</dt>
		<dd class="space-y-1">
			{#if flight.departedAt}
				<!-- When first: "none filed" alone read as a flight that didn't depart. -->
				<p>{@render zulu(flight.departedAt)}</p>
				{@render route(flight.departedRoute)}
			{:else if flight.leftAt}
				Never departed, last seen {@render zulu(flight.leftAt)}
			{:else}
				Not yet
			{/if}
		</dd>
	</div>
	<div>
		<dt>Covered by</dt>
		<dd>{coveredBy}</dd>
	</div>
	<div>
		<dt>First listed</dt>
		<dd>
			{#if flight.listedAt}
				{@render zulu(flight.listedAt)}, {at(flight.listedPosition)}
			{:else}
				Never
			{/if}
		</dd>
	</div>
	<div>
		<dt>Choice</dt>
		<dd class="space-y-1">
			{#if flight.choiceKind}
				<p class="flex flex-wrap items-center gap-2">
					{CHOICE[flight.choiceKind]}
					{#if flight.choiceSource && flight.choiceId}
						<Chip>
							{routeName({
								source: flight.choiceSource,
								id: flight.choiceId,
								label: flight.choiceLabel
							})}
						</Chip>
					{/if}
				</p>
				{#if flight.choiceRoute}{@render route(flight.choiceRoute)}{/if}
				<p>
					By <span class="font-mono">{flight.choiceCid ?? 'an unrecorded CID'}</span>
					{at(flight.choicePosition)}{#if flight.choiceAt}, {@render zulu(flight.choiceAt)}{/if}
				</p>
				<!-- Nothing for one that needed none: the server refuses one that does without it. -->
				{#if flight.choiceCoordinated}<p>Coordination confirmed</p>{/if}
			{:else}
				None
			{/if}
		</dd>
	</div>
</DescriptionList>
