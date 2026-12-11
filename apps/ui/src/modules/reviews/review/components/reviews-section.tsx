import { GitCompareArrows, MessageSquare } from "lucide-react";

import { type Comparison, GitSection } from "@/modules/projects";
import { useReviews } from "@/modules/reviews/review/hooks";
import type { Project } from "@/shared/api/generated/ahab.schemas";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";

/**
 * Reviews in progress in this project: each comparison with comments,
 * kept on the server; one opens again where it was.
 */
export function ReviewsSection({
	project,
	onOpen,
}: {
	project: Project;
	onOpen: (comparison: Comparison) => void;
}) {
	const { t } = useTranslation("reviews");
	const reviews = useReviews(project.id);
	if (!reviews.length) return null;
	return (
		<GitSection title={t("reviewsSection.title")} count={reviews.length} icon={<MessageSquare />}>
			<div className="flex flex-col gap-1 px-2 pb-2">
				{reviews.map((review) => {
					const { unsent } = review;
					const { base, head, name } = review.comparison;
					return (
						<button
							key={review.key}
							type="button"
							onClick={() => onOpen(review.comparison)}
							className="border-border hover:bg-accent/40 flex min-w-0 flex-col gap-0.5 rounded-md border px-2 py-1.5 text-left"
						>
							<span className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
								<GitCompareArrows aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
								<span className="truncate">
									{base} ← {head ?? t("compareView.filesAsTheyAre", { name })}
								</span>
							</span>
							<span className="text-muted-foreground flex items-center gap-2 pl-5 text-[0.6875rem]">
								<span>{t("reviewBar.comments", { count: review.comments })}</span>
								{unsent ? (
									<span className="font-medium text-amber-600 dark:text-amber-400">
										{t("reviewBar.notSent", { count: unsent })}
									</span>
								) : (
									<span>{t("reviewBar.allSent")}</span>
								)}
								<span className="ml-auto">{ago(review.updatedAt)}</span>
							</span>
						</button>
					);
				})}
			</div>
		</GitSection>
	);
}
