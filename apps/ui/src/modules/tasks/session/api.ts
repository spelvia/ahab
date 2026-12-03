import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { onEvent } from "@/shared/api/events";
import {
	getTaskSessionLinksQueryKey,
	linkTaskSession,
	unlinkTaskSession,
	useTaskSessionLinks,
} from "@/shared/api/generated/tasks-session/tasks-session";
import { toastRefusal } from "@/shared/ui/toast";

export { useTaskSessionLinks };
export function useLinkAction(project: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ task, session, link }: { task: string; session: string; link: boolean }) =>
			link ? linkTaskSession(task, session) : unlinkTaskSession(task, session),
		onSuccess: () => client.invalidateQueries({ queryKey: getTaskSessionLinksQueryKey(project) }),
		onError: toastRefusal,
	});
}
export function useSessionLinkUpdates(projectId: string) {
	const client = useQueryClient();
	useEffect(() => {
		const refresh = () =>
			void client.invalidateQueries({ queryKey: getTaskSessionLinksQueryKey(projectId) });
		const changed = onEvent("tasks.changed", (data) => {
			if ((data as { project?: unknown } | null)?.project === projectId) refresh();
		});
		const ready = onEvent("stream.ready", refresh);
		return () => {
			changed();
			ready();
		};
	}, [projectId, client]);
}
