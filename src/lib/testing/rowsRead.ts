import { vi } from 'vitest';

/** What a list read is measured on: rows handed to the application, never seconds (#1772). */
export async function rowsRead<T>(
	delegates: readonly object[],
	read: () => Promise<T>
): Promise<{ answer: T; rows: number }> {
	const spies = delegates.flatMap((delegate) =>
		(['findMany', 'findFirst', 'findUnique'] as const).map((method) =>
			vi.spyOn(delegate as Record<typeof method, () => Promise<unknown>>, method)
		)
	);
	try {
		const answer = await read();
		const results = await Promise.all(
			spies.flatMap((spy) => spy.mock.results.map((call) => call.value))
		);
		return { answer, rows: results.flat().filter(Boolean).length };
	} finally {
		for (const spy of spies) spy.mockRestore();
	}
}
