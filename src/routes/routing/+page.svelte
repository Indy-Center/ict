<script lang="ts">
	import { Alert, PageHeader } from '@indy-center/centerline-svelte';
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
	import { APP } from '$lib/tools';
	import Settings from './Settings.svelte';
	import WatchList from './WatchList.svelte';

	let { data } = $props();

	const TITLE = `Routing | ${APP.label} | Indy Center`;
	const count = $derived(data.watch?.flights.length ?? 0);

	let volume = $state<Volume>(DEFAULT_VOLUME);
	/** Flashing the tab's title, while it's in the background and something new came in. */
	let flashing = $state(false);
	let flashOn = $state(false);
	const title = $derived(
		flashing && flashOn ? '● Flight needs attention' : `${count ? `(${count}) ` : ''}${TITLE}`
	);

	// Each flight with its issues, so a new issue on a listed flight alerts too.
	let seen: Set<string> | undefined;
	/** Chimes waiting out their delay, cleared when the page goes. */
	const chimes = new Set<ReturnType<typeof setTimeout>>();
	$effect(() => {
		const keys = new Set(
			(data.watch?.flights ?? []).map((f) => `${f.callsign}:${f.issues.map((i) => i.kind)}`)
		);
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

	<!-- The watch list, with the page's settings in a column on its right (below it on phones). -->
	<div class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
		{#if data.watch}
			<WatchList watch={data.watch} openAll={data.openAll} />
		{:else}
			<Alert level="danger">
				We couldn't load the flights to watch. They'll come back when the VATSIM feed and the CMS
				answer again.
			</Alert>
		{/if}

		<Settings
			bind:volume
			onvolume={(picked) => {
				saveVolume(picked);
				// A preview at the new volume, so the member hears what they picked.
				chime(picked);
			}}
		/>
	</div>
</div>
