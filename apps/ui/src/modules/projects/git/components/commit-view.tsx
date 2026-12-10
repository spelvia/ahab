import { cn } from "cn";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";

import { useCommitDetail } from "@/modules/projects/git/api";
import { Counts } from "@/modules/projects/git/components/changes";
import { DiffView } from "@/modules/projects/git/components/diff-view";
import { statusLetter } from "@/modules/projects/git/model";
import type { GitChange } from "@/shared/api/generated/ahab.schemas";
import { explain } from "@/shared/api/problems";
import { ago } from "@/shared/format";
import { formatNumber, useTranslation } from "@/shared/i18n";
import { FileIcon } from "@/shared/ui/file-icon";

/** Beyond this many files, a commit's diffs start folded. */
const MANY_FILES = 20;

const STATUS_TONE: Record<string, string> = {
	added: "text-success",
	deleted: "text-destructive",
	renamed: "text-primary",
	copied: "text-primary",
};

/** One commit: its message, then each file's changes against its parent. */
export function CommitView({
	projectId,
	repository,
	hash,
}: {
	projectId: string;
	/** A repository inside the project's folder; absent for the one it is in. */
	repository?: string;
	hash: string;
}) {
	const { t } = useTranslation("projects");
	const detail = useCommitDetail(projectId, repository, hash);
	if (detail.error)
		return (
			<p className="text-destructive p-4 text-sm">
				{explain(detail.error, t("commitView.cannotShow"))}
			</p>
		);
	if (!detail.data)
		return (
			<p className="text-muted-foreground p-4 text-sm">{t("state.loading", { ns: "common" })}</p>
		);
	const { commit, body, files } = detail.data;
	const added = files.reduce((sum, file) => sum + (file.added ?? 0), 0);
	const removed = files.reduce((sum, file) => sum + (file.removed ?? 0), 0);
	return (
		<div className="min-h-0 flex-1 overflow-auto">
			<header className="border-border border-b px-4 py-3">
				<h3 className="text-heading text-sm font-medium">{commit.subject}</h3>
				<p className="text-muted-foreground mt-0.5 text-xs">
					<span className="font-mono">{commit.short}</span> · {commit.author} ·{" "}
					{ago(commit.time * 1000)} · {t("commitView.files", { count: files.length })}{" "}
					<span className="text-success">+{formatNumber(added)}</span>{" "}
					<span className="text-destructive">−{formatNumber(removed)}</span>
				</p>
				{body ? (
					<p className="text-muted-foreground mt-2 text-xs whitespace-pre-wrap">{body}</p>
				) : null}
			</header>
			<div className="flex flex-col gap-3 p-3">
				{files.map((file) => (
					<CommitFile
						key={file.path}
						projectId={projectId}
						repository={repository}
						hash={hash}
						file={file}
						folded={files.length > MANY_FILES}
					/>
				))}
			</div>
		</div>
	);
}

function CommitFile({
	projectId,
	repository,
	hash,
	file,
	folded,
}: {
	projectId: string;
	repository?: string;
	hash: string;
	file: GitChange;
	folded: boolean;
}) {
	const { t } = useTranslation("projects");
	const [open, setOpen] = useState(!folded);
	return (
		<section aria-label={file.path} className="border-border overflow-hidden rounded-lg border">
			<header className="bg-muted/40 border-border flex min-w-0 items-center gap-2 border-b px-2 py-1.5">
				<button
					type="button"
					onClick={() => setOpen(!open)}
					aria-expanded={open}
					aria-label={open ? t("compareView.fold") : t("compareView.unfold")}
					className="text-muted-foreground hover:text-foreground grid size-6 shrink-0 place-items-center rounded"
				>
					{open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
				</button>
				<FileIcon path={file.path} className="size-3.5 shrink-0" />
				<span className="min-w-0 flex-1 truncate font-mono text-xs" title={file.path}>
					{file.oldPath && file.oldPath !== file.path
						? `${file.oldPath} → ${file.path}`
						: file.path}
				</span>
				<span
					className={cn(
						"shrink-0 font-mono text-[0.625rem] font-bold",
						STATUS_TONE[file.status] ?? "text-amber-500",
					)}
				>
					{statusLetter(file.status)}
				</span>
				<Counts change={file} />
			</header>
			{open ? (
				<DiffView
					projectId={projectId}
					repository={repository}
					path={file.path}
					oldPath={file.oldPath ?? undefined}
					group="commit"
					commit={hash}
					embedded
				/>
			) : null}
		</section>
	);
}
