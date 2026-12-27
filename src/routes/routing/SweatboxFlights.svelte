<script lang="ts">
	import {
		Button,
		Chip,
		confirmAction,
		EmptyState,
		Field,
		Icon,
		Input,
		Panel,
		Select,
		Textarea,
		toast
	} from '@indy-center/centerline-svelte';
	import { mdiAirplanePlus } from '@mdi/js';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { NAVIGATIONS, routeName } from '$lib/routing/wording';
	import type { ValidFlight, WatchedFlight } from '$lib/server/watch';

	/*
	 * Where an instructor on a sweatbox files flights, and departs or deletes those on their own
	 * lists, whoever filed them. The server checks who is asking.
	 */
	type Listed = WatchedFlight | ValidFlight;
	let {
		sweatbox,
		flights
	}: {
		/** The sweatbox's name. */
		sweatbox: string;
		/** The page's two lists, one after the other. */
		flights: Listed[];
	} = $props();

	const BLANK = {
		callsign: '',
		aircraftType: '',
		departure: '',
		arrival: '',
		altitude: '',
		navigation: '',
		route: '',
		remarks: ''
	};
	/** The flight being typed. Bound to each control: one left alone forgets it when an error shows. */
	let typed = $state({ ...BLANK });
	/** The last filing's refusals, by field. */
	let errors = $state<Record<string, string>>({});
	/** The button whose work is running. */
	let working = $state<string | null>(null);

	/** What names a flight to the server. */
	const keyOf = (f: Listed) => [f.callsign, f.departure, f.arrival].join('|');
	/** The route its row's chip names. */
	const chipOf = ({ settlement }: Listed) =>
		settlement.kind === 'issue' && settlement.issue === 'reroute'
			? settlement.route
			: settlement.filed;
	/** Kept as the page has it: the dev demo's `?demo` says who is asking. */
	const address = (action: string) => `?/${action}${page.url.search.replace('?', '&')}`;

	const askFor = (flight: Listed) => ({
		title: `Delete ${flight.callsign}?`,
		message: `It will be removed for everyone on ${sweatbox}.`,
		confirmLabel: 'Delete flight'
	});
	const askForAll = () => ({
		title:
			flights.length === 1
				? 'Delete the 1 flight on your list?'
				: `Delete all ${flights.length} flights on your list?`,
		message: `Each will be removed for everyone on ${sweatbox}.`,
		confirmLabel: 'Delete all'
	});

	/** Sends a form for `button`, asking first where there is something to ask, and says how it went. */
	function send(
		button: string,
		done: (form: FormData) => string,
		ask?: () => { title: string; message: string; confirmLabel: string }
	): SubmitFunction<Record<string, never>, { message?: string; errors?: Record<string, string> }> {
		return async ({ cancel, formData }) => {
			// Read before asking: a refresh meanwhile can change the list under the question.
			const success = done(formData);
			if (ask && !(await confirmAction({ ...ask(), danger: true }))) return cancel();
			working = button;
			return async ({ result, formElement }) => {
				working = null;
				if (result.type === 'failure' && result.data?.errors) {
					errors = result.data.errors;
					await tick();
					formElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
					return;
				}
				if (result.type === 'success') {
					if (button === 'file') {
						errors = {};
						typed = { ...BLANK };
					}
					toast('success', success);
				} else {
					const refused = result.type === 'failure' && result.data?.message;
					toast('danger', refused || "We couldn't save that. Try again.");
				}
				// After a refusal too: the list may be out of date.
				await invalidate('app:watch');
			};
		};
	}
</script>

<Panel title="Sweatbox flights" level={2}>
	{#snippet icon()}<Icon path={mdiAirplanePlus} />{/snippet}
	<!-- `novalidate`, so an empty field is refused in its own words and not the browser's. -->
	<form
		method="POST"
		action={address('file')}
		novalidate
		class="space-y-4"
		use:enhance={send('file', (form) => {
			const callsign = String(form.get('callsign')).trim().toUpperCase();
			return `${callsign} filed on ${sweatbox}.`;
		})}
	>
		<Field label="Callsign" error={errors.callsign} required>
			{#snippet children(control)}
				<Input
					{...control}
					name="callsign"
					bind:value={typed.callsign}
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
		<Field label="Route" error={errors.route} required>
			{#snippet children(control)}
				<Textarea
					{...control}
					name="route"
					bind:value={typed.route}
					rows={3}
					autocapitalize="characters"
				/>
			{/snippet}
		</Field>
		<Field label="Remarks" hint="A PBN/ here replaces the one Navigation fills in.">
			{#snippet children(control)}
				<Textarea
					{...control}
					name="remarks"
					bind:value={typed.remarks}
					rows={2}
					autocapitalize="characters"
				/>
			{/snippet}
		</Field>
		<Button type="submit" class="w-full" busy={working === 'file'} busyLabel="Filing">
			File flight
		</Button>
	</form>

	<div class="border-border mt-6 border-t pt-2">
		{#if flights.length === 0}
			<EmptyState size="inline" class="py-2">No flights on your list.</EmptyState>
		{:else}
			<ul class="divide-border divide-y" aria-label="Flights on your list">
				{#each flights as flight (keyOf(flight))}
					{@const { callsign } = flight}
					{@const key = keyOf(flight)}
					{@const chip = chipOf(flight)}
					<li class="space-y-2 py-3">
						<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
							<span class="font-mono font-semibold">{callsign}</span>
							<span class="text-muted-foreground font-mono text-sm">
								{flight.departure}–{flight.arrival}
							</span>
							{#if chip}<Chip>{routeName(chip)}</Chip>{/if}
						</div>
						<div class="flex flex-wrap gap-2">
							<form
								method="POST"
								action={address('depart')}
								use:enhance={send(`depart ${key}`, () => `${callsign} departed.`)}
							>
								<input type="hidden" name="flight" value={key} />
								<Button
									type="submit"
									size="sm"
									variant="secondary"
									busy={working === `depart ${key}`}
									busyLabel="Departing"
									aria-label="Depart {callsign}"
								>
									Depart
								</Button>
							</form>
							<form
								method="POST"
								action={address('delete')}
								use:enhance={send(
									`delete ${key}`,
									() => `${callsign} deleted.`,
									() => askFor(flight)
								)}
							>
								<input type="hidden" name="flight" value={key} />
								<Button
									type="submit"
									size="sm"
									variant="danger"
									busy={working === `delete ${key}`}
									busyLabel="Deleting"
									aria-label="Delete {callsign}"
								>
									Delete
								</Button>
							</form>
						</div>
					</li>
				{/each}
			</ul>
			<form
				method="POST"
				action={address('delete')}
				class="mt-3"
				use:enhance={send('delete all', () => 'Flights deleted.', askForAll)}
			>
				{#each flights as flight (keyOf(flight))}
					<input type="hidden" name="flight" value={keyOf(flight)} />
				{/each}
				<Button
					type="submit"
					size="sm"
					variant="danger"
					class="w-full"
					busy={working === 'delete all'}
					busyLabel="Deleting"
				>
					Delete all
				</Button>
			</form>
		{/if}
	</div>
</Panel>
