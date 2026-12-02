import type { CoreFeature } from "@/shared/api/generated/ahab.schemas";
import {
	useListFeatures,
	useSetFeature,
} from "@/shared/api/generated/platform-feature/platform-feature";
import { useInvalidate } from "@/shared/api/invalidate";

/** Ahab's core features, and which are on. */
export function useFeatures() {
	// No event says a feature changed elsewhere: back on the page, they are read again.
	return useListFeatures({ query: { staleTime: 60_000, refetchOnWindowFocus: "always" } });
}

/** Whether each core feature is on; all are while they load. */
export function useFeatureFlags(): (id: CoreFeature["id"], whileLoading?: boolean) => boolean {
	const { data } = useFeatures();
	return (id, whileLoading = true) =>
		data?.items.find((feature) => feature.id === id)?.enabled ?? whileLoading;
}

/** Switches a feature on or off, for everyone. */
export function useSetFeatureEnabled() {
	const refresh = useInvalidate("/features");
	return useSetFeature({ mutation: { onSettled: refresh } });
}
