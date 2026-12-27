import { readFilters } from '$lib/routing/audit';
import { readAudit } from '$lib/server/audit';
import { requireAuditor } from '$lib/server/auditor';
import { database } from '$lib/server/db';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, platform, url }) => {
	requireAuditor({ locals, url });
	const page = Number.parseInt(url.searchParams.get('page') ?? '', 10) || 1;
	return readAudit(database(platform!.env.DB), readFilters(url.searchParams, new Date()), page);
};
