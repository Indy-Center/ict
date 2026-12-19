<script lang="ts">
	import { page } from '$app/state';
	import { ErrorPage } from '@indy-center/centerline-svelte';
	import { APP, TOOLS } from '$lib/tools';
</script>

<svelte:head>
	<title>{page.status} | {APP.label} | Indy Center</title>
</svelte:head>

<ErrorPage
	status={page.status}
	message={page.error?.message}
	path={page.url.pathname}
	links={TOOLS.map(({ label, href, icon }) => ({ label, href, icon }))}
/>
