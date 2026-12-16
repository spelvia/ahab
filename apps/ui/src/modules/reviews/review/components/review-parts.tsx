import { FolderGit2, Plus, X } from "lucide-react";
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

/** What a repository of the review shows the file list: its files, and those ticked Viewed. */
export interface PartState {
	files: GitChange[];
	viewed: ReadonlySet<string>;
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
}: {
	name: string;
	comparison: Comparison;
	data: GitComparison | undefined;
	onRemove?: () => void;
}) {
	const { t } = useTranslation("reviews");
	const head = comparison.head ?? t("compareView.filesAsTheyAre", { name: comparison.name });
	return (
		<header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pt-1 text-sm">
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
}: {
	projectId: string;
	part: ReviewPart;
	largeDiff: number;
	/** The comment jumped to. */
	focused?: string;
	onState: (key: string, state: PartState) => void;
	/** A comment written on its lines (a question goes on to the agent). */
	onWritten: (comment: ReviewCommentDto, note: Omit<ReviewNote, "id">) => void;
}) {
	const { t } = useTranslation("reviews");
	const { comparison, key, review } = part;
	const { repository, base, head } = comparison;
	const compared = useCompare(projectId, {
		repository,
		base,
		head,
		mode: "pullRequest",
		since: review.fork ?? undefined,
	});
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
	const add = (note: Omit<ReviewNote, "id">) =>
		void notes.add(note).then((written) => {
			if (written) onWritten(written, note);
		});
	return (
		<section aria-label={name} className="flex flex-col gap-3">
			<RepositoryHeading
				name={name}
				comparison={comparison}
				data={data}
				onRemove={() => setRemoving(true)}
			/>
			{!data ? (
				<p className="text-muted-foreground px-2 text-sm">
					{compared.isError
						? explain(compared.error, t("compareView.cannotCompare"))
						: t("state.loading", { ns: "common" })}
				</p>
			) : data.files.length === 0 ? (
				<p className="text-muted-foreground px-2 text-sm">{t("compareView.noFiles")}</p>
			) : (
				data.files.map((file) => (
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
