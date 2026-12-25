<script lang="ts">
	import { Card, Heading, Icon, Link, Text } from '@indy-center/centerline-svelte';
	import { mdiOpenInNew } from '@mdi/js';
	import { TOOL_GROUPS } from '$lib/tools';
</script>

<!-- Each group ("Controller") under its heading, one card per tool, three to a row. -->
<div class="space-y-8">
	{#each TOOL_GROUPS as group (group.label)}
		<section>
			<Heading level={2} look="label" class="mb-3">{group.label}</Heading>
			<ul class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
				{#each group.tools as tool (tool.href)}
					<Card as="li" class="flex items-start gap-4">
						<span class="text-muted-foreground flex text-3xl"><Icon path={tool.icon} /></span>
						<div class="min-w-0">
							<Heading level={3} look={3}>
								{#if tool.newTab}
									<!-- The mark Centerline's Prose gives a new-tab link, with its alternative text. -->
									<Link href={tool.href} target="_blank" rel="noopener noreferrer">
										{tool.label}
										<Icon path={mdiOpenInNew} size="0.75em" label="opens in a new tab" />
									</Link>
								{:else}
									<Link href={tool.href}>{tool.label}</Link>
								{/if}
							</Heading>
							<Text size="small" class="mt-1">{tool.description}</Text>
						</div>
					</Card>
				{/each}
			</ul>
		</section>
	{/each}
</div>
