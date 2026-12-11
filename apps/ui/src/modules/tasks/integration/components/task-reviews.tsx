import { FolderGit2, GitCompareArrows, MessageSquare, Play, X } from "lucide-react";
import { useContext, useState } from "react";

import { type Comparison, useBranches, useProject, useRepositories } from "@/modules/projects";
import { ReviewPicker } from "@/modules/reviews";
import { useTaskBranches, useTaskReviews } from "@/modules/tasks/integration/api";
import { reviewTab } from "@/modules/tasks/integration/components/task-git-view";
import { TaskWorkContext } from "@/modules/tasks/session";
import { useTasks } from "@/modules/tasks/task";
import type { Task, TaskBranch, TaskReview } from "@/shared/api/generated/ahab.schemas";
import { formatNumber, useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/shared/ui/popover";
import { toastRefusal } from "@/shared/ui/toast";

const EMPTY_TASKS: Task[] = [];

function comparisonOf(review: TaskReview): Comparison {
	return {
		repository: review.repository ?? undefined,
		name: review.name,
		base: review.base,
		head: review.head ?? undefined,
		mode: review.mode === "direct" ? "direct" : "pullRequest",
	};
}

/**
 * A task's reviews: those linked to it and to the tasks under it, grouped by
 * task. A review is started here from one of the tree's branches (against
 * its checkout's default branch) or any others, and opens in a tab of the
 * task's panel; agents link theirs with `ahab tasks reviews link`.
 */
export function TaskReviews({
	task,
	readOnly = false,
}: {
	task: Task;
	/** They show, but none is started or unlinked. */
	readOnly?: boolean;
}) {
	const { t } = useTranslation("tasks");
	const work = useContext(TaskWorkContext);
	const onOpen = work ? (comparison: Comparison) => work.openGit(reviewTab(comparison)) : undefined;
	const { list, start, unlink } = useTaskReviews(task);
	const { branches } = useTaskBranches(task.id);
	const [pending, setPending] = useState(false);
	const all = useTasks(task.projectId).data?.items ?? EMPTY_TASKS;
	const linked = list.data?.items ?? [];
	const order: string[] = [];
	for (const item of linked) if (!order.includes(item.taskId)) order.push(item.taskId);
	const groups = [task.id, ...order.filter((id) => id !== task.id)]
		.map((id) => ({
			id,
			task: id === task.id ? task : all.find((item) => item.id === id),
			reviews: linked.filter((item) => item.taskId === id),
		}))
		.filter((group) => group.reviews.length);
	const startFrom = (branch: TaskBranch, base: string) =>
		startComparison({
			repository: branch.repository || undefined,
			name: branch.branch,
			base,
			head: branch.branch,
			mode: "pullRequest",
		});
	const startComparison = (comparison: Comparison) => {
		setPending(true);
		start({
			repository: comparison.repository ?? null,
			name: comparison.name,
			base: comparison.base,
			head: comparison.head ?? null,
			mode: comparison.mode,
		})
			.then(() => onOpen?.(comparison))
			.catch(toastRefusal)
			.finally(() => setPending(false));
	};
	const heading = `reviews-${task.id}`;
	return (
		<section aria-labelledby={heading} className="grid grid-cols-1 gap-1">
			<div className="flex min-h-7 items-center gap-2">
				<h3 id={heading} className="text-heading text-sm font-semibold">
					{t("reviews.heading")}
				</h3>
				{readOnly ? null : (
					<StartReview
						projectId={task.projectId}
						branches={branches.data?.items ?? []}
						pending={pending}
						onStart={startFrom}
						onCompare={startComparison}
					/>
				)}
			</div>
			{list.error ? (
				<p role="alert" className="text-destructive text-xs">
					{list.error.message}
				</p>
			) : null}
			{groups.length ? (
				<div
					role="group"
					aria-label={t("reviews.list", { number: task.number })}
					className="grid grid-cols-1 gap-1"
				>
					{groups.map((group) => {
						const under = group.id === task.id ? undefined : group.task;
						return (
							<div key={group.id} className="grid grid-cols-1">
								{under ? (
									<h4 className="text-muted-foreground flex min-h-7 min-w-0 items-center gap-1.5 text-xs">
										<span className="shrink-0 font-mono tabular-nums">#{under.number}</span>
										<span className="truncate">{under.title}</span>
									</h4>
								) : null}
								<ul
									aria-label={t("reviews.listOn", { number: under?.number ?? task.number })}
									className={under ? "-mx-1.5 grid grid-cols-1 pl-5" : "-mx-1.5 grid grid-cols-1"}
								>
									{group.reviews.map((review) => (
										<ReviewRow
											key={review.reviewId}
											review={review}
											onOpen={onOpen ? () => onOpen(comparisonOf(review)) : undefined}
											onRemove={
												readOnly
													? undefined
													: () => void unlink(review.taskId, review.reviewId).catch(toastRefusal)
											}
										/>
									))}
								</ul>
							</div>
						);
					})}
				</div>
			) : (
				<p className="text-muted-foreground text-xs">{t("reviews.empty")}</p>
			)}
		</section>
	);
}

const ROW =
	"group/link hover:bg-accent/50 focus-within:bg-accent/50 flex min-h-8 min-w-0 items-center gap-2 rounded-md px-1.5 text-sm transition-colors pointer-coarse:min-h-10";

/** A review: base ← head on its checkout, with its comments and those unsent. */
function ReviewRow({
	review,
	onOpen,
	onRemove,
}: {
	review: TaskReview;
	onOpen?: () => void;
	onRemove?: () => void;
}) {
	const { t } = useTranslation("tasks");
	const checkout = review.repository || t("integration.projectFolder");
	const head = review.head ?? t("reviews.files");
	const label = t("reviews.compare", { base: review.base, head });
	const body = (
		<>
			<GitCompareArrows aria-hidden className="text-muted-foreground size-4 shrink-0" />
			<span className="text-heading min-w-0 truncate font-mono text-xs">{label}</span>
			<span className="text-muted-foreground ml-auto flex min-w-0 shrink items-center gap-3 text-xs">
				{review.comments ? (
					<span
						className="flex shrink-0 items-center gap-1"
						title={t("reviews.comments", {
							count: review.comments,
							formatted: formatNumber(review.comments),
						})}
					>
						<MessageSquare aria-hidden className="size-3.5" />
						<span className="tabular-nums">{formatNumber(review.comments)}</span>
						{review.unsent ? (
							<span className="text-primary tabular-nums">
								{t("reviews.unsent", { formatted: formatNumber(review.unsent) })}
							</span>
						) : null}
					</span>
				) : null}
				<span className="flex min-w-0 items-center gap-1" title={checkout}>
					<FolderGit2 aria-hidden className="size-3.5 shrink-0" />
					<span className="truncate">{checkout}</span>
				</span>
			</span>
		</>
	);
	return (
		<li className={ROW}>
			{onOpen ? (
				// The whole row opens it.
				<button
					type="button"
					className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 self-stretch text-left outline-none pointer-coarse:min-h-10"
					title={t("reviews.open", { name: label })}
					onClick={onOpen}
				>
					{body}
				</button>
			) : (
				<span className="flex min-w-0 flex-1 items-center gap-2">{body}</span>
			)}
			{onRemove ? (
				<Button
					variant="ghost"
					size="icon-xs"
					type="button"
					aria-label={t("reviews.unlink", { name: label })}
					title={t("reviews.unlink", { name: label })}
					className="opacity-0 group-focus-within/link:opacity-100 group-hover/link:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
					onClick={onRemove}
				>
					<X />
				</Button>
			) : null}
		</li>
	);
}

/**
 * Starting a review: of one of the tree's branches (recommended, listed
 * first), or of any branches, chosen as from a chat. Without linked
 * branches, the choice opens straight away.
 */
function StartReview({
	projectId,
	branches,
	pending,
	onStart,
	onCompare,
}: {
	projectId: string;
	branches: TaskBranch[];
	pending: boolean;
	onStart: (branch: TaskBranch, base: string) => void;
	onCompare: (comparison: Comparison) => void;
}) {
	const { t } = useTranslation("tasks");
	const [choosing, setChoosing] = useState(false);
	// The same branch linked to a task and a sub-task is one review.
	const unique = branches.filter(
		(branch, index) =>
			branches.findIndex(
				(other) => other.branch === branch.branch && other.repository === branch.repository,
			) === index,
	);
	const button = (
		<Button
			type="button"
			size="sm"
			variant="ghost"
			className="ml-auto"
			disabled={pending}
			onClick={unique.length ? undefined : () => setChoosing(true)}
		>
			<Play aria-hidden />
			<span aria-hidden>{t("reviews.start")}</span>
			<span className="sr-only">{t("reviews.startLong")}</span>
		</Button>
	);
	return (
		<Popover open={choosing} onOpenChange={setChoosing}>
			<PopoverAnchor asChild>
				{unique.length ? (
					<DropdownMenu>
						<DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
						<DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
							<DropdownMenuLabel>{t("reviews.of")}</DropdownMenuLabel>
							{unique.map((branch) => (
								<StartItem
									key={branch.id}
									projectId={projectId}
									branch={branch}
									onStart={onStart}
								/>
							))}
							<DropdownMenuSeparator />
							<DropdownMenuItem onSelect={() => setChoosing(true)}>
								{t("reviews.choose")}
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				) : (
					button
				)}
			</PopoverAnchor>
			<PopoverContent align="end" aria-label={t("reviews.startLong")} className="w-80">
				{choosing ? (
					<ChooseReview
						projectId={projectId}
						onCompare={(comparison) => {
							setChoosing(false);
							onCompare(comparison);
						}}
					/>
				) : null}
			</PopoverContent>
		</Popover>
	);
}

/** Any comparison in the project: its repository, checkout and two sides. */
function ChooseReview({
	projectId,
	onCompare,
}: {
	projectId: string;
	onCompare: (comparison: Comparison) => void;
}) {
	const { t } = useTranslation("tasks");
	const project = useProject(projectId).data;
	const repositories = useRepositories(projectId);
	if (!project || !repositories.data)
		return <p className="text-muted-foreground text-xs">{t("reviews.loading")}</p>;
	return (
		<ReviewPicker
			project={project}
			repositories={repositories.data.repositories}
			inside={repositories.data.inside}
			onCompare={onCompare}
		/>
	);
}

/** A branch to review, against its checkout's default branch. */
function StartItem({
	projectId,
	branch,
	onStart,
}: {
	projectId: string;
	branch: TaskBranch;
	onStart: (branch: TaskBranch, base: string) => void;
}) {
	const { t } = useTranslation("tasks");
	const base = useBranches(projectId, branch.repository || undefined).data?.default;
	const checkout = branch.repository || t("integration.projectFolder");
	return (
		<DropdownMenuItem
			disabled={!base || base === branch.branch}
			onSelect={() => base && onStart(branch, base)}
		>
			<span className="flex min-w-0 flex-col">
				<span className="truncate font-mono text-xs">
					{base ? t("reviews.compare", { base, head: branch.branch }) : branch.branch}
				</span>
				<span className="text-muted-foreground truncate text-xs">{checkout}</span>
			</span>
		</DropdownMenuItem>
	);
}
