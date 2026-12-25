<script lang="ts">
	import { Callout, Link } from '@indy-center/centerline-svelte';

	/** The Worker's `DEPLOYMENT` variable: `next` on the test build, null on the live one. */
	let { deployment }: { deployment: string | null } = $props();
</script>

{#if deployment === 'next'}
	<Callout level="caution" label="Test build" class="mx-4 mt-4">
		<p>
			Routing here includes unfinished work. The live tools are at
			<Link href="https://tools.flyindycenter.com">tools.flyindycenter.com</Link>.
		</p>
	</Callout>
{/if}
