import { sortTodos, type Todo } from '$lib/domain/todo';
import { readTodoAlerts } from '$lib/server/alerts/inbox';
import type { ReadDashboardRange } from '$lib/server/budget/dashboard';
import { loadSpendingTodos } from './insights';

/** Everything the dashboard asks this member to settle, most urgent first (#1880). */
export async function loadTodos(
	userId: string,
	now = new Date(),
	readRange?: ReadDashboardRange
): Promise<Todo[]> {
	const groups = await Promise.all([
		readTodoAlerts(userId, now),
		loadSpendingTodos(userId, readRange)
	]);
	return sortTodos(groups.flat());
}
