import { useSyncExternalStore } from "react";

import {
	rememberSessionsSeen,
	SESSIONS_SEEN_KEY,
	type SessionsSeen,
	sessionsSeen,
} from "@/shared/preferences/store";

/**
 * Which sessions this browser has seen since they last changed: a session
 * shown in a window (a tile, the dock, a dialog) is seen as it is; others
 * may mark them seen too (a task's Agents section).
 */
let current: SessionsSeen | undefined;
const listeners = new Set<() => void>();

function snapshot(): SessionsSeen {
	current ??= sessionsSeen();
	return current;
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	// Another tab saw them.
	const storage = (event: StorageEvent) => {
		if (event.key !== SESSIONS_SEEN_KEY) return;
		current = undefined;
		for (const each of listeners) each();
	};
	window.addEventListener("storage", storage);
	return () => {
		listeners.delete(listener);
		window.removeEventListener("storage", storage);
	};
}

/** What this browser has seen; changes as sessions are seen. */
export function useSessionsSeen(): SessionsSeen {
	return useSyncExternalStore(subscribe, snapshot);
}

/** Marks sessions seen as they are now. */
export function markSessionsSeen(sessions: readonly { id: string; updatedAt: string }[]) {
	const was = snapshot();
	const changed = sessions.filter((session) => (was.seen[session.id] ?? "") < session.updatedAt);
	if (!changed.length) return;
	current = {
		since: was.since,
		seen: {
			...was.seen,
			...Object.fromEntries(changed.map((session) => [session.id, session.updatedAt])),
		},
	};
	rememberSessionsSeen(current);
	for (const listener of listeners) listener();
}

/** Whether a session changed since this browser last saw it (or began counting). */
export function seenBefore(
	session: { id: string; updatedAt: string },
	seen: SessionsSeen,
): boolean {
	return session.updatedAt <= (seen.seen[session.id] ?? seen.since);
}
