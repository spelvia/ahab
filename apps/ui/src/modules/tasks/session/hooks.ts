import { useMemo } from "react";

import type { SessionTask } from "@/modules/sessions";
import { useSessionLinkUpdates, useTaskSessionLinks } from "@/modules/tasks/session/api";
import { sessionTasks } from "@/modules/tasks/session/model";
import { useTasks, useTaskUpdates } from "@/modules/tasks/task";
import type { Session } from "@/shared/api/generated/ahab.schemas";

const NONE = new Map<string, SessionTask>();

/**
 * Each of a project's sessions' task, for the Sessions view to group by
 * (see {@link sessionTasks}), kept current; nothing is fetched while not
 * `enabled` (Tasks is off).
 */
export function useSessionTasks(
	projectId: string,
	enabled: boolean,
): (session: Session) => SessionTask | undefined {
	useSessionLinkUpdates(projectId);
	useTaskUpdates(projectId);
	const links = useTaskSessionLinks(projectId, { query: { enabled } }).data;
	const tasks = useTasks(projectId, enabled).data?.items;
	const byId = useMemo(
		() => (enabled && links && tasks ? sessionTasks(links, tasks) : NONE),
		[enabled, links, tasks],
	);
	return useMemo(() => (session: Session) => byId.get(session.id), [byId]);
}
