import { heldUntilRead } from '$lib/server/api/heldBody';

/** Characters gathered before a block leaves. */
const BLOCK = 64 * 1024;

/**
 * A text written while it downloads: a block at a time, asked for once the download has taken the
 * last, and other requests get their turn between two. A client that stops reading is let go, since
 * the rows behind the text wait in memory for as long as it does.
 */
export function textStream(pieces: Iterable<string>): ReadableStream<Uint8Array> {
	const source = pieces[Symbol.iterator]();
	const encoder = new TextEncoder();
	let cancelled = false;
	const text = new ReadableStream<Uint8Array<ArrayBuffer>>({
		async pull(controller) {
			await new Promise((resolve) => setImmediate(resolve));
			if (cancelled) return;
			let block = '';
			while (block.length < BLOCK) {
				const next = source.next();
				if (next.done) {
					if (block) controller.enqueue(encoder.encode(block));
					return controller.close();
				}
				block += next.value;
			}
			controller.enqueue(encoder.encode(block));
		},
		cancel() {
			cancelled = true;
			source.return?.();
		}
	});
	return heldUntilRead(new Response(text), () => {}).body!;
}
