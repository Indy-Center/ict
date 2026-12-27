<script lang="ts">
	import { Alert, EmptyState, PageHeader, toast } from '@indy-center/centerline-svelte';
	import { onMount } from 'svelte';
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
		applyOverrides,
		flightKey,
		pruneOverrides,
		savedOverrides,
		savedPicks,
		saveOverrides,
		savePicks,
		type Override,
		type Overrides,
		type Picks
	} from '$lib/routing/overrides';
	import { saveBelow, savedBelow, savedHidden, saveHidden } from '$lib/routing/preferences';
	import { APP } from '$lib/tools';
	import Settings from './Settings.svelte';
	import ValidList from './ValidList.svelte';
	import WatchList from './WatchList.svelte';

	let { data } = $props();

	const TITLE = `Routing | ${APP.label} | Indy Center`;

	const scope = $derived(data.watch?.scope);
	/** The airports to pick from, for a position that's no cab, TRACON or center. */
	const pickable = $derived(scope?.kind === 'pick' ? scope.airports : undefined);
	/** An instructor always sees the positions below them, whatever their saved setting. */
	const instructor = $derived(!!scope && 'instructor' in scope && scope.instructor);
	/** A TRACON or center, which has levels below it, and the choice whether to see them. */
	const choosesBelow = $derived(
		!instructor &&
			(scope?.kind === 'all' || (scope?.kind === 'session' && scope.level === 'tracon'))
	);

	/** The airports the member turned off. */
	let turnedOff = $state<string[]>([]);
	/** Whether a TRACON or center also sees the airports staffed below them. */
	let showBelow = $state(false);
	/** The airports whose flights aren't listed. */
	const hidden = $derived.by(() => {
		if (scope?.kind === 'pick') return turnedOff;
		if (scope?.kind === 'session' || scope?.kind === 'all') {
			return showBelow || instructor ? [] : scope.staffed;
		}
		return [];
	});
	/** The controller's choices about flights, kept for the browser session. */
	let overrides = $state<Overrides>({});
	/** The routes the controller picked among those as good as each other, kept the same way. */
	let picks = $state<Picks>({});
	/** The two lists with those choices made. */
	const lists = $derived(applyOverrides(data.watch ?? { flights: [], valid: [] }, overrides));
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
	const keysOf = (list: typeof lists.flights) =>
		new Set(list.map((f) => `${f.callsign}:${f.settlement.issue}`));
	/**
	 * For a change the member makes to what's listed: what it brings in isn't news. A flight that
	 * comes to them because a position below signed off is.
	 */
	const markAllSeen = () => (seen = keysOf(lists.flights));

	// Read with every watch, dropping the choices for flights that have gone. This effect comes
	// before the alerts', so a flight the member returned isn't news when the page loads.
	$effect(() => {
		if (!data.watch) return;
		const kept = pruneOverrides(savedOverrides(), data.watch);
		saveOverrides(kept);
		overrides = kept;
		const keptPicks = pruneOverrides(savedPicks(), data.watch);
		savePicks(keptPicks);
		picks = keptPicks;
	});

	/** Picks the route a flight's row gives, by its id. */
	function pick(flight: Parameters<typeof flightKey>[0], id: string) {
		const next = { ...picks, [flightKey(flight)]: id };
		picks = next;
		savePicks(next);
	}

	/** Makes a choice about a flight, or takes it back with null. */
	function choose(flight: Parameters<typeof flightKey>[0], choice: Override | null) {
		const next = { ...overrides };
		if (choice) next[flightKey(flight)] = choice;
		else delete next[flightKey(flight)];
		overrides = next;
		saveOverrides(next);
		markAllSeen();
	}

	$effect(() => {
		const keys = keysOf(flights);
		const fresh = seen === undefined ? [] : [...keys].filter((key) => !seen!.has(key));
		seen = keys;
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
		showBelow = savedBelow();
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

<div class="mx-auto max-w-6xl space-y-6 px-4 py-8">
	<PageHeader title="Routing">Departures that need a reroute.</PageHeader>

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
			{scope.callsign}
			{scope.reason === 'ramp' ? 'is a ramp position' : "isn't an Indy Center position"}. Routing is
			for Indy Center's delivery, ground, tower, approach and center, and opens by itself when you
			move to one of them.
		</EmptyState>
	{:else}
		<!-- The two lists, with the page's settings in a column on their right (below them on phones). -->
		<div class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
			{#if data.watch}
				<div class="min-w-0 space-y-6">
					<WatchList
						watch={{ ...data.watch, flights }}
						{hidden}
						openAll={data.openAll}
						onchoose={choose}
						{picks}
						onpick={pick}
					/>
					<ValidList flights={valid} openAll={data.openAll} onchoose={choose} />
				</div>
			{:else if !data.signedIn}
				<Alert level="danger">
					We couldn't check your sign-in. The flights will come back when Indy Center's sign-in
					answers again.
				</Alert>
			{:else}
				<Alert level="danger">
					We couldn't load the flights to watch. They'll come back when the VATSIM feed and the CMS
					answer again.
				</Alert>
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
				auditLink={data.auditLink}
				below={choosesBelow ? showBelow : undefined}
				onbelow={(on) => {
					markAllSeen();
					showBelow = on;
					saveBelow(on);
					toast('success', 'Setting saved.');
				}}
				onvolume={(picked) => {
					saveVolume(picked);
					// A preview at the new volume, so the member hears what they picked.
					chime(picked);
				}}
			/>
		</div>
	{/if}
</div>
