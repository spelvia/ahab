import { keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";

import type { ListImportableSessionsParams, ImportJob } from "@/shared/api/generated/ahab.schemas";
import {
	getListAgentSessionTurnsQueryKey,
	getListImportableSessionsQueryKey,
	listAgentSessionTurns,
	listImportableSessions,
	useGetImport,
	useImportSessions as useGeneratedImportSessions,
	useListImportableSessions,
} from "@/shared/api/generated/sessions-import/sessions-import";

/**
 * A page of each agent's sessions that could be imported into `project`
 * (or one agent's, with `params.agent`). The previous page stays shown
 * while the next one loads.
 */
export function useImportable(project: string, params: ListImportableSessionsParams) {
	return useListImportableSessions(project, params, {
		query: { placeholderData: keepPreviousData, staleTime: 30_000 },
	});
}

/** Reads every agent's sessions again, then shows the new lists. */
export function useRefreshImportable(project: string) {
	const client = useQueryClient();
	return async () => {
		await listImportableSessions(project, { refresh: true, limit: 0 });
		await client.invalidateQueries({
			queryKey: [getListImportableSessionsQueryKey(project)[0]],
		});
	};
}

/** Starts importing the chosen sessions. */
export function useImportSessions() {
	return useGeneratedImportSessions();
}

/** A running import's progress, asked for every second until it finishes. */
export function useImportJob(project: string, job: ImportJob | undefined) {
	return useGetImport(project, job?.id ?? "", {
		query: {
			enabled: Boolean(job && !job.finished),
			initialData: job,
			refetchInterval: (query) => (query.state.data?.finished ? false : 1000),
		},
	});
}

/** Shows the lists again, as they are now (after an import). */
export function useInvalidateImportable(project: string) {
	const client = useQueryClient();
	return () =>
		void client.invalidateQueries({
			queryKey: [getListImportableSessionsQueryKey(project)[0]],
		});
}

/**
 * One of an agent's stored sessions, read a page at a time from its start,
 * to look at before importing it. Pages are read again only on reload.
 */
export function useAgentSessionTurns(project: string, agent: string, id: string) {
	return useInfiniteQuery({
		queryKey: getListAgentSessionTurnsQueryKey(project, agent, id),
		queryFn: ({ pageParam, signal }) =>
			listAgentSessionTurns(project, agent, id, pageParam ? { cursor: pageParam } : undefined, {
				signal,
			}),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (last) => last.nextCursor ?? undefined,
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
}
