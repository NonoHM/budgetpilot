import { sortTodos, type Todo } from '$lib/domain/todo';
import { readTodoAlerts } from '$lib/server/alerts/inbox';
import { loadSpendingTodos } from './insights';

/** Everything the dashboard asks this member to settle, most urgent first (#1880). */
export async function loadTodos(userId: string, now = new Date()): Promise<Todo[]> {
	const groups = await Promise.all([readTodoAlerts(userId, now), loadSpendingTodos(userId)]);
	return sortTodos(groups.flat());
}
