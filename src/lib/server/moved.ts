import { AIRSPACE_URL, CHARTS_URL } from '$lib/tools';

export type Move = { status: 302; location: string };

/**
 * Where a request for an address that has moved should go, or null to serve it
 * here. Covers the old tool's pages that people have bookmarked or that other
 * sites link to.
 */
export function moved(url: URL): Move | null {
	switch (url.pathname.replace(/\/$/, '')) {
		// The old chart search, linked as /charts?airport=KIND. Charts is its own app now.
		case '/charts': {
			const airport = url.searchParams.get('airport')?.trim();
			return {
				status: 302,
				location: airport ? `${CHARTS_URL}/${encodeURIComponent(airport)}` : CHARTS_URL
			};
		}
		// The old map and restrictions pages. vNAS's airspace manager has both.
		case '/airspace':
		case '/restrictions':
			return { status: 302, location: AIRSPACE_URL };
	}

	return null;
}
