// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		interface Error {
			message: string;
			/** Set by `handleError` for an unexpected error, and logged beside it (#816). */
			errorId?: string;
		}
		interface Locals {
			user: import('$lib/server/auth').AuthUser | null;
			/** Who an API request acts for (#1523). Set by `handleApi` alone, and only under `/api/`. */
			api?: import('$lib/server/auth/accessTokens').ApiCaller;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
