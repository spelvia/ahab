import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { onEvent } from "@/shared/api/events";
import type { TaskCyclePatch } from "@/shared/api/generated/ahab.schemas";
import {
	completeTaskCycle,
	createTaskCycle,
	deleteTaskCycle,
	getListTaskCyclesQueryKey,
	patchTaskCycle,
	reopenTaskCycle,
	useListTaskCycles,
} from "@/shared/api/generated/tasks-cycle/tasks-cycle";
import { toastRefusal } from "@/shared/ui/toast";

/** A project's cycles, open and completed, in order. */
export function useCycles(projectId: string) {
	return useListTaskCycles(projectId);
}

/** Keeps a project's cycles current: any change to its tasks or cycles refreshes them. */
export function useCycleUpdates(projectId: string) {
	const client = useQueryClient();
	useEffect(() => {
		const refresh = () =>
			void client.invalidateQueries({ queryKey: getListTaskCyclesQueryKey(projectId) });
		const changed = onEvent("tasks.changed", (data) => {
			if ((data as { project?: string } | null)?.project === projectId) refresh();
		});
		const ready = onEvent("stream.ready", refresh);
		return () => {
			changed();
			ready();
		};
	}, [client, projectId]);
}

type CycleChange =
	| { kind: "create"; name: string }
	| { kind: "edit"; id: string; data: TaskCyclePatch }
	| { kind: "complete"; id: string; destinationId: string | null }
	| { kind: "reopen"; id: string }
	| { kind: "delete"; id: string };

/**
 * Makes, renames, orders, completes, reopens and deletes a project's cycles;
 * `refreshTasks` then reloads the tasks, which completing or deleting moves.
 */
export function useEditCycles(projectId: string, refreshTasks: () => Promise<unknown>) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async (change: CycleChange) => {
			switch (change.kind) {
				case "create":
					return createTaskCycle(projectId, { name: change.name });
				case "edit":
					return patchTaskCycle(change.id, change.data);
				case "complete":
					return completeTaskCycle(change.id, { destinationId: change.destinationId });
				case "reopen":
					return reopenTaskCycle(change.id);
				case "delete":
					await deleteTaskCycle(change.id);
					return undefined;
			}
		},
		onError: toastRefusal,
		onSettled: async () => {
			await Promise.all([
				client.invalidateQueries({ queryKey: getListTaskCyclesQueryKey(projectId) }),
				refreshTasks(),
			]);
		},
	});
}
