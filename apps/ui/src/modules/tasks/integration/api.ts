import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { onEvent } from "@/shared/api/events";
import {
	useTaskReferences,
	useAddTaskReference,
	useRemoveTaskReference,
	getTaskReferencesQueryKey,
	useImportTaskIssues,
} from "@/shared/api/generated/tasks-integration/tasks-integration";
import { useInvalidate } from "@/shared/api/invalidate";

export function useReferences(id: string) {
	const client = useQueryClient();
	useEffect(() => {
		const refresh = () =>
			void client.invalidateQueries({ queryKey: getTaskReferencesQueryKey(id) });
		const stop = onEvent("tasks.references", (data) => {
			if ((data as { task?: string } | null)?.task === id) refresh();
		});
		const ready = onEvent("stream.ready", refresh);
		return () => {
			stop();
			ready();
		};
	}, [id, client]);
	const refresh = () => client.invalidateQueries({ queryKey: getTaskReferencesQueryKey(id) });
	return {
		list: useTaskReferences(id),
		add: useAddTaskReference({ mutation: { onSuccess: refresh } }),
		remove: useRemoveTaskReference({ mutation: { onSuccess: refresh } }),
	};
}
export function useImportIssues(project: string) {
	const refresh = useInvalidate(`/projects/${project}/tasks`);
	return useImportTaskIssues({ mutation: { onSuccess: refresh } });
}
