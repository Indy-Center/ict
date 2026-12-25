<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import {
		Footer,
		Header,
		setColorScheme,
		setTimeZone,
		Toaster
	} from '@indy-center/centerline-svelte';
	import TestBuildBanner from '$lib/TestBuildBanner.svelte';
	import { APP } from '$lib/tools';

	let { data, children } = $props();

	setColorScheme({ fallback: 'dark' });
	// The time zone picked in the user menu, for every date a page shows. Kept in the cookie only:
	// identity has no profile setting to save it to.
	setTimeZone(() => data.timeZone);

	// Identity signs in and out on a GET and needs the page to come back to.
	const back = $derived(encodeURIComponent(page.url.href));
</script>

<!--
	No header navigation: two of the three tools are other sites, which the app
	nav leaves out, so the landing page's options are the only way in.
-->
<div class="flex min-h-screen flex-col">
	<Header
		app={APP}
		member={data.member}
		signInHref="{data.identityUrl}/login?return_url={back}"
		signOutHref="{data.identityUrl}/logout?return_url={back}"
	/>
	<TestBuildBanner deployment={data.deployment} />
	<main id="main" class="flex-1">{@render children()}</main>
	<Footer />
</div>
<Toaster />
