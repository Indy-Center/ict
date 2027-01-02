<script lang="ts">
	import {
		Badge,
		Button,
		Checkbox,
		Chip,
		Disclosure,
		EmptyState,
		Field,
		Input,
		PageHeader,
		Pagination,
		Select,
		Table,
		Th,
		Time
	} from '@indy-center/centerline-svelte';
	import type { ComponentProps } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		APART,
		GROUPS,
		RESULTS,
		type AuditApart,
		type AuditGroup,
		type AuditResult
	} from '$lib/routing/audit';
	import { routeName } from '$lib/routing/wording';
	import { APP } from '$lib/tools';
	import AuditFlight from './AuditFlight.svelte';

	/* Every recorded live flight, and how many needed a reroute and got one (ict 0015). */
	let { data } = $props();

	const PATH = '/routing/audit';

	const RESULT: Record<
		AuditResult,
		{ text: string; variant: ComponentProps<typeof Badge>['variant'] }
	> = {
		amended: { text: 'Amended', variant: 'green' },
		'as-filed': { text: 'As filed', variant: 'gray' },
		other: { text: 'Other route', variant: 'yellow' },
		left: { text: 'Left', variant: 'gray' },
		open: { text: 'Not yet ended', variant: 'sky' }
	};
	const GROUP: Record<AuditGroup | AuditApart, string> = {
		unstaffed: 'Unstaffed',
		unlisted: 'Staffed, tool not open',
		listed: 'Staffed, on a list',
		unknown: 'Coverage unknown',
		open: 'Not yet ended',
		left: 'Never departed'
	};

	/** The dev stand-in for the role (`auditor.ts`), kept in every link so it isn't lost. */
	const standIn = $derived(
		['demo', 'auditor'].filter((name) => page.url.searchParams.has(name)).map((name) => [name, ''])
	);
	/** The filters in force, as an address has them. */
	const query = $derived(
		new URLSearchParams([
			...standIn,
			...Object.entries(data.filters).filter((filter): filter is [string, string] => !!filter[1])
		])
	);

	const total = $derived(data.counts.total.flights);
	/** The first flight on this page, counted from 1: every page before it is full. */
	const first = $derived(
		data.page === data.pageCount
			? total - data.flights.length + 1
			: (data.page - 1) * data.flights.length + 1
	);

	/** Another page under the address's own filters, so one that names none stays the last 7 days. */
	async function turnTo(wanted: number) {
		const there = new URLSearchParams(page.url.searchParams);
		there.set('page', String(wanted));
		// To the top of the list, not of the page, which left the list off screen.
		await goto(`${PATH}?${there}`, { keepFocus: true, noScroll: true });
		list?.scrollIntoView({ block: 'start' });
	}
	/** The list of flights, above its table. */
	let list = $state<HTMLElement>();
	/** Whether the address names any filter: without one the page shows the last 7 days. */
	const filtered = $derived(
		[...page.url.searchParams.keys()].some((name) => name !== 'demo' && name !== 'auditor')
	);
</script>

<svelte:head>
	<title>Routing audit | {APP.label} | Indy Center</title>
</svelte:head>

{#snippet countRow(name: AuditGroup | AuditApart | 'total', label: string)}
	{@const { flights, needed, amended, kept } = data.counts[name]}
	<tr>
		<Th scope="row">{label}</Th>
		<td>{flights}</td>
		<td>{needed}</td>
		<td>{amended}</td>
		<td>{kept}</td>
	</tr>
{/snippet}

<div class="mx-auto max-w-6xl space-y-6 px-4 py-8">
	<PageHeader title="Routing audit">
		Every recorded live flight, and how many needed a reroute and got one.
		{#snippet actions()}
			<Button variant="secondary" href="{PATH}/csv?{query}" download>Download CSV</Button>
		{/snippet}
	</PageHeader>

	<!-- A plain GET form: the filters are the address. A new filter starts from the first page. -->
	<form
		method="get"
		action={PATH}
		data-sveltekit-keepfocus
		data-sveltekit-noscroll
		class="space-y-4"
	>
		{#each standIn as [name, value] (name)}<input type="hidden" {name} {value} />{/each}
		<div class="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
			<Field label="First seen from" hint="A UTC day." required>
				{#snippet children(control)}
					<Input {...control} type="date" name="from" value={data.filters.from} />
				{/snippet}
			</Field>
			<Field label="First seen to" hint="A UTC day, included." required>
				{#snippet children(control)}
					<Input {...control} type="date" name="to" value={data.filters.to} />
				{/snippet}
			</Field>
			<Field label="Departure">
				{#snippet children(control)}
					<Select {...control} name="departure" value={data.filters.departure ?? ''}>
						<option value="">All airports</option>
						{#each data.departures as code (code)}<option value={code}>{code}</option>{/each}
					</Select>
				{/snippet}
			</Field>
			<Field label="Center">
				{#snippet children(control)}
					<Select {...control} name="center" value={data.filters.center ?? ''}>
						<option value="">All centers</option>
						{#each data.centers as center (center)}<option value={center}>{center}</option>{/each}
					</Select>
				{/snippet}
			</Field>
			<Field label="Result">
				{#snippet children(control)}
					<Select {...control} name="result" value={data.filters.result ?? ''}>
						<option value="">All results</option>
						{#each RESULTS as result (result)}
							<option value={result}>{RESULT[result].text}</option>
						{/each}
					</Select>
				{/snippet}
			</Field>
			<Field label="Group">
				{#snippet children(control)}
					<Select {...control} name="group" value={data.filters.group ?? ''}>
						<option value="">All groups</option>
						{#each GROUPS as group (group)}<option value={group}>{GROUP[group]}</option>{/each}
					</Select>
				{/snippet}
			</Field>
		</div>
		<!-- Keyed, so that a new address draws the box as it says and not as it was last ticked. -->
		{#key data.filters.reroute}
			<Checkbox
				name="reroute"
				value="needed"
				label="Only flights that needed a reroute"
				checked={data.filters.reroute === 'needed'}
			/>
		{/key}
		<div class="flex flex-wrap gap-2">
			<Button type="submit">Apply filters</Button>
			{#if filtered}
				<Button variant="secondary" href="{PATH}?{new URLSearchParams(standIn)}">
					Clear filters
				</Button>
			{/if}
		</div>
	</form>

	<p class="sr-only" role="status">
		{total}
		{total === 1 ? 'flight matches' : 'flights match'} the filters
	</p>

	<Table>
		{#snippet caption()}Reroutes needed and issued{/snippet}
		<thead>
			<tr>
				<Th scope="col">How it departed</Th>
				<Th scope="col">Flights</Th>
				<Th scope="col">Needed a reroute</Th>
				<Th scope="col">Departed on the assigned route</Th>
				<Th scope="col">Kept as filed, coordinated</Th>
			</tr>
		</thead>
		<tbody>
			{#each GROUPS as group (group)}{@render countRow(group, GROUP[group])}{/each}
		</tbody>
		<tbody>
			<tr><Th scope="rowgroup" colspan={5}>In no group</Th></tr>
			{#each APART as apart (apart)}{@render countRow(apart, GROUP[apart])}{/each}
		</tbody>
		<tbody>{@render countRow('total', 'All flights')}</tbody>
	</Table>

	{#if data.flights.length === 0}
		<EmptyState title="No flights match" level={2}>
			No recorded flight fits these filters. Widen the dates or pick fewer of them.
		</EmptyState>
	{:else}
		<div bind:this={list} class="scroll-mt-4"></div>
		<Table>
			{#snippet caption()}Flights {first} to {first + data.flights.length - 1} of {total}{/snippet}
			<thead>
				<tr>
					<Th scope="col">Callsign</Th>
					<Th scope="col">Airports</Th>
					<Th scope="col">First seen (Zulu)</Th>
					<Th scope="col">Route</Th>
					<Th scope="col">Result</Th>
					<Th scope="col">Group</Th>
				</tr>
			</thead>
			<tbody>
				{#each data.flights as flight (flight.id)}
					{@const result = RESULT[flight.result ?? 'open']}
					<tr>
						<Th scope="row"><span class="font-mono">{flight.callsign}</span></Th>
						<td><span class="font-mono">{flight.departure}–{flight.arrival}</span></td>
						<td class="whitespace-nowrap">
							<Time value={flight.firstSeenAt} show="datetime" zone="zulu" />
						</td>
						<td class="whitespace-nowrap">
							{#if flight.assignedSource && flight.assignedId}
								<Chip>
									{routeName({
										source: flight.assignedSource,
										id: flight.assignedId,
										label: flight.assignedLabel
									})}
								</Chip>
							{:else}
								{flight.settlementKind ? 'No route fits' : 'Not settled'}
							{/if}
						</td>
						<td class="whitespace-nowrap">
							<Badge variant={result.variant} size="sm" pill>{result.text}</Badge>
						</td>
						<td class="whitespace-nowrap">{GROUP[flight.group]}</td>
					</tr>
					<tr data-continues>
						<td colspan="6">
							<!--
								Held to the screen's width less the page's and the cell's own margins: where the
								table scrolls sideways, on a phone, an open flight reads without scrolling.
							-->
							<Disclosure class="sticky left-4 max-w-[calc(100vw-4rem)]">
								{#snippet summary()}{flight.callsign} details{/snippet}
								<AuditFlight {flight} />
							</Disclosure>
						</td>
					</tr>
				{/each}
			</tbody>
		</Table>
		<Pagination
			page={data.page}
			pageCount={data.pageCount}
			onchange={turnTo}
			label="Flight pages"
			class="justify-center"
		/>
	{/if}
</div>
