import { useQueryClient } from "@tanstack/react-query";

import {
	getListUpdatesQueryKey,
	useListUpdates,
	useSetUpdateChannel as useGeneratedSetUpdateChannel,
	useUpdateMachine as useGeneratedUpdateMachine,
} from "@/shared/api/generated/machines-update/machines-update";

/**
 * Every computer running Ahab and its update; asked again every ten
 * seconds, and every second while one runs (its progress moves).
 */
export function useUpdates(follow = false) {
	return useListUpdates({
		query: {
			staleTime: 30_000,
			retry: follow ? true : 3,
			// Updates also start elsewhere (Update all picks machines up once the
			// server restarted), so the list is asked again while it is shown.
			refetchInterval: (query) =>
				follow
					? 1_000
					: query.state.data?.installations.some((row) => row.run?.state === "running")
						? 1_000
						: 10_000,
		},
	});
}

/** Updates a machine; the list follows it. */
export function useUpdateMachine() {
	const client = useQueryClient();
	return useGeneratedUpdateMachine({
		mutation: {
			onSettled: () => client.invalidateQueries({ queryKey: getListUpdatesQueryKey() }),
		},
	});
}

/** Sets which releases a machine is updated to; the list follows. */
export function useSetUpdateChannel() {
	const client = useQueryClient();
	return useGeneratedSetUpdateChannel({
		mutation: {
			onSettled: () => client.invalidateQueries({ queryKey: getListUpdatesQueryKey() }),
		},
	});
}
