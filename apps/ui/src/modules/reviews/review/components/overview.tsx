import { cn } from "cn";
import {
	Bot,
	CircleHelp,
	FileCode2,
	MessageSquare,
	Pencil,
	Sparkles,
	Trash2,
	UserRound,
} from "lucide-react";
import { useState } from "react";

import type { Comparison } from "@/modules/projects";
import { useChangeReview } from "@/modules/reviews/review/api";
import type { useReviewAgent, useReviewNotes } from "@/modules/reviews/review/hooks";
import {
	answered,
	commentPlace,
	questionPrompt,
	summaryPrompt,
} from "@/modules/reviews/review/model";
import type {
	GitComparison,
	ReviewCommentDto,
	ReviewDto,
	ReviewReplyDto,
} from "@/shared/api/generated/ahab.schemas";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { Markdown } from "@/shared/ui/markdown";
import { toastRefusal } from "@/shared/ui/toast";

type Kind = "review" | "question";
type Filter = "all" | Kind;

/** What the Overview does with a review's comments. */
export type OverviewNotes = Pick<
	ReturnType<typeof useReviewNotes>,
	"items" | "write" | "reply" | "remove" | "removeReply"
>;
/** What the Overview asks of the review's agent. */
export type OverviewAgent = Pick<ReturnType<typeof useReviewAgent>, "chat" | "ask">;

/**
 * A review at a glance, as a merge request shows it: what it compares, the
 * summary of its changes (written by its agent or by hand), and every
 * comment with its replies: feedback and changes to make, and questions
 * for the agent about how the code works.
 */
export function ReviewOverview({
	review,
	comparison,
	data,
	notes,
	agent,
	onJump,
	onShowAgent,
}: {
	review: ReviewDto | undefined;
	comparison: Comparison;
	/** The comparison, once read: its commits, files and lines. */
	data: GitComparison | undefined;
	notes: OverviewNotes;
	agent: OverviewAgent;
	/** Shows a comment on lines where it is, in Files changed. */
	onJump: (id: string) => void;
	/** Brings the agent's chat into view (it is beside the Overview when there is room). */
	onShowAgent?: () => void;
}) {
	const { t } = useTranslation("reviews");
	const [filter, setFilter] = useState<Filter>("all");
	const comments = notes.items;
	const asked = review ? { id: review.id, comparison } : undefined;
	/** Asks the agent; without a chat yet, its start form holds the question. */
	const ask = (text: string) => {
		void agent.ask(text);
		if (!agent.chat) onShowAgent?.();
	};
	const counts = {
		all: comments.length,
		review: comments.filter((comment) => comment.kind !== "question").length,
		question: comments.filter((comment) => comment.kind === "question").length,
	};
	const shown = comments.filter(
		(comment) => filter === "all" || (filter === "question") === (comment.kind === "question"),
	);
	const head = comparison.head ?? t("compareView.filesAsTheyAre", { name: comparison.name });
	return (
		<div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-5">
			<header className="flex flex-col gap-1.5">
				<h2 className="text-heading text-lg font-semibold text-balance">
					{review?.name ?? comparison.name}
				</h2>
				<p className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
					<span className="font-mono">
						{comparison.base} ← {head}
					</span>
					{data ? (
						<>
							<span>{t("compareView.commits", { count: data.ahead })}</span>
							<span>{t("compareView.files", { count: data.files.length })}</span>
							<span className="font-mono tabular-nums">
								<span className="text-success">+{data.added}</span>{" "}
								<span className="text-destructive">−{data.removed}</span>
							</span>
						</>
					) : null}
				</p>
			</header>
			<Summary
				review={review}
				onGenerate={asked ? (guide) => ask(summaryPrompt(asked, guide)) : undefined}
			/>
			<section aria-labelledby="review-discussion" className="flex flex-col gap-3">
				<div className="flex flex-wrap items-center gap-2">
					<h3 id="review-discussion" className="text-heading mr-auto text-sm font-semibold">
						{t("overview.discussion")}
					</h3>
					<div role="tablist" className="bg-muted flex rounded-md p-0.5">
						{(["all", "review", "question"] as const).map((value) => (
							<button
								key={value}
								type="button"
								role="tab"
								aria-selected={filter === value}
								onClick={() => setFilter(value)}
								className={cn(
									"rounded px-2 py-0.5 text-xs font-medium",
									filter === value
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								{t(`overview.filter.${value}`)}{" "}
								<span className="tabular-nums opacity-70">{counts[value]}</span>
							</button>
						))}
					</div>
				</div>
				{shown.length === 0 ? (
					<p className="text-muted-foreground border-border rounded-lg border border-dashed p-4 text-center text-sm text-pretty">
						{comments.length === 0 ? t("overview.noComments") : t("overview.noneOfKind")}
					</p>
				) : (
					<ol className="flex flex-col gap-3">
						{shown.map((comment) => (
							<li key={comment.id}>
								<CommentCard
									comment={comment}
									onJump={comment.path ? () => onJump(comment.id) : undefined}
									onReply={(body) => notes.reply(comment.id, body)}
									onRemove={() => notes.remove(comment.id)}
									onRemoveReply={notes.removeReply}
									onAsk={
										asked && comment.kind === "question"
											? () => ask(questionPrompt(asked, comment))
											: undefined
									}
								/>
							</li>
						))}
					</ol>
				)}
				<Composer
					disabled={!review}
					onSubmit={async (body, kind) => {
						const written = await notes.write(body, kind);
						if (!written) return false;
						if (kind === "question" && asked) ask(questionPrompt(asked, written));
						return true;
					}}
				/>
			</section>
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
	const summary = review?.summary ?? undefined;
	const waiting = askedAt !== undefined && askedAt === (summary?.updatedAt ?? null);
	const edit = () => {
		if (review && editing === undefined) setEditing(summary?.body ?? "");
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
			<header className="border-border flex min-h-10 items-center gap-2 border-b px-3 py-1.5">
				<h3 id="review-summary" className="text-heading mr-auto text-sm font-semibold">
					{t("overview.summary")}
				</h3>
				{summary && editing === undefined ? (
					<span className="text-muted-foreground text-xs">
						{t("overview.updated", { when: ago(summary.updatedAt) })}
					</span>
				) : null}
			</header>
			{editing !== undefined ? (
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
						<Markdown text={summary.body} className="text-sm" />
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

/** One comment: what kind, where, what was said, and its replies. */
function CommentCard({
	comment,
	onJump,
	onReply,
	onRemove,
	onRemoveReply,
	onAsk,
}: {
	comment: ReviewCommentDto;
	onJump?: () => void;
	onReply: (body: string) => Promise<boolean>;
	onRemove: () => void;
	onRemoveReply: (id: string) => void;
	onAsk?: () => void;
}) {
	const { t } = useTranslation("reviews");
	const [replying, setReplying] = useState(false);
	const question = comment.kind === "question";
	return (
		<article
			id={`review-overview-${comment.id}`}
			className="border-border bg-card scroll-mt-3 overflow-hidden rounded-lg border"
		>
			<header className="bg-muted/40 border-border flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1.5 text-xs">
				<KindBadge kind={question ? "question" : "review"} />
				{onJump ? (
					<button
						type="button"
						onClick={onJump}
						title={t("overview.showInFiles")}
						className="hover:text-foreground text-muted-foreground flex min-w-0 items-center gap-1 font-mono hover:underline"
					>
						<FileCode2 aria-hidden className="size-3.5 shrink-0" />
						<span className="truncate">{commentPlace(comment)}</span>
					</button>
				) : (
					<span className="text-muted-foreground">{t("overview.onReview")}</span>
				)}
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
						{onAsk ? (
							<Button variant="ghost" size="xs" onClick={onAsk}>
								<Bot />
								{answered(comment) ? t("overview.askAgain") : t("overview.askAgent")}
							</Button>
						) : null}
					</div>
				)}
			</footer>
		</article>
	);
}

function KindBadge({ kind }: { kind: Kind }) {
	const { t } = useTranslation("reviews");
	return kind === "question" ? (
		<span className="bg-primary/10 text-primary flex items-center gap-1 rounded px-1.5 py-0.5 font-medium">
			<CircleHelp aria-hidden className="size-3" />
			{t("overview.kind.question")}
		</span>
	) : (
		<span className="flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-400">
			<MessageSquare aria-hidden className="size-3" />
			{t("overview.kind.review")}
		</span>
	);
}

/** A review comment: sent to a chat yet? A question: answered by the agent yet? */
function Status({ comment }: { comment: ReviewCommentDto }) {
	const { t } = useTranslation("reviews");
	if (comment.kind === "question")
		return answered(comment) ? (
			<span className="text-success font-medium">{t("overview.answered")}</span>
		) : (
			<span className="font-medium text-amber-600 dark:text-amber-400">
				{t("overview.unanswered")}
			</span>
		);
	return comment.sentTo ? (
		<span
			className="text-success font-medium"
			title={t("reviewBar.sentTo", { title: comment.sentTo })}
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

/** A comment on the review as a whole: feedback, or a question for the agent. */
function Composer({
	disabled,
	onSubmit,
}: {
	disabled: boolean;
	onSubmit: (body: string, kind: Kind) => Promise<boolean>;
}) {
	const { t } = useTranslation("reviews");
	const [kind, setKind] = useState<Kind>("review");
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const submit = () => {
		if (!text.trim() || sending || disabled) return;
		setSending(true);
		void onSubmit(text.trim(), kind)
			.then((done) => {
				if (done) setText("");
			})
			.finally(() => setSending(false));
	};
	return (
		<div className="border-border bg-card flex flex-col gap-2 rounded-lg border p-2.5">
			<div role="radiogroup" aria-label={t("composer.kind")} className="flex gap-1">
				{(["review", "question"] as const).map((value) => (
					<button
						key={value}
						type="button"
						role="radio"
						aria-checked={kind === value}
						onClick={() => setKind(value)}
						className={cn(
							"flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium",
							kind === value
								? "bg-accent text-foreground"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{value === "question" ? (
							<CircleHelp aria-hidden className="size-3.5" />
						) : (
							<MessageSquare aria-hidden className="size-3.5" />
						)}
						{t(`composer.${value}`)}
					</button>
				))}
			</div>
			<textarea
				value={text}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit();
				}}
				rows={3}
				disabled={disabled}
				placeholder={
					kind === "question" ? t("composer.questionPlaceholder") : t("composer.reviewPlaceholder")
				}
				aria-label={t(`composer.${kind}`)}
				className="bg-background focus-visible:ring-ring w-full resize-y rounded-md px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2"
			/>
			<div className="flex items-center justify-end gap-2">
				<span className="text-muted-foreground mr-auto text-xs text-pretty">
					{kind === "question" ? t("composer.questionHint") : t("composer.reviewHint")}
				</span>
				<Button size="sm" onClick={submit} disabled={!text.trim() || sending || disabled}>
					{kind === "question" ? <Bot /> : <MessageSquare />}
					{kind === "question" ? t("composer.ask") : t("composer.comment")}
				</Button>
			</div>
		</div>
	);
}
