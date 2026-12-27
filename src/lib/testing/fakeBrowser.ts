import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';

/**
 * A browser that subscribed to push messages (#1734), without a push service: the subscription it
 * would give the app, and the reading of what the app sends it. The receiving half of RFC 8291, written
 * apart from the sending half in `webPush.ts` so that one cannot hide the other's mistake.
 */
export function fakeBrowser(endpoint: string) {
	const receiver = createECDH('prime256v1');
	const p256dh = receiver.generateKeys();
	const auth = randomBytes(16);
	const derive = (secret: Buffer, salt: Buffer, info: Buffer, length: number) =>
		Buffer.from(hkdfSync('sha256', secret, salt, info, length));

	return {
		endpoint,
		subscription: JSON.stringify({
			endpoint,
			expirationTime: null,
			keys: { p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url') }
		}),
		open(body: Uint8Array): { title: string; body: string } {
			const record = Buffer.from(body);
			const salt = record.subarray(0, 16);
			const sender = record.subarray(21, 21 + record[20]);
			const sealed = record.subarray(21 + record[20]);
			const shared = derive(
				receiver.computeSecret(sender),
				auth,
				Buffer.concat([Buffer.from('WebPush: info\0'), p256dh, sender]),
				32
			);
			const decipher = createDecipheriv(
				'aes-128-gcm',
				derive(shared, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
				derive(shared, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
			);
			decipher.setAuthTag(sealed.subarray(-16));
			const padded = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
			if (padded.at(-1) !== 2) throw new Error('no end mark');
			return JSON.parse(padded.subarray(0, -1).toString('utf8'));
		}
	};
}
