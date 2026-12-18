import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { startProjectReview } from "@/modules/reviews";
import { onEvent } from "@/shared/api/events";
import type { ReviewInput } from "@/shared/api/generated/ahab.schemas";
import {
	getReviewContributorsQueryKey,
	getTaskBranchesQueryKey,
	getTaskCommitsQueryKey,
	getTaskReviewsQueryKey,
	linkTaskReview,
	unlinkTaskReview,
	useTaskReviews as useReviewList,
	useTaskBranches as useBranchList,
	useTaskCommits,
	useTaskReferences,
	useAddTaskReference,
	useRemoveTaskReference,
	getTaskReferencesQueryKey,
	useImportTaskIssues,
	useReviewContributors as useContributorList,
} from "@/shared/api/generated/tasks-integration/tasks-integration";
import { useInvalidate } from "@/shared/api/invalidate";

export function useReferences(id: string) {
	const client = useQueryClient();
	useEffect(() => {
		const refresh = () =>
			void client.invalidateQueries({ queryKey: getTaskReferencesQueryKey(id) });
		const stop = onEvent("tasks.references", (data) => {
			if ((data as { task?: string } | null)?.task === id) refresh();
		});
		const ready = onEvent("stream.ready", refresh);
		return () => {
			stop();
			ready();
		};
	}, [id, client]);
	const refresh = () => client.invalidateQueries({ queryKey: getTaskReferencesQueryKey(id) });
	return {
		list: useTaskReferences(id),
		add: useAddTaskReference({ mutation: { onSuccess: refresh } }),
		remove: useRemoveTaskReference({ mutation: { onSuccess: refresh } }),
	};
}
/**
 * A task's branches and commits, with those of the tasks under it: they
 * change when any task's references do (one under it, too).
 */
export function useTaskBranches(id: string) {
	const client = useQueryClient();
	useEffect(() => {
		const refresh = () => {
			void client.invalidateQueries({ queryKey: getTaskBranchesQueryKey(id) });
			void client.invalidateQueries({ queryKey: getTaskCommitsQueryKey(id) });
		};
		const stop = onEvent("tasks.references", refresh);
		const ready = onEvent("stream.ready", refresh);
		return () => {
			stop();
			ready();
		};
	}, [id, client]);
	const refresh = () => {
		void client.invalidateQueries({ queryKey: getTaskBranchesQueryKey(id) });
		void client.invalidateQueries({ queryKey: getTaskReferencesQueryKey(id) });
	};
	return {
		branches: useBranchList(id),
		commits: useTaskCommits(id),
		add: useAddTaskReference({ mutation: { onSuccess: refresh } }),
		remove: useRemoveTaskReference({ mutation: { onSuccess: refresh } }),
	};
}
/**
 * A task's reviews, with those of the tasks under it, and starting one:
 * the comparison kept (or found), then linked to the task.
 */
export function useTaskReviews(task: { id: string; projectId: string; title: string }) {
	const client = useQueryClient();
	const { id } = task;
	useEffect(() => {
		const refresh = () => void client.invalidateQueries({ queryKey: getTaskReviewsQueryKey(id) });
		const stops = [
			onEvent("tasks.references", refresh),
			// A comment written counts on the review.
			onEvent("reviews.changed", refresh),
			onEvent("stream.ready", refresh),
		];
		return () => {
			for (const stop of stops) stop();
		};
	}, [id, client]);
	const refresh = () => void client.invalidateQueries({ queryKey: getTaskReviewsQueryKey(id) });
	return {
		list: useReviewList(id),
		/**
		 * Starts (or finds) the comparison's review and links it; answers it.
		 * It takes the task's title as its name (one still named after its
		 * branch is renamed; a name someone chose stays).
		 */
		start: async (input: ReviewInput) => {
			const name = task.title.trim().slice(0, 200) || input.name;
			const review = await startProjectReview(task.projectId, { ...input, name });
			await linkTaskReview(id, review.id);
			refresh();
			return review;
		},
		unlink: (taskId: string, review: string) => unlinkTaskReview(taskId, review).then(refresh),
	};
}
export function useImportIssues(project: string) {
	const refresh = useInvalidate(`/projects/${project}/tasks`);
	return useImportTaskIssues({ mutation: { onSuccess: refresh } });
}

/**
 * The agent sessions behind a review's changes: those that worked on the
 * tasks it is linked to, with the branches and commits they linked. They
 * change as any task's references do.
 */
export function useReviewContributors(reviewId: string | undefined) {
	const client = useQueryClient();
	useEffect(() => {
		if (!reviewId) return;
		const refresh = () =>
			void client.invalidateQueries({ queryKey: getReviewContributorsQueryKey(reviewId) });
		const stop = onEvent("tasks.references", refresh);
		const ready = onEvent("stream.ready", refresh);
		return () => {
			stop();
			ready();
		};
	}, [reviewId, client]);
	return useContributorList(reviewId ?? "", { query: { enabled: Boolean(reviewId) } });
}
