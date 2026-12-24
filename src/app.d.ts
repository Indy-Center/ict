import type { IdentityBinding, SessionContext } from '@indy-center/identity';

declare global {
	namespace App {
		interface Locals {
			session: SessionContext | null;
		}
		interface Platform {
			env: {
				IDENTITY?: IdentityBinding;
				PUBLIC_IDENTITY_URL?: string;
				/** `cms` reads routes from the CMS route API; unset serves invented samples. */
				ROUTES_SOURCE?: string;
			};
			cf: CfProperties;
			ctx: ExecutionContext;
		}
	}
}

export {};
