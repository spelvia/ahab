import { cn } from "cn";
import {
	Archive,
	ArchiveRestore,
	Bot,
	ChevronDown,
	ChevronRight,
	FileCode2,
	FileText,
	Folder,
	GitBranch,
	GitCommitHorizontal,
	MessageSquare,
	Pencil,
	Send,
	Sparkles,
	Trash2,
	UserRound,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { Comparison } from "@/modules/projects";
import { useChangeReview } from "@/modules/reviews/review/api";
import type { useReviewNotes } from "@/modules/reviews/review/hooks";
import {
	answered,
	checkoutName,
	commentPlace,
	onFolder,
	reviewPrompt,
	summaryPrompt,
} from "@/modules/reviews/review/model";
import type {
	GitCommit,
	ReviewCommentDto,
	ReviewDto,
	ReviewEventDto,
	ReviewReplyDto,
} from "@/shared/api/generated/ahab.schemas";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import { rememberReviewSummaryFolded, reviewSummaryFolded } from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";
import { Markdown } from "@/shared/ui/markdown";
import { toastRefusal } from "@/shared/ui/toast";

/** What the Activity does with a review's comments. */
export type OverviewNotes = Pick<
	ReturnType<typeof useReviewNotes>,
	"items" | "reply" | "remove" | "removeReply"
>;

/** A review's counts across every repository. */
export interface ReviewTotals {
	commits: number;
	repositories: number;
	files: number;
	added: number;
	removed: number;
	/** Files ticked Viewed. */
	viewed: number;
}

/** A commit of the review, with the checkout it is in (a part's, across several repositories). */
export interface ActivityCommit {
	commit: GitCommit;
	repository?: string;
}

/** One entry of the timeline, at its time (ms). */
type Entry =
	| { type: "started"; at: number }
	| { type: "commits"; at: number; commits: ActivityCommit[] }
	| { type: "comment"; at: number; comment: ReviewCommentDto }
	| { type: "event"; at: number; event: ReviewEventDto; count: number };

/** Comments sent together (one submit) show as one entry: within a minute, to the same chat. */
const TOGETHER = 60_000;

/**
 * The timeline, oldest first: the review started, its commits (those in a
 * row as one entry), its comments with their replies, and what happened to
 * it (summary written, base changed, comments sent).
 */
function timeline(
	review: Pick<ReviewDto, "createdAt"> | undefined,
	comments: readonly ReviewCommentDto[],
	events: readonly ReviewEventDto[],
	commits: readonly ActivityCommit[],
): Entry[] {
	const items: Entry[] = [
		...comments.map((comment) => ({
			type: "comment" as const,
			at: Date.parse(comment.createdAt),
			comment,
		})),
		...events.map((event) => ({
			type: "event" as const,
			at: Date.parse(event.createdAt),
			event,
			count: 1,
		})),
		...commits.map(({ commit, repository }) => ({
			type: "commits" as const,
			at: commit.time * 1000,
			commits: [{ commit, repository }],
		})),
	];
	if (review) items.push({ type: "started", at: Date.parse(review.createdAt) });
	items.sort((a, b) => a.at - b.at);
	const entries: Entry[] = [];
	for (const item of items) {
		const last = entries.at(-1);
		if (item.type === "commits" && last?.type === "commits") {
			last.commits.push(...item.commits);
			last.at = item.at;
			continue;
		}
		if (
			item.type === "event" &&
			item.event.kind === "sent" &&
			last?.type === "event" &&
			last.event.kind === "sent" &&
			last.event.data.to === item.event.data.to &&
			item.at - last.at < TOGETHER
		) {
			last.count += 1;
			continue;
		}
		entries.push(item);
	}
	return entries;
}

/**
 * A review as a merge request shows it: what it compares, the summary of
 * its changes (written by its agent or by hand), the agents behind them,
 * and its activity as it grows: commits, comments with their replies and
 * what happened to it; at the bottom, a comment on the review as a whole.
 */
export function ReviewOverview({
	review,
	comparison,
	totals,
	git,
	notes,
	events,
	commits,
	outdated,
	onAsk,
	onComment,
	onJump,
	parts,
	partOf,
	contributors,
}: {
	review: ReviewDto | undefined;
	/** The agent sessions behind its changes, as the app shows them (a task's). */
	contributors?: React.ReactNode;
	comparison: Comparison;
	/** Its other repositories' comparisons, a review across several. */
	parts?: readonly Comparison[];
	/** The comparison of the part a comment is on (absent: the review's own). */
	partOf?: (comment: ReviewCommentDto) => Comparison | undefined;
	/** Its counts across every repository, once read. */
	totals?: ReviewTotals;
	/** Its repositories and their branches, as the window shows them. */
	git?: React.ReactNode;
	notes: OverviewNotes;
	/** What happened to it besides comments, in order. */
	events: readonly ReviewEventDto[];
	/** Its commits, its parts' too. */
	commits: readonly ActivityCommit[];
	/** The comments whose file changed since they were written. */
	outdated?: ReadonlySet<string>;
	/** Sends `text` to the review's session. */
	onAsk: (text: string) => void;
	/** Writes a comment on the review as a whole (`now`: sent at once). */
	onComment: (body: string, now: boolean) => Promise<boolean>;
	/** Shows a comment on lines where it is, in Files changed. */
	onJump: (id: string) => void;
}) {
	const { t } = useTranslation("reviews");
	// Asked the agent to review the changes: a note until its first comment comes.
	const [reviewAskedAt, setReviewAskedAt] = useState<number>();
	const comments = notes.items;
	const asked = review ? { id: review.id, comparison, parts } : undefined;
	const reviewing = reviewAskedAt !== undefined && comments.length <= reviewAskedAt;
	const entries = useMemo(
		() => timeline(review, comments, events, commits),
		[review, comments, events, commits],
	);
	return (
		<div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-5">
			<header className="flex flex-col gap-1.5">
				<h2 className="text-heading text-lg font-semibold text-balance">
					{review?.name ?? comparison.name}
				</h2>
				{totals ? (
					<p className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
						<span>{t("compareView.commits", { count: totals.commits })}</span>
						{totals.repositories > 1 ? (
							<span>{t("compareView.repositories", { count: totals.repositories })}</span>
						) : null}
						<span>{t("compareView.files", { count: totals.files })}</span>
						<span className="font-mono tabular-nums">
							<span className="text-success">+{totals.added}</span>{" "}
							<span className="text-destructive">−{totals.removed}</span>
						</span>
						{totals.files ? (
							<span>{t("overview.viewed", { viewed: totals.viewed, count: totals.files })}</span>
						) : null}
					</p>
				) : null}
			</header>
			<Summary
				review={review}
				onGenerate={asked ? (guide) => onAsk(summaryPrompt(asked, guide)) : undefined}
			/>
			{git}
			{contributors}
			<section aria-labelledby="review-activity" className="flex flex-col gap-3">
				<div className="flex flex-wrap items-center gap-2">
					<h3 id="review-activity" className="text-heading mr-auto text-sm font-semibold">
						{t("overview.activity")}
					</h3>
					{asked ? (
						<Button
							variant="outline"
							size="xs"
							title={t("overview.reviewWithAgentHint")}
							onClick={() => {
								setReviewAskedAt(comments.length);
								onAsk(reviewPrompt(asked));
							}}
						>
							<Bot />
							{t("overview.reviewWithAgent")}
						</Button>
					) : null}
				</div>
				{reviewing ? (
					<p className="text-muted-foreground flex items-center gap-1.5 text-xs">
						<Bot aria-hidden className="size-3.5" />
						{t("overview.reviewAsked")}
					</p>
				) : null}
				<ol className="border-border relative ml-3 flex flex-col gap-3 border-l pl-5">
					{entries.map((entry) => (
						<li key={entryKey(entry)} className="relative">
							{entry.type === "comment" ? (
								<>
									<Dot>
										<MessageSquare className="size-3" />
									</Dot>
									<CommentCard
										comment={entry.comment}
										repository={partOf?.(entry.comment)?.repository}
										outdated={outdated?.has(entry.comment.id) ?? false}
										onJump={
											entry.comment.path && !onFolder(entry.comment)
												? () => onJump(entry.comment.id)
												: undefined
										}
										onReply={(body) => notes.reply(entry.comment.id, body)}
										onRemove={() => notes.remove(entry.comment.id)}
										onRemoveReply={notes.removeReply}
									/>
								</>
							) : (
								<Happened entry={entry} comparison={comparison} />
							)}
						</li>
					))}
				</ol>
				{comments.length === 0 ? (
					<p className="text-muted-foreground text-sm text-pretty">{t("overview.noComments")}</p>
				) : null}
				{review ? <Composer onComment={onComment} /> : null}
			</section>
		</div>
	);
}

function entryKey(entry: Entry): string {
	switch (entry.type) {
		case "started":
			return "started";
		case "commits":
			return `commits-${entry.commits[0]?.commit.hash ?? entry.at}`;
		case "comment":
			return entry.comment.id;
		case "event":
			return entry.event.id;
	}
}

/** The mark of an entry on the timeline's line. */
function Dot({ children, tone }: { children: React.ReactNode; tone?: "agent" }) {
	return (
		<span
			aria-hidden
			className={cn(
				"border-border absolute top-1 -left-[1.95rem] grid size-5 place-items-center rounded-full border",
				tone === "agent" ? "bg-primary/10 text-primary" : "bg-background text-muted-foreground",
			)}
		>
			{children}
		</span>
	);
}

/** An entry that is not a comment: the start, commits, or an event. */
function Happened({
	entry,
	comparison,
}: {
	entry: Exclude<Entry, { type: "comment" }>;
	comparison: Comparison;
}) {
	const { t } = useTranslation("reviews");
	if (entry.type === "started")
		return (
			<Line icon={<GitBranch className="size-3" />} at={entry.at}>
				{t("overview.started", {
					base: comparison.base,
					head: comparison.head ?? comparison.name,
				})}
			</Line>
		);
	if (entry.type === "commits") return <CommitsEntry entry={entry} />;
	const { event } = entry;

	const data = event.data as Record<string, unknown>;
	const text = (key: string) => (typeof data[key] === "string" ? (data[key] as string) : "");
	const what = (() => {
		switch (event.kind) {
			case "summary":
				return data.written === false
					? t("overview.event.summaryCleared")
					: t("overview.event.summaryWritten");
			case "renamed":
				return t("overview.event.renamed", { from: text("from"), to: text("to") });
			case "base":
				return t("overview.event.base", { from: text("from"), to: text("to") });
			case "part": {
				const path = data.added === undefined ? text("removed") : text("added");
				const repository = checkoutName(path) || t("compareView.projectFolder");
				return data.added === undefined
					? t("overview.event.partRemoved", { repository })
					: t("overview.event.partAdded", { repository });
			}
			case "archived":
				return event.actor === "ahab"
					? t("overview.event.autoArchived")
					: t("overview.event.archived");
			case "unarchived":
				return t("overview.event.unarchived");
			case "sent":
				return t("overview.event.sent", { count: entry.count, to: text("to") });
			default:
				return event.kind;
		}
	})();
	const icon =
		event.kind === "summary" ? (
			<FileText className="size-3" />
		) : event.kind === "sent" ? (
			<Send className="size-3" />
		) : event.kind === "archived" ? (
			<Archive className="size-3" />
		) : event.kind === "unarchived" ? (
			<ArchiveRestore className="size-3" />
		) : event.kind === "part" ? (
			<Folder className="size-3" />
		) : (
			<GitBranch className="size-3" />
		);
	return (
		<Line icon={icon} at={entry.at} agent={event.actor === "agent"}>
			<span className="text-foreground font-medium">
				{event.actor === "agent"
					? t("overview.actor.agent")
					: event.actor === "ahab"
						? t("overview.actor.ahab")
						: t("overview.actor.person")}
			</span>{" "}
			{what}
		</Line>
	);
}

/** Commits in a row beyond which the rest folds, as a merge request's do. */
const COMMITS_SHOWN = 5;

/** Commits in a row: the first few, the rest a click away. */
function CommitsEntry({ entry }: { entry: Extract<Entry, { type: "commits" }> }) {
	const { t } = useTranslation("reviews");
	const [all, setAll] = useState(false);
	const shown = all ? entry.commits : entry.commits.slice(0, COMMITS_SHOWN);
	const hidden = entry.commits.length - shown.length;
	return (
		<div className="flex flex-col gap-1">
			<Line icon={<GitCommitHorizontal className="size-3" />} at={entry.at}>
				{t("overview.commits", { count: entry.commits.length })}
			</Line>
			<ul className="flex flex-col gap-0.5">
				{shown.map(({ commit, repository }) => (
					<li
						key={`${repository ?? ""}:${commit.hash}`}
						className="flex min-w-0 items-center gap-2 text-xs"
					>
						<span className="text-muted-foreground shrink-0 font-mono">{commit.short}</span>
						{repository ? (
							<span className="text-muted-foreground shrink-0 font-mono">
								{checkoutName(repository)}
							</span>
						) : null}
						<span className="min-w-0 truncate">{commit.subject}</span>
					</li>
				))}
			</ul>
			{hidden > 0 || (all && entry.commits.length > COMMITS_SHOWN) ? (
				<button
					type="button"
					onClick={() => setAll(!all)}
					aria-expanded={all}
					className="text-primary w-fit text-xs hover:underline"
				>
					{all ? t("overview.hideCommits") : t("overview.showCommits", { count: hidden })}
				</button>
			) : null}
		</div>
	);
}

/** One line of the timeline: what happened, and when. */
function Line({
	icon,
	at,
	agent,
	children,
}: {
	icon: React.ReactNode;
	at: number;
	agent?: boolean;
	children: React.ReactNode;
}) {
	return (
		<p className="text-muted-foreground flex min-h-5 flex-wrap items-center gap-x-2 text-xs">
			<Dot tone={agent ? "agent" : undefined}>{icon}</Dot>
			<span className="min-w-0">{children}</span>
			<span className="opacity-70">{ago(at)}</span>
		</p>
	);
}

/** A comment on the review as a whole, at the bottom of its activity. */
function Composer({ onComment }: { onComment: (body: string, now: boolean) => Promise<boolean> }) {
	const { t } = useTranslation("reviews");
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const submit = (now: boolean) => {
		if (!text.trim() || sending) return;
		setSending(true);
		void onComment(text.trim(), now)
			.then((done) => {
				if (done) setText("");
			})
			.finally(() => setSending(false));
	};
	return (
		<div className="border-border bg-card flex flex-col gap-2 rounded-lg border p-2">
			<textarea
				value={text}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
						event.preventDefault();
						submit(false);
					}
				}}
				rows={3}
				placeholder={t("overview.composer")}
				aria-label={t("overview.composerLabel")}
				className="bg-background focus-visible:ring-ring w-full resize-y rounded-md px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2"
			/>
			<div className="flex justify-end gap-2">
				<Button
					variant="outline"
					size="xs"
					onClick={() => submit(true)}
					disabled={!text.trim() || sending}
					title={t("reviewBar.commentNowHint")}
				>
					<Send />
					{t("reviewBar.commentNow")}
				</Button>
				<Button size="xs" onClick={() => submit(false)} disabled={!text.trim() || sending}>
					{t("reviewBar.addToReview")}
				</Button>
			</div>
		</div>
	);
}

/**
 * The summary, as a merge request's description: click it to edit it in
 * place; while editing, the AI button asks the review's agent to write it
 * (or rewrite it), with what was typed as its notes.
 */
function Summary({
	review,
	onGenerate,
}: {
	review: ReviewDto | undefined;
	/** Asks the agent to write the summary; `notes`: what was typed to start from. */
	onGenerate?: (notes?: string) => void;
}) {
	const { t } = useTranslation("reviews");
	const change = useChangeReview();
	const [editing, setEditing] = useState<string>();
	const [saving, setSaving] = useState(false);
	// Asked when the summary was this; it shows a note until it changes.
	const [askedAt, setAskedAt] = useState<string | null>();
	const [folded, setFolded] = useState(reviewSummaryFolded);
	const fold = (value: boolean) => {
		setFolded(value);
		rememberReviewSummaryFolded(value);
	};
	const summary = review?.summary ?? undefined;
	const waiting = askedAt !== undefined && askedAt === (summary?.updatedAt ?? null);
	const edit = () => {
		if (!review || editing !== undefined) return;
		fold(false);
		setEditing(summary?.body ?? "");
	};
	const generate = () => {
		if (!onGenerate || editing === undefined) return;
		const notes = editing.trim();
		setAskedAt(summary?.updatedAt ?? null);
		setEditing(undefined);
		onGenerate(notes && notes !== summary?.body ? notes : undefined);
	};
	const save = () => {
		if (!review || editing === undefined) return;
		setSaving(true);
		change(review.id, { summary: editing })
			.then(() => setEditing(undefined), toastRefusal)
			.finally(() => setSaving(false));
	};
	return (
		<section
			aria-labelledby="review-summary"
			className="border-border bg-card flex flex-col rounded-lg border"
		>
			<header
				className={cn(
					"border-border flex min-h-10 items-center gap-2 px-1.5 py-1.5",
					!folded && "border-b",
				)}
			>
				<button
					type="button"
					onClick={() => fold(!folded)}
					aria-expanded={!folded}
					title={folded ? t("overview.unfoldSummary") : t("overview.foldSummary")}
					className="hover:bg-accent/60 mr-auto flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5"
				>
					{folded ? (
						<ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
					) : (
						<ChevronDown aria-hidden className="text-muted-foreground size-4 shrink-0" />
					)}
					<h3 id="review-summary" className="text-heading text-sm font-semibold">
						{t("overview.summary")}
					</h3>
				</button>
				{summary && editing === undefined ? (
					<span className="text-muted-foreground pr-1.5 text-xs">
						{t("overview.updated", { when: ago(summary.updatedAt) })}
					</span>
				) : null}
			</header>
			{folded && editing === undefined ? null : editing !== undefined ? (
				<div className="flex flex-col gap-2 p-3">
					<textarea
						value={editing}
						onChange={(event) => setEditing(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save();
							if (event.key === "Escape") setEditing(undefined);
						}}
						// oxlint-disable-next-line jsx-a11y/no-autofocus -- opened by clicking the summary
						autoFocus
						rows={10}
						placeholder={t("overview.summaryPlaceholder")}
						aria-label={t("overview.summary")}
						className="border-input bg-background focus-visible:ring-ring min-h-40 w-full resize-y rounded-md border px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2"
					/>
					<div className="flex flex-wrap items-center gap-2">
						{onGenerate ? (
							<Button variant="outline" size="sm" onClick={generate} title={t("overview.aiHint")}>
								<Sparkles />
								{summary ? t("overview.aiUpdate") : t("overview.aiWrite")}
							</Button>
						) : null}
						<span className="ml-auto flex gap-2">
							<Button variant="ghost" size="sm" onClick={() => setEditing(undefined)}>
								{t("actions.cancel", { ns: "common" })}
							</Button>
							<Button size="sm" onClick={save} disabled={saving}>
								{t("actions.save", { ns: "common" })}
							</Button>
						</span>
					</div>
				</div>
			) : (
				// The whole summary is what opens it for editing; its links still lead away.
				// oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- the button inside is the keyboard's way in
				<div
					onClick={(event) => {
						if (!(event.target as HTMLElement).closest("a, button")) edit();
					}}
					className={cn("group relative px-4 py-3", review && "hover:bg-accent/30 cursor-text")}
				>
					{summary ? (
						<SummaryText body={summary.body} />
					) : (
						<p className="text-muted-foreground text-sm text-pretty">{t("overview.noSummary")}</p>
					)}
					{review ? (
						<button
							type="button"
							onClick={edit}
							aria-label={t("overview.edit")}
							title={t("overview.edit")}
							className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring absolute top-2 right-2 grid size-7 place-items-center rounded-md opacity-0 outline-none group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 max-md:opacity-100"
						>
							<Pencil className="size-3.5" />
						</button>
					) : null}
					{waiting ? (
						<p className="text-muted-foreground mt-3 flex items-center gap-1.5 text-xs">
							<Bot aria-hidden className="size-3.5" />
							{t("overview.asked")}
						</p>
					) : null}
				</div>
			)}
		</section>
	);
}

/**
 * A summary's text, cut at a height so the Overview stays short: faded out
 * at the bottom, with **Show all** (and **Show less**) when it runs longer.
 */
function SummaryText({ body }: { body: string }) {
	const { t } = useTranslation("reviews");
	const box = useRef<HTMLDivElement>(null);
	const [long, setLong] = useState(false);
	const [whole, setWhole] = useState(false);
	useEffect(() => {
		const element = box.current;
		if (!element || typeof ResizeObserver === "undefined") return;
		const measure = () => setLong(element.scrollHeight > SUMMARY_HEIGHT + 8);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element.firstElementChild ?? element);
		return () => observer.disconnect();
		// Its size, not its text, is what the observer follows.
	}, []);
	const cut = long && !whole;
	return (
		<div className="flex flex-col gap-1">
			<div
				ref={box}
				style={cut ? { maxHeight: SUMMARY_HEIGHT } : undefined}
				className={cn(
					"overflow-hidden",
					cut && "[mask-image:linear-gradient(to_bottom,black_70%,transparent)]",
				)}
			>
				<Markdown text={body} className="text-sm" />
			</div>
			{long ? (
				<button
					type="button"
					onClick={() => setWhole(!whole)}
					aria-expanded={whole}
					className="text-primary w-fit text-xs font-medium hover:underline"
				>
					{whole ? t("overview.summaryLess") : t("overview.summaryMore")}
				</button>
			) : null}
		</div>
	);
}

/** How tall a summary shows before **Show all**, in pixels (about twelve lines). */
const SUMMARY_HEIGHT = 240;

/** One comment: who wrote it, where, what was said, and its replies. */
function CommentCard({
	comment,
	repository,
	outdated,
	onJump,
	onReply,
	onRemove,
	onRemoveReply,
}: {
	comment: ReviewCommentDto;
	/** The checkout it is in, a part's (in a review across several repositories). */
	repository?: string;
	/** Its file changed since it was written. */
	outdated: boolean;
	onJump?: () => void;
	onReply: (body: string) => Promise<boolean>;
	onRemove: () => void;
	onRemoveReply: (id: string) => void;
}) {
	const { t } = useTranslation("reviews");
	const [replying, setReplying] = useState(false);
	const agent = comment.author === "agent";
	const place = comment.path ? (
		<span className="truncate">
			{repository ? `${checkoutName(repository)}/` : ""}
			{commentPlace(comment)}
		</span>
	) : null;
	return (
		<article
			id={`review-overview-${comment.id}`}
			className="border-border bg-card scroll-mt-3 overflow-hidden rounded-lg border"
		>
			<header className="bg-muted/40 border-border flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1.5 text-xs">
				<span
					className={cn(
						"flex items-center gap-1 font-medium",
						agent ? "text-primary" : "text-foreground",
					)}
				>
					{agent ? (
						<Bot aria-hidden className="size-3" />
					) : (
						<UserRound aria-hidden className="size-3" />
					)}
					{agent ? t("overview.agentAuthor") : t("overview.you")}
				</span>
				{onJump ? (
					<button
						type="button"
						onClick={onJump}
						title={t("overview.showInFiles")}
						className="hover:text-foreground text-muted-foreground flex min-w-0 items-center gap-1 font-mono hover:underline"
					>
						<FileCode2 aria-hidden className="size-3.5 shrink-0" />
						{place}
					</button>
				) : comment.path ? (
					<span className="text-muted-foreground flex min-w-0 items-center gap-1 font-mono">
						<Folder aria-hidden className="size-3.5 shrink-0" />
						{place}
					</span>
				) : (
					<span className="text-muted-foreground">{t("overview.onReview")}</span>
				)}
				{outdated ? (
					<span
						className="bg-muted text-muted-foreground rounded px-1.5 font-medium"
						title={t("overview.outdatedHint")}
					>
						{t("overview.outdated")}
					</span>
				) : null}
				<span className="text-muted-foreground ml-auto flex items-center gap-2">
					<Status comment={comment} />
					<span>{ago(comment.createdAt)}</span>
					<button
						type="button"
						onClick={onRemove}
						aria-label={t("overview.removeComment")}
						title={t("overview.removeComment")}
						className="hover:text-destructive grid size-6 place-items-center rounded"
					>
						<Trash2 className="size-3.5" />
					</button>
				</span>
			</header>
			{comment.diff ? <DiffQuote diff={comment.diff} /> : null}
			<div className="px-3 py-2.5">
				<Markdown text={comment.body} className="text-sm" />
			</div>
			{comment.replies.length ? (
				<ol className="border-border flex flex-col border-t">
					{comment.replies.map((reply) => (
						<li key={reply.id}>
							<ReplyItem reply={reply} onRemove={() => onRemoveReply(reply.id)} />
						</li>
					))}
				</ol>
			) : null}
			<footer className="border-border flex flex-col gap-2 border-t px-3 py-2">
				{replying ? (
					<ReplyBox
						onCancel={() => setReplying(false)}
						onSubmit={(body) =>
							onReply(body).then((done) => {
								if (done) setReplying(false);
								return done;
							})
						}
					/>
				) : (
					<div className="flex flex-wrap gap-1.5">
						<Button variant="ghost" size="xs" onClick={() => setReplying(true)}>
							<MessageSquare />
							{t("overview.reply")}
						</Button>
					</div>
				)}
			</footer>
		</article>
	);
}

/** The person's comment: pending, sent, or replied to by the agent. */
function Status({ comment }: { comment: ReviewCommentDto }) {
	const { t } = useTranslation("reviews");
	if (comment.author === "agent") return null;
	if (answered(comment))
		return <span className="text-success font-medium">{t("overview.answered")}</span>;
	// A question of before was asked of the agent as it was written.
	return comment.sentTo || comment.kind === "question" ? (
		<span
			className="text-success font-medium"
			title={comment.sentTo ? t("reviewBar.sentTo", { title: comment.sentTo }) : undefined}
		>
			{t("reviewBar.sent")}
		</span>
	) : (
		<span className="font-medium text-amber-600 dark:text-amber-400">{t("reviewBar.draft")}</span>
	);
}

/** The lines a comment is on, as their diff: at most a few, the rest folded. */
function DiffQuote({ diff }: { diff: string }) {
	const lines = diff.replace(/\n$/, "").split("\n");
	const shown = lines.slice(-8);
	return (
		<pre className="border-border bg-muted/20 overflow-x-auto border-b px-0 py-1 font-mono text-xs leading-5">
			{shown.map((line, index) => (
				<div
					// Lines of a quote never move.
					// oxlint-disable-next-line react/no-array-index-key
					key={index}
					className={cn(
						"px-3 whitespace-pre",
						line.startsWith("+") && "bg-success/10 text-success",
						line.startsWith("-") && "bg-destructive/10 text-destructive",
					)}
				>
					{line || " "}
				</div>
			))}
		</pre>
	);
}

function ReplyItem({ reply, onRemove }: { reply: ReviewReplyDto; onRemove: () => void }) {
	const { t } = useTranslation("reviews");
	const agent = reply.author === "agent";
	return (
		<div className={cn("group flex gap-2.5 px-3 py-2.5", agent && "bg-primary/[0.03]")}>
			<span
				aria-hidden
				className={cn(
					"mt-0.5 grid size-6 shrink-0 place-items-center rounded-full",
					agent ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
				)}
			>
				{agent ? <Bot className="size-3.5" /> : <UserRound className="size-3.5" />}
			</span>
			<div className="min-w-0 flex-1">
				<p className="text-muted-foreground flex items-center gap-2 text-xs">
					<span className="text-foreground font-medium">
						{agent ? t("overview.agentAuthor") : t("overview.you")}
					</span>
					<span>{ago(reply.createdAt)}</span>
					{agent ? null : (
						<button
							type="button"
							onClick={onRemove}
							aria-label={t("overview.removeReply")}
							title={t("overview.removeReply")}
							className="hover:text-destructive ml-auto grid size-5 place-items-center rounded opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
						>
							<Trash2 className="size-3" />
						</button>
					)}
				</p>
				<Markdown text={reply.body} className="text-sm" />
			</div>
		</div>
	);
}

function ReplyBox({
	onSubmit,
	onCancel,
}: {
	onSubmit: (body: string) => Promise<boolean>;
	onCancel: () => void;
}) {
	const { t } = useTranslation("reviews");
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const submit = () => {
		if (!text.trim() || sending) return;
		setSending(true);
		void onSubmit(text.trim()).finally(() => setSending(false));
	};
	return (
		<div className="flex flex-col gap-2">
			<textarea
				value={text}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit();
					if (event.key === "Escape") onCancel();
				}}
				// oxlint-disable-next-line jsx-a11y/no-autofocus -- opened by Reply
				autoFocus
				rows={3}
				placeholder={t("overview.replyPlaceholder")}
				aria-label={t("overview.reply")}
				className="border-input bg-background focus-visible:ring-ring w-full resize-y rounded-md border px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2"
			/>
			<div className="flex justify-end gap-2">
				<Button variant="ghost" size="xs" onClick={onCancel}>
					{t("actions.cancel", { ns: "common" })}
				</Button>
				<Button size="xs" onClick={submit} disabled={!text.trim() || sending}>
					{t("overview.reply")}
				</Button>
			</div>
		</div>
	);
}
