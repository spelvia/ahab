import { useQueryClient } from "@tanstack/react-query";

import {
	useAddAgent as useGeneratedAddAgent,
	useAgentCatalog as useGeneratedAgentCatalog,
	useRemoveAgent as useGeneratedRemoveAgent,
	agentUpdates,
	getAgentSkillsQueryKey,
	useAgentInstructions as useGeneratedAgentInstructions,
	getAgentUpdatesQueryKey,
	useAgentSkills as useGeneratedAgentSkills,
	useInstallAhabSkill,
	useRemoveAhabSkill,
	getListAgentsQueryKey,
	useAgentUpdates as useGeneratedAgentUpdates,
	useUpdateAgent as useGeneratedUpdateAgent,
	useListAgents,
	useRefreshAgents as useGeneratedRefreshAgents,
} from "@/shared/api/generated/machines-agents/machines-agents";

/** The agents on a machine, as last detected. */
export function useAgents(machineId: string) {
	return useListAgents(machineId, { query: { refetchInterval: 30_000 } });
}

/** Detects a machine's agents again, now, and shows the answer at once. */
export function useRefreshAgents(machineId: string) {
	const queryClient = useQueryClient();
	return useGeneratedRefreshAgents({
		mutation: {
			onSuccess: (list) => queryClient.setQueryData(getListAgentsQueryKey(machineId), list),
		},
	});
}

/** Whether newer versions of a machine's agents are out (checked hourly by the server). */
export function useAgentUpdates(machineId: string, enabled = true) {
	return useGeneratedAgentUpdates(machineId, undefined, {
		query: {
			enabled,
			staleTime: 10 * 60_000,
			retry: false,
			// While an update runs (here or from another page), follow it.
			refetchInterval: (query) =>
				query.state.data?.items.some((update) => update.run?.state === "running") ? 2_000 : false,
		},
	});
}

/** Checks a machine's agents for updates now. */
export function useCheckAgentUpdates(machineId: string) {
	const queryClient = useQueryClient();
	return {
		check: () =>
			queryClient.fetchQuery({
				queryKey: getAgentUpdatesQueryKey(machineId),
				queryFn: () => agentUpdates(machineId, { refresh: true }),
				staleTime: 0,
			}),
	};
}

/** Updates an agent on a machine, then shows its new state and version. */
export function useUpdateAgent(machineId: string) {
	const queryClient = useQueryClient();
	return useGeneratedUpdateAgent({
		mutation: {
			onSettled: () =>
				Promise.all([
					queryClient.invalidateQueries({ queryKey: getListAgentsQueryKey(machineId) }),
					queryClient.invalidateQueries({ queryKey: getAgentUpdatesQueryKey(machineId) }),
				]),
		},
	});
}

/** Every agent Ahab can run: its own and the ACP registry's (refreshed daily by the server). */
export function useAgentCatalog() {
	return useGeneratedAgentCatalog({ query: { staleTime: 60 * 60_000 } });
}

/**
 * Detection after an agent was added or removed runs on the machine; its
 * list is asked again a few times while it does.
 */
function useFollowDetection(machineId: string) {
	const queryClient = useQueryClient();
	return () => {
		for (const delay of [500, 3_000, 10_000, 30_000, 70_000])
			setTimeout(
				() => void queryClient.invalidateQueries({ queryKey: getListAgentsQueryKey(machineId) }),
				delay,
			);
	};
}

/** Adds a registry or custom agent to a machine. */
export function useAddAgent(machineId: string) {
	const follow = useFollowDetection(machineId);
	return useGeneratedAddAgent({ mutation: { onSuccess: follow } });
}

/** Removes an added agent from a machine. */
export function useRemoveAgent(machineId: string) {
	const follow = useFollowDetection(machineId);
	return useGeneratedRemoveAgent({ mutation: { onSuccess: follow } });
}

/** Each agent's skills on a machine, and whether Ahab's is among them. */
export function useAgentSkills(machineId: string, enabled = true) {
	return useGeneratedAgentSkills(machineId, {
		query: { enabled, staleTime: 60_000, retry: false },
	});
}

/** Installs Ahab's skill for an agent on a machine (or removes it), then shows its skills. */
export function useAhabSkill(machineId: string) {
	const queryClient = useQueryClient();
	const mutation = {
		onSettled: () => queryClient.invalidateQueries({ queryKey: getAgentSkillsQueryKey(machineId) }),
	};
	const install = useInstallAhabSkill({ mutation });
	const remove = useRemoveAhabSkill({ mutation });
	return {
		install: (agent: string) => install.mutateAsync({ id: machineId, agent }),
		remove: (agent: string) => remove.mutateAsync({ id: machineId, agent }),
		isPending: install.isPending || remove.isPending,
	};
}

/** What Ahab adds to an agent's system prompt in a session that may use Ahab. */
export function useAgentInstructions() {
	return useGeneratedAgentInstructions({ query: { staleTime: Infinity } });
}
