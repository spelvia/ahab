import { GitBranch, GitCommitHorizontal } from "lucide-react";
import { useMemo } from "react";

import { AgentIcon } from "@/modules/machines";
import { useSessions } from "@/modules/sessions";
import { useReviewContributors } from "@/modules/tasks/integration/api";
import type { ReviewContributorTask } from "@/shared/api/generated/ahab.schemas";
import { formatList, useTranslation } from "@/shared/i18n";

/**
 * The agent sessions behind a review's changes, in its Overview: each one
 * that worked on a task the review is linked to (or a task under it), with
 * those tasks and the branches and commits it linked. Nothing while none did.
 */
export function ReviewContributors({
	projectId,
	reviewId,
	onOpenSession,
	onOpenTask,
}: {
	projectId: string;
	reviewId: string;
	onOpenSession?: (session: { id: string; title: string }) => void;
	onOpenTask?: (task: ReviewContributorTask) => void;
}) {
	const { t } = useTranslation("tasks");
	const contributors = useReviewContributors(reviewId).data?.items;
	const sessions = useSessions(projectId).data?.items;
	const byId = useMemo(
		() => new Map((sessions ?? []).map((session) => [session.id, session])),
		[sessions],
	);
	// Only the sessions still kept: a deleted one shows nothing.
	const shown = (contributors ?? []).flatMap((item) => {
		const session = byId.get(item.sessionId);
		return session ? [{ item, session }] : [];
	});
	if (!shown.length) return null;
	return (
		<section
			aria-labelledby="review-contributors"
			className="border-border bg-card flex flex-col rounded-lg border"
		>
			<header className="border-border flex min-h-10 items-center gap-2 border-b px-3 py-1.5">
				<h3 id="review-contributors" className="text-heading mr-auto text-sm font-semibold">
					{t("reviewContributors.title")}
				</h3>
				<span className="text-muted-foreground text-xs">{t("reviewContributors.hint")}</span>
			</header>
			<ul className="divide-border flex flex-col divide-y">
				{shown.map(({ item, session }) => (
					<li
						key={item.sessionId}
						className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
					>
						<AgentIcon agent={session.chats[0]?.agent ?? ""} className="size-4" />
						{onOpenSession ? (
							<button
								type="button"
								onClick={() => onOpenSession({ id: session.id, title: session.title })}
								title={t("reviewContributors.open")}
								className="min-w-0 truncate text-sm font-medium hover:underline"
							>
								{session.title}
							</button>
						) : (
							<span className="min-w-0 truncate text-sm font-medium">{session.title}</span>
						)}
						<span className="flex flex-wrap items-center gap-1">
							{item.tasks.map((task) =>
								onOpenTask ? (
									<button
										key={task.id}
										type="button"
										onClick={() => onOpenTask(task)}
										title={task.title}
										className="bg-muted text-muted-foreground hover:text-foreground rounded px-1.5 py-0.5 font-mono text-xs tabular-nums"
									>
										#{task.number}
									</button>
								) : (
									<span
										key={task.id}
										title={task.title}
										className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 font-mono text-xs tabular-nums"
									>
										#{task.number}
									</span>
								),
							)}
						</span>
						<span className="text-muted-foreground ml-auto flex items-center gap-3 text-xs">
							{item.branches.length ? (
								<span
									className="flex items-center gap-1"
									title={formatList(
										item.branches.map((branch) => branch.branch),
										"unit",
									)}
								>
									<GitBranch aria-hidden className="size-3.5" />
									{t("reviewContributors.branches", { count: item.branches.length })}
								</span>
							) : null}
							{item.commits.length ? (
								<span
									className="flex items-center gap-1"
									title={item.commits.map((commit) => commit.summary).join("\n")}
								>
									<GitCommitHorizontal aria-hidden className="size-3.5" />
									{t("reviewContributors.commits", { count: item.commits.length })}
								</span>
							) : null}
						</span>
					</li>
				))}
			</ul>
		</section>
	);
}
