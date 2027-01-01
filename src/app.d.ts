import type { IdentityBinding, SessionContext } from '@indy-center/identity';

declare global {
	namespace App {
		interface Locals {
			session: SessionContext | null;
			/** Identity couldn't be asked, so `session` is null without the member being signed out. */
			sessionFailed?: boolean;
		}
		interface Platform {
			env: {
				/** The shared record (ict 0015); `database()` in `$lib/server/db` reads it. */
				DB: Cloudflare.Env['DB'];
				IDENTITY?: IdentityBinding;
				PUBLIC_IDENTITY_URL?: string;
				/** `cms` reads routes from the CMS; unset serves invented samples. */
				ROUTES_SOURCE?: string;
				/** A secret: the bearer token for the CMS's routing reads. Needed when reading the CMS. */
				CMS_API_TOKEN?: string;
				/** `next` on the test build at next.tools.flyindycenter.com; unset on the live one. */
				DEPLOYMENT?: string;
			};
			cf: CfProperties;
			ctx: ExecutionContext;
		}
	}
}

export {};
