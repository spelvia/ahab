import { cn } from "cn";
import {
	Bot,
	CircleHelp,
	FolderGit2,
	GitCompareArrows,
	MessageSquare,
	Plus,
	Trash2,
} from "lucide-react";
import { useState } from "react";

import type { Comparison } from "@/modules/projects";
import { useRemoveReview } from "@/modules/reviews/review/api";
import { ReviewPicker } from "@/modules/reviews/review/components/review-picker";
import { type Review, useReviews } from "@/modules/reviews/review/hooks";
import type { GitRepository, Project } from "@/shared/api/generated/ahab.schemas";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { IconButton } from "@/shared/ui/icon-button";
import { PopoverSheet } from "@/shared/ui/popover-sheet";
import { SidebarHeading } from "@/shared/ui/sidebar-heading";
import { toastRefusal } from "@/shared/ui/toast";

/** What a review asks of you: comments to send, or questions the agent owes. */
const waiting = (review: Review) => review.unsent > 0 || review.questions > 0;

/** How many of the project's reviews ask something of you (the Reviews icon's count). */
export function useWaitingReviews(projectId: string | undefined): number {
	return useReviews(projectId).filter(waiting).length;
}

/**
 * The project's reviews, a view of their own: each comparison reviewed,
 * its summary's title, its comments and open questions; one opens again
 * where it was. A new one starts from the heading's +.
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
	const [starting, setStarting] = useState(false);
	const [removing, setRemoving] = useState<Review | null>(null);
	return (
		<div className="flex min-h-full flex-col">
			<SidebarHeading
				action={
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
				}
			>
				{t("reviewsSection.title")}
			</SidebarHeading>
			{reviews.length ? (
				<ul aria-label={t("reviewsSection.title")} className="flex flex-col gap-1 px-2 pb-2">
					{reviews.map((review) => (
						<li key={review.key}>
							<ReviewRow
								review={review}
								onOpen={() => onOpen(review.comparison)}
								onRemove={() => setRemoving(review)}
							/>
						</li>
					))}
				</ul>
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

function ReviewRow({
	review,
	onOpen,
	onRemove,
}: {
	review: Review;
	onOpen: () => void;
	onRemove: () => void;
}) {
	const { t } = useTranslation("reviews");
	const { base, head, name, repository } = review.comparison;
	const compared = `${base} ← ${head ?? t("compareView.filesAsTheyAre", { name })}`;
	return (
		<div className="group border-border hover:bg-accent/40 relative rounded-md border">
			<button
				type="button"
				onClick={onOpen}
				className="flex w-full min-w-0 flex-col gap-0.5 px-2 py-1.5 pr-7 text-left"
			>
				<span className="flex min-w-0 items-center gap-1.5">
					<GitCompareArrows aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
					<span
						className={cn(
							"truncate",
							review.title ? "text-heading text-sm font-medium" : "font-mono text-xs",
						)}
					>
						{review.title ?? compared}
					</span>
				</span>
				{review.title || repository ? (
					<span className="text-muted-foreground truncate pl-5 font-mono text-[0.6875rem]">
						{repository ? `${repository} · ` : ""}
						{compared}
					</span>
				) : null}
				<span className="text-muted-foreground flex flex-wrap items-center gap-x-2 pl-5 text-[0.6875rem]">
					{review.comments ? (
						<span className="flex items-center gap-1">
							<MessageSquare aria-hidden className="size-3" />
							{t("reviewBar.comments", { count: review.comments })}
						</span>
					) : (
						<span>{t("reviewsView.noComments")}</span>
					)}
					{review.unsent ? (
						<span className="font-medium text-amber-600 dark:text-amber-400">
							{t("reviewBar.notSent", { count: review.unsent })}
						</span>
					) : null}
					{review.questions ? (
						<span className="flex items-center gap-1 font-medium text-sky-600 dark:text-sky-400">
							<CircleHelp aria-hidden className="size-3" />
							{t("reviewsView.questions", { count: review.questions })}
						</span>
					) : null}
					{review.repositories.length ? (
						<span
							className="flex items-center gap-1"
							title={[repository || ".", ...review.repositories].join(", ")}
						>
							<FolderGit2 aria-hidden className="size-3" />
							{t("reviewsView.repositories", { count: review.repositories.length + 1 })}
						</span>
					) : null}
					{review.agent ? <Bot aria-label={t("reviewsView.agent")} className="size-3" /> : null}
					<span className="ml-auto">{ago(review.updatedAt)}</span>
				</span>
			</button>
			<IconButton
				label={t("reviewsView.remove")}
				onClick={onRemove}
				className="absolute top-1 right-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
			>
				<Trash2 />
			</IconButton>
		</div>
	);
}
