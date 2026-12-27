import { deviceFromUserAgent, type SessionDevice } from '$lib/domain/sessionDevice';
import {
	ipIsTrusted,
	parseTrustedProxies,
	resolveClientAddress,
	truncatedNetwork,
	wasForwardedBy
} from '$lib/server/net/clientAddress';

/**
 * WHERE A REQUEST CAME FROM, as much of it as is ever stored (#1642): the coarse device label of
 * #1640 and the network of the address. The address and the user agent are read here and dropped
 * here, so nothing downstream can store or log either. Null means not known.
 */
export type RequestOrigin = SessionDevice & { network: string | null };

/** Addresses only a proxy, a container bridge, a private overlay or the member's own LAN can have. */
const PRIVATE_NETWORKS = parseTrustedProxies(
	'10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,127.0.0.0/8,169.254.0.0/16,::1,fc00::/7,fe80::/10'
);

/**
 * A private address that forwarded the request for someone else is a proxy `TRUSTED_PROXIES` does
 * not vouch for, the peer itself or one further along the chain: shown to the member it would read
 * as their own network on every line. Only a private one, because anyone can write the header: a
 * client reaching the app from a public address would otherwise hide its network by sending one. One
 * on the LAN still can, since nothing tells it from such a proxy: the line then shows no address. A
 * proxy that writes no header cannot be told from a client, and its network is kept.
 */
function isUndeclaredProxy(address: string, request: Request): boolean {
	// Node writes a link-local peer with its interface: `fe80::1%eth0`.
	const bare = address.replace(/%.*$/, '');
	return ipIsTrusted(bare, PRIVATE_NETWORKS) && wasForwardedBy(bare, request);
}

export function requestOrigin(source: {
	getClientAddress: () => string;
	request: Request;
}): RequestOrigin {
	const address = resolveClientAddress(source);
	return {
		...deviceFromUserAgent(source.request.headers.get('user-agent')),
		network: isUndeclaredProxy(address, source.request) ? null : truncatedNetwork(address)
	};
}
