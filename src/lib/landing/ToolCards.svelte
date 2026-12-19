<script lang="ts">
	import { Card, Heading, Icon, Link, Text } from '@indy-center/centerline-svelte';
	import { TOOL_GROUPS } from '$lib/tools';
</script>

<!-- Each group ("Controller") under its heading, one card per tool. -->
<div class="space-y-8">
	{#each TOOL_GROUPS as group (group.label)}
		<section>
			<Heading level={2} look="label" class="mb-3">{group.label}</Heading>
			<ul class="grid gap-4 sm:grid-cols-3">
				{#each group.tools as tool (tool.href)}
					<Card as="li">
						<span class="text-muted-foreground mb-3 flex text-3xl"><Icon path={tool.icon} /></span>
						<Heading level={3} look={2}><Link href={tool.href}>{tool.label}</Link></Heading>
						<Text size="small" class="mt-1">{tool.description}</Text>
					</Card>
				{/each}
			</ul>
		</section>
	{/each}
</div>
