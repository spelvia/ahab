import { ChevronRight, FolderGit2, GitBranch, GitCommitHorizontal, Plus, X } from "lucide-react";
import { useId, useState } from "react";

import { useBranches, useRepositories } from "@/modules/projects";
import { useTaskBranches } from "@/modules/tasks/integration/api";
import { useTasks } from "@/modules/tasks/task";
import type { Task, TaskBranch, TaskCommit } from "@/shared/api/generated/ahab.schemas";
import { formatNumber, useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { Picker } from "@/shared/ui/picker";
import { toastRefusal } from "@/shared/ui/toast";

const EMPTY_TASKS: Task[] = [];

/**
 * A task's branches and worktrees: the branches linked to it and to the tasks
 * under it, each on its checkout (the project's folder, or a worktree or
 * repository inside it), grouped by task; and under each task the commits
 * linked to it, folded. People link them here, agents with `ahab tasks
 * branches link`.
 */
export function TaskBranches({
	task,
	readOnly = false,
	headingId,
}: {
	task: Task;
	/** They show, but none is linked or unlinked. */
	readOnly?: boolean;
	headingId?: string;
}) {
	const { t } = useTranslation("tasks");
	const { branches, commits, add, remove } = useTaskBranches(task.id);
	const [adding, setAdding] = useState(false);
	const all = useTasks(task.projectId).data?.items ?? EMPTY_TASKS;
	const linked = branches.data?.items ?? [];
	const committed = commits.data?.items ?? [];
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
						<Plus aria-hidden />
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
									<Commits commits={group.commits} indent={Boolean(under)} />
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
	onRemove,
	pending,
}: {
	branch: TaskBranch;
	onRemove?: () => void;
	pending: boolean;
}) {
	const { t } = useTranslation("tasks");
	const checkout = branch.repository || t("integration.projectFolder");
	return (
		<li className={ROW}>
			<GitBranch aria-hidden className="text-muted-foreground size-4 shrink-0" />
			<span className="text-heading min-w-0 truncate font-mono text-xs" title={branch.branch}>
				{branch.branch}
			</span>
			<span
				className="text-muted-foreground ml-auto flex min-w-0 shrink items-center gap-1 text-xs"
				title={checkout}
			>
				<FolderGit2 aria-hidden className="size-3.5 shrink-0" />
				<span className="truncate">{checkout}</span>
			</span>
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

/** A task's linked commits, folded to their count; unfolded, oldest first. */
function Commits({ commits, indent }: { commits: TaskCommit[]; indent: boolean }) {
	const { t } = useTranslation("tasks");
	const [open, setOpen] = useState(false);
	const list = useId();
	return (
		<div className={indent ? "pl-5" : undefined}>
			<button
				type="button"
				aria-expanded={open}
				aria-controls={list}
				onClick={() => setOpen(!open)}
				className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -mx-1.5 flex min-h-7 items-center gap-1.5 rounded-md px-1.5 text-xs outline-none focus-visible:ring-2"
			>
				<ChevronRight
					aria-hidden
					className={
						open ? "size-3.5 rotate-90 transition-transform" : "size-3.5 transition-transform"
					}
				/>
				{t("branches.commits", { count: commits.length, formatted: formatNumber(commits.length) })}
			</button>
			{open ? (
				<ul id={list} className="-mx-1.5 grid grid-cols-1">
					{commits.map((commit) => (
						<li key={commit.sha} className="flex min-h-7 min-w-0 items-center gap-2 px-1.5 text-xs">
							<GitCommitHorizontal
								aria-hidden
								className="text-muted-foreground size-3.5 shrink-0"
							/>
							<code className="text-muted-foreground shrink-0" title={commit.sha}>
								{commit.sha.slice(0, 7)}
							</code>
							<span className="text-heading min-w-0 truncate" title={commit.summary}>
								{commit.summary}
							</span>
						</li>
					))}
				</ul>
			) : null}
		</div>
	);
}

/** Linking a branch: a checkout (with what it has checked out), then the branch. */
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
	const [repository, setRepository] = useState("");
	const checkouts = (repositories.data?.repositories ?? []).filter(
		(repo) => repo.path && repo.path !== ".",
	);
	const current = (path: string) =>
		path
			? checkouts.find((repo) => repo.path === path)?.branch
			: repositories.data?.repositories.find((repo) => !repo.path || repo.path === ".")?.branch;
	const [target, setTarget] = useState<string | undefined>(undefined);
	// Until typed, the branch checked out on the chosen checkout.
	const branch = target ?? current(repository) ?? "";
	const options = useId();
	const branches = useBranches(projectId, repository || undefined);
	return (
		<form
			aria-label={t("branches.linkLong")}
			className="bg-muted/40 grid gap-2 rounded-lg border p-3"
			onKeyDown={(e) => {
				if (e.key !== "Escape") return;
				// Esc closes the form, not the panel around it.
				e.preventDefault();
				e.stopPropagation();
				close();
			}}
			onSubmit={(e) => {
				e.preventDefault();
				if (branch.trim()) add(branch.trim(), repository);
			}}
		>
			{checkouts.length ? (
				<Picker
					label={t("branches.checkout")}
					value={repository}
					className="w-fit"
					options={[
						{ value: "", label: t("integration.projectFolder") },
						...checkouts.map((repo) => ({
							value: repo.path,
							label:
								repo.kind === "worktree" ? t("branches.worktree", { path: repo.path }) : repo.path,
						})),
					]}
					onChange={(value) => {
						setRepository(value);
						setTarget(undefined);
					}}
				/>
			) : null}
			<label className="grid gap-1 text-xs">
				{t("integration.branchName")}
				<input
					required
					// oxlint-disable-next-line jsx-a11y/no-autofocus -- opened to type the branch
					autoFocus
					className="border-input bg-background min-w-0 rounded-md border px-2 py-1.5 font-mono text-sm"
					list={options}
					value={branch}
					onChange={(e) => setTarget(e.target.value)}
				/>
			</label>
			<datalist id={options}>
				{branches.data?.local.map((item) => (
					<option key={item.name} value={item.name} />
				))}
			</datalist>
			{error ? (
				<p role="alert" className="text-destructive text-sm">
					{error}
				</p>
			) : null}
			<div className="flex gap-2">
				<Button size="sm" disabled={pending || !branch.trim()}>
					<GitBranch />
					{t("branches.linkLong")}
				</Button>
				<Button type="button" size="sm" variant="ghost" onClick={close}>
					{t("organization.cancel")}
				</Button>
			</div>
		</form>
	);
}
