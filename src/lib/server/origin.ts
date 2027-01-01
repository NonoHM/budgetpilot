/** Parses a value into a canonical URL origin ("scheme://host[:port]"); null when invalid. */
export function normalizeOrigin(value: string): string | null {
	const trimmed = value.trim();
	if (!trimmed) return null;
	try {
		const url = new URL(trimmed);
		if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
		return url.origin;
	} catch {
		return null;
	}
}

/**
 * The origin a link the app hands out is built on (#1147): ORIGIN, never the request. With ORIGIN
 * unset adapter-node takes `request.url` from the Host header, so a link built on it names whatever
 * host the client sent. adapter-node 6 still reads ORIGIN for the request (its 6.0.2 restored the
 * fallback, #1336); this stays the one place that reads it for links.
 */
export function configuredOrigin(env: Record<string, string | undefined>): string | null {
	return normalizeOrigin(env.ORIGIN ?? '');
}

/** The names of this machine an operator types. Closed: any other host keeps the cookies Secure. */
const OWN_MACHINE_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

/** Whether an origin from `normalizeOrigin` is plain http on the machine the app runs on (#2020). */
export function isOwnMachineOverHttp(origin: string | null): boolean {
	if (!origin) return false;
	const { protocol, hostname } = new URL(origin);
	return protocol === 'http:' && OWN_MACHINE_HOSTS.includes(hostname);
}
