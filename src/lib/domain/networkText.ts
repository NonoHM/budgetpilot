/**
 * A stored network (#1642) as a member can compare it with the address their provider shows:
 * `203.0.113.0/24` reads `203.0.113.x`, `2001:db8:abc::/48` reads `2001:db8:abc:x`, always
 * with its three groups. Any other width is left as stored.
 */
export function networkText(network: string): string {
	const ipv6 = /^(.*)::\/48$/.exec(network);
	if (!ipv6) return network.replace(/\.0\/24$/, '.x');
	const groups = ipv6[1].split(':').filter(Boolean);
	return [...groups, '0', '0', '0'].slice(0, 3).join(':') + ':x';
}
