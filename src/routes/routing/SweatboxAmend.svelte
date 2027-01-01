<script lang="ts">
	import { Button, toast } from '@indy-center/centerline-svelte';
	import { enhance } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import type { WatchedFlight } from '$lib/routing/listed';

	/*
	 * An instructor's button on a sweatbox flight with a route to give: the flight was amended to
	 * that route, so its plan now reads it. A sweatbox has no pilot to refile, so nothing else moves
	 * a rerouted flight to "Valid" on the route given. The server checks who is asking.
	 */
	let { flight }: { flight: Pick<WatchedFlight, 'callsign' | 'departure' | 'arrival'> } = $props();

	let working = $state(false);
</script>

<!-- The address is kept as the page has it: the dev demo's `?demo` says who is asking. -->
<form
	method="POST"
	action="?/amend{page.url.search.replace('?', '&')}"
	class="shrink-0"
	use:enhance={() => {
		const done = `${flight.callsign} amended.`;
		working = true;
		return async ({ result }) => {
			working = false;
			if (result.type === 'success') toast('success', done);
			else {
				const refused = result.type === 'failure' && result.data?.message;
				toast('danger', refused ? String(refused) : "We couldn't save that. Try again.");
			}
			// After a refusal too: the list may be out of date.
			await invalidate('app:watch');
		};
	}}
>
	<input
		type="hidden"
		name="flight"
		value={[flight.callsign, flight.departure, flight.arrival].join('|')}
	/>
	<Button
		type="submit"
		size="sm"
		variant="secondary"
		class="w-full sm:w-auto"
		busy={working}
		busyLabel="Saving"
		aria-label="{flight.callsign} amended"
	>
		Amended
	</Button>
</form>
