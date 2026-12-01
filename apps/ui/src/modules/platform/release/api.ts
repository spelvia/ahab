import { useListReleases } from "@/shared/api/generated/platform-release/platform-release";

/** The release notes of the server's Ahab and every version before it, the newest first. */
export function useReleaseNotes() {
	return useListReleases({ query: { staleTime: Number.POSITIVE_INFINITY } });
}
