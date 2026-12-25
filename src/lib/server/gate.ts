/** Pages only signed-in members may see. The landing page only links to tools, so it stays open. */
const LOCKED = ['/routing'];

export function isLocked(url: URL): boolean {
	return LOCKED.some((path) => url.pathname === path || url.pathname.startsWith(`${path}/`));
}

/** Identity's sign-in, coming back to this address. */
export function signInUrl(identityUrl: string, url: URL): string {
	return `${identityUrl}/login?return_url=${encodeURIComponent(url.href)}`;
}
