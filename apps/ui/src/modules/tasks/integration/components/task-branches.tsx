import { cn } from "cn";
import { ChevronRight, FolderGit2, GitBranch, Layers, Link2, X } from "lucide-react";
import { useContext, useState } from "react";

import {
	CommitFiles,
	repositoryCards,
	useBranches,
	useCommitDetail,
	useRepositories,
	withOwn,
} from "@/modules/projects";
import { useTaskBranches } from "@/modules/tasks/integration/api";
import { commitTab } from "@/modules/tasks/integration/components/task-git-view";
import { TaskWorkContext } from "@/modules/tasks/session";
import { useTasks } from "@/modules/tasks/task";
import type { GitChange, Task, TaskBranch, TaskCommit } from "@/shared/api/generated/ahab.schemas";
import { formatNumber, useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { Picker, type PickerOption } from "@/shared/ui/picker";
import { toastRefusal } from "@/shared/ui/toast";

const EMPTY_TASKS: Task[] = [];

/**
 * A task's branches and worktrees: the branches linked to it and to the tasks
 * under it, each on its checkout (the project's folder, or a worktree or
 * repository inside it), grouped by task; then the commits linked to the
 * task itself, folded (a sub-task's show in that sub-task). A branch opens
 * its page in the Git panel, a commit its changes in a tab of the panel.
 * People link them here, agents with `ahab tasks branches link`.
 */
export function TaskBranches({
	task,
	readOnly = false,
	headingId,
	onOpenBranch,
}: {
	task: Task;
	/** They show, but none is linked or unlinked. */
	readOnly?: boolean;
	headingId?: string;
	/** Opens a branch's page in the Git panel; absent where there is none. */
	onOpenBranch?: (repository: string, branch: string) => void;
}) {
	const { t } = useTranslation("tasks");
	const work = useContext(TaskWorkContext);
	const { branches, commits, add, remove } = useTaskBranches(task.id);
	const [adding, setAdding] = useState(false);
	const all = useTasks(task.projectId).data?.items ?? EMPTY_TASKS;
	const linked = branches.data?.items ?? [];
	// Only the task's own: a sub-task's commits are that sub-task's.
	const committed = (commits.data?.items ?? []).filter((item) => item.taskId === task.id);
	// The task's own first, then each task under it with something linked.
	const order: string[] = [];
	for (const item of [...linked, ...committed])
		if (!order.includes(item.taskId)) order.push(item.taskId);
	const groups = [task.id, ...order.filter((id) => id !== task.id)]
		.map((id) => ({
			id,
			task: id === task.id ? task : all.find((item) => item.id === id),
			branches: linked.filter((item) => item.taskId === id),
			commits: committed.filter((item) => item.taskId === id),
		}))
		.filter((group) => group.branches.length || group.commits.length);
	const error = branches.error ?? commits.error;
	return (
		<section aria-labelledby={headingId} className="grid grid-cols-1 gap-1">
			<div className="flex min-h-7 items-center gap-2">
				<h3
					id={headingId}
					tabIndex={-1}
					className="text-heading text-sm font-semibold outline-none"
				>
					{t("branches.heading")}
				</h3>
				{readOnly || adding ? null : (
					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="ml-auto"
						data-field-focus="branches"
						onClick={() => setAdding(true)}
					>
						<Link2 aria-hidden />
						<span aria-hidden>{t("branches.link")}</span>
						<span className="sr-only">{t("branches.linkLong")}</span>
					</Button>
				)}
			</div>
			{error ? (
				<p role="alert" className="text-destructive text-xs">
					{error.message}
				</p>
			) : null}
			{groups.length ? (
				<div
					role="group"
					aria-label={t("branches.list", { number: task.number })}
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
									aria-label={t("branches.listOn", {
										number: under?.number ?? task.number,
									})}
									className={under ? "-mx-1.5 grid grid-cols-1 pl-5" : "-mx-1.5 grid grid-cols-1"}
								>
									{group.branches.map((branch) => (
										<BranchRow
											key={branch.id}
											branch={branch}
											onOpen={
												onOpenBranch
													? () => onOpenBranch(branch.repository ?? "", branch.branch)
													: undefined
											}
											onRemove={
												readOnly
													? undefined
													: () =>
															remove.mutate(
																{ id: branch.taskId, link: branch.id },
																{ onError: toastRefusal },
															)
											}
											pending={remove.isPending}
										/>
									))}
								</ul>
								{group.commits.length ? (
									<Commits
										projectId={task.projectId}
										commits={group.commits}
										indent={Boolean(under)}
										onOpen={
											work ? (commit, file) => work.openGit(commitTab(commit, file)) : undefined
										}
									/>
								) : null}
							</div>
						);
					})}
				</div>
			) : adding ? null : (
				<p className="text-muted-foreground text-xs">{t("branches.empty")}</p>
			)}
			{adding ? (
				<BranchForm
					projectId={task.projectId}
					add={(branch, repository) =>
						add.mutate(
							{ id: task.id, data: { kind: "branch", target: branch, repository } },
							{ onSuccess: () => setAdding(false) },
						)
					}
					pending={add.isPending}
					error={add.error?.body?.errors?.[0]?.message ?? add.error?.message}
					close={() => {
						add.reset();
						setAdding(false);
					}}
				/>
			) : null}
		</section>
	);
}

const ROW =
	"group/link hover:bg-accent/50 focus-within:bg-accent/50 flex min-h-8 min-w-0 items-center gap-2 rounded-md px-1.5 text-sm transition-colors pointer-coarse:min-h-10";

/** A branch on its checkout: the project's folder, or a worktree's path. */
function BranchRow({
	branch,
	onOpen,
	onRemove,
	pending,
}: {
	branch: TaskBranch;
	onOpen?: () => void;
	onRemove?: () => void;
	pending: boolean;
}) {
	const { t } = useTranslation("tasks");
	const checkout = branch.repository || t("integration.projectFolder");
	const body = (
		<>
			<GitBranch aria-hidden className="text-muted-foreground size-4 shrink-0" />
			<span className="text-heading min-w-0 truncate font-mono text-xs">{branch.branch}</span>
			<span
				className="text-muted-foreground ml-auto flex min-w-0 shrink items-center gap-1 text-xs"
				title={checkout}
			>
				<FolderGit2 aria-hidden className="size-3.5 shrink-0" />
				<span className="truncate">{checkout}</span>
			</span>
		</>
	);
	return (
		<li className={ROW}>
			{onOpen ? (
				// The whole row opens the branch's page.
				<button
					type="button"
					title={t("branches.open", { branch: branch.branch })}
					onClick={onOpen}
					className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 self-stretch text-left outline-none pointer-coarse:min-h-10"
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
					aria-label={t("branches.unlink", { branch: branch.branch })}
					title={t("branches.unlink", { branch: branch.branch })}
					disabled={pending}
					className="opacity-0 group-focus-within/link:opacity-100 group-hover/link:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
					onClick={onRemove}
				>
					<X />
				</Button>
			) : null}
		</li>
	);
}

/** A task's linked commits, oldest first, each with what it changed. */
function Commits({
	projectId,
	commits,
	indent,
	onOpen,
}: {
	projectId: string;
	commits: TaskCommit[];
	indent: boolean;
	/** Opens a commit's changes. */
	onOpen?: (commit: TaskCommit, file: GitChange) => void;
}) {
	const { t } = useTranslation("tasks");
	return (
		<div className={indent ? "pl-5" : undefined}>
			<h4 className="text-muted-foreground flex min-h-7 items-center text-xs">
				{t("branches.commits", { count: commits.length, formatted: formatNumber(commits.length) })}
			</h4>
			<ul className="-mx-1.5 grid grid-cols-1">
				{commits.map((commit) => (
					<CommitRow
						key={commit.sha}
						projectId={projectId}
						commit={commit}
						onOpen={onOpen ? (file) => onOpen(commit, file) : undefined}
					/>
				))}
			</ul>
		</div>
	);
}

/** A commit: its hash and summary, then its files and lines changed (read from Git). */
function CommitRow({
	projectId,
	commit,
	onOpen,
}: {
	projectId: string;
	commit: TaskCommit;
	/** Opens one of its files' diff. */
	onOpen?: (file: GitChange) => void;
}) {
	const { t } = useTranslation("tasks");
	const [open, setOpen] = useState(false);
	const detail = useCommitDetail(projectId, commit.repository ?? undefined, commit.sha).data;
	const files = detail?.files ?? [];
	const added = files.reduce((sum, file) => sum + (file.added ?? 0), 0);
	const removed = files.reduce((sum, file) => sum + (file.removed ?? 0), 0);
	const body = (
		<>
			<ChevronRight
				aria-hidden
				className={cn(
					"text-muted-foreground size-3.5 shrink-0 transition-transform",
					open && "rotate-90",
				)}
			/>
			<code className="text-muted-foreground shrink-0" title={commit.sha}>
				{commit.sha.slice(0, 7)}
			</code>
			<span className="text-heading min-w-0 flex-1 truncate">{commit.summary}</span>
			{detail ? (
				<span className="flex shrink-0 items-center gap-2 tabular-nums">
					<span className="text-muted-foreground @max-[380px]:hidden">
						{t("branches.files", { count: files.length, formatted: formatNumber(files.length) })}
					</span>
					<span
						className="flex items-center gap-1"
						aria-label={t("branches.lines", {
							added: formatNumber(added),
							removed: formatNumber(removed),
						})}
					>
						<span className="text-success">+{formatNumber(added)}</span>
						<span className="text-destructive">−{formatNumber(removed)}</span>
					</span>
				</span>
			) : null}
		</>
	);
	return (
		<li>
			{/* Opens to its files, as in the Git panel's graph. */}
			<button
				type="button"
				title={commit.summary}
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				className="hover:bg-accent/50 focus-visible:ring-ring flex min-h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left text-xs outline-none focus-visible:ring-2 pointer-coarse:min-h-9"
			>
				{body}
			</button>
			{open ? (
				<div className="pb-1 pl-6">
					<CommitFiles detail={detail} onOpen={(file) => onOpen?.(file)} />
				</div>
			) : null}
		</li>
	);
}

const FIELD =
	"border-input bg-background w-full max-w-none border [&>span]:flex-1 [&>span]:text-left";

/** Where a branch is linked: inside the project's folder, by its path there. */
function within(path: string | null | undefined) {
	return path != null && !path.startsWith("../") && !path.startsWith("/");
}

/**
 * Linking a branch: the project's repository first, then one of its
 * branches; one checked out in a worktree is linked on that worktree.
 */
function BranchForm({
	projectId,
	add,
	pending,
	error,
	close,
}: {
	projectId: string;
	add: (branch: string, repository: string) => void;
	pending: boolean;
	error?: string;
	close: () => void;
}) {
	const { t } = useTranslation("tasks");
	const repositories = useRepositories(projectId);
	const cards = repositoryCards(
		withOwn(repositories.data?.repositories ?? [], Boolean(repositories.data?.inside), {
			path: "",
			branch: null,
			repository: "",
		}),
	);
	const [chosen, setChosen] = useState<string>();
	const repository = chosen ?? cards[0]?.repository;
	const branches = useBranches(projectId, repository || undefined, repository !== undefined);
	const local = branches.data?.local ?? [];
	const [picked, setPicked] = useState<string>();
	// Until picked, the branch its own checkout is on.
	const branch =
		picked ?? cards.find((card) => card.repository === repository)?.branch ?? local[0]?.name;
	const options: PickerOption[] = local.map((item) => ({
		value: item.name,
		label: item.name,
		note:
			within(item.worktree) && item.worktree !== repository
				? item.worktree || undefined
				: undefined,
		icon:
			within(item.worktree) && item.worktree !== repository ? (
				<Layers className="size-3.5" />
			) : (
				<GitBranch className="size-3.5" />
			),
	}));
	const checkout = (name: string) => {
		const worktree = local.find((item) => item.name === name)?.worktree;
		return within(worktree) ? (worktree ?? "") : (repository ?? "");
	};
	return (
		<form
			aria-label={t("branches.linkLong")}
			className="bg-muted/30 border-border flex flex-col gap-2 rounded-lg border p-2.5 text-xs"
			onKeyDown={(e) => {
				if (e.key !== "Escape") return;
				// Esc closes the form, not the panel around it.
				e.preventDefault();
				e.stopPropagation();
				close();
			}}
			onSubmit={(e) => {
				e.preventDefault();
				if (branch) add(branch, checkout(branch));
			}}
		>
			<div className="grid grid-cols-[5.5rem_1fr] items-center gap-x-2 gap-y-1.5">
				<span className="text-muted-foreground">{t("branches.repository")}</span>
				{cards.length ? (
					<Picker
						label={t("branches.repository")}
						value={repository}
						options={cards.map((card) => ({
							value: card.repository,
							label: card.name || t("integration.projectFolder"),
							note: card.repository !== card.name ? card.repository || undefined : undefined,
							icon: <FolderGit2 className="size-3.5" />,
						}))}
						onChange={(next) => {
							setChosen(next);
							setPicked(undefined);
						}}
						className={FIELD}
					/>
				) : (
					<span className="text-muted-foreground">
						{repositories.isPending ? t("branches.loading") : t("branches.noRepository")}
					</span>
				)}
				<span className="text-muted-foreground">{t("branches.branch")}</span>
				<Picker
					label={t("branches.branch")}
					value={branch}
					options={options}
					disabled={!options.length}
					onChange={setPicked}
					className={FIELD}
				/>
			</div>
			{error ? (
				<p role="alert" className="text-destructive">
					{error}
				</p>
			) : null}
			<div className="flex justify-end gap-1">
				<Button type="button" size="xs" variant="ghost" onClick={close}>
					{t("organization.cancel")}
				</Button>
				<Button size="xs" disabled={pending || !branch}>
					{t("branches.linkGo")}
				</Button>
			</div>
		</form>
	);
}
