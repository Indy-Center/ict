<script lang="ts">
	import { Alert, PageHeader } from '@indy-center/centerline-svelte';
	import { onMount } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { chime, setSound, soundOn, unlockSound } from '$lib/routing/alerts';
	import { APP } from '$lib/tools';
	import WatchList from './WatchList.svelte';

	let { data } = $props();

	const TITLE = `Routing | ${APP.label} | Indy Center`;
	const count = $derived(data.watch?.flights.length ?? 0);

	let sound = $state(true);
	/** Flashing the tab's title, while it's in the background and something new came in. */
	let flashing = $state(false);
	let flashOn = $state(false);
	const title = $derived(
		flashing && flashOn ? '● Flight needs attention' : `${count ? `(${count}) ` : ''}${TITLE}`
	);

	// Each flight with its issues, so a new issue on a listed flight alerts too.
	let seen: Set<string> | undefined;
	$effect(() => {
		const keys = new Set(
			(data.watch?.flights ?? []).map((f) => `${f.callsign}:${f.issues.map((i) => i.kind)}`)
		);
		const fresh = seen !== undefined && [...keys].some((key) => !seen!.has(key));
		seen = keys;
		if (!fresh) return;
		if (sound) chime();
		if (document.hidden) flashing = true;
	});

	onMount(() => {
		sound = soundOn();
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
			document.removeEventListener('visibilitychange', seenAgain);
		};
	});
</script>

<svelte:head>
	<title>{title}</title>
</svelte:head>

<div class="mx-auto max-w-3xl space-y-6 px-4 py-8">
	<PageHeader title="Routing">Departures that need a reroute or a new altitude.</PageHeader>

	{#if data.sample}
		<Alert level="caution" title="Sample routes">
			This copy isn't reading the CMS, so these routes are invented. Don't issue them.
		</Alert>
	{/if}

	{#if data.watch}
		<WatchList watch={data.watch} openAll={data.openAll} bind:sound onsound={setSound} />
	{:else}
		<Alert level="danger">
			We couldn't load the flights to watch. They'll come back when the VATSIM feed and the CMS
			answer again.
		</Alert>
	{/if}
</div>
