import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { onEvent } from "@/shared/api/events";
import type { Task, TaskList, TaskPatch } from "@/shared/api/generated/ahab.schemas";
import {
	getListTasksQueryKey,
	getDeletedTasksQueryKey,
	getTaskHistoryQueryKey,
	usePatchTask,
	useUndoTask,
	useCreateTask as useGeneratedCreateTask,
	useListTasks,
} from "@/shared/api/generated/tasks-task/tasks-task";
import { toastError } from "@/shared/ui/toast";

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
		const refresh = (id?: string) => {
			void client.invalidateQueries({ queryKey: getListTasksQueryKey(projectId) });
			void client.invalidateQueries({ queryKey: getDeletedTasksQueryKey(projectId) });
			const items = client.getQueryData<TaskList>(getListTasksQueryKey(projectId))?.items ?? [];
			for (const taskId of id ? [id] : items.map((task) => task.id)) {
				const key = getTaskHistoryQueryKey(taskId);
				if (client.getQueryState(key)) void client.invalidateQueries({ queryKey: key });
			}
		};
		const changed = onEvent("tasks.changed", (data) => {
			const change = data as { project?: string; task?: string } | null;
			if (change?.project === projectId) refresh(change.task);
		});
		const ready = onEvent("stream.ready", () => refresh());
		return () => {
			changed();
			ready();
		};
	}, [client, projectId]);
}

export { useDeletedTasks, useTaskHistory } from "@/shared/api/generated/tasks-task/tasks-task";

export function useTaskActions(projectId: string) {
	const client = useQueryClient();
	const refresh = (task: Task) => {
		const key = getListTasksQueryKey(projectId);
		client.setQueryData<TaskList>(key, (list) => {
			if (!list) return list;
			const items = list.items.filter((item) => item.id !== task.id);
			return { items: task.deletedAt ? items : [...items, task] };
		});
		void client.invalidateQueries({ queryKey: key });
		void client.invalidateQueries({ queryKey: getDeletedTasksQueryKey(projectId) });
		void client.invalidateQueries({ queryKey: getTaskHistoryQueryKey(task.id) });
	};
	const failed = (err: Error) => {
		toastError(err);
		void client.invalidateQueries({ queryKey: getListTasksQueryKey(projectId) });
	};
	const edit = usePatchTask({ mutation: { onSuccess: refresh, onError: failed } });
	const revert = useUndoTask({ mutation: { onSuccess: refresh, onError: failed } });
	return {
		update(task: Task, patch: Omit<TaskPatch, "revision">, after?: () => void) {
			edit.mutate(
				{ id: task.id, data: { ...patch, revision: task.revision } },
				{ onSuccess: after },
			);
		},
		undo(task: Task) {
			revert.mutate({ id: task.id, data: { revision: task.revision } });
		},
		pending: edit.isPending || revert.isPending,
	};
}
