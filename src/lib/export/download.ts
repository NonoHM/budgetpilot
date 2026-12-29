import * as m from '$lib/paraglide/messages';

export type DownloadAnswer =
	/** The browser has the file and is saving it. */
	| { ok: true }
	/** `reason` is a sentence for the screen. */
	| { ok: false; reason: string }
	/** The session ended: the server answered with its login page. */
	| { ok: false; signedOut: true };

/**
 * Asks for a file and saves it, so a refusal is an answer the page can show rather than an error
 * page that replaces it. Rejects only when `signal` aborts.
 *
 * What was caught is never shown or read out (ASVS v5.0.0-16.5.1): the sentence is the server's own
 * refusal, or the generic one.
 */
export async function download(
	href: string,
	signal: AbortSignal,
	/** What the page does to the file before it is saved, or the sentence that says why it cannot. */
	change: (file: Blob) => Promise<Blob | { reason: string }> = async (file) => file
): Promise<DownloadAnswer> {
	try {
		const response = await fetch(href, {
			// A refusal comes back as JSON, with its sentence.
			headers: { accept: 'application/json' },
			redirect: 'manual',
			signal
		});
		if (response.type === 'opaqueredirect') return { ok: false, signedOut: true };
		if (!response.ok) {
			const refusal = (await response.json()) as { message?: string };
			// Past 499 the sentence is SvelteKit's, about the server and not about the export.
			if (response.status < 500 && refusal.message) return { ok: false, reason: refusal.message };
			return { ok: false, reason: m.export_error_failed() };
		}
		const file = await change(await response.blob());
		signal.throwIfAborted();
		if ('reason' in file) return { ok: false, reason: file.reason };
		save(file, fileName(response.headers.get('content-disposition')));
		return { ok: true };
	} catch (cause) {
		if (signal.aborted) throw cause;
		return { ok: false, reason: m.export_error_failed() };
	}
}

function fileName(disposition: string | null): string {
	return /filename="([^"]+)"/.exec(disposition ?? '')?.[1] ?? 'budgetpilot-export';
}

function save(file: Blob, name: string): void {
	const url = URL.createObjectURL(file);
	const link = document.createElement('a');
	link.href = url;
	link.download = name;
	link.click();
	// Not at once: the browser reads the address after the click has returned.
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
