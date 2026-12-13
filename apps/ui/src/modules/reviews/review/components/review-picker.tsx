import { FolderGit2, GitCompareArrows, Layers } from "lucide-react";
import { useState } from "react";

import {
	type Comparison,
	CompareForm,
	repositoryCards,
	useWorktrees,
	withOwn,
} from "@/modules/projects";
import type { GitRepository, Project } from "@/shared/api/generated/ahab.schemas";
import type { ChatTarget } from "@/shared/chat-context/context";
import { useTranslation } from "@/shared/i18n";
import { usePhone } from "@/shared/media";
import { Picker } from "@/shared/ui/picker";

const field =
	"border-input bg-background w-full max-w-none border [&>span]:flex-1 [&>span]:text-left";

/**
 * Starting a review (from a chat, or a task), in a popover by its button: which
 * repository or worktree, the two sides and how to compare them. The
 * comparison opens with its comments going to `session`.
 */
export function ReviewPicker({
	project,
	repositories: nested,
	inside,
	current,
	session,
	title,
	initialHead,
	onCompare,
}: {
	project: Project;
	/** The repositories inside the project's folder (nested in it, when it is one). */
	repositories: GitRepository[];
	/** The project's folder is a repository itself. */
	inside: boolean;
	/** The checkout the Git panel and status bar are on, to start from. */
	current?: string;
	/** The chat its comments go to; absent, it is chosen when they are sent. */
	session?: ChatTarget;
	/** Its heading; starting a review, by default. Given, the repository is always named. */
	title?: string;
	/** The side to compare, where the repository has it (a review's branch, in another repository). */
	initialHead?: string;
	onCompare: (comparison: Comparison) => void;
}) {
	const { t } = useTranslation("reviews");
	// A phone's sheet titles it already.
	const phone = usePhone();
	const cards = repositoryCards(
		withOwn(nested, inside, { path: "", branch: null, repository: "", kind: "project" }),
	);
	const start =
		cards.find((card) => card.checkouts.some((checkout) => checkout.path === current)) ?? cards[0];
	const [repository, setRepository] = useState(start?.repository);
	const [checkout, setCheckout] = useState<string | undefined>(
		start?.checkouts.some((item) => item.path === current) ? current : start?.repository,
	);
	const worktrees = useWorktrees(project.id, repository);
	const checkouts = worktrees.data?.items ?? [];
	return (
		<div className="flex flex-col gap-3 text-sm">
			{phone ? null : (
				<p className="text-heading flex items-center gap-2 font-semibold">
					<GitCompareArrows aria-hidden className="text-muted-foreground size-4 shrink-0" />
					{title ?? t("review.title")}
				</p>
			)}
			{cards.length > 1 || checkouts.length > 1 || title !== undefined ? (
				<div className="grid grid-cols-[4.5rem_1fr] items-center gap-x-2 gap-y-1.5 text-xs">
					{cards.length > 1 || title !== undefined ? (
						<>
							<span className="text-muted-foreground">{t("review.repository")}</span>
							<Picker
								label={t("review.repository")}
								value={repository}
								options={cards.map((card) => ({
									value: card.repository,
									label: card.name || project.name,
									note: card.repository !== card.name ? card.repository : undefined,
									icon: <FolderGit2 className="size-3.5" />,
								}))}
								onChange={(next) => {
									setRepository(next);
									setCheckout(next);
								}}
								className={field}
							/>
						</>
					) : null}
					{checkouts.length > 1 ? (
						<>
							<span className="text-muted-foreground">{t("review.checkout")}</span>
							<Picker
								label={t("review.checkout")}
								value={checkout ?? ""}
								options={checkouts.map((item) => ({
									value: item.path,
									label: item.path || t("compareView.projectFolder"),
									note: item.branch ?? undefined,
									icon: <Layers className="size-3.5" />,
								}))}
								onChange={(next) => setCheckout(next || undefined)}
								className={field}
							/>
						</>
					) : null}
				</div>
			) : null}
			<CompareForm
				key={checkout ?? ""}
				bare
				project={project}
				checkout={checkout || undefined}
				checkoutName={checkout || project.name}
				initialHead={initialHead}
				onCompare={(comparison) => onCompare({ ...comparison, session })}
			/>
		</div>
	);
}
