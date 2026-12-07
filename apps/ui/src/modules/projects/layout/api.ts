import { useState } from "react";

import { problemCode } from "@/shared/api/fetch";
import { useGetLayout } from "@/shared/api/generated/projects-layout/projects-layout";
import {
	clientProjectLayout,
	type PendingLayout,
	pendingProjectLayout,
	rememberClientLayout,
	rememberPendingLayout,
} from "@/shared/preferences/store";

/** Phones keep a layout of their own. */
export type ClientClass = "desktop" | "mobile";

/**
 * Where tiles load and save their layout: a project's windows.
 * `layout` is undefined until loaded, null when none is saved yet.
 */
export interface LayoutStore {
	/** Changes with what the store is for, so the tiles start over. */
	key: string;
	layout: { layout: unknown; revision: number } | null | undefined;
	failed: boolean;
	pending?: boolean;
	/** Keep an unsent snapshot before the debounced write or page reload. */
	stage?: (layout: Record<string, unknown>, revision: number) => void;
	/** Saves over `revision` and returns the confirmed revision. */
	save: (layout: Record<string, unknown>, revision: number) => Promise<number>;
}

const kept = new Map<string, PendingLayout>();

function localLayout(key: string): PendingLayout | undefined {
	const known = kept.get(key) ?? clientProjectLayout(key) ?? pendingProjectLayout(key);
	if (known) kept.set(key, known);
	return known;
}

function keep(key: string, layout: PendingLayout) {
	kept.set(key, layout);
	rememberClientLayout(key, layout);
	// The snapshot of the layout shared before is now this client's own.
	rememberPendingLayout(key, undefined);
}

/** Which layout a window keeps: decided once, so a resized window keeps it. */
export function clientClass(): ClientClass {
	return typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)").matches
		? "mobile"
		: "desktop";
}

/**
 * A project's windows: its chats, files and new sessions, as this client
 * last arranged them. Each client keeps its own layout; the one the server
 * kept (from before) only starts a client that has none yet.
 */
export function useProjectLayout(projectId: string, kind: ClientClass): LayoutStore {
	const key = `project:${projectId}:${kind}`;
	const [local] = useState(() => localLayout(key));
	const own = kept.get(key) ?? local;
	const seed = useGetLayout(projectId, kind, {
		query: {
			enabled: !own,
			retry: false,
			staleTime: Number.POSITIVE_INFINITY,
			refetchOnWindowFocus: false,
		},
	});
	const missing = seed.isError && problemCode(seed.error) === "layout_not_found";
	const save: LayoutStore["save"] = (layout, revision) => {
		const next = revision + 1;
		keep(key, { layout, revision: next });
		return Promise.resolve(next);
	};
	return {
		key,
		layout: own ?? seed.data ?? (missing ? null : undefined),
		failed: !own && seed.isError && !missing,
		stage: (layout, revision) => keep(key, { layout, revision }),
		save,
	};
}
