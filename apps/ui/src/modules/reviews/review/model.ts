import type { Comparison } from "@/modules/projects";
import type { ReviewCommentDto } from "@/shared/api/generated/ahab.schemas";
import { t } from "@/shared/i18n";

/** The review an agent is asked about, as its prompts name it. */
export interface AskedReview {
	id: string;
	comparison: Comparison;
	/** Its other repositories' comparisons, a review across several. */
	parts?: readonly Comparison[];
}

/** The Git command that shows the review's changes, as a pull request shows them. */
function diffCommand({ comparison }: Pick<AskedReview, "comparison">): string {
	return comparison.head
		? `git diff ${comparison.base}...${comparison.head}`
		: `git diff ${comparison.base}`;
}

function sides({ comparison }: AskedReview) {
	return {
		base: comparison.base,
		head: comparison.head ?? t("reviews:compareView.filesAsTheyAre", { name: comparison.name }),
		checkout: comparison.repository || ".",
	};
}

/**
 * Asks the agent to read the changes and write (or rewrite) the review's
 * summary; `notes`, what the person typed, to start from.
 */
export function summaryPrompt(review: AskedReview, notes?: string): string {
	const values = { ...sides(review), id: review.id, diff: diffCommand(review) };
	const prompt = notes
		? t("reviews:agent.summaryFromNotesPrompt", {
				...values,
				notes: notes.replaceAll("\n", "\n> "),
			})
		: t("reviews:agent.summaryPrompt", values);
	return review.parts?.length ? `${prompt}\n\n${partsNote(review.parts)}` : prompt;
}

/** The other repositories of a review across several, for the agent to read too. */
function partsNote(parts: readonly Comparison[]): string {
	const lines = parts.map((comparison) =>
		t("reviews:agent.partLine", {
			...sides({ id: "", comparison }),
			diff: diffCommand({ comparison }),
		}),
	);
	return t("reviews:agent.partsNote", { parts: lines.join("\n") });
}

/** "src/a.rs:3" or "src/a.rs:3-5": where a comment is; "src/a.rs", a file as a whole. */
export function commentPlace(comment: Pick<ReviewCommentDto, "path" | "startLine" | "endLine">) {
	if (comment.startLine === 0) return comment.path;
	return comment.startLine === comment.endLine
		? `${comment.path}:${comment.startLine}`
		: `${comment.path}:${comment.startLine}-${comment.endLine}`;
}

/** Asks the agent to answer a question comment, as a reply to it. */
export function questionPrompt(
	review: AskedReview,
	comment: Pick<ReviewCommentDto, "id" | "path" | "startLine" | "endLine" | "body">,
): string {
	const values = {
		...sides(review),
		id: review.id,
		diff: diffCommand(review),
		comment: comment.id,
		body: comment.body.replaceAll("\n", "\n> "),
	};
	if (!comment.path) return t("reviews:agent.questionPrompt", values);
	return comment.startLine === 0
		? t("reviews:agent.questionOnFilePrompt", { ...values, place: comment.path })
		: t("reviews:agent.questionOnLinesPrompt", { ...values, place: commentPlace(comment) });
}

/** Asks the agent to review the changes itself, leaving its comments on the review. */
export function reviewPrompt(review: AskedReview): string {
	const prompt = t("reviews:agent.reviewPrompt", {
		...sides(review),
		id: review.id,
		diff: diffCommand(review),
	});
	return review.parts?.length ? `${prompt}\n\n${partsReviewNote(review.parts)}` : prompt;
}

/** The other repositories of a review across several, for the agent to review too. */
function partsReviewNote(parts: readonly Comparison[]): string {
	const lines = parts.map((comparison) =>
		t("reviews:agent.partLine", {
			...sides({ id: "", comparison }),
			diff: diffCommand({ comparison }),
		}),
	);
	return t("reviews:agent.partsReviewNote", { parts: lines.join("\n") });
}

/** Whether a question has an answer from the agent yet. */
export function answered(comment: Pick<ReviewCommentDto, "replies">): boolean {
	return comment.replies.some((reply) => reply.author === "agent");
}

/**
 * A checkout's name, as the Git view gives it: its folder's, not its whole
 * path within the project (none for the project's own folder).
 */
export function checkoutName(path: string | null | undefined): string {
	return path?.split("/").at(-1) ?? "";
}
