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
function partsNote(
	parts: readonly Comparison[],
	note: "partsNote" | "partsReviewNote" | "partsSubmitNote" = "partsNote",
): string {
	const lines = parts.map((comparison) =>
		t("reviews:agent.partLine", {
			...sides({ id: "", comparison }),
			diff: diffCommand({ comparison }),
		}),
	);
	return t(`reviews:agent.${note}`, { parts: lines.join("\n") });
}

/**
 * "src/a.rs:3" or "src/a.rs:3-5": where a comment is; "src/a.rs", a file as
 * a whole; "src/", a folder.
 */
export function commentPlace(comment: Pick<ReviewCommentDto, "path" | "startLine" | "endLine">) {
	if (comment.startLine === 0) return comment.path;
	return comment.startLine === comment.endLine
		? `${comment.path}:${comment.startLine}`
		: `${comment.path}:${comment.startLine}-${comment.endLine}`;
}

/** A comment sent to the review's session: where it is, with its lines. */
export interface SentComment {
	id: string;
	path: string;
	startLine: number;
	endLine: number;
	diff: string;
	body: string;
	/** The checkout it is in, a part's (in a review across several repositories). */
	repository?: string;
}

/**
 * Sends the person's comments to the review's session, with what it needs
 * to work through them: the review, where each comment is and its lines.
 * It works out from each one's words whether it asks or requests, and
 * replies to each.
 */
export function submitPrompt(review: AskedReview, comments: readonly SentComment[]): string {
	const values = { ...sides(review), id: review.id, diff: diffCommand(review) };
	const items = comments.map((comment, index) => {
		const place = comment.path
			? `${comment.repository ? `\`${comment.repository}\` ` : ""}${commentPlace(comment)}`
			: t("reviews:agent.onReview");
		const lines = [t("reviews:agent.commentLine", { at: index + 1, comment: comment.id, place })];
		const diff = comment.diff.trimEnd();
		if (diff) lines.push("```diff", diff, "```");
		lines.push(`> ${comment.body.trim().replaceAll("\n", "\n> ")}`);
		return lines.join("\n");
	});
	const prompt = t("reviews:agent.submitPrompt", {
		...values,
		count: comments.length,
		comments: items.join("\n\n"),
	});
	return review.parts?.length
		? `${prompt}\n\n${partsNote(review.parts, "partsSubmitNote")}`
		: prompt;
}

/** Asks the agent to review the changes itself, leaving its comments on the review. */
export function reviewPrompt(review: AskedReview): string {
	const prompt = t("reviews:agent.reviewPrompt", {
		...sides(review),
		id: review.id,
		diff: diffCommand(review),
	});
	return review.parts?.length
		? `${prompt}\n\n${partsNote(review.parts, "partsReviewNote")}`
		: prompt;
}

/** Whether the agent replied to a comment yet. */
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

/** Whether a comment is on a folder (its path ends in `/`), not a file. */
export function onFolder(comment: Pick<ReviewCommentDto, "path">): boolean {
	return comment.path.endsWith("/");
}

/** What Files changed shows: every file, or those the filters let through. */
export interface FileFilters {
	/** The repositories shown, by their comparison's key (none: every one). */
	repositories: readonly string[];
	/** The extensions shown, as `extensionOf` names them (none: every one). */
	extensions: readonly string[];
	/** The statuses shown, `added`, `modified`… (none: every one). */
	statuses: readonly string[];
	/** Only files with comments. */
	commented: boolean;
	/** Only files not ticked Viewed. */
	unviewed: boolean;
}

export const NO_FILTERS: FileFilters = {
	repositories: [],
	extensions: [],
	statuses: [],
	commented: false,
	unviewed: false,
};

/** How many filters are on. */
export function filterCount(filters: FileFilters): number {
	return (
		filters.repositories.length +
		filters.extensions.length +
		filters.statuses.length +
		(filters.commented ? 1 : 0) +
		(filters.unviewed ? 1 : 0)
	);
}

/** A file's extension, lower case, as a filter names it: `.ts`, or `""` for none. */
export function extensionOf(path: string): string {
	const name = path.split("/").at(-1) ?? "";
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

/** Whether a file of the review passes the filters. */
export function passes(
	filters: FileFilters,
	file: { repository: string; path: string; status: string; viewed: boolean; comments: number },
): boolean {
	if (filters.repositories.length && !filters.repositories.includes(file.repository)) return false;
	if (filters.extensions.length && !filters.extensions.includes(extensionOf(file.path)))
		return false;
	if (filters.statuses.length && !filters.statuses.includes(file.status)) return false;
	if (filters.commented && !file.comments) return false;
	if (filters.unviewed && file.viewed) return false;
	return true;
}
