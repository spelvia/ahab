import { useMemo, useState, useSyncExternalStore } from "react";

import { GLANCE, useGitStatus, useRepositories } from "@/modules/projects/git/api";
import type { Comparison } from "@/modules/projects/git/model";
import type { Project } from "@/shared/api/generated/ahab.schemas";
import {
	gitRepository,
	gitReviews,
	rememberGitRepository,
	rememberGitReviews,
} from "@/shared/preferences/store";

/**
 * Where a project's Git is: its folder's repository, or the one chosen
 * among those inside it (remembered per project); with its status at a
 * glance (the status bar's branch, the count on the Git view's icon).
 */
export function useProjectRepository(project: Project | undefined) {
	const reachable = project?.availability === "available";
	const repos = useRepositories(project?.id, reachable);
	const [chosen, setChosen] = useState<Record<string, string>>({});
	const repositories = repos.data?.repositories ?? [];
	const wanted = project ? (chosen[project.id] ?? gitRepository(project.id)) : undefined;
	// In a repository: its own unless one nested in it was chosen.
	const repository = repos.data?.inside
		? repositories.find((item) => item.path === wanted)?.path
		: (repositories.find((item) => item.path === wanted) ?? repositories[0])?.path;
	const inside = Boolean(repos.data?.inside);
	const ready = Boolean(repos.data);
	const choose = (path: string) => {
		if (!project) return;
		rememberGitRepository(project.id, path);
		setChosen((current) => ({ ...current, [project.id]: path }));
	};
	const status = useGitStatus(project?.id, repository, reachable && ready, GLANCE);
	return { repository, repositories, inside, ready, choose, status };
}

/** A comment on lines of a comparison's file. */
export interface ReviewNote {
	id: string;
	/** Relative to the repository. */
	path: string;
	/** Which side's lines: the new one, unless only removed lines were chosen. */
	side: "new" | "old";
	/** The lines chosen, on that side. */
	startLine: number;
	endLine: number;
	/** The lines chosen, as unified diff text. */
	diff: string;
	comment: string;
	/** The chat it was sent to, once it was. */
	sentTo?: string;
}

/** A comparison under review: what it compares and its comments, kept in this browser. */
export interface Review {
	key: string;
	projectId: string;
	comparison: Comparison;
	notes: ReviewNote[];
	/** Milliseconds since 1970, of the last change. */
	updatedAt: number;
}

/** At most this many reviews are kept; the least recently changed go first. */
const KEPT = 30;
const listeners = new Set<() => void>();
let reviews: Record<string, Review> | undefined;
const NONE: ReviewNote[] = [];

function all(): Record<string, Review> {
	reviews ??= gitReviews<Review>();
	return reviews;
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	// Another tab of this browser changed them.
	const storage = (event: StorageEvent) => {
		if (event.key === "ahab.reviews") {
			reviews = undefined;
			listener();
		}
	};
	window.addEventListener("storage", storage);
	return () => {
		listeners.delete(listener);
		window.removeEventListener("storage", storage);
	};
}

function save(next: Record<string, Review>) {
	const kept = Object.values(next)
		.filter((review) => review.notes.length)
		.toSorted((a, b) => b.updatedAt - a.updatedAt)
		.slice(0, KEPT);
	reviews = Object.fromEntries(kept.map((review) => [review.key, review]));
	rememberGitReviews(reviews);
	for (const listener of listeners) listener();
}

function changeNotes(
	key: string,
	projectId: string,
	comparison: Comparison,
	change: (notes: ReviewNote[]) => ReviewNote[],
) {
	const current = all()[key];
	save({
		...all(),
		[key]: {
			key,
			projectId,
			comparison: { ...comparison, ...current?.comparison, session: comparison.session },
			notes: change(current?.notes ?? []),
			updatedAt: Date.now(),
		},
	});
}

/**
 * A comparison's review comments, kept in this browser (also after its
 * window closes or the page reloads): adding, editing, removing them, and
 * marking those sent to a chat.
 */
export function useReviewNotes(key: string, projectId: string, comparison: Comparison) {
	const list = useSyncExternalStore(
		subscribe,
		() => all()[key]?.notes ?? NONE,
		() => NONE,
	);
	const edit = (change: (notes: ReviewNote[]) => ReviewNote[]) =>
		changeNotes(key, projectId, comparison, change);
	return {
		list,
		add: (note: Omit<ReviewNote, "id">) =>
			edit((notes) => [...notes, { ...note, id: `${Date.now().toString(36)}-${notes.length}` }]),
		update: (id: string, comment: string) =>
			edit((notes) => notes.map((note) => (note.id === id ? { ...note, comment } : note))),
		remove: (id: string) => edit((notes) => notes.filter((note) => note.id !== id)),
		markSent: (ids: readonly string[], chat: string) =>
			edit((notes) =>
				notes.map((note) => (ids.includes(note.id) ? { ...note, sentTo: chat } : note)),
			),
	};
}

/** The project's reviews with comments, the most recently changed first. */
export function useReviews(projectId: string): Review[] {
	const snapshot = useSyncExternalStore(subscribe, all, all);
	return useMemo(
		() =>
			Object.values(snapshot)
				.filter((review) => review.projectId === projectId && review.notes.length)
				.toSorted((a, b) => b.updatedAt - a.updatedAt),
		[snapshot, projectId],
	);
}

/** How many of a comparison's comments are not sent yet (its window's tab says). */
export function useUnsentCount(key: string): number {
	return useSyncExternalStore(
		subscribe,
		() => (all()[key]?.notes ?? NONE).filter((note) => !note.sentTo).length,
		() => 0,
	);
}
