import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef } from "react";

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
import { toastRefusal } from "@/shared/ui/toast";

/** A project's tasks (not deleted), by status and in order; none fetched while not `enabled`. */
export function useTasks(projectId: string, enabled = true) {
	return useListTasks(projectId, { query: { enabled } });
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

/** Reloads a project's tasks. */
export function useRefreshTasks(projectId: string) {
	const client = useQueryClient();
	return useCallback(
		() => client.invalidateQueries({ queryKey: getListTasksQueryKey(projectId) }),
		[client, projectId],
	);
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

export {
	getTask,
	useDeletedTasks,
	useTaskHistory,
} from "@/shared/api/generated/tasks-task/tasks-task";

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
		toastRefusal(err);
		void client.invalidateQueries({ queryKey: getListTasksQueryKey(projectId) });
	};
	const edit = usePatchTask({ mutation: { onSuccess: refresh, onError: failed } });
	const revert = useUndoTask({ mutation: { onSuccess: refresh, onError: failed } });
	// One change to a task at a time: a change made while the last is on its
	// way (a title saved on blur, then a status picked) goes after it, on the
	// revision it returned, instead of failing as a conflict with itself.
	const queue = useRef(new Map<string, Promise<Task | undefined>>());
	const pending = edit.isPending || revert.isPending;
	const { mutateAsync } = edit;
	const { mutate: reverting } = revert;
	// The same object while nothing in it changes: everything given it need not redraw.
	return useMemo(
		() => ({
			/** Changes a task; `after` hears of it saved. Answers the saved task, or nothing if it failed. */
			update(
				task: Task,
				patch: Omit<TaskPatch, "revision">,
				after?: (saved: Task) => void,
			): Promise<Task | undefined> {
				const before = queue.current.get(task.id);
				const run = (previous?: Task) =>
					mutateAsync({
						id: task.id,
						data: {
							...patch,
							revision:
								previous && previous.revision > task.revision ? previous.revision : task.revision,
						},
					})
						.then((saved) => {
							after?.(saved);
							return saved;
						})
						.catch(() => undefined);
				const next = before ? before.then(run) : run();
				queue.current.set(task.id, next);
				void next.then(() => {
					if (queue.current.get(task.id) === next) queue.current.delete(task.id);
				});
				return next;
			},
			undo(task: Task) {
				reverting({ id: task.id, data: { revision: task.revision } });
			},
			pending,
		}),
		[mutateAsync, reverting, pending],
	);
}
