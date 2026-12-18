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
import { postChatMessage, useCreateSession, useSessions } from "@/modules/sessions";
import type {
	CreateSession,
	ReviewCommentDto,
	ReviewDto,
	Session,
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
		// A question of before (one kind of comment now) was asked of the agent as it was written.
		sentTo: comment.sentTo ?? (comment.kind === "question" ? "agent" : undefined),
		agent: comment.author === "agent",
		headCommit: comment.headCommit ?? undefined,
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
	/** Off while Reviews is: no comments. */
	enabled = true,
) {
	useBringIn(projectId);
	const review = useComparisonReview(projectId, key, reviewInput(comparison), enabled);
	const comments = useComments(review.data?.id);
	const items = comments.list.data?.items;
	const list = useMemo<ReviewNote[]>(() => (items ?? []).map(noteOf), [items]);
	return {
		list: items ? list : NONE,
		/** Adds a comment, pending until sent; the comment written, if it was. */
		add: (note: Omit<ReviewNote, "id">) =>
			comments
				.add({
					path: note.path,
					side: note.side,
					startLine: note.startLine,
					endLine: note.endLine,
					diff: note.diff,
					body: note.comment,
					kind: "review",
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

/** The session something was sent to. */
export interface SentTo {
	sessionId: string;
	title: string;
}

/** A session comments can go to: its chat, by title. */
export interface ReviewTarget {
	sessionId: string;
	chatId: string;
	title: string;
}

/** The chat of a session that takes messages: its open one, else its latest. */
function chatOf(session: Session | undefined): string | undefined {
	const chats = session?.chats ?? [];
	return (chats.find((chat) => !chat.closedAt) ?? chats.at(-1))?.id;
}

/**
 * The session a review talks with: where its comments go, the summary is
 * asked for and the agent is asked to review. The one chosen for it (its
 * `chat`), else the session it was started from, else none until one starts
 * (a session of its own, titled after the review). What is asked before
 * one exists waits in `draft`, for its start form.
 */
export function useReviewAgent(
	projectId: string,
	review: ReviewDto | undefined,
	/** The session the comparison was started from, if any. */
	from?: { sessionId: string; title: string },
) {
	const { t } = useTranslation("reviews");
	const create = useCreateSession();
	const change = useChangeReview();
	const [draft, setDraft] = useState<{
		text: string;
		at: number;
		/** Once it starts, with the session. */
		sent?: (session: SentTo) => void;
	}>();
	const sessions = useSessions(projectId).data?.items;
	// Sessions with a chat to write to, the most recently active first.
	const options = useMemo<ReviewTarget[]>(
		() =>
			(sessions ?? [])
				.filter((session) => !session.archivedAt && session.chats.length)
				.toSorted((a, b) => (b.activeAt ?? b.updatedAt).localeCompare(a.activeAt ?? a.updatedAt))
				.flatMap((session) => {
					const chatId = chatOf(session);
					return chatId ? [{ sessionId: session.id, chatId, title: session.title }] : [];
				}),
		[sessions],
	);
	const sessionTitle = (sessionId: string) =>
		sessions?.find((session) => session.id === sessionId)?.title;
	const chosen = review?.chat ?? undefined;
	const startedFrom = review?.session ?? from;
	const fromChat = startedFrom
		? chatOf(sessions?.find((session) => session.id === startedFrom.sessionId))
		: undefined;
	const target: ReviewTarget | undefined = chosen
		? {
				sessionId: chosen.sessionId,
				chatId: chosen.chatId,
				title:
					sessionTitle(chosen.sessionId) ?? t("agent.sessionTitle", { name: review?.name ?? "" }),
			}
		: startedFrom && fromChat
			? { sessionId: startedFrom.sessionId, chatId: fromChat, title: startedFrom.title }
			: undefined;
	/** Makes `next` the review's session from now on. */
	const choose = (next: ReviewTarget) =>
		review
			? change(review.id, { chat: { sessionId: next.sessionId, chatId: next.chatId } }).then(
					() => true,
					(error: Error) => {
						toastRefusal(error);
						return false;
					},
				)
			: Promise.resolve(false);
	const start = async (first: CreateSession["chat"]) => {
		if (!review) return;
		const title = t("agent.sessionTitle", { name: review.name });
		const session = await create.mutateAsync({ project: projectId, data: { chat: first, title } });
		const started = session.chats[0];
		if (started)
			await change(review.id, { chat: { sessionId: session.id, chatId: started.id } }).catch(
				toastRefusal,
			);
		draft?.sent?.({ sessionId: session.id, title: session.title || title });
		setDraft(undefined);
	};
	/**
	 * Sends `text` to the review's session (`to`: another one, chosen for it
	 * from now on; `"new"`: a new one, started for it); `then`, with the
	 * session, once it went. Without a session yet the text waits in
	 * its start form (`then` once it starts); false then.
	 */
	const ask = async (text: string, then?: (session: SentTo) => void, to?: ReviewTarget | "new") => {
		const into = to === "new" ? undefined : (to ?? target);
		if (!into || to === "new") {
			setDraft({ text, at: Date.now(), sent: then });
			return false;
		}
		if (to && into.chatId !== chosen?.chatId && !(await choose(into))) return false;
		return postChatMessage(into.chatId, text).then(
			() => {
				then?.({ sessionId: into.sessionId, title: into.title });
				return true;
			},
			(error: Error) => {
				toastRefusal(error);
				return false;
			},
		);
	};
	return {
		target,
		options,
		choose,
		draft,
		/** Gives up the start form's text. */
		dismiss: () => setDraft(undefined),
		start,
		ask,
		pending: create.isPending,
		error: create.error?.message,
	};
}
