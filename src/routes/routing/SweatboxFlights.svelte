<script lang="ts">
	import {
		Button,
		Field,
		Icon,
		Input,
		Modal,
		Panel,
		Select,
		Textarea,
		toast
	} from '@indy-center/centerline-svelte';
	import { mdiAirplanePlus } from '@mdi/js';
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { NAVIGATIONS } from '$lib/routing/wording';
	import type { ValidFlight, WatchedFlight } from '$lib/routing/listed';
	import SweatboxDelete from './SweatboxDelete.svelte';

	/*
	 * Where an instructor on a sweatbox files a flight, in a `Modal`, and deletes every flight on
	 * their own lists. Each flight's own Delete is on its row (`SweatboxDelete.svelte`). The server
	 * checks who is asking.
	 */
	let {
		sweatbox,
		flights
	}: {
		/** The sweatbox's name. */
		sweatbox: string;
		/** The page's two lists, one after the other. */
		flights: (WatchedFlight | ValidFlight)[];
	} = $props();

	const BLANK = {
		callsign: '',
		aircraftType: '',
		departure: '',
		arrival: '',
		altitude: '',
		navigation: '',
		route: ''
	};
	let filing = $state(false);
	/** The flight being typed, kept when the form is closed without filing it. */
	let typed = $state({ ...BLANK });
	/** The last filing's refusals, by field. */
	let errors = $state<Record<string, string>>({});
	let working = $state(false);

	// Callsign first, each time the form opens: after a filing it is the one field emptied.
	$effect(() => {
		if (!filing) return;
		void tick().then(() =>
			document.querySelector<HTMLElement>('#sweatbox-file [name="callsign"]')?.focus()
		);
	});
</script>

<Panel title="Sweatbox flights" level={2}>
	{#snippet icon()}<Icon path={mdiAirplanePlus} />{/snippet}
	<div class="space-y-3">
		<Button class="w-full" data-sweatbox-new onclick={() => (filing = true)}>New flight</Button>
		{#if flights.length > 0}
			<SweatboxDelete {sweatbox} {flights} all />
		{/if}
	</div>
</Panel>

<Modal bind:open={filing} title="New flight on {sweatbox}" size="lg">
	<!--
		`novalidate`, so an empty field is refused in its own words and not the browser's. The address
		is kept as the page has it: the dev demo's `?demo` says who is asking.
	-->
	<form
		id="sweatbox-file"
		method="POST"
		action="?/file{page.url.search.replace('?', '&')}"
		novalidate
		class="grid gap-4 sm:grid-cols-2"
		use:enhance={({ formData }) => {
			const callsign = String(formData.get('callsign')).trim().toUpperCase();
			working = true;
			return async ({ result, formElement }) => {
				working = false;
				if (result.type === 'failure' && result.data?.errors) {
					errors = result.data.errors as Record<string, string>;
					await tick();
					formElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
					return;
				}
				if (result.type === 'success') {
					errors = {};
					// The next flight is most often like this one: only what names it is cleared.
					typed = { ...typed, callsign: '', route: '' };
					filing = false;
					toast('success', `${callsign} filed on ${sweatbox}.`);
				} else {
					const refused = result.type === 'failure' && result.data?.message;
					toast('danger', refused ? String(refused) : "We couldn't save that. Try again.");
				}
				// After a refusal too: the list may be out of date.
				await invalidate('app:watch');
			};
		}}
	>
		<!-- Each control is bound: one left alone forgets what was typed when an error shows. -->
		<Field label="Callsign" error={errors.callsign} required>
			{#snippet children(control)}
				<Input
					{...control}
					name="callsign"
					bind:value={typed.callsign}
					maxlength={10}
					autocomplete="off"
					autocapitalize="characters"
				/>
			{/snippet}
		</Field>
		<Field
			label="Aircraft type"
			hint="The ICAO code, such as B738."
			error={errors.aircraftType}
			required
		>
			{#snippet children(control)}
				<Input
					{...control}
					name="aircraftType"
					bind:value={typed.aircraftType}
					maxlength={4}
					autocomplete="off"
					autocapitalize="characters"
				/>
			{/snippet}
		</Field>
		<Field label="Departure" hint="Such as KIND." error={errors.departure} required>
			{#snippet children(control)}
				<Input
					{...control}
					name="departure"
					bind:value={typed.departure}
					maxlength={4}
					autocomplete="off"
					autocapitalize="characters"
				/>
			{/snippet}
		</Field>
		<Field label="Arrival" hint="Such as KORD." error={errors.arrival} required>
			{#snippet children(control)}
				<Input
					{...control}
					name="arrival"
					bind:value={typed.arrival}
					maxlength={4}
					autocomplete="off"
					autocapitalize="characters"
				/>
			{/snippet}
		</Field>
		<Field
			label="Altitude"
			hint="Feet or a flight level, such as 24000 or FL240."
			error={errors.altitude}
			required
		>
			{#snippet children(control)}
				<Input
					{...control}
					name="altitude"
					bind:value={typed.altitude}
					maxlength={7}
					autocomplete="off"
					autocapitalize="characters"
				/>
			{/snippet}
		</Field>
		<Field
			label="Navigation"
			hint="What the flight's Navigation row will say."
			error={errors.navigation}
			required
		>
			{#snippet children(control)}
				<Select {...control} name="navigation" bind:value={typed.navigation}>
					<option value="" disabled>Choose one</option>
					{#each NAVIGATIONS as navigation (navigation)}
						<option value={navigation}>{navigation}</option>
					{/each}
				</Select>
			{/snippet}
		</Field>
		<Field label="Route" error={errors.route} required class="sm:col-span-2">
			{#snippet children(control)}
				<Textarea
					{...control}
					name="route"
					bind:value={typed.route}
					maxlength={1000}
					rows={3}
					autocapitalize="characters"
				/>
			{/snippet}
		</Field>
	</form>
	{#snippet actions()}
		<Button variant="secondary" onclick={() => (filing = false)}>Cancel</Button>
		<Button type="submit" form="sweatbox-file" busy={working} busyLabel="Filing">
			File flight
		</Button>
	{/snippet}
</Modal>
