import { cn } from "cn";
import { ArrowLeftRight, ChevronRight, FolderGit2, GitBranch, Pencil, X } from "lucide-react";
import { useState } from "react";

import { type Comparison, RefSide, useRefOptions } from "@/modules/projects";
import { checkoutName } from "@/modules/reviews/review/model";
import type { GitComparison } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { IconButton } from "@/shared/ui/icon-button";

/** A repository of the review, as its Git section lists it. */
export interface GitRow {
	/** Its comparison's key: its section in Files changed. */
	key: string;
	comparison: Comparison;
	/** Its comparison as read: commits, files and lines. */
	data: GitComparison | undefined;
	/** A part of the review (another repository's), not its own. */
	part: boolean;
	/** Its comments, which go with it when it is taken out. */
	comments: number;
}

/** What changes a repository's sides: either one, or both swapped. */
export type SidesChange = { base?: string; head?: string };

/**
 * The review's repositories, as a merge request's branches: each one's
 * name, what it compares and how much changed. A row leads to its changes
 * in Files changed; the pencil changes its sides (a branch or commit on
 * either, or swapped), the × takes it out of the review (any of several:
 * the review's own gives its place to the next).
 */
export function ReviewGit({
	projectId,
	rows,
	addRepository,
	asTheyAre,
	onOpen,
	onChange,
	onRemove,
}: {
	projectId: string;
	rows: readonly GitRow[];
	/** Takes another repository into the review. */
	addRepository?: React.ReactNode;
	/** Whether a row may compare the files as they are (a review of one repository). */
	asTheyAre: boolean;
	onOpen: (row: GitRow) => void;
	onChange: (row: GitRow, change: SidesChange) => void;
	onRemove: (row: GitRow) => void;
}) {
	const { t } = useTranslation("reviews");
	return (
		<section
			aria-labelledby="review-git"
			className="border-border bg-card flex flex-col overflow-hidden rounded-lg border"
		>
			<header className="border-border flex min-h-10 items-center gap-2 border-b px-3 py-1.5">
				<h3 id="review-git" className="text-heading mr-auto text-sm font-semibold">
					{t("overview.git")}
				</h3>
				{addRepository}
			</header>
			<ul className="divide-border divide-y">
				{rows.map((row) => (
					<li key={row.key}>
						<Row
							projectId={projectId}
							row={row}
							asTheyAre={asTheyAre}
							onOpen={() => onOpen(row)}
							onChange={(change) => onChange(row, change)}
							onRemove={rows.length > 1 ? () => onRemove(row) : undefined}
						/>
					</li>
				))}
			</ul>
		</section>
	);
}

function Row({
	projectId,
	row,
	asTheyAre,
	onOpen,
	onChange,
	onRemove,
}: {
	projectId: string;
	row: GitRow;
	asTheyAre: boolean;
	onOpen: () => void;
	onChange: (change: SidesChange) => void;
	onRemove?: () => void;
}) {
	const { t } = useTranslation("reviews");
	const [editing, setEditing] = useState(false);
	const [removing, setRemoving] = useState(false);
	const { comparison, data } = row;
	const name = checkoutName(comparison.repository) || t("compareView.projectFolder");
	const head = comparison.head ?? t("compareView.filesAsTheyAre", { name: comparison.name });
	return (
		<div className={cn("group flex flex-col", editing && "bg-muted/30")}>
			<div className="flex min-w-0 items-center gap-1 pr-2">
				<button
					type="button"
					onClick={onOpen}
					aria-label={t("git.openHint", { name })}
					title={t("git.openHint", { name })}
					className="hover:bg-accent/40 flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left"
				>
					<FolderGit2 aria-hidden className="text-muted-foreground size-4 shrink-0" />
					<span className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span
							className="text-heading truncate text-sm font-semibold"
							title={comparison.repository || undefined}
						>
							{name}
						</span>
						<span className="text-muted-foreground flex min-w-0 items-center gap-1 font-mono text-xs">
							<Branch>{comparison.base}</Branch>
							<span aria-hidden>←</span>
							<Branch>{head}</Branch>
						</span>
						<span className="text-muted-foreground flex flex-wrap items-center gap-x-3 text-xs tabular-nums">
							{data ? (
								<>
									<span>{t("compareView.commits", { count: data.ahead })}</span>
									<span>{t("compareView.files", { count: data.files.length })}</span>
									<span className="font-mono">
										<span className="text-success">+{data.added}</span>{" "}
										<span className="text-destructive">−{data.removed}</span>
									</span>
								</>
							) : (
								t("state.loading", { ns: "common" })
							)}
						</span>
					</span>
					<ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
				</button>
				<IconButton
					label={t("git.changeSides", { name })}
					onClick={() => setEditing(!editing)}
					pressed={editing}
				>
					<Pencil />
				</IconButton>
				{onRemove ? (
					<IconButton label={t("parts.remove", { name })} onClick={() => setRemoving(true)}>
						<X />
					</IconButton>
				) : null}
			</div>
			{editing ? (
				<Sides
					projectId={projectId}
					comparison={comparison}
					asTheyAre={asTheyAre}
					onChange={onChange}
				/>
			) : null}
			{data?.behind ? (
				<p className="text-muted-foreground px-10 pb-2 text-xs">
					{t("compareView.behind", { count: data.behind, base: comparison.base })}
				</p>
			) : null}
			{onRemove ? (
				<ConfirmDialog
					open={removing}
					onOpenChange={setRemoving}
					title={t("parts.removeDialog.title", { name })}
					description={t("parts.removeDialog.description", { count: row.comments })}
					action={t("parts.removeDialog.action")}
					destructive
					onConfirm={() => {
						setRemoving(false);
						onRemove();
					}}
				/>
			) : null}
		</div>
	);
}

/** A branch, tag or commit, as a chip. */
function Branch({ children }: { children: React.ReactNode }) {
	return (
		<span className="bg-muted flex min-w-0 items-center gap-1 rounded px-1.5 py-0.5">
			<GitBranch aria-hidden className="size-3 shrink-0" />
			<span className="truncate">{children}</span>
		</span>
	);
}

/** A repository's sides, each picked from its branches and latest commits, or swapped. */
function Sides({
	projectId,
	comparison,
	asTheyAre,
	onChange,
}: {
	projectId: string;
	comparison: Comparison;
	asTheyAre: boolean;
	onChange: (change: SidesChange) => void;
}) {
	const { t } = useTranslation("reviews");
	const { repository, base, head } = comparison;
	const { refs, files } = useRefOptions(projectId, repository, comparison.name);
	return (
		<div className="flex min-w-0 flex-wrap items-center gap-2 px-10 pb-2.5 text-sm">
			<span className="flex min-w-0 items-center gap-1.5">
				<span className="text-muted-foreground text-xs">{t("compareView.base")}</span>
				<RefSide
					label={t("compareView.base")}
					projectId={projectId}
					repository={repository}
					value={base}
					options={refs}
					onChange={(next) => onChange({ base: next })}
					className="bg-background text-foreground max-w-64 font-mono text-xs [&>span]:truncate"
				/>
			</span>
			<button
				type="button"
				disabled={!head}
				onClick={() => head && onChange({ base: head, head: base })}
				aria-label={t("compareView.swap")}
				title={head ? t("compareView.swap") : t("compareView.cannotSwap")}
				className="text-muted-foreground hover:text-foreground hover:bg-accent grid size-7 place-items-center rounded-md disabled:opacity-40"
			>
				<ArrowLeftRight className="size-4" />
			</button>
			<span className="flex min-w-0 items-center gap-1.5">
				<span className="text-muted-foreground text-xs">{t("compareView.compare")}</span>
				<RefSide
					label={t("compareView.compare")}
					projectId={projectId}
					repository={repository}
					value={head ?? ""}
					options={asTheyAre && head ? refs : asTheyAre ? [files, ...refs] : refs}
					onChange={(next) => onChange({ head: next })}
					className="bg-background text-foreground max-w-64 font-mono text-xs [&>span]:truncate"
				/>
			</span>
		</div>
	);
}
