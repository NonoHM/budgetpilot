const WINDOW_MS = 60_000;

/**
 * How many API requests one member may make in a minute (#1523, `ASVS v5.0.0-2.4.1`). Per member and
 * not per token, or creating a second token would double it.
 *
 * In memory, a fixed window: the application is one process, and a restart only opens a new minute.
 * What it bounds is the server's time, not guesses at a token, which 256 random bits already make
 * hopeless; so a database row per request would cost more than what it protects.
 */
export function createApiRateLimiter(now: () => number = Date.now) {
	const windows = new Map<string, { endsAt: number; used: number }>();

	/** Null when the request is admitted, or the whole seconds to wait. */
	function take(userId: string, limit: number): number | null {
		const at = now();
		const current = windows.get(userId);
		if (!current || current.endsAt <= at) {
			for (const [key, { endsAt }] of windows) if (endsAt <= at) windows.delete(key);
			windows.set(userId, { endsAt: at + WINDOW_MS, used: 1 });
			return null;
		}
		if (current.used >= limit) return Math.ceil((current.endsAt - at) / 1000);
		current.used += 1;
		return null;
	}
	take.size = () => windows.size;
	return take;
}

/**
 * How many API requests one member may have running at once (`ASVS v5.0.0-2.4.1`). The minute's limit
 * counts requests, not their weight: sent together, a minute's worth of the heaviest one would hold
 * the database for everyone.
 */
export function createRunningLimiter() {
	const running = new Map<string, number>();

	/** What to call once the request is answered, or null when `max` are already running. */
	return function enter(userId: string, max: number): (() => void) | null {
		const count = running.get(userId) ?? 0;
		if (count >= max) return null;
		running.set(userId, count + 1);
		return () => {
			const left = (running.get(userId) ?? 1) - 1;
			if (left > 0) running.set(userId, left);
			else running.delete(userId);
		};
	};
}
