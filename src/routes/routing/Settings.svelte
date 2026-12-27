<script lang="ts">
	import {
		Button,
		Field,
		FilterChip,
		Icon,
		Link,
		Panel,
		Switch
	} from '@indy-center/centerline-svelte';
	import { mdiCogOutline } from '@mdi/js';
	import { DEFAULT_VOLUME, type Volume } from '$lib/routing/alerts';

	/*
	 * The page's settings, in the column beside the watch list. Each setting is a Field here;
	 * add future ones the same way.
	 */
	let {
		volume = $bindable<Volume>(DEFAULT_VOLUME),
		onvolume,
		airports,
		hidden = [],
		onhidden,
		below,
		onbelow,
		auditLink
	}: {
		volume?: Volume;
		onvolume?: (volume: Volume) => void;
		/** Departure airports to pick from; left out when the member's position decides them. */
		airports?: string[];
		/** The airports turned off. */
		hidden?: string[];
		onhidden?: (codes: string[]) => void;
		/** Whether airports staffed below show too; left out when it isn't theirs to choose. */
		below?: boolean;
		onbelow?: (on: boolean) => void;
		/** Where the routing audit is; left out for a member who may not open it. */
		auditLink?: string;
	} = $props();
</script>

<Panel title="Settings" level={2}>
	{#snippet icon()}<Icon path={mdiCogOutline} />{/snippet}
	<Field label="Sound">
		{#snippet children(control)}
			<!--
				Not Centerline: it has no slider. A native range input, approved by Hayden on
				2026-12-24, in Centerline's roles: the primary accent and the ring on focus.
			-->
			<span class="flex items-center gap-3">
				<input
					{...control}
					type="range"
					min="0"
					max="100"
					step="5"
					bind:value={volume}
					onchange={() => onvolume?.(volume)}
					aria-valuetext={volume === 0 ? 'Off' : `${volume}%`}
					class="accent-primary focus-visible:outline-ring h-11 min-w-0 flex-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
				/>
				<span class="text-muted-foreground w-10 text-right text-sm tabular-nums" aria-hidden="true">
					{volume === 0 ? 'Off' : `${volume}%`}
				</span>
			</span>
		{/snippet}
	</Field>
	{#if below !== undefined}
		<Switch
			label="Show positions below"
			class="mt-6"
			bind:checked={() => below, (on) => onbelow?.(on)}
		/>
	{/if}
	{#if airports}
		<div role="group" aria-labelledby="airports-label" class="mt-6">
			<p id="airports-label" class="text-foreground-soft mb-2 text-sm font-medium">
				Departure airports
			</p>
			<div class="mb-3 flex gap-2">
				<Button size="sm" variant="secondary" onclick={() => onhidden?.([])}>Show all</Button>
				<Button size="sm" variant="secondary" onclick={() => onhidden?.([...airports])}>
					Hide all
				</Button>
			</div>
			<div class="flex flex-wrap gap-2">
				{#each airports as code (code)}
					<FilterChip
						bind:pressed={
							() => !hidden.includes(code),
							(on) => onhidden?.(on ? hidden.filter((c) => c !== code) : [...hidden, code])
						}
					>
						{code}
					</FilterChip>
				{/each}
			</div>
		</div>
	{/if}
	{#if auditLink}
		<Link href={auditLink} class="mt-6 inline-flex min-h-11 items-center">Routing audit</Link>
	{/if}
</Panel>
