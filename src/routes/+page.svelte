<script lang="ts">
	import { PageHero, Text } from '@indy-center/centerline-svelte';
	import ToolCards from '$lib/landing/ToolCards.svelte';
	import { APP } from '$lib/tools';
</script>

<svelte:head>
	<title>{APP.label} | Indy Center</title>
</svelte:head>

<PageHero title={APP.label}>
	<Text lead class="mx-auto max-w-3xl">Pick the tool you need.</Text>
</PageHero>

<div class="mx-auto max-w-6xl px-4 py-8">
	<ToolCards />
</div>
