/**
 * Keeps a fetched value for `ttl` milliseconds, and keeps the last good one after that: when a
 * refresh fails, the old value is served instead. With nothing kept yet, the failure is thrown,
 * because an empty answer would read as "there are none". Per isolate, so it's lost on restart.
 */
export function cached<T>(ttl: number, now: () => number = Date.now) {
	const kept = new Map<string, { value: T; at: number }>();

	return async function get(key: string, load: () => Promise<T>): Promise<T> {
		const hit = kept.get(key);
		if (hit && now() - hit.at < ttl) return hit.value;
		try {
			const value = await load();
			kept.set(key, { value, at: now() });
			return value;
		} catch (error) {
			if (hit) return hit.value;
			throw error;
		}
	};
}
