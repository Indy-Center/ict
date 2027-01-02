<script lang="ts">
	import { Button, confirmAction, toast } from '@indy-center/centerline-svelte';
	import { getContext } from 'svelte';
	import { deserialize } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { shownRoute } from '$lib/routing/route-text';
	import { OBSERVING, routeWords } from '$lib/routing/wording';
	import type { SettledRoute } from '$lib/routing/settle';
	import type { WatchedFlight } from '$lib/routing/listed';

	/*
	 * One choice a controller can make about a flight, saved for everyone by the page's form action of
	 * the same name (ict 0015): the only place the page saves one, and the only place it asks for
	 * coordination to be confirmed. Always a button (the user, 2026-12-27).
	 */
	let {
		flight,
		action,
		label,
		route
	}: {
		flight: Pick<WatchedFlight, 'callsign' | 'departure' | 'arrival' | 'filedRoute'>;
		action: 'keep' | 'coordinated' | 'return' | 'undo' | 'assign';
		label: string;
		/** The route to assign, and its name as a chip has it. */
		route?: Pick<SettledRoute, 'artcc' | 'source' | 'id' | 'text'> & {
			name: string;
			needsCoordination: boolean;
		};
	} = $props();

	/** An observer sees every choice and makes none (the user, 2026-12-28). The server refuses too. */
	const observing = getContext<(() => boolean) | undefined>(OBSERVING);

	let stage = $state<'idle' | 'asking' | 'saving'>('idle');

	/** What to ask before saving, null when nothing has to be coordinated. The server checks too. */
	function question() {
		const { callsign } = flight;
		if (action === 'keep') {
			const filed = shownRoute(flight.filedRoute) || 'the route it filed';
			return { title: 'Keep the filed route?', what: `${callsign} stays on ${filed}.` };
		}
		if (!route?.needsCoordination) return null;
		return { title: `Assign ${route.name}?`, what: `${callsign} gets ${routeWords(route.text)}.` };
	}

	function saved() {
		const { callsign } = flight;
		return {
			keep: `${callsign} kept on its filed route.`,
			coordinated: `${callsign} marked coordinated.`,
			return: `${callsign} assigned the route that applies.`,
			// Only ever a flight going back to the route it filed, a CDR or not.
			undo: `${callsign} kept on its filed route.`,
			assign: `${route?.name} assigned to ${callsign}.`
		}[action];
	}

	async function choose() {
		if (stage !== 'idle' || observing?.()) return;
		// All read before asking: a refresh meanwhile can change the row under the question.
		const done = saved();
		const asked = question();
		// Kept as the page has it: the dev demo's `?demo` says who is asking.
		const address = `${page.url.pathname}?/${action}${page.url.search.replace('?', '&')}`;
		const body = new FormData();
		const { callsign, departure, arrival, filedRoute } = flight;
		const fields = { callsign, departure, arrival, filedRoute };
		for (const [name, value] of Object.entries(fields)) body.set(name, value);
		if (route) {
			body.set('artcc', route.artcc ?? '');
			body.set('source', route.source);
			body.set('id', route.id);
			body.set('route', route.text);
		}
		try {
			if (asked) {
				stage = 'asking';
				const sure = await confirmAction({
					title: asked.title,
					message: `${asked.what}\n\nConfirm this was coordinated.`,
					confirmLabel: 'Coordinated'
				});
				if (!sure) return;
				body.set('confirmed', 'true');
			}
			stage = 'saving';
			const refused = await save(address, body);
			if (refused) toast('danger', refused);
			else toast('success', done);
			// After a refusal too: what the row showed may be out of date.
			await invalidate('app:watch');
		} finally {
			stage = 'idle';
		}
	}

	/** Why it wasn't saved, or null once it was. */
	async function save(address: string, body: FormData): Promise<string | null> {
		try {
			const response = await fetch(address, {
				method: 'POST',
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
				body
			});
			const result = deserialize<undefined, { message: string }>(await response.text());
			if (result.type === 'success') return null;
			if (result.type === 'failure' && result.data) return result.data.message;
		} catch (error) {
			console.error("Couldn't save the choice", error);
		}
		return "We couldn't save that. Try again.";
	}
</script>

<Button
	size="sm"
	variant="secondary"
	busy={stage === 'saving'}
	busyLabel="Saving"
	disabled={observing?.()}
	aria-label={route ? `${label} ${route.name} to ${flight.callsign}` : undefined}
	onclick={choose}
>
	{label}
</Button>
