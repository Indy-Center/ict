import type { ValidFlight } from '$lib/server/watch';

/** A filed CDR with a route to give that isn't what was filed, so it can be returned to it. */
export function canReturn({
	reason,
	filed,
	route
}: Pick<ValidFlight['settlement'], 'reason' | 'filed' | 'route'>): boolean {
	return (
		reason === 'accepted' && filed?.source === 'cdr' && route !== null && route.text !== filed.text
	);
}
