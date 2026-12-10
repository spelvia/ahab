import { useEffect, useMemo, useState } from "react";

import { GLANCE, useGitStatus, useRepositories } from "@/modules/projects/git/api";
import { type Comparison, comparisonKey } from "@/modules/projects/git/model";
import {
	bringInReview,
	useComments,
	useComparisonReview,
	useProjectReviews,
} from "@/modules/projects/review";
import type { Project, ReviewDto } from "@/shared/api/generated/ahab.schemas";
import {
	gitRepository,
	gitReviews,
	rememberGitRepository,
	rememberGitReviews,
} from "@/shared/preferences/store";
import { toastRefusal } from "@/shared/ui/toast";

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

const NONE: ReviewNote[] = [];

/** A review kept on the server: what it compares, and how many comments it has. */
export interface Review {
	key: string;
	id: string;
	projectId: string;
	comparison: Comparison;
	comments: number;
	unsent: number;
	updatedAt: string;
}

function comparisonOf(review: ReviewDto): Comparison {
	return {
		repository: review.repository ?? undefined,
		name: review.name,
		base: review.base,
		head: review.head ?? undefined,
		mode: review.mode === "direct" ? "direct" : "pullRequest",
		session: review.session ?? undefined,
	};
}

/** What a comparison's review is started (or found) with. */
export function reviewInput(comparison: Comparison) {
	return {
		repository: comparison.repository ?? null,
		name: comparison.name,
		base: comparison.base,
		head: comparison.head ?? null,
		mode: comparison.mode,
		sessionId: comparison.session?.sessionId ?? null,
		sessionTitle: comparison.session?.title ?? null,
	};
}

/** Comments written before reviews were kept on the server: brought there once. */
const broughtIn = new Set<string>();
function useBringIn(projectId: string) {
	useEffect(() => {
		if (broughtIn.has(projectId)) return;
		broughtIn.add(projectId);
		const kept = gitReviews<{
			projectId: string;
			comparison: Comparison;
			notes: ReviewNote[];
		}>();
		const mine = Object.entries(kept).filter(([, review]) => review.projectId === projectId);
		if (!mine.length) return;
		void Promise.all(
			mine.map(([key, review]) =>
				bringInReview(
					projectId,
					reviewInput(review.comparison),
					review.notes.map((note) => ({
						path: note.path,
						side: note.side,
						startLine: note.startLine,
						endLine: note.endLine,
						diff: note.diff,
						body: note.comment,
						sentTo: note.sentTo ?? null,
					})),
				).then(() => key),
			),
		).then((done) => {
			const left = gitReviews<unknown>();
			for (const key of done) delete left[key];
			rememberGitReviews(left);
		});
	}, [projectId]);
}

/**
 * A comparison's review comments, kept on the server with its review
 * (started as the comparison opens): adding, editing, removing them, and
 * marking those sent to a chat. `headCommit`: the head's commit now, noted
 * on each comment written.
 */
export function useReviewNotes(
	key: string,
	projectId: string,
	comparison: Comparison,
	headCommit?: string | null,
) {
	useBringIn(projectId);
	const review = useComparisonReview(projectId, key, reviewInput(comparison));
	const comments = useComments(review.data?.id);
	const items = comments.list.data?.items;
	const list = useMemo<ReviewNote[]>(
		() =>
			(items ?? []).map((comment) => ({
				id: comment.id,
				path: comment.path,
				side: comment.side === "old" ? "old" : "new",
				startLine: comment.startLine,
				endLine: comment.endLine,
				diff: comment.diff,
				comment: comment.body,
				sentTo: comment.sentTo ?? undefined,
			})),
		[items],
	);
	return {
		list: items ? list : NONE,
		add: (note: Omit<ReviewNote, "id">) =>
			void comments
				.add({
					path: note.path,
					side: note.side,
					startLine: note.startLine,
					endLine: note.endLine,
					diff: note.diff,
					body: note.comment,
					headCommit: headCommit ?? null,
				})
				.catch(toastRefusal),
		update: (id: string, comment: string) =>
			void comments.change(id, { body: comment }).catch(toastRefusal),
		remove: (id: string) => void comments.remove(id).catch(toastRefusal),
		markSent: (ids: readonly string[], chat: string) =>
			void Promise.all(ids.map((id) => comments.change(id, { sentTo: chat }))).catch(toastRefusal),
	};
}

/** The project's reviews with comments, the most recently changed first. */
export function useReviews(projectId: string): Review[] {
	useBringIn(projectId);
	const items = useProjectReviews(projectId).data?.items;
	return useMemo(
		() =>
			(items ?? [])
				.filter((review) => review.comments > 0)
				.map((review) => {
					const comparison = comparisonOf(review);
					return {
						key: comparisonKey(projectId, comparison),
						id: review.id,
						projectId,
						comparison,
						comments: review.comments,
						unsent: review.unsent,
						updatedAt: review.updatedAt,
					};
				}),
		[items, projectId],
	);
}

/** How many of a comparison's comments are not sent yet (its window's tab says). */
export function useUnsentCount(key: string): number {
	// A comparison's key starts with its project: `compare:<project>:…`.
	const projectId = key.startsWith("compare:") ? key.split(":")[1] : undefined;
	const items = useProjectReviews(projectId).data?.items;
	if (!projectId || !items) return 0;
	return (
		items.find((review) => comparisonKey(projectId, comparisonOf(review)) === key)?.unsent ?? 0
	);
}
