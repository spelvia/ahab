import type { Task, TaskStatus } from "@/shared/api/generated/ahab.schemas";

/** The board's columns, in order. */
export const STATUSES = [
	"todo",
	"inProgress",
	"inReview",
	"done",
] as const satisfies readonly TaskStatus[];

/**
 * Sort keys compare by code point, as the server compares them: never with
 * `localeCompare`, which orders digits and letters differently.
 */
function byPlace(a: Task, b: Task): number {
	if (a.sortKey !== b.sortKey) return a.sortKey < b.sortKey ? -1 : 1;
	return a.number - b.number;
}

/** Top-level tasks by status, each status in its order; sub-tasks are left out. */
export function columns(tasks: readonly Task[]): Record<TaskStatus, Task[]> {
	const grouped: Record<TaskStatus, Task[]> = { todo: [], inProgress: [], inReview: [], done: [] };
	for (const task of tasks) {
		if (task.parentId || task.deletedAt) continue;
		// A status a newer server knows goes in To Do, where it stays visible.
		(grouped[task.status] ?? grouped.todo).push(task);
	}
	for (const status of STATUSES) grouped[status].sort(byPlace);
	return grouped;
}

/** How many top-level tasks there are. */
export function topLevelCount(tasks: readonly Task[]): number {
	return tasks.filter((task) => !task.parentId && !task.deletedAt).length;
}
