import type { SessionContext } from '@indy-center/identity';
import type { HeaderMember } from '@indy-center/centerline-svelte';

/** The header's member from an identity session: undefined when nobody is signed in. */
export function memberFromSession(session: SessionContext | null): HeaderMember | undefined {
	if (!session) {
		return undefined;
	}
	const { cid, vatsimData } = session.user;
	return {
		name: vatsimData.personal.name_full ?? cid,
		cid,
		rating: vatsimData.vatsim?.rating?.short,
		pilotRating: vatsimData.vatsim?.pilotrating?.short
	};
}
