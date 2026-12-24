<script lang="ts">
	import { Field, Icon, Panel } from '@indy-center/centerline-svelte';
	import { mdiCogOutline } from '@mdi/js';
	import { DEFAULT_VOLUME, type Volume } from '$lib/routing/alerts';

	/*
	 * The page's settings, in the column beside the watch list. Each setting is a Field here;
	 * add future ones the same way.
	 */
	let {
		volume = $bindable<Volume>(DEFAULT_VOLUME),
		onvolume
	}: {
		volume?: Volume;
		onvolume?: (volume: Volume) => void;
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
</Panel>
