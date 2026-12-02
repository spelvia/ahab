import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { onEvent } from "@/shared/api/events";
import type { Task, TaskList } from "@/shared/api/generated/ahab.schemas";
import {
	getListTasksQueryKey,
	useCreateTask as useGeneratedCreateTask,
	useListTasks,
} from "@/shared/api/generated/tasks-task/tasks-task";

/** A project's tasks (not deleted), by status and in order. */
export function useTasks(projectId: string) {
	return useListTasks(projectId);
}

/** Adds a task to a project; it shows on the board at once. */
export function useCreateTask(projectId: string) {
	const client = useQueryClient();
	return useGeneratedCreateTask({
		mutation: {
			onSuccess: (task: Task) => {
				const key = getListTasksQueryKey(projectId);
				client.setQueryData<TaskList>(key, (list) =>
					list && !list.items.some((item) => item.id === task.id)
						? { items: [...list.items, task] }
						: list,
				);
				void client.invalidateQueries({ queryKey: key });
			},
		},
	});
}

/**
 * Keeps a project's tasks current while something shows them: a change
 * anywhere (another window, the command line, an agent) refreshes them, as
 * does the event stream coming back after a gap.
 */
export function useTaskUpdates(projectId: string) {
	const client = useQueryClient();
	useEffect(() => {
		const refresh = () =>
			void client.invalidateQueries({ queryKey: getListTasksQueryKey(projectId) });
		const changed = onEvent("tasks.changed", (data) => {
			if ((data as { project?: unknown } | null)?.project === projectId) refresh();
		});
		const ready = onEvent("stream.ready", refresh);
		return () => {
			changed();
			ready();
		};
	}, [client, projectId]);
}
