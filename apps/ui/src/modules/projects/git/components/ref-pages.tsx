import {
	ArrowLeft,
	Cloud,
	FolderOpen,
	GitBranch,
	GitCommitHorizontal,
	GitCompareArrows,
	Layers,
} from "lucide-react";
import type { ReactNode } from "react";

import { useCompare, useGitActions } from "@/modules/projects/git/api";
import type { Project } from "@/shared/api/generated/ahab.schemas";
import { explain } from "@/shared/api/problems";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { toast, toastError } from "@/shared/ui/toast";

/**
 * A branch's or a checkout's page heading: back to its repository, where
 * it is (`app › fix/typo`), what it is, and its actions.
 */
export function RefHeader({
	repositoryName,
	name,
	kind,
	folder,
	onBack,
	actions,
}: {
	repositoryName: string;
	/** The branch, or the commit a detached checkout is at. */
	name: string;
	kind: "checkout" | "worktree" | "branch" | "remote";
	/** A checkout's folder, as the project names it. */
	folder?: string;
	onBack: () => void;
	actions?: ReactNode;
}) {
	const { t } = useTranslation("projects");
	const Icon = kind === "remote" ? Cloud : kind === "branch" ? GitBranch : Layers;
	return (
		<div className="border-border flex shrink-0 flex-col gap-1 border-b px-2 pt-1 pb-2">
			<div className="flex min-w-0 items-center gap-1">
				<button
					type="button"
					onClick={onBack}
					aria-label={t("gitPanel.backTo", { name: repositoryName })}
					title={t("gitPanel.backTo", { name: repositoryName })}
					className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid size-7 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2"
				>
					<ArrowLeft className="size-4" />
				</button>
				<span className="text-muted-foreground min-w-0 truncate text-xs">{repositoryName}</span>
				<span className="text-muted-foreground text-xs">›</span>
				<Icon
					aria-hidden
					className={
						kind === "worktree"
							? "size-3.5 shrink-0 text-violet-500"
							: "text-muted-foreground size-3.5 shrink-0"
					}
				/>
				<h2
					className="text-heading min-w-0 flex-1 truncate font-mono text-sm font-semibold"
					title={name}
				>
					{name}
				</h2>
			</div>
			<div className="flex min-w-0 flex-wrap items-center gap-1.5 pl-8 text-[0.6875rem]">
				<span className="text-muted-foreground">
					{kind === "worktree"
						? t("gitPanel.kindWorktree")
						: kind === "checkout"
							? t("gitPanel.kindCheckout")
							: kind === "remote"
								? t("gitPanel.kindRemote")
								: t("gitPanel.kindBranch")}
				</span>
				{folder ? (
					<span className="text-muted-foreground flex min-w-0 items-center gap-1">
						<FolderOpen aria-hidden className="size-3 shrink-0" />
						<span className="truncate font-mono">{folder}</span>
					</span>
				) : null}
				{actions ? <span className="ml-auto flex items-center gap-0.5">{actions}</span> : null}
			</div>
		</div>
	);
}

/**
 * A branch checked out nowhere: its commits the default branch lacks, and
 * switching to it (in the repository's own checkout) or comparing it.
 */
export function BranchPage({
	project,
	checkout,
	name,
	remote,
	base,
	onSwitched,
	onCompare,
}: {
	project: Project;
	/** The checkout switching happens in, and commits are read from. */
	checkout?: string;
	name: string;
	remote: boolean;
	/** The default branch its commits are counted against. */
	base?: string;
	/** Switched to it: its checkout's page. */
	onSwitched: () => void;
	onCompare: () => void;
}) {
	const { t } = useTranslation("projects");
	const actions = useGitActions(project.id);
	const compared = useCompare(
		project.id,
		{ repository: checkout, base: base ?? name, head: name, mode: "pullRequest" },
		Boolean(base) && base !== name,
	);
	const commits = compared.data?.commits ?? [];
	const readOnly = project.mode === "readOnly";
	return (
		<div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto px-2 py-2">
			<div className="flex flex-wrap gap-1.5">
				{readOnly ? null : (
					<Button
						size="xs"
						disabled={actions.switchBranch.isPending}
						onClick={() =>
							actions.switchBranch.mutate(
								{
									id: project.id,
									params: checkout ? { repository: checkout } : undefined,
									data: { branch: name, remote, stash: false },
								},
								{
									onSuccess: () => {
										toast(t("branchPicker.switched", { branch: name }));
										onSwitched();
									},
									onError: toastError,
								},
							)
						}
					>
						<GitBranch />
						{t("gitPanel.switchHere")}
					</Button>
				)}
				<Button size="xs" variant="outline" onClick={onCompare}>
					<GitCompareArrows />
					{t("gitPanel.compareWith", { base: base ?? "" })}
				</Button>
			</div>
			<p className="text-muted-foreground px-1 pt-1 text-[0.6875rem] font-semibold tracking-wide uppercase">
				{base && base !== name
					? t("gitPanel.commitsNotIn", { count: commits.length, base })
					: t("gitPanel.isDefault")}
			</p>
			{compared.isError ? (
				<p className="text-muted-foreground px-1 text-xs">
					{explain(compared.error, t("compareView.cannotCompare"))}
				</p>
			) : compared.isPending && base && base !== name ? (
				<p className="text-muted-foreground px-1 text-xs">{t("state.loading", { ns: "common" })}</p>
			) : (
				<ol className="flex flex-col">
					{commits.map((commit) => (
						<li key={commit.hash} className="flex min-w-0 items-start gap-2 rounded-md px-1 py-1.5">
							<GitCommitHorizontal
								aria-hidden
								className="text-muted-foreground mt-0.5 size-3.5 shrink-0"
							/>
							<span className="min-w-0 flex-1">
								<span className="block truncate text-xs">{commit.subject}</span>
								<span className="text-muted-foreground text-[0.6875rem]">
									{commit.author} · {ago(commit.time * 1000)} ·{" "}
									<span className="font-mono">{commit.short}</span>
								</span>
							</span>
						</li>
					))}
				</ol>
			)}
		</div>
	);
}
