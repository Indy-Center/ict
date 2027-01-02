<script lang="ts">
	import { Alert, Button, EmptyState, PageHeader, toast } from '@indy-center/centerline-svelte';
	import { onMount, setContext } from 'svelte';
	import { invalidate } from '$app/navigation';
	import {
		CHIME_DELAY_MS,
		DEFAULT_VOLUME,
		chime,
		savedVolume,
		saveVolume,
		unlockSound,
		type Volume
	} from '$lib/routing/alerts';
	import {
		saveBelow,
		savedBelow,
		savedHidden,
		saveHidden,
		shareView
	} from '$lib/routing/preferences';
	import { centerNames, OBSERVING, SWEATBOXES } from '$lib/routing/wording';
	import { rowKey } from '$lib/routing/identity';
	import type { ValidFlight, WatchedFlight } from '$lib/routing/listed';
	import { APP } from '$lib/tools';
	import Settings from './Settings.svelte';
	import SweatboxAmend from './SweatboxAmend.svelte';
	import SweatboxDelete from './SweatboxDelete.svelte';
	import SweatboxFlights from './SweatboxFlights.svelte';
	import ValidList from './ValidList.svelte';
	import WatchList from './WatchList.svelte';

	let { data } = $props();

	const TITLE = `Routing | ${APP.label} | Indy Center`;

	const scope = $derived(data.watch?.scope);
	/** The scope last read: it outlasts a read that failed. */
	let lastScope: typeof scope;
	/**
	 * The sweatbox an instructor files flights on; null for anyone else. Kept through a read that
	 * failed, or a flight half typed would go with the panel.
	 */
	const teachingOn = $derived.by(() => {
		if (scope) lastScope = scope;
		if (!lastScope || !('instructor' in lastScope) || !lastScope.instructor) return null;
		return SWEATBOXES[lastScope.universe];
	});
	/** The airports to pick from, for a position that's no cab, TRACON or center. */
	const pickable = $derived(scope?.kind === 'pick' ? scope.airports : undefined);
	/** The centers that own some of the member's airports and have no routes loaded. */
	const unloaded = $derived(scope && 'unloaded' in scope ? (scope.unloaded ?? []) : []);
	/** An instructor sees the positions below them until they turn that off. */
	const instructor = $derived(!!scope && 'instructor' in scope && scope.instructor);
	/** An observer makes no choice about a flight (the user, 2026-12-28): every `Choice` is disabled. */
	setContext(OBSERVING, () => !!scope && 'observer' in scope && scope.observer);
	/** A TRACON or center, which has levels below it, and the choice whether to see them. */
	const choosesBelow = $derived(
		scope?.kind === 'all' || (scope?.kind === 'session' && scope.level === 'tracon')
	);

	/** The airports the member turned off. */
	let turnedOff = $state<string[]>([]);
	/** Whether a TRACON or center also sees the airports staffed below them. */
	let belowAsController = $state(false);
	/** The same while instructing, a setting of its own: on until they turn it off. */
	let belowAsInstructor = $state(true);
	const showBelow = $derived(instructor ? belowAsInstructor : belowAsController);
	/** The airports whose flights aren't listed. */
	const hidden = $derived.by(() => {
		if (scope?.kind === 'pick') return turnedOff;
		if (scope?.kind === 'session' || scope?.kind === 'all') {
			// An instructor with no switch, on a cab, is still shown everything, as before.
			return showBelow || (instructor && !choosesBelow) ? [] : scope.staffed;
		}
		return [];
	});
	/** True once the settings above are the ones the browser kept. */
	let settled = $state(false);
	// The server marks a flight as on a list only where this page lists it.
	$effect(() => {
		if (settled && scope && 'universe' in scope) shareView(scope, hidden);
	});
	/** The two lists as the server has them, every controller's choices made. */
	const lists = $derived(data.watch ?? { flights: [], valid: [] });
	const flights = $derived(lists.flights.filter((f) => !hidden.includes(f.departure)));
	/** Those that need nothing: shown, but never counted, flashed or chimed for. */
	const valid = $derived(lists.valid.filter((f) => !hidden.includes(f.departure)));
	const count = $derived(flights.length);

	let volume = $state<Volume>(DEFAULT_VOLUME);
	/** Flashing the tab's title, while it's in the background and something new came in. */
	let flashing = $state(false);
	let flashOn = $state(false);
	const title = $derived(
		flashing && flashOn ? '● Flight needs attention' : `${count ? `(${count}) ` : ''}${TITLE}`
	);

	// Each flight with its issue, so a new issue on a listed flight alerts too.
	let seen: Set<string> | undefined;
	/** Chimes waiting out their delay, cleared when the page goes. */
	const chimes = new Set<ReturnType<typeof setTimeout>>();
	const keysOf = (list: WatchedFlight[]) =>
		new Set(list.map((f) => `${f.callsign}:${f.settlement.issue}`));

	type Listed = WatchedFlight | ValidFlight;
	/** Every flight when the lists were last read, hidden ones included. */
	let before = new Map<string, Listed>();
	const keyOf = rowKey;
	/**
	 * Whether a controller's action since the last read put the flight here, by a choice or by
	 * taking one back: never news, for anyone (ict 0015). It is when nobody acted: the choice stopped
	 * applying, or the pilot refiled.
	 */
	function wasMoved(f: WatchedFlight) {
		const last = before.get(keyOf(f));
		// One that wasn't here at the last read is news though it comes with a choice already on it
		// (the user, 2026-12-28): it left the feed and came back, or the member changed position.
		if (f.choice) return !!last && last.choiceAt !== f.choice.at;
		return !!last?.choiceAt && f.choiceAt === null && last.filedRoute === f.filedRoute;
	}
	/**
	 * For a change the member makes to what's listed: what it brings in isn't news. A flight that
	 * comes to them because a position below signed off is.
	 */
	const markAllSeen = () => (seen = keysOf(lists.flights));

	$effect(() => {
		const keys = keysOf(flights);
		const news = keysOf(flights.filter((f) => !wasMoved(f)));
		const fresh = seen === undefined ? [] : [...news].filter((key) => !seen!.has(key));
		seen = keys;
		// Kept as it was through a read that failed.
		if (data.watch) {
			const all = [...data.watch.flights, ...data.watch.valid];
			before = new Map(all.map((f) => [keyOf(f), f]));
		}
		if (fresh.length === 0) return;
		if (document.hidden) flashing = true;
		// The chime waits, and plays only if a flight that came in is still listed by then.
		const timer = setTimeout(() => {
			chimes.delete(timer);
			if (fresh.some((key) => seen?.has(key))) chime(volume);
		}, CHIME_DELAY_MS);
		chimes.add(timer);
	});

	onMount(() => {
		volume = savedVolume();
		markAllSeen();
		turnedOff = savedHidden();
		belowAsController = savedBelow();
		belowAsInstructor = savedBelow(true);
		settled = true;
		unlockSound();
		const poll = setInterval(() => invalidate('app:watch'), 15_000);
		const flash = setInterval(() => (flashOn = flashing && !flashOn), 1000);
		const seenAgain = () => {
			if (!document.hidden) flashing = false;
		};
		document.addEventListener('visibilitychange', seenAgain);
		return () => {
			clearInterval(poll);
			clearInterval(flash);
			for (const timer of chimes) clearTimeout(timer);
			document.removeEventListener('visibilitychange', seenAgain);
		};
	});
</script>

<svelte:head>
	<title>{title}</title>
</svelte:head>

<!-- An instructor's buttons, on each flight's line of either list: Amended beside a route to give. -->
{#snippet deleteFlight(flight: Listed)}
	{#if teachingOn}
		{@const { settlement } = flight}
		<!-- One above the other on a phone: side by side they leave the flight's line no room. -->
		<div class="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
			{#if settlement.kind === 'issue' && settlement.issue === 'reroute' && settlement.route}
				<SweatboxAmend {flight} />
			{/if}
			<SweatboxDelete sweatbox={teachingOn} flights={[flight]} />
		</div>
	{/if}
{/snippet}

<div class="mx-auto max-w-6xl space-y-6 px-4 py-8">
	<PageHeader title="Routing">
		Departures that need a reroute.
		{#snippet actions()}
			<!-- Here and not in Settings, which a member on no position doesn't have. -->
			{#if data.auditLink}
				<Button variant="secondary" href={data.auditLink}>Routing audit</Button>
			{/if}
			{#if data.searchLink}
				<Button variant="secondary" href={data.searchLink}>Route search</Button>
			{/if}
		{/snippet}
	</PageHeader>

	{#if data.sample}
		<Alert level="caution" title="Sample routes">
			This copy isn't reading the CMS, so these routes are invented. Don't issue them.
		</Alert>
	{/if}

	{#if pickable}
		<p class="sr-only" role="status">
			{count}
			{count === 1 ? 'flight needs' : 'flights need'} attention at the airports shown
		</p>
	{/if}

	{#if scope?.kind === 'offline'}
		<EmptyState title="Not logged into a position" level={2}>
			Routing shows the departures for the position you're on. Log into one in CRC, or observe one,
			and they'll show up here.
		</EmptyState>
	{:else if scope?.kind === 'unused'}
		<EmptyState title="You're not on a position that uses this tool" level={2}>
			{scope.callsign} is a ramp position. Routing is for delivery, ground, tower, approach and center,
			and opens by itself when you move to one of them.
		</EmptyState>
	{:else if scope?.kind === 'unloaded'}
		{@const centers = centerNames(scope.centers)}
		<EmptyState title="No routes loaded for {centers}" level={2}>
			Routing needs {centers}'s routes in the CMS before it can check departures.
		</EmptyState>
	{:else}
		<!-- The two lists, with the page's settings in a column on their right (below them on phones). -->
		<div class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
			{#if data.watch}
				<div class="min-w-0 space-y-6">
					{#if unloaded.length}
						<Alert level="info">No routes loaded for {centerNames(unloaded)}.</Alert>
					{/if}
					<WatchList
						watch={{ ...data.watch, flights }}
						{hidden}
						openAll={data.openAll}
						rowEnd={teachingOn ? deleteFlight : undefined}
					/>
					<ValidList
						flights={valid}
						openAll={data.openAll}
						rowEnd={teachingOn ? deleteFlight : undefined}
					/>
				</div>
			{:else if !data.signedIn}
				<Alert level="danger">
					We couldn't check your sign-in. The flights will come back when Indy Center's sign-in
					answers again.
				</Alert>
			{:else}
				<Alert level="danger">
					We couldn't load the flights to watch. They'll come back when VATSIM, vNAS and the CMS all
					answer again.
				</Alert>
			{/if}

			<div class="min-w-0 space-y-6">
				{#if teachingOn}
					<SweatboxFlights sweatbox={teachingOn} flights={[...flights, ...valid]} />
				{/if}
				<Settings
					bind:volume
					airports={pickable}
					hidden={turnedOff}
					onhidden={(codes) => {
						markAllSeen();
						turnedOff = codes;
						saveHidden(codes);
					}}
					below={choosesBelow ? showBelow : undefined}
					onbelow={(on) => {
						markAllSeen();
						if (instructor) belowAsInstructor = on;
						else belowAsController = on;
						saveBelow(on, instructor);
						toast('success', 'Setting saved.');
					}}
					onvolume={(picked) => {
						saveVolume(picked);
						// A preview at the new volume, so the member hears what they picked.
						chime(picked);
					}}
				/>
			</div>
		</div>
	{/if}
</div>
