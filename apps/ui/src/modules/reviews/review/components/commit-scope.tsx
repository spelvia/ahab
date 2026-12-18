import { ChevronLeft, ChevronRight, GitCommitHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { type Comparison, type ReviewNote, useCommitDetail } from "@/modules/projects";
import { CompareFiles, CompareFilesPane } from "@/modules/reviews/review/components/compare-files";
import { FileDiff } from "@/modules/reviews/review/components/file-diff";
import { useReviewNotes } from "@/modules/reviews/review/hooks";
import { checkoutName } from "@/modules/reviews/review/model";
import type { GitCommit, ReviewCommentDto } from "@/shared/api/generated/ahab.schemas";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import { IconButton } from "@/shared/ui/icon-button";

/** Git's empty tree: what a commit without parents is compared with. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** A commit of a review's repository, as Files changed shows it. */
export interface CommitScopeAt {
	/** The repository's comparison key (its section in Files changed). */
	repo: string;
	hash: string;
	/** A file to show first. */
	path?: string;
}

/**
 * Files changed for one commit of a review, as a merge request shows a
 * commit: its files beside its diffs, comments written on its lines (kept
 * with the commit they were written on), and the way to the commit before
 * or after it, or back to all the changes.
 */
export function CommitScope({
	projectId,
	repoKey,
	comparison,
	several,
	reviewing,
	commits,
	at,
	list,
	largeDiff,
	onMove,
	onClose,
	onWritten,
}: {
	projectId: string;
	repoKey: string;
	/** The repository's comparison, whose review the comments go to. */
	comparison: Comparison;
	/** The review has several repositories: the commit's is named. */
	several: boolean;
	/** Kept as a review: comments written on its lines (off while Reviews is). */
	reviewing: boolean;
	/** The repository's commits, newest first. */
	commits: readonly GitCommit[];
	at: CommitScopeAt;
	/** Whether the file list shows. */
	list: boolean;
	largeDiff: number;
	onMove: (at: CommitScopeAt) => void;
	onClose: () => void;
	/** A comment was written (`now`: to be sent at once). */
	onWritten: (written: ReviewCommentDto, now: boolean) => void;
}) {
	const { t } = useTranslation("reviews");
	const { hash } = at;
	const { repository } = comparison;
	const detail = useCommitDetail(projectId, repository, hash).data;
	const index = commits.findIndex((commit) => commit.hash === hash);
	const commit = detail?.commit ?? commits[index];
	const from = commit?.parents[0] ?? EMPTY_TREE;
	const files = useMemo(() => detail?.files ?? [], [detail]);
	// Comments go to the repository's review, written on this commit.
	const notes = useReviewNotes(repoKey, projectId, comparison, hash, reviewing);
	// Only those written on this commit: others' lines are the branch's.
	const mine = useMemo<ReviewNote[]>(
		() => notes.list.filter((note) => note.headCommit === hash && note.path),
		[notes.list, hash],
	);
	const counts = useMemo(() => {
		const map = new Map<string, number>();
		for (const note of mine) map.set(note.path, (map.get(note.path) ?? 0) + 1);
		return map;
	}, [mine]);
	// Ticked while looking at this commit only.
	const [viewed, setViewed] = useState<ReadonlySet<string>>(new Set());
	const scroller = useRef<HTMLDivElement>(null);
	const idOf = (path: string) => `commit-${hash}-${path}`;
	const scrollTo = (path: string) =>
		document.getElementById(idOf(path))?.scrollIntoView({ block: "start" });
	// The file asked for, once the commit's files are read.
	const wanted = at.path;
	useEffect(() => {
		if (!files.length) return;
		const element = wanted ? document.getElementById(`commit-${hash}-${wanted}`) : null;
		if (element) element.scrollIntoView({ block: "start" });
		else scroller.current?.scrollTo({ top: 0 });
	}, [files, hash, wanted]);
	const newer = index > 0 ? commits[index - 1] : undefined;
	const older = index >= 0 ? commits[index + 1] : undefined;
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<div
				role="toolbar"
				aria-label={t("commitScope.title")}
				className="border-border bg-muted/30 flex min-w-0 items-center gap-1 border-b px-2 py-1.5 text-xs"
			>
				<IconButton
					label={t("commitScope.newer")}
					disabled={!newer}
					onClick={() => newer && onMove({ repo: at.repo, hash: newer.hash })}
				>
					<ChevronLeft />
				</IconButton>
				<IconButton
					label={t("commitScope.older")}
					disabled={!older}
					onClick={() => older && onMove({ repo: at.repo, hash: older.hash })}
				>
					<ChevronRight />
				</IconButton>
				<GitCommitHorizontal aria-hidden className="text-muted-foreground ml-1 size-4 shrink-0" />
				<span className="flex min-w-0 flex-1 items-baseline gap-2">
					<span className="text-muted-foreground shrink-0 font-mono">
						{commit?.short ?? hash.slice(0, 7)}
					</span>
					{several ? (
						<span className="text-muted-foreground shrink-0 font-mono">
							{checkoutName(repository) || t("compareView.projectFolder")}
						</span>
					) : null}
					<span className="text-foreground min-w-0 truncate text-sm font-medium">
						{commit?.subject}
					</span>
					{commit ? (
						<span className="text-muted-foreground hidden shrink-0 sm:inline">
							{commit.author} · {ago(commit.time * 1000)}
						</span>
					) : null}
				</span>
				{index >= 0 ? (
					<span className="text-muted-foreground shrink-0 tabular-nums">
						{t("commitScope.position", { at: index + 1, count: commits.length })}
					</span>
				) : null}
				<button
					type="button"
					onClick={onClose}
					className="hover:bg-accent text-muted-foreground hover:text-foreground ml-1 flex shrink-0 items-center gap-1 rounded-md border px-2 py-1"
				>
					<X aria-hidden className="size-3.5" />
					{t("commitScope.all")}
				</button>
			</div>
			<div className="flex min-h-0 flex-1">
				{list && files.length ? (
					<CompareFilesPane>
						<CompareFiles files={files} viewed={viewed} comments={counts} onPick={scrollTo} />
					</CompareFilesPane>
				) : null}
				<div ref={scroller} className="min-h-0 min-w-0 flex-1 overflow-auto pb-14">
					{!detail ? (
						<p className="text-muted-foreground p-4 text-sm">
							{t("state.loading", { ns: "common" })}
						</p>
					) : files.length === 0 ? (
						<p className="text-muted-foreground p-4 text-sm">{t("commitScope.noFiles")}</p>
					) : (
						<div className="flex flex-col gap-3 p-3">
							{files.map((file) => (
								<FileDiff
									key={`${hash}:${file.path}`}
									id={idOf(file.path)}
									projectId={projectId}
									repository={repository}
									file={file}
									from={from}
									head={hash}
									notes={mine}
									review={
										reviewing
											? {
													add: (note, now) =>
														void notes.add(note).then((written) => {
															if (written) onWritten(written, Boolean(now));
														}),
													update: notes.update,
													remove: notes.remove,
												}
											: undefined
									}
									viewed={viewed.has(file.path)}
									largeDiff={largeDiff}
									onViewed={() =>
										setViewed((set) => {
											const next = new Set(set);
											if (next.has(file.path)) next.delete(file.path);
											else next.add(file.path);
											return next;
										})
									}
								/>
							))}
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
