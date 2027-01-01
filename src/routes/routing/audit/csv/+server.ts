import { readFilters } from '$lib/routing/audit';
import { auditCsv } from '$lib/server/audit';
import { requireAuditor } from '$lib/server/auditor';
import { database } from '$lib/server/db';
import type { RequestHandler } from './$types';

/** `GET /routing/audit/csv`: the audit's flights, under the same filters as the page's address. */
export const GET: RequestHandler = async ({ locals, platform, url }) => {
	requireAuditor({ locals, url });
	const filters = readFilters(url.searchParams, new Date());
	return new Response(auditCsv(database(platform!.env.DB), filters), {
		headers: {
			'content-type': 'text/csv; charset=utf-8',
			'content-disposition': `attachment; filename="routing-audit-${filters.from}-to-${filters.to}.csv"`,
			// It names controllers by CID.
			'cache-control': 'private, no-store'
		}
	});
};
