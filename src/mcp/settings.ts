import { isWellFormedAccessToken } from '$lib/server/auth/accessTokenFormat';

export interface Settings {
	/** Scheme, host and port of the instance, and nothing after them. */
	origin: string;
	token: string;
}

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/**
 * What the assistant's app gives the server (#1636), in the environment as the MCP specification asks
 * of one started on the same computer. No message repeats a value: the app writes them to its log.
 */
export function readSettings(env: Record<string, string | undefined>): Settings {
	const address = env.BUDGETPILOT_URL?.trim() ?? '';
	// Not `URL.parse`, which Node 20 lacks and an assistant's app can still bring.
	const url = URL.canParse(address) ? new URL(address) : null;
	if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
		throw new Error(
			'BUDGETPILOT_URL: give the address of BudgetPilot, such as https://budget.example.com.'
		);
	}
	if (
		url.protocol === 'http:' &&
		!LOOPBACK.includes(url.hostname) &&
		env.BUDGETPILOT_ALLOW_HTTP !== 'true'
	) {
		throw new Error(
			'BUDGETPILOT_URL: over http, anyone on the way can read the token and the accounts. Use https, or set BUDGETPILOT_ALLOW_HTTP to true on a network you trust.'
		);
	}
	const token = env.BUDGETPILOT_TOKEN?.trim() ?? '';
	if (!isWellFormedAccessToken(token)) {
		throw new Error(
			'BUDGETPILOT_TOKEN: not a whole access token. Create one in BudgetPilot, Settings, API access, and copy it all.'
		);
	}
	return { origin: url.origin, token };
}
