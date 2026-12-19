import type { IdentityBinding, SessionContext } from '@indy-center/identity';

declare global {
	namespace App {
		interface Locals {
			session: SessionContext | null;
		}
		interface Platform {
			env: { IDENTITY?: IdentityBinding; PUBLIC_IDENTITY_URL?: string };
			cf: CfProperties;
			ctx: ExecutionContext;
		}
	}
}

export {};
