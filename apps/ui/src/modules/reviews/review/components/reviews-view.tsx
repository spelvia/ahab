import { cn } from "cn";
import {
	Archive,
	ArchiveRestore,
	Bot,
	ChevronRight,
	CircleHelp,
	FolderGit2,
	MessageSquare,
	Plus,
	Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";

import type { Comparison } from "@/modules/projects";
import { useArchiveReview, useRemoveReview } from "@/modules/reviews/review/api";
import { ReviewPicker } from "@/modules/reviews/review/components/review-picker";
import { type Review, useReviews } from "@/modules/reviews/review/hooks";
import { checkoutName } from "@/modules/reviews/review/model";
import type { GitRepository, Project } from "@/shared/api/generated/ahab.schemas";
import { ago } from "@/shared/format";
import { formatList, useTranslation } from "@/shared/i18n";
import {
	type ReviewListView,
	rememberReviewListView,
	reviewListView,
} from "@/shared/preferences/store";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { PopoverSheet } from "@/shared/ui/popover-sheet";
import { SidebarHeading } from "@/shared/ui/sidebar-heading";
import { toastRefusal } from "@/shared/ui/toast";
import { ViewOptions } from "@/shared/ui/view-options";

/** What a review asks of you: comments to send, or questions the agent owes. */
const waiting = (review: Review) => review.unsent > 0 || review.questions > 0;

/** How many of the project's reviews ask something of you (the Reviews icon's count). */
export function useWaitingReviews(projectId: string | undefined): number {
	return useReviews(projectId).filter((review) => !review.archived && waiting(review)).length;
}

const SORTS: ReviewListView["sort"][] = ["activity", "created", "name"];
const GROUPINGS: ReviewListView["group"][] = ["repository", "none"];

/** The folders a path is in, without its last part (none at the top). */
function folderOf(path: string): string {
	const cut = path.lastIndexOf("/");
	return cut > 0 ? path.slice(0, cut) : "";
}

const heading = "text-muted-foreground truncate px-3 pt-2 pb-0.5 text-[0.6875rem] font-medium";

/**
 * The project's reviews, a view of their own: each comparison reviewed,
 * its summary's title, its repository, comments and open questions, sorted
 * and grouped as chosen (kept on this device); archived ones folded at the
 * end. One opens again where it was; a new one starts from the heading's +.
 */
export function ReviewsView({
	project,
	repositories,
	inside,
	current,
	onOpen,
}: {
	project: Project;
	/** The repositories inside the project's folder, to start a review in. */
	repositories: GitRepository[];
	/** The project's folder is a repository itself. */
	inside: boolean;
	/** The checkout the Git view and status bar are on. */
	current?: string;
	onOpen: (comparison: Comparison) => void;
}) {
	const { t } = useTranslation("reviews");
	const reviews = useReviews(project.id);
	const remove = useRemoveReview(project.id);
	const archiving = useArchiveReview(project.id);
	const [starting, setStarting] = useState(false);
	const [removing, setRemoving] = useState<Review | null>(null);
	const [view, setView] = useState(reviewListView);
	const [showArchived, setShowArchived] = useState(false);
	const choose = (next: ReviewListView) => {
		setView(next);
		rememberReviewListView(next);
	};
	/** Its comparison as it reads: base ← head (or the files as they are). */
	const comparedOf = ({ comparison }: Review) =>
		`${comparison.base} ← ${comparison.head ?? t("compareView.filesAsTheyAre", { name: comparison.name })}`;
	/**
	 * A checkout's name, as the Git view gives it: its folder's (the
	 * project's own folder by the project's name), not its whole path.
	 */
	const repositoryName = (path: string | undefined) => checkoutName(path) || project.name;
	// Which repository each checkout checks out: a worktree goes under its own.
	const repositoryOf = useMemo(() => {
		const of = new Map(repositories.map((found) => [found.path, found.repository ?? found.path]));
		return (path: string) => of.get(path) ?? path;
	}, [repositories]);

	const sorted = useMemo(() => {
		const name = (review: Review) =>
			review.title ?? `${review.comparison.base} ${review.comparison.head ?? ""}`;
		if (view.sort === "created")
			return reviews.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
		if (view.sort === "name") return reviews.toSorted((a, b) => name(a).localeCompare(name(b)));
		return reviews.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	}, [reviews, view.sort]);
	const listed = sorted.filter((review) => !review.archived);
	const archived = sorted.filter((review) => review.archived);
	// By repository: the project's own folder first, then by name. One
	// repository alone needs no heading.
	const groups = useMemo(() => {
		if (view.group !== "repository") return null;
		const by = new Map<string, Review[]>();
		for (const review of listed) {
			const key = repositoryOf(review.comparison.repository ?? "");
			by.set(key, [...(by.get(key) ?? []), review]);
		}
		if (by.size < 2) return null;
		return [...by.entries()].toSorted(([a], [b]) =>
			a === "" ? -1 : b === "" ? 1 : a.localeCompare(b),
		);
	}, [listed, view.group, repositoryOf]);

	const row = (review: Review) => (
		<li key={review.key}>
			<ReviewRow
				review={review}
				checkouts={[review.comparison.repository ?? "", ...review.repositories]}
				repositoryName={repositoryName}
				compared={comparedOf(review)}
				onOpen={() => onOpen(review.comparison)}
				onArchive={() =>
					void (
						review.archived ? archiving.unarchive(review.id) : archiving.archive(review.id)
					).catch(toastRefusal)
				}
				onRemove={() => setRemoving(review)}
			/>
		</li>
	);

	return (
		<div className="flex min-h-full flex-col">
			<SidebarHeading
				action={
					<div className="flex items-center gap-0.5">
						<ViewOptions
							size="sm"
							label={t("reviewsView.view.label")}
							choices={[
								{
									title: t("reviewsView.view.sortBy"),
									value: view.sort,
									initial: "activity",
									options: SORTS.map((option) => ({
										value: option,
										label: t(`reviewsView.view.sort.${option}`),
									})),
									onChange: (sort: ReviewListView["sort"]) => choose({ ...view, sort }),
								},
								{
									title: t("reviewsView.view.groupBy"),
									value: view.group,
									initial: "repository",
									options: GROUPINGS.map((option) => ({
										value: option,
										label: t(`reviewsView.view.group.${option}`),
									})),
									onChange: (group: ReviewListView["group"]) => choose({ ...view, group }),
								},
							]}
						/>
						<PopoverSheet
							title={t("review.title")}
							label={t("reviewsView.start")}
							open={starting}
							onOpenChange={setStarting}
							contentClassName="w-80 p-3"
							triggerClassName="text-muted-foreground hover:text-foreground grid size-6 place-items-center rounded-md [&_svg]:size-4"
							trigger={<Plus />}
						>
							<ReviewPicker
								project={project}
								repositories={repositories}
								inside={inside}
								current={current}
								onCompare={(comparison) => {
									setStarting(false);
									onOpen(comparison);
								}}
							/>
						</PopoverSheet>
					</div>
				}
			>
				{t("reviewsSection.title")}
			</SidebarHeading>
			{reviews.length ? (
				<>
					{groups ? (
						groups.map(([repository, items]) => (
							<section key={repository} aria-label={repositoryName(repository)}>
								<p
									className={cn(heading, "flex items-baseline gap-1.5")}
									title={repository || undefined}
								>
									<span className="shrink-0">{repositoryName(repository)}</span>
									{folderOf(repository) ? (
										<span className="text-muted-foreground/70 min-w-0 truncate font-normal">
											{folderOf(repository)}
										</span>
									) : null}
								</p>
								<ul>{items.map(row)}</ul>
							</section>
						))
					) : listed.length ? (
						<ul aria-label={t("reviewsSection.title")}>{listed.map(row)}</ul>
					) : null}
					{archived.length ? (
						<div className="mt-2">
							<button
								type="button"
								aria-expanded={showArchived}
								onClick={() => setShowArchived((open) => !open)}
								className="text-muted-foreground hover:text-foreground flex w-full items-center gap-1.5 px-3 py-1.5 text-xs"
							>
								<ChevronRight
									className={cn("size-3.5 transition-transform", showArchived && "rotate-90")}
								/>
								<Archive className="size-3.5" />
								{t("reviewsView.showArchived", { count: archived.length })}
							</button>
							{showArchived ? (
								<ul aria-label={t("reviewsView.archived")}>{archived.map(row)}</ul>
							) : null}
						</div>
					) : null}
				</>
			) : (
				<div className="text-muted-foreground flex flex-col items-start gap-2 px-3 py-2 text-sm">
					<p>{t("reviewsView.empty")}</p>
					<button
						type="button"
						onClick={() => setStarting(true)}
						className="text-foreground hover:bg-accent/60 border-border flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium"
					>
						<Plus aria-hidden className="size-3.5" />
						{t("reviewsView.start")}
					</button>
				</div>
			)}
			<ConfirmDialog
				open={removing !== null}
				onOpenChange={(next) => !next && setRemoving(null)}
				title={t("reviewsView.removeDialog.title")}
				description={t("reviewsView.removeDialog.description", {
					count: removing?.comments ?? 0,
				})}
				action={t("reviewsView.removeDialog.action")}
				destructive
				onConfirm={() => {
					if (removing) void remove(removing.id).catch(toastRefusal);
					setRemoving(null);
				}}
			/>
		</div>
	);
}

/** A review in the list, laid out as a session is in the Sessions view. */
function ReviewRow({
	review,
	checkouts,
	repositoryName,
	compared,
	onOpen,
	onArchive,
	onRemove,
}: {
	review: Review;
	/** Its checkouts' paths: its own, then its parts'. */
	checkouts: string[];
	repositoryName: (path: string) => string;
	compared: string;
	onOpen: () => void;
	onArchive: () => void;
	onRemove: () => void;
}) {
	const { t } = useTranslation("reviews");
	const title = review.title ?? compared;
	// What it asks of you, as a session's dot says it needs you.
	const dot = review.unsent
		? "bg-warning"
		: review.questions
			? "bg-sky-500"
			: "border border-muted-foreground/60";
	const action =
		"text-muted-foreground hover:text-foreground hover:bg-accent grid size-8 place-items-center rounded-md outline-none md:size-7";
	return (
		<div className="group relative">
			<button
				type="button"
				onClick={onOpen}
				title={review.autoArchived ? t("reviewsView.autoArchivedTitle") : undefined}
				className={cn(
					"hover:bg-accent/60 focus-visible:ring-ring flex min-h-11 w-full items-start gap-2.5 py-1.5 pr-10 pl-4 text-left outline-none focus-visible:ring-1 focus-visible:ring-inset md:min-h-9",
					review.archived && "text-muted-foreground",
				)}
			>
				<span className={cn("mt-1.5 size-2 shrink-0 rounded-full", dot)} aria-hidden />
				<span className="min-w-0 flex-1">
					<span className="flex items-center gap-1.5 text-[0.8125rem]">
						<span className="truncate">{title}</span>
						{review.agent ? (
							<Bot
								aria-label={t("reviewsView.agent")}
								className="text-muted-foreground size-3 shrink-0"
							/>
						) : null}
					</span>
					<span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[0.6875rem]">
						<FolderGit2 aria-hidden className="size-3 shrink-0" />
						<span
							className="max-w-[60%] shrink-0 truncate"
							title={checkouts.map((path) => path || ".").join(", ")}
						>
							{formatList(checkouts.map(repositoryName), "unit")}
						</span>
						{review.title ? (
							<>
								<span aria-hidden>·</span>
								<span className="truncate font-mono">{compared}</span>
							</>
						) : null}
					</span>
					<span className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-[0.6875rem]">
						{review.comments ? (
							<span className="flex items-center gap-1">
								<MessageSquare aria-hidden className="size-3" />
								{t("reviewBar.comments", { count: review.comments })}
							</span>
						) : (
							<span>{t("reviewsView.noComments")}</span>
						)}
						{review.unsent ? (
							<span className="text-warning font-medium">
								{t("reviewBar.notSent", { count: review.unsent })}
							</span>
						) : null}
						{review.questions ? (
							<span className="flex items-center gap-1 font-medium text-sky-600 dark:text-sky-400">
								<CircleHelp aria-hidden className="size-3" />
								{t("reviewsView.questions", { count: review.questions })}
							</span>
						) : null}
						{review.archived ? (
							<span>
								{review.autoArchived
									? t("reviewsView.autoArchived")
									: t("reviewsView.archivedState")}
							</span>
						) : null}
					</span>
				</span>
				{/* Its actions take the time's place on hover and focus. */}
				<span className="text-muted-foreground min-w-6 shrink-0 text-right text-[0.6875rem] md:group-focus-within:invisible md:group-hover:invisible">
					{ago(review.updatedAt)}
				</span>
			</button>
			<div className="absolute top-1 right-1.5 flex items-center gap-0.5 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
				<button
					type="button"
					aria-label={t(review.archived ? "reviewsView.unarchive" : "reviewsView.archive", {
						title,
					})}
					title={t(review.archived ? "reviewsView.unarchiveTitle" : "reviewsView.archiveTitle")}
					onClick={onArchive}
					className={action}
				>
					{review.archived ? (
						<ArchiveRestore className="size-3.5" />
					) : (
						<Archive className="size-3.5" />
					)}
				</button>
				<button
					type="button"
					aria-label={t("reviewsView.remove")}
					title={t("reviewsView.remove")}
					onClick={onRemove}
					className={action}
				>
					<Trash2 className="size-3.5" />
				</button>
			</div>
		</div>
	);
}
