import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { onEvent } from "@/shared/api/events";
import type { ReviewCommentInput, ReviewInput } from "@/shared/api/generated/ahab.schemas";
import {
	addReviewComment,
	deleteReviewComment,
	getListReviewsQueryKey,
	getReviewCommentsQueryKey,
	patchReviewComment,
	startReview,
	useListReviews,
	useReviewComments,
} from "@/shared/api/generated/projects-review/projects-review";

/** Reviews and comments change from any browser or agent: read again as they do. */
function useReviewUpdates(projectId: string | undefined) {
	const client = useQueryClient();
	useEffect(() => {
		if (!projectId) return;
		const refresh = (review?: string) => {
			void client.invalidateQueries({ queryKey: getListReviewsQueryKey(projectId) });
			if (review) void client.invalidateQueries({ queryKey: getReviewCommentsQueryKey(review) });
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
export function useComparisonReview(projectId: string, key: string, input: ReviewInput) {
	useReviewUpdates(projectId);
	return useQuery({
		queryKey: ["review-of", key],
		queryFn: () => startReview(projectId, input),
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
			reviewId ? addReviewComment(reviewId, input).then(refresh) : Promise.resolve(),
		change: (id: string, patch: { body?: string; sentTo?: string }) =>
			patchReviewComment(id, patch).then(refresh),
		remove: (id: string) => deleteReviewComment(id).then(refresh),
	};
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
