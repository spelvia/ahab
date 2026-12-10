import { CompareView, type Comparison } from "@/modules/projects";
import type { TaskGitTab } from "@/shared/preferences/store";

/** A commit or a review, opened in a tab of the task's panel. */
export function TaskGitView({ projectId, tab }: { projectId: string; tab: TaskGitTab }) {
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<CompareView key={tab.id} projectId={projectId} comparison={tab.comparison} />
		</div>
	);
}

/** A commit's tab: its changes, as against its parent. */
export function commitTab(commit: {
	sha: string;
	summary: string;
	repository?: string | null;
}): TaskGitTab {
	return {
		id: `commit:${commit.repository ?? ""}:${commit.sha}`,
		kind: "commit",
		title: `${commit.sha.slice(0, 7)} ${commit.summary}`,
		comparison: {
			repository: commit.repository || undefined,
			name: commit.sha.slice(0, 7),
			base: `${commit.sha}^`,
			head: commit.sha,
			mode: "pullRequest",
		},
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
