import { useFeatureFlags } from "@/modules/platform";
import { type Comparison, DiffView } from "@/modules/projects";
import { CompareView } from "@/modules/reviews";
import { ReviewContributors } from "@/modules/tasks/integration/components/review-contributors";
import type { GitChange } from "@/shared/api/generated/ahab.schemas";
import type { TaskGitTab } from "@/shared/preferences/store";

/**
 * A commit or a review, opened in a tab of the task's panel; a review's
 * Overview lists the sessions behind it, which open beside it.
 */
export function TaskGitView({
	projectId,
	tab,
	onOpenSession,
}: {
	projectId: string;
	tab: TaskGitTab;
	onOpenSession?: (sessionId: string) => void;
}) {
	const flag = useFeatureFlags();
	// Off, Reviews' requests are refused: the comparison alone.
	const reviewing = flag("git") && flag("reviews", false);
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			{tab.kind === "commit" ? (
				<DiffView
					key={tab.id}
					projectId={projectId}
					repository={tab.repository}
					path={tab.path}
					oldPath={tab.oldPath}
					group="commit"
					commit={tab.sha}
				/>
			) : (
				<CompareView
					key={tab.id}
					projectId={projectId}
					comparison={tab.comparison}
					reviewing={reviewing}
					renderContributors={
						reviewing
							? (reviewId) => (
									<ReviewContributors
										projectId={projectId}
										reviewId={reviewId}
										onOpenSession={
											onOpenSession ? (session) => onOpenSession(session.id) : undefined
										}
									/>
								)
							: undefined
					}
				/>
			)}
		</div>
	);
}

/** A tab of one file's changes in a commit. */
export function commitTab(
	commit: { sha: string; repository?: string | null },
	file: Pick<GitChange, "path" | "oldPath">,
): TaskGitTab {
	return {
		id: `commit:${commit.repository ?? ""}:${commit.sha}:${file.path}`,
		kind: "commit",
		title: `${file.path.split("/").at(-1) ?? file.path} @ ${commit.sha.slice(0, 7)}`,
		sha: commit.sha,
		repository: commit.repository || undefined,
		path: file.path,
		oldPath: file.oldPath ?? undefined,
	};
}

/** A review's tab. */
export function reviewTab(comparison: Comparison): TaskGitTab {
	return {
		id: `review:${comparison.repository ?? ""}:${comparison.base}:${comparison.head ?? ""}`,
		kind: "review",
		title: comparison.head
			? `${comparison.base} ← ${comparison.head}`
			: `${comparison.base} ← ${comparison.name}`,
		comparison: {
			repository: comparison.repository,
			name: comparison.name,
			base: comparison.base,
			head: comparison.head,
			mode: comparison.mode,
		},
	};
}
