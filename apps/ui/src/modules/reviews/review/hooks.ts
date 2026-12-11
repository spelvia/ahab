import { useEffect, useMemo, useState } from "react";

import { type Comparison, comparisonKey, type ReviewNote } from "@/modules/projects";
import {
	bringInReview,
	useChangeReview,
	useComments,
	useComparisonReview,
	useProjectReviews,
} from "@/modules/reviews/review/api";
import { postChatMessage, useCreateSession } from "@/modules/sessions";
import type {
	CreateSession,
	ReviewCommentDto,
	ReviewDto,
} from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { gitReviews, rememberGitReviews } from "@/shared/preferences/store";
import { toastRefusal } from "@/shared/ui/toast";

const NONE: ReviewNote[] = [];
const NO_COMMENTS: ReviewCommentDto[] = [];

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
				kind: comment.kind === "question" ? "question" : "review",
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
					kind: note.kind ?? "review",
					headCommit: headCommit ?? null,
				})
				.catch(toastRefusal),
		update: (id: string, comment: string) =>
			void comments.change(id, { body: comment }).catch(toastRefusal),
		remove: (id: string) => void comments.remove(id).catch(toastRefusal),
		markSent: (ids: readonly string[], chat: string) =>
			void Promise.all(ids.map((id) => comments.change(id, { sentTo: chat }))).catch(toastRefusal),
		/** The comments as the server has them: kinds, replies, times. */
		items: items ?? NO_COMMENTS,
		/** A comment on the review as a whole; the comment written, if it was. */
		write: (body: string, kind: "review" | "question") =>
			comments
				.add({
					path: "",
					side: "new",
					startLine: 0,
					endLine: 0,
					diff: "",
					body,
					kind,
					headCommit: headCommit ?? null,
				})
				.catch((error: Error) => {
					toastRefusal(error);
					return undefined;
				}),
		reply: (comment: string, body: string) =>
			comments.reply(comment, body).then(
				() => true,
				(error: Error) => {
					toastRefusal(error);
					return false;
				},
			),
		removeReply: (id: string) => void comments.removeReply(id).catch(toastRefusal),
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

/**
 * The chat about a review: started as a session of its own (titled after
 * the review) and noted on it, then asked to summarise or to answer. What
 * is asked before it exists waits in `draft`, for its start form.
 */
export function useReviewAgent(projectId: string, review: ReviewDto | undefined) {
	const { t } = useTranslation("reviews");
	const create = useCreateSession();
	const change = useChangeReview();
	const [draft, setDraft] = useState<{ text: string; at: number }>();
	const chat = review?.chat ?? undefined;
	const start = async (first: CreateSession["chat"]) => {
		if (!review) return;
		const session = await create.mutateAsync({
			project: projectId,
			data: { chat: first, title: t("agent.sessionTitle", { name: review.name }) },
		});
		const started = session.chats[0];
		if (started)
			await change(review.id, { chat: { sessionId: session.id, chatId: started.id } }).catch(
				toastRefusal,
			);
		setDraft(undefined);
	};
	/** Asks the agent; without a chat yet, the text waits in its start form. */
	const ask = (text: string) => {
		if (chat)
			return postChatMessage(chat.chatId, text).then(
				() => true,
				(error: Error) => {
					toastRefusal(error);
					return false;
				},
			);
		setDraft({ text, at: Date.now() });
		return Promise.resolve(false);
	};
	return {
		chat,
		draft,
		start,
		ask,
		pending: create.isPending,
		error: create.error?.message,
	};
}
