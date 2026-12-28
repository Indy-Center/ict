<script lang="ts">
	import { Button, confirmAction, toast } from '@indy-center/centerline-svelte';
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import type { WatchedFlight } from '$lib/routing/listed';

	/*
	 * An instructor's button that deletes flights from their sweatbox, after asking: one flight's, on
	 * its row, or every listed flight's (`all`). The server checks who is asking.
	 */
	type Named = Pick<WatchedFlight, 'callsign' | 'departure' | 'arrival'>;
	let {
		sweatbox,
		flights,
		all = false
	}: {
		/** The sweatbox's name. */
		sweatbox: string;
		/** The flights to delete: one, unless `all`. */
		flights: Named[];
		/** Delete every flight on the instructor's lists. */
		all?: boolean;
	} = $props();

	let working = $state(false);

	/** What names a flight to the server. */
	const keyOf = (f: Named) => [f.callsign, f.departure, f.arrival].join('|');
	const callsign = $derived(flights[0]?.callsign);

	function question() {
		// One flight is named, whichever button it is: "Delete the 1 flight" read oddly.
		if (!all || flights.length === 1) {
			return {
				title: `Delete ${callsign}?`,
				message: `It will be removed for everyone on ${sweatbox}.`,
				confirmLabel: 'Delete flight'
			};
		}
		return {
			title: `Delete all ${flights.length} flights on your list?`,
			message: `Each will be removed for everyone on ${sweatbox}.`,
			confirmLabel: 'Delete all'
		};
	}
</script>

<!-- The address is kept as the page has it: the dev demo's `?demo` says who is asking. -->
<form
	method="POST"
	action="?/delete{page.url.search.replace('?', '&')}"
	class={all ? '' : 'shrink-0'}
	use:enhance={async ({ cancel, formElement }) => {
		// Read before asking: a refresh meanwhile can change the list under the question.
		const done = all && flights.length > 1 ? 'Flights deleted.' : `${callsign} deleted.`;
		if (!(await confirmAction({ ...question(), danger: true }))) return cancel();
		working = true;
		// Where focus goes once the button is gone with its flight, so it isn't dropped to the page:
		// the row after, else the one before, else "New flight".
		const row = formElement.closest('li');
		const near = () =>
			(row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector('summary') ??
			document.querySelector<HTMLElement>('[data-sweatbox-new]');
		const next = near();
		return async ({ result }) => {
			working = false;
			if (result.type === 'success') toast('success', done);
			else {
				const refused = result.type === 'failure' && result.data?.message;
				toast('danger', refused ? String(refused) : "We couldn't save that. Try again.");
			}
			// After a refusal too: the list may be out of date.
			await invalidate('app:watch');
			await tick();
			if (!formElement.isConnected && document.activeElement === document.body) {
				const to = next?.isConnected ? next : near();
				(to instanceof HTMLElement ? to : null)?.focus();
			}
		};
	}}
>
	{#each flights as flight (keyOf(flight))}
		<input type="hidden" name="flight" value={keyOf(flight)} />
	{/each}
	<Button
		type="submit"
		size="sm"
		variant="danger"
		class={all ? 'w-full' : 'w-full sm:w-auto'}
		busy={working}
		busyLabel="Deleting"
		aria-label={all ? undefined : `Delete ${callsign}`}
	>
		{all ? 'Delete all' : 'Delete'}
	</Button>
</form>
