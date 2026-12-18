import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { onEvent } from "@/shared/api/events";
import type {
	ReviewCommentDto,
	ReviewCommentInput,
	ReviewDto,
	ReviewInput,
	ReviewPatch,
} from "@/shared/api/generated/ahab.schemas";
import {
	addReviewComment,
	addReviewPart,
	addReviewReply,
	archiveReview,
	deleteReview,
	deleteReviewComment,
	deleteReviewReply,
	getGetReviewQueryKey,
	getListReviewsQueryKey,
	getReviewCommentsQueryKey,
	getReviewCommentsQueryOptions,
	patchReview,
	patchReviewComment,
	startReview,
	takeOutReviewRepository,
	unarchiveReview,
	useGetReview,
	useListReviews,
	useReviewComments,
	useReviewEvents,
} from "@/shared/api/generated/reviews-review/reviews-review";

/** Reviews and comments change from any browser or agent: read again as they do. */
function useReviewUpdates(projectId: string | undefined) {
	const client = useQueryClient();
	useEffect(() => {
		if (!projectId) return;
		const refresh = (review?: string) => {
			void client.invalidateQueries({ queryKey: getListReviewsQueryKey(projectId) });
			if (review) {
				void client.invalidateQueries({ queryKey: getReviewCommentsQueryKey(review) });
				void client.invalidateQueries({ queryKey: getGetReviewQueryKey(review) });
				// A part's events show in the review it is in: every review's are read again.
				void client.invalidateQueries({
					predicate: (query) =>
						typeof query.queryKey[0] === "string" && query.queryKey[0].endsWith("/events"),
				});
			}
		};
		const stop = onEvent("reviews.changed", (data) => {
			const event = data as { project?: string; review?: string } | null;
			if (event?.project === projectId) refresh(event.review);
		});
		const ready = onEvent("stream.ready", () => {
			void client.invalidateQueries({ queryKey: getListReviewsQueryKey(projectId) });
			void client.invalidateQueries({
				predicate: (query) =>
					typeof query.queryKey[0] === "string" && query.queryKey[0].startsWith("/api/v1/reviews/"),
			});
		});
		return () => {
			stop();
			ready();
		};
	}, [projectId, client]);
}

/** A project's reviews, the latest changed first. */
export function useProjectReviews(projectId: string | undefined) {
	useReviewUpdates(projectId);
	return useListReviews(projectId ?? "", { query: { enabled: Boolean(projectId) } });
}

/**
 * The review of a comparison: kept from before, or started as it opens.
 * `key` names the comparison (one review each).
 */
export function useComparisonReview(
	projectId: string,
	key: string,
	input: ReviewInput,
	/** Off while Reviews is: a comparison alone, no review started. */
	enabled = true,
) {
	useReviewUpdates(enabled ? projectId : undefined);
	return useQuery({
		queryKey: ["review-of", key],
		queryFn: () => startReview(projectId, input),
		enabled,
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
}

/**
 * Notes where a comparison's head left its base, as it shows now: the review
 * keeps it, to show the same changes once the head is merged into the base.
 */
export function useRecordFork(projectId: string, key: string, input: ReviewInput) {
	const client = useQueryClient();
	return (fork: string) =>
		startReview(projectId, { ...input, fork }).then(
			(review) => client.setQueryData(["review-of", key], review),
			() => {},
		);
}

/**
 * A review as it is now: its summary and chat change from any browser or
 * agent. `initial`, the review as started, shows until it is read.
 */
export function useReview(projectId: string, initial: ReviewDto | undefined) {
	useReviewUpdates(projectId);
	const id = initial?.id ?? "";
	return useGetReview(id, {
		query: { enabled: Boolean(id), initialData: initial, staleTime: 0 },
	});
}

/**
 * What happened to a review besides its comments (and to its parts): its
 * summary written, its base changed, comments sent. Read again as it changes.
 */
export function useActivityEvents(reviewId: string | undefined) {
	return useReviewEvents(reviewId ?? "", { query: { enabled: Boolean(reviewId) } });
}

/** Changes a review's name, summary or chat; it is read again. */
export function useChangeReview() {
	const client = useQueryClient();
	return (id: string, patch: ReviewPatch) =>
		patchReview(id, patch).then((review) => {
			client.setQueryData(getGetReviewQueryKey(id), review);
			return review;
		});
}

/**
 * Changes what a review (or a part of one) compares, its comments kept; the
 * review and the project's list are read again.
 */
export function useChangeSides(projectId: string) {
	const client = useQueryClient();
	return (id: string, sides: { base?: string; head?: string }) =>
		patchReview(id, sides).then((review) => {
			client.setQueryData(getGetReviewQueryKey(id), review);
			void client.invalidateQueries({ queryKey: getListReviewsQueryKey(projectId) });
			return review;
		});
}

/** Removes a review with its comments; the project's list is read again. */
export function useRemoveReview(projectId: string) {
	const client = useQueryClient();
	return (id: string) =>
		deleteReview(id).then(() =>
			client.invalidateQueries({ queryKey: getListReviewsQueryKey(projectId) }),
		);
}

/**
 * Takes a review's own repository out of it: its first other repository
 * (compared as `key`) takes its place, with that one's comments. The review,
 * its comments and the project's list are read again.
 */
export function useTakeOutOwn(projectId: string) {
	const client = useQueryClient();
	return (id: string, key: string) =>
		takeOutReviewRepository(id).then((review) => {
			client.setQueryData(getGetReviewQueryKey(id), review);
			// That comparison's review is this one now, not the part it was.
			client.setQueryData(["review-of", key], review);
			void client.invalidateQueries({ queryKey: getListReviewsQueryKey(projectId) });
			void client.invalidateQueries({
				predicate: (query) =>
					typeof query.queryKey[0] === "string" && query.queryKey[0].startsWith("/api/v1/reviews/"),
			});
			return review;
		});
}

/** Archives a review, or brings one back; the project's list is read again. */
export function useArchiveReview(projectId: string) {
	const client = useQueryClient();
	const refresh = () => client.invalidateQueries({ queryKey: getListReviewsQueryKey(projectId) });
	return {
		archive: (id: string) => archiveReview(id).then(refresh),
		unarchive: (id: string) => unarchiveReview(id).then(refresh),
	};
}

/**
 * Takes another repository's comparison into review `id` (a review across
 * several repositories); the review and the project's list are read again.
 */
export function useAddPart(projectId: string) {
	const client = useQueryClient();
	return (id: string, input: ReviewInput) =>
		addReviewPart(id, input).then((review) => {
			client.setQueryData(getGetReviewQueryKey(id), review);
			void client.invalidateQueries({ queryKey: getListReviewsQueryKey(projectId) });
			return review;
		});
}

/**
 * The comments of a review's parts, each read as its own review's: the
 * lists in order (one unread is empty), put together by `combine`.
 */
export function usePartComments<T>(
	ids: readonly string[],
	combine: (lists: ReviewCommentDto[][]) => T,
) {
	return useQueries({
		queries: ids.map((id) => getReviewCommentsQueryOptions(id)),
		combine: (results) => combine(results.map((result) => result.data?.items ?? [])),
	});
}

/** A review's comments, and writing them. */
export function useComments(reviewId: string | undefined) {
	const client = useQueryClient();
	const list = useReviewComments(reviewId ?? "", { query: { enabled: Boolean(reviewId) } });
	const refresh = () => {
		if (reviewId) void client.invalidateQueries({ queryKey: getReviewCommentsQueryKey(reviewId) });
	};
	return {
		list,
		add: (input: ReviewCommentInput) =>
			reviewId
				? addReviewComment(reviewId, input).then((comment) => {
						refresh();
						return comment;
					})
				: Promise.resolve(undefined),
		change: (id: string, patch: { body?: string; sentTo?: string }) =>
			patchReviewComment(id, patch).then(refresh),
		remove: (id: string) => deleteReviewComment(id).then(refresh),
		reply: (comment: string, body: string) => addReviewReply(comment, { body }).then(refresh),
		removeReply: (id: string) => deleteReviewReply(id).then(refresh),
	};
}

/** Writes a comment on review `reviewId` (a part's, say), outside its window; it is read again as it changes. */
export function writeComment(reviewId: string, input: ReviewCommentInput) {
	return addReviewComment(reviewId, input);
}

/** Starts (or finds) a comparison's review, outside any window. */
export function startProjectReview(projectId: string, input: ReviewInput) {
	return startReview(projectId, input);
}

/**
 * Brings a review kept in this browser (before reviews were kept on the
 * server) to the server: its comparison, then its comments in order.
 */
export async function bringInReview(
	projectId: string,
	input: ReviewInput,
	comments: readonly ReviewCommentInput[],
) {
	const review = await startReview(projectId, input);
	for (const comment of comments)
		// oxlint-disable-next-line no-await-in-loop -- in the order they were written
		await addReviewComment(review.id, comment);
}
