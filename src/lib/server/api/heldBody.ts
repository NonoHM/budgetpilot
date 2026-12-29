/** A client that stops reading for this long has left, or keeps a file open on purpose. */
export const STALLED_AFTER_MS = 30_000;

/**
 * The same answer, whose `leave` is called once its body is read, dropped, or no longer being read.
 * A file is read from the disk as the client takes it, so the answer is made long before the
 * request is over: counted as answered then, a member could hold any number of files open.
 */
export function heldUntilRead(response: Response, leave: () => void): Response {
	if (!response.body) {
		leave();
		return response;
	}
	const reader = response.body.getReader();
	let stalled: ReturnType<typeof setTimeout>;
	let ended = false;
	/** Once: a client gone in the middle of a read ends that read too. */
	const end = () => {
		clearTimeout(stalled);
		if (ended) return;
		ended = true;
		leave();
	};
	const body = new ReadableStream<Uint8Array>(
		{
			start(controller) {
				watch(controller);
			},
			async pull(controller) {
				clearTimeout(stalled);
				try {
					const { done, value } = await reader.read();
					if (ended) return;
					if (done) {
						end();
						return controller.close();
					}
					controller.enqueue(value);
				} catch (caught) {
					end();
					throw caught;
				}
				watch(controller);
			},
			cancel(reason) {
				end();
				return reader.cancel(reason);
			}
		},
		{ highWaterMark: 0 }
	);
	function watch(controller: ReadableStreamDefaultController) {
		stalled = setTimeout(() => {
			end();
			controller.error(new Error('the client stopped reading'));
			void reader.cancel().catch(() => {});
		}, STALLED_AFTER_MS);
		stalled.unref();
	}
	return new Response(body, response);
}
