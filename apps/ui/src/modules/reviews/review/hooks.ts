import { useCallback, useEffect, useMemo, useState } from "react";

import { type Comparison, comparisonKey, type ReviewNote } from "@/modules/projects";
import {
	bringInReview,
	useChangeReview,
	useComments,
	useComparisonReview,
	usePartComments,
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
const NO_REVIEWS: Review[] = [];
const NO_PARTS: ReviewPart[] = [];

/** A review kept on the server: what it compares, and how many comments it has. */
export interface Review {
	key: string;
	id: string;
	projectId: string;
	comparison: Comparison;
	/** The checkouts of its parts, a review across several repositories. */
	repositories: string[];
	comments: number;
	unsent: number;
	/** Its questions the agent has not answered yet. */
	questions: number;
	/** Its summary's first line, as a title; absent until one is written. */
	title?: string;
	/** It has a chat with its own agent. */
	agent: boolean;
	/** Archived: listed apart until brought back. */
	archived: boolean;
	/** Archived by Ahab after a while without activity, not by hand. */
	autoArchived: boolean;
	createdAt: string;
	updatedAt: string;
}

/** A summary's first line, its Markdown marks taken off. */
function titleOf(summary: string | undefined): string | undefined {
	const line = summary
		?.split("\n")
		.map((text) => text.replace(/^#+\s*/, "").trim())
		.find(Boolean);
	return line || undefined;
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

/** A comment as a note on lines (or on the whole review). */
function noteOf(comment: ReviewCommentDto): ReviewNote {
	return {
		id: comment.id,
		path: comment.path,
		side: comment.side === "old" ? "old" : "new",
		startLine: comment.startLine,
		endLine: comment.endLine,
		diff: comment.diff,
		comment: comment.body,
		sentTo: comment.sentTo ?? undefined,
		kind: comment.kind === "question" ? "question" : "review",
		agent: comment.author === "agent",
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
function useBringIn(projectId: string | undefined) {
	useEffect(() => {
		if (!projectId || broughtIn.has(projectId)) return;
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
	const list = useMemo<ReviewNote[]>(() => (items ?? []).map(noteOf), [items]);
	return {
		list: items ? list : NONE,
		/** Adds a comment on lines; the comment written, if it was. */
		add: (note: Omit<ReviewNote, "id">) =>
			comments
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
				.catch((error: Error) => {
					toastRefusal(error);
					return undefined;
				}),
		update: (id: string, comment: string) =>
			void comments.change(id, { body: comment }).catch(toastRefusal),
		remove: (id: string) => void comments.remove(id).catch(toastRefusal),
		markSent: (ids: readonly string[], chat: string) =>
			void Promise.all(ids.map((id) => comments.change(id, { sentTo: chat }))).catch(toastRefusal),
		/** The comments as the server has them: kinds, replies, times. */
		items: items ?? NO_COMMENTS,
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

/** The project's reviews, the most recently changed first; a review's parts count in it. */
export function useReviews(projectId: string | undefined): Review[] {
	useBringIn(projectId);
	const items = useProjectReviews(projectId).data?.items;
	return useMemo(() => {
		if (!projectId || !items) return NO_REVIEWS;
		const byId = new Map(items.map((review) => [review.id, review]));
		return items
			.filter((review) => !review.partOf)
			.map((review) => {
				const all = [review, ...(review.parts ?? []).flatMap((id) => byId.get(id) ?? [])];
				const sum = (count: (item: ReviewDto) => number) =>
					all.reduce((total, item) => total + count(item), 0);
				const comparison = comparisonOf(review);
				return {
					key: comparisonKey(projectId, comparison),
					id: review.id,
					projectId,
					comparison,
					repositories: all.slice(1).map((item) => item.repository ?? ""),
					comments: sum((item) => item.comments),
					unsent: sum((item) => item.unsent),
					questions: sum((item) => item.questions ?? 0),
					title: titleOf(review.summary?.body),
					agent: Boolean(review.chat),
					archived: Boolean(review.archivedAt),
					autoArchived: Boolean(review.autoArchived),
					createdAt: review.createdAt,
					updatedAt: all.map((item) => item.updatedAt).reduce((a, b) => (a > b ? a : b)),
				};
			});
	}, [items, projectId]);
}

/** A part of a review across several repositories: its own review of its comparison. */
export interface ReviewPart {
	review: ReviewDto;
	comparison: Comparison;
	key: string;
}

/** The parts of `review`, in order, as the project's list has them. */
export function useReviewParts(projectId: string, review: ReviewDto | undefined): ReviewPart[] {
	const items = useProjectReviews(projectId).data?.items;
	const ids = (review?.parts ?? []).join(",");
	return useMemo(() => {
		if (!ids || !items) return NO_PARTS;
		return ids.split(",").flatMap((id) => {
			const part = items.find((item) => item.id === id);
			if (!part) return [];
			const comparison = comparisonOf(part);
			return [{ review: part, comparison, key: comparisonKey(projectId, comparison) }];
		});
	}, [ids, items, projectId]);
}

/**
 * The comments of a review's parts, as notes marked with their checkout,
 * and as the server has them (the Overview's).
 */
export function usePartNotes(parts: readonly ReviewPart[]) {
	const combine = useCallback(
		(lists: ReviewCommentDto[][]) => {
			const notes: ReviewNote[] = [];
			const items: ReviewCommentDto[] = [];
			lists.forEach((list, index) => {
				const repository = parts[index]?.comparison.repository ?? "";
				for (const comment of list) {
					items.push(comment);
					notes.push({ ...noteOf(comment), repository });
				}
			});
			return { notes, items };
		},
		[parts],
	);
	return usePartComments(
		parts.map((part) => part.review.id),
		combine,
	);
}

/** How many of a comparison's comments are not sent yet (its window's tab says). */
export function useUnsentCount(key: string): number {
	// A comparison's key starts with its project: `compare:<project>:…`.
	const projectId = key.startsWith("compare:") ? key.split(":")[1] : undefined;
	const reviews = useReviews(projectId);
	return reviews.find((review) => review.key === key)?.unsent ?? 0;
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
