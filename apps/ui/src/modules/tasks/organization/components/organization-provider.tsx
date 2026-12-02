import { createContext, useContext, useMemo, type ReactNode } from "react";

import { useCatalog, useTaskOrganization } from "@/modules/tasks/organization/api";
import type { TaskLabel, TaskModule } from "@/shared/api/generated/ahab.schemas";

interface TaskMarkers {
	type?: TaskLabel;
	module?: TaskModule;
	/** Its labels outside the Type group. */
	labels: TaskLabel[];
}
const MarkerContext = createContext<ReadonlyMap<string, TaskMarkers>>(new Map());

/** Build the row index once when assignments or definitions change. */
export function TaskOrganizationProvider({
	projectId,
	children,
}: {
	projectId: string;
	children: ReactNode;
}) {
	const org = useTaskOrganization(projectId).data;
	const catalog = useCatalog().data;
	const markers = useMemo(() => {
		const result = new Map<string, TaskMarkers>();
		if (!org) return result;
		const modules = new Map(org.modules.map((module) => [module.id, module]));
		const types = new Map(
			catalog?.labels
				.filter((label) => label.groupId === catalog.typeGroupId)
				.map((label) => [label.id, label]),
		);
		const others = new Map(
			catalog?.labels
				.filter((label) => label.groupId !== catalog.typeGroupId)
				.map((label) => [label.id, label]),
		);
		for (const assignment of org.assignments) {
			const type = assignment.labelIds.find((id) => types.has(id));
			result.set(assignment.taskId, {
				type: type ? types.get(type) : undefined,
				module: assignment.moduleId ? modules.get(assignment.moduleId) : undefined,
				labels: assignment.labelIds.flatMap((id) => others.get(id) ?? []),
			});
		}
		return result;
	}, [org, catalog]);
	return <MarkerContext.Provider value={markers}>{children}</MarkerContext.Provider>;
}

export function useTaskMarkers(taskId: string) {
	return useContext(MarkerContext).get(taskId);
}
