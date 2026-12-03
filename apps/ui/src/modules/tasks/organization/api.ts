import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { onEvent } from "@/shared/api/events";
import type { TaskModuleInput, TaskLabelInput } from "@/shared/api/generated/ahab.schemas";
import {
	createTaskLabel,
	editTaskLabel,
	deleteTaskLabel,
	createTaskLabelGroup,
	editTaskLabelGroup,
	deleteTaskLabelGroup,
	createTaskModule,
	editTaskModule,
	deleteTaskModule,
	orderTaskModules,
	setTaskModule,
	setTaskLabel,
	getGetTaskLabelCatalogQueryKey,
	getGetProjectTaskOrganizationQueryKey,
	useGetTaskLabelCatalog,
	useGetProjectTaskOrganization,
} from "@/shared/api/generated/tasks-organization/tasks-organization";

export function useTaskOrganization(projectId: string) {
	return useGetProjectTaskOrganization(projectId, { query: { staleTime: 60_000 } });
}
export function useCatalog() {
	return useGetTaskLabelCatalog({ query: { staleTime: 60_000 } });
}

export function useOrganizationUpdates(projectId?: string) {
	const client = useQueryClient();
	useEffect(() => {
		const project = () =>
			projectId &&
			void client.invalidateQueries({ queryKey: getGetProjectTaskOrganizationQueryKey(projectId) });
		const catalog = () =>
			void client.invalidateQueries({ queryKey: getGetTaskLabelCatalogQueryKey() });
		const all = () => {
			project();
			catalog();
		};
		const stop = onEvent("tasks.organization", (data) => {
			const changed = (data as { project?: string | null } | null)?.project;
			if (!changed) all();
			else if (changed === projectId) project();
		});
		const taskStop = onEvent("tasks.changed", (data) => {
			if ((data as { project?: string } | null)?.project === projectId) project();
		});
		const ready = onEvent("stream.ready", all);
		return () => {
			stop();
			taskStop();
			ready();
		};
	}, [client, projectId]);
}

type Definition =
	| { kind: "group"; id?: string; name: string }
	| { kind: "label"; id?: string; data: TaskLabelInput }
	| { kind: "removeGroup" | "removeLabel"; id: string };

export function useSaveDefinition() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async (change: Definition) => {
			switch (change.kind) {
				case "group":
					return change.id
						? editTaskLabelGroup(change.id, { name: change.name })
						: createTaskLabelGroup({ name: change.name });
				case "label":
					return change.id ? editTaskLabel(change.id, change.data) : createTaskLabel(change.data);
				case "removeGroup":
					await deleteTaskLabelGroup(change.id);
					return change.id;
				case "removeLabel":
					await deleteTaskLabel(change.id);
					return change.id;
			}
		},
		onSuccess: () => client.invalidateQueries({ queryKey: getGetTaskLabelCatalogQueryKey() }),
	});
}

type OrganizationEdit =
	| { kind: "module"; id?: string; data: TaskModuleInput }
	| { kind: "removeModule"; id: string }
	| { kind: "orderModules"; ids: string[] }
	| { kind: "assignModule"; taskId: string; revision: number; moduleId: string | null }
	| { kind: "assignLabel"; taskId: string; revision: number; labelId: string; selected: boolean };

export function useEditOrganization(projectId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async (change: OrganizationEdit) => {
			switch (change.kind) {
				case "module":
					return change.id
						? editTaskModule(projectId, change.id, change.data)
						: createTaskModule(projectId, change.data);
				case "removeModule":
					await deleteTaskModule(projectId, change.id);
					return change.id;
				case "orderModules":
					await orderTaskModules(projectId, { moduleIds: change.ids });
					return projectId;
				case "assignModule":
					await setTaskModule(change.taskId, {
						moduleId: change.moduleId,
						revision: change.revision,
					});
					return change.taskId;
				case "assignLabel":
					await setTaskLabel(change.taskId, change.labelId, {
						selected: change.selected,
						revision: change.revision,
					});
					return change.taskId;
			}
		},
		onSuccess: () =>
			client.invalidateQueries({ queryKey: getGetProjectTaskOrganizationQueryKey(projectId) }),
	});
}
