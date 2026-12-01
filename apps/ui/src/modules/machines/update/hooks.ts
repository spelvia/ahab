import { useEffect, useState } from "react";

import { useUpdateMachine, useUpdates } from "@/modules/machines/update/api";

/** How long a tab follows the server's update before giving up on it. */
const FOLLOW_AT_MOST = 5 * 60_000;
/** Where a tab keeps the server update it follows. */
const FOLLOWING = "ahab.update.following";

/** A server update this tab started: to which version, and when (ms). */
interface Following {
	to: string;
	at: number;
}

function readFollowing(): Following | undefined {
	try {
		const kept = JSON.parse(sessionStorage.getItem(FOLLOWING) ?? "null") as Following | null;
		return kept && typeof kept.to === "string" && typeof kept.at === "number" ? kept : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Every computer running Ahab and its update, and the server's own update:
 * started here (Update on its machine's page), it is followed through the server's
 * restart (kept in the tab, since the page is rebuilt meanwhile), and the
 * page reloads on the new version, which serves a new web app.
 */
export function useAhabUpdates() {
	const [following, setFollowing] = useState<Following | undefined>(readFollowing);
	const updates = useUpdates(following !== undefined);
	const start = useUpdateMachine();
	const server = updates.data?.installations[0];
	const failed =
		following &&
		server?.run?.state === "failed" &&
		Date.parse(server.run.at) >= following.at - 5_000;

	useEffect(() => {
		if (!following) return;
		if (server?.version === following.to) {
			sessionStorage.removeItem(FOLLOWING);
			window.location.reload();
		} else if (failed || Date.now() - following.at > FOLLOW_AT_MOST) {
			sessionStorage.removeItem(FOLLOWING);
		}
	}, [following, server?.version, failed]);

	const follow = (to: string) => {
		const next = { to, at: Date.now() };
		sessionStorage.setItem(FOLLOWING, JSON.stringify(next));
		setFollowing(next);
	};

	return {
		updates,
		/** The server's row: its computer, version and update. */
		server,
		/** The server's update runs (started here, or seen running). */
		serverRunning: (following !== undefined && !failed) || server?.run?.state === "running",
		/** Updates the server (through its machine, on its channel), then follows it. */
		startServer: (to: string) => {
			if (!server?.machineId) return;
			start.mutate({ id: server.machineId }, { onSuccess: () => follow(to) });
		},
		starting: start.isPending,
		startError: start.error?.message,
	};
}
