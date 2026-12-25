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
				IDENTITY?: IdentityBinding;
				PUBLIC_IDENTITY_URL?: string;
				/** `cms` reads routes from the CMS route API; unset serves invented samples. */
				ROUTES_SOURCE?: string;
				/** `next` on the test build at next.tools.flyindycenter.com; unset on the live one. */
				DEPLOYMENT?: string;
			};
			cf: CfProperties;
			ctx: ExecutionContext;
		}
	}
}

export {};
