import { ChevronDown, ChevronRight, FolderGit2, Plus, X } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import {
	type Comparison,
	type ReviewNote,
	useCompare,
	useProject,
	useRepositories,
} from "@/modules/projects";
import { useAddPart, useRecordFork, useRemoveReview } from "@/modules/reviews/review/api";
import { FileDiff } from "@/modules/reviews/review/components/file-diff";
import { ReviewPicker } from "@/modules/reviews/review/components/review-picker";
import { type ReviewPart, reviewInput, useReviewNotes } from "@/modules/reviews/review/hooks";
import { checkoutName } from "@/modules/reviews/review/model";
import type {
	GitChange,
	GitCommit,
	GitComparison,
	ReviewCommentDto,
	ReviewDto,
} from "@/shared/api/generated/ahab.schemas";
import { explain } from "@/shared/api/problems";
import { useTranslation } from "@/shared/i18n";
import { gitViewed, rememberGitViewed } from "@/shared/preferences/store";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { IconButton } from "@/shared/ui/icon-button";
import { PopoverSheet } from "@/shared/ui/popover-sheet";
import { toastRefusal } from "@/shared/ui/toast";

/**
 * What a repository of the review tells the window: its files and commits
 * (as soon as the window opens, whichever tab shows), and those ticked
 * Viewed (once Files changed shows it).
 */
export interface PartState {
	files?: GitChange[];
	viewed?: ReadonlySet<string>;
	commits?: GitCommit[];
	/** More commits than listed. */
	more?: boolean;
	/** Its comparison as read: how many commits, lines added and removed. */
	compared?: GitComparison;
}

/** The comparison a part's section reads: one query, shared by every tab. */
function usePartCompare(projectId: string, part: ReviewPart) {
	const { repository, base, head } = part.comparison;
	return useCompare(projectId, {
		repository,
		base,
		head,
		mode: "pullRequest",
		since: part.review.fork ?? undefined,
	});
}

/**
 * A part's comparison read as the window opens, rendering nothing: its
 * files count in the header and the tabs, and its commits in Commits,
 * before Files changed is ever shown.
 */
export function PartWatch({
	projectId,
	part,
	onState,
}: {
	projectId: string;
	part: ReviewPart;
	onState: (key: string, state: PartState) => void;
}) {
	const data = usePartCompare(projectId, part).data;
	const tellState = useEffectEvent(onState);
	useEffect(() => {
		if (data)
			tellState(part.key, {
				files: data.files,
				commits: data.commits,
				more: data.moreCommits,
				compared: data,
			});
	}, [part.key, data]);
	return null;
}

/**
 * A repository's place in a review across several: its name, what it
 * compares and how much changed; a part can be taken out of the review.
 */
export function RepositoryHeading({
	name,
	comparison,
	data,
	onRemove,
	folded,
	onFold,
}: {
	name: string;
	comparison: Comparison;
	data: GitComparison | undefined;
	onRemove?: () => void;
	/** Its files folded away, the heading alone shown. */
	folded?: boolean;
	onFold?: () => void;
}) {
	const { t } = useTranslation("reviews");
	const head = comparison.head ?? t("compareView.filesAsTheyAre", { name: comparison.name });
	return (
		<header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pt-1 text-sm">
			{onFold ? (
				<button
					type="button"
					onClick={onFold}
					aria-expanded={!folded}
					aria-label={folded ? t("parts.unfold", { name }) : t("parts.fold", { name })}
					className="text-muted-foreground hover:text-foreground grid size-6 shrink-0 place-items-center rounded"
				>
					{folded ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
				</button>
			) : null}
			<FolderGit2 aria-hidden className="text-muted-foreground size-4 shrink-0" />
			<h3 className="text-heading font-semibold" title={comparison.repository || undefined}>
				{name}
			</h3>
			<span className="text-muted-foreground truncate font-mono text-xs">
				{comparison.base} ← {head}
			</span>
			{data ? (
				<span className="text-muted-foreground text-xs">
					{t("compareView.files", { count: data.files.length })} ·{" "}
					<span className="text-success">+{data.added}</span>{" "}
					<span className="text-destructive">−{data.removed}</span>
				</span>
			) : null}
			{onRemove ? (
				<IconButton label={t("parts.remove", { name })} onClick={onRemove} className="ml-auto">
					<X />
				</IconButton>
			) : null}
		</header>
	);
}

/**
 * Another repository's changes in a review across several: its own
 * comparison and comments (its part's), each file's diff as the review's
 * own repository shows them. What it lists goes up to the file list.
 */
export function PartFiles({
	projectId,
	part,
	largeDiff,
	focused,
	onState,
	onWritten,
	only,
	visible,
	folded,
	onFold,
}: {
	projectId: string;
	part: ReviewPart;
	largeDiff: number;
	/** The comment jumped to. */
	focused?: string;
	/** One file at a time: the element of the one shown (none here: the part shows nothing). */
	only?: string;
	/** The files the filters let through, by element (absent: every one). */
	visible?: ReadonlySet<string>;
	folded?: boolean;
	onFold?: () => void;
	onState: (key: string, state: PartState) => void;
	/** A comment written on its lines or files (`now`: to be sent at once). */
	onWritten: (comment: ReviewCommentDto, now: boolean) => void;
}) {
	const { t } = useTranslation("reviews");
	const { comparison, key, review } = part;
	const { repository } = comparison;
	const compared = usePartCompare(projectId, part);
	const data = compared.data;
	const notes = useReviewNotes(key, projectId, comparison, data?.headCommit);
	const recordFork = useRecordFork(projectId, key, reviewInput(comparison));
	const seenFork = data && data.ahead > 0 && data.from !== data.headCommit ? data.from : undefined;
	// Once per fork seen.
	const forkSeen = useEffectEvent((fork: string) => void recordFork(fork));
	useEffect(() => {
		if (seenFork && seenFork !== review.fork) forkSeen(seenFork);
	}, [seenFork, review.fork]);
	const [viewed, setViewed] = useState<ReadonlySet<string>>(() => new Set(gitViewed(key)));
	const files = data?.files;
	// Told as they change.
	const tellState = useEffectEvent(onState);
	useEffect(() => {
		tellState(key, { files: files ?? [], viewed });
	}, [key, files, viewed]);
	const [removing, setRemoving] = useState(false);
	const remove = useRemoveReview(projectId);
	const name = checkoutName(repository) || t("compareView.projectFolder");
	const add = (note: Omit<ReviewNote, "id">, now?: boolean) =>
		void notes.add(note).then((written) => {
			if (written) onWritten(written, now ?? false);
		});
	const shownFiles = data?.files.filter(
		(file) =>
			(only === undefined || `compare-${key}-${file.path}` === only) &&
			(!visible || visible.has(`compare-${key}-${file.path}`)),
	);
	// One file at a time, or filtered, and none of it shows: nothing of this one.
	if ((only !== undefined || visible) && !shownFiles?.length) return null;
	return (
		<section id={`repo-${key}`} aria-label={name} className="flex scroll-mt-3 flex-col gap-3">
			<RepositoryHeading
				name={name}
				comparison={comparison}
				data={data}
				onRemove={() => setRemoving(true)}
				folded={folded}
				onFold={onFold}
			/>
			{folded ? null : !data ? (
				<p className="text-muted-foreground px-2 text-sm">
					{compared.isError
						? explain(compared.error, t("compareView.cannotCompare"))
						: t("state.loading", { ns: "common" })}
				</p>
			) : data.files.length === 0 ? (
				<p className="text-muted-foreground px-2 text-sm">{t("compareView.noFiles")}</p>
			) : (
				(shownFiles ?? []).map((file) => (
					<FileDiff
						key={`${data.from}:${data.headCommit ?? ""}:${file.path}`}
						id={`compare-${key}-${file.path}`}
						projectId={projectId}
						repository={repository}
						file={file}
						from={data.from}
						head={data.worktree ? undefined : (data.headCommit ?? undefined)}
						notes={notes.list}
						focused={focused}
						review={{ add, update: notes.update, remove: notes.remove }}
						viewed={viewed.has(file.path)}
						largeDiff={largeDiff}
						onViewed={() => {
							const next = new Set(viewed);
							if (next.has(file.path)) next.delete(file.path);
							else next.add(file.path);
							rememberGitViewed(key, [...next]);
							setViewed(next);
						}}
					/>
				))
			)}
			<ConfirmDialog
				open={removing}
				onOpenChange={setRemoving}
				title={t("parts.removeDialog.title", { name })}
				description={t("parts.removeDialog.description", { count: review.comments })}
				action={t("parts.removeDialog.action")}
				destructive
				onConfirm={() => {
					setRemoving(false);
					void remove(review.id).catch(toastRefusal);
				}}
			/>
		</section>
	);
}

/**
 * Takes another repository of the project into the review: which one and
 * what to compare there, as a review starts. Only while the project has
 * repositories the review does not hold yet.
 */
export function AddRepository({
	projectId,
	review,
	taken,
}: {
	projectId: string;
	review: ReviewDto;
	/** The checkouts the review holds already. */
	taken: readonly string[];
}) {
	const { t } = useTranslation("reviews");
	const project = useProject(projectId).data;
	const found = useRepositories(projectId).data;
	const addPart = useAddPart(projectId);
	const [open, setOpen] = useState(false);
	const repositories = (found?.repositories ?? []).filter((item) => !taken.includes(item.path));
	const inside = Boolean(found?.inside) && !taken.includes("");
	if (!project || (!repositories.length && !inside)) return null;
	return (
		<PopoverSheet
			title={t("parts.add")}
			label={t("parts.add")}
			open={open}
			onOpenChange={setOpen}
			align="start"
			contentClassName="w-80 p-3"
			triggerClassName="text-muted-foreground hover:text-foreground hover:bg-accent flex items-center gap-1 rounded-md px-2 py-1 text-xs whitespace-nowrap"
			trigger={
				<>
					<Plus aria-hidden className="size-3.5" />
					{t("parts.add")}
				</>
			}
		>
			<ReviewPicker
				project={project}
				repositories={repositories}
				inside={inside}
				title={t("parts.add")}
				// The same branch, as a change across repositories mostly has.
				initialHead={review.head ?? undefined}
				onCompare={(comparison) => {
					setOpen(false);
					void addPart(review.id, reviewInput(comparison)).catch(toastRefusal);
				}}
			/>
		</PopoverSheet>
	);
}
