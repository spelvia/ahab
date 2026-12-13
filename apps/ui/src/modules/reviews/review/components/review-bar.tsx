import { cn } from "cn";
import { ChevronDown, ChevronUp, ListChecks, MessageSquare } from "lucide-react";

import type { ReviewNote } from "@/modules/projects";
import { useChatContext } from "@/shared/chat-context/context";
import { reviewComment } from "@/shared/chat-context/model";
import { useTranslation } from "@/shared/i18n";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";

/** "line 12" or "lines 12–15" of a comment. */
function noteLines(note: Pick<ReviewNote, "startLine" | "endLine">): string {
	return note.startLine === note.endLine
		? `${note.startLine}`
		: `${note.startLine}–${note.endLine}`;
}

/**
 * A review's comments at a glance: how many, how many still to send, the
 * previous and next one (`p` and `n`), every one listed with where it is
 * and whether it was sent, and sending those not sent yet to a chat.
 */
export function ReviewBar({
	projectId,
	repository,
	notes,
	focused,
	session,
	onJump,
	onSent,
}: {
	projectId: string;
	repository?: string;
	notes: readonly ReviewNote[];
	/** The comment last jumped to. */
	focused?: string;
	session?: { sessionId: string; title: string };
	onJump: (id: string) => void;
	onSent: (ids: string[], chat: string) => void;
}) {
	const { t } = useTranslation("reviews");
	const chat = useChatContext();
	// Questions go to the review's own agent, not to the chat making changes.
	const unsent = notes.filter((note) => !note.sentTo && note.kind !== "question");
	const at = notes.findIndex((note) => note.id === focused);
	const step = (by: number) => {
		if (!notes.length) return;
		const next = notes[(at + by + notes.length) % notes.length] ?? notes[0];
		if (next) onJump(next.id);
	};
	const target = session ?? chat?.target ?? undefined;
	// As the project names the files: a checkout inside it adds its folder.
	// A part's comment (a review across several repositories) is in its own checkout.
	const checkoutOf = (note: ReviewNote) => note.repository ?? repository;
	const references = () =>
		unsent.map((note) =>
			note.path
				? reviewComment(
						projectId,
						checkoutOf(note) ? `${checkoutOf(note)}/${note.path}` : note.path,
						note.startLine,
						note.endLine,
						note.diff,
						note.comment,
					)
				: // On the review as a whole: on its checkout, no lines.
					{
						...reviewComment(projectId, repository || ".", 0, 0, "", note.comment),
						startLine: undefined,
						endLine: undefined,
					},
		);
	const send = (elsewhere: boolean) => {
		if (!chat || !unsent.length) return;
		const ids = unsent.map((note) => note.id);
		if (target && !elsewhere) {
			chat.addTo(target, references());
			onSent(ids, target.title);
		} else {
			chat.choose(references());
			onSent(ids, t("reviewBar.aChat"));
		}
	};
	return (
		<div className="border-border bg-muted/40 flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm">
			<MessageSquare aria-hidden className="text-primary size-4 shrink-0" />
			<Popover>
				<PopoverTrigger className="hover:bg-accent flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left">
					<span className="font-medium">{t("reviewBar.comments", { count: notes.length })}</span>
					{unsent.length ? (
						<span className="bg-primary text-primary-foreground rounded-full px-1.5 text-[0.6875rem] font-semibold">
							{t("reviewBar.notSent", { count: unsent.length })}
						</span>
					) : (
						<span className="text-muted-foreground text-xs">{t("reviewBar.allSent")}</span>
					)}
					<ListChecks aria-hidden className="text-muted-foreground size-3.5" />
				</PopoverTrigger>
				<PopoverContent align="start" className="w-96 p-0">
					<p className="border-border text-muted-foreground border-b px-3 py-2 text-xs">
						{t("reviewBar.overview", { count: notes.length, unsent: unsent.length })}
					</p>
					<ol className="max-h-80 overflow-auto py-1">
						{notes.map((note, index) => (
							<li key={note.id}>
								<button
									type="button"
									onClick={() => onJump(note.id)}
									className={cn(
										"hover:bg-accent/60 flex w-full min-w-0 flex-col gap-0.5 px-3 py-2 text-left",
										note.id === focused && "bg-accent/50",
									)}
								>
									<span className="flex min-w-0 items-center gap-2 text-xs">
										<span className="text-muted-foreground tabular-nums">{index + 1}.</span>
										<span className="min-w-0 flex-1 truncate font-mono">
											{note.path
												? `${note.repository ? `${note.repository}/` : ""}${note.path}:${noteLines(note)}`
												: t("overview.onReview")}
										</span>
										<Status note={note} />
									</span>
									<span className="line-clamp-2 pl-5 text-sm text-pretty">{note.comment}</span>
								</button>
							</li>
						))}
					</ol>
				</PopoverContent>
			</Popover>
			<span className="flex items-center">
				<button
					type="button"
					onClick={() => step(-1)}
					aria-label={t("reviewBar.previous")}
					title={t("reviewBar.previous")}
					className="text-muted-foreground hover:text-foreground hover:bg-accent grid size-7 place-items-center rounded-md"
				>
					<ChevronUp className="size-4" />
				</button>
				<span className="text-muted-foreground min-w-10 text-center text-xs tabular-nums">
					{at >= 0 ? `${at + 1} / ${notes.length}` : `– / ${notes.length}`}
				</span>
				<button
					type="button"
					onClick={() => step(1)}
					aria-label={t("reviewBar.next")}
					title={t("reviewBar.next")}
					className="text-muted-foreground hover:text-foreground hover:bg-accent grid size-7 place-items-center rounded-md"
				>
					<ChevronDown className="size-4" />
				</button>
			</span>
			{chat && unsent.length ? (
				<span className="ml-auto inline-flex overflow-hidden rounded-md">
					<button
						type="button"
						onClick={() => send(false)}
						className="bg-primary text-primary-foreground hover:bg-primary/90 max-w-72 truncate px-3 py-1 text-xs font-medium"
					>
						{target
							? t("reviewBar.sendTo", { count: unsent.length, title: target.title })
							: t("reviewBar.sendChoose", { count: unsent.length })}
					</button>
					<button
						type="button"
						onClick={() => send(true)}
						aria-label={t("compareView.sendElsewhere")}
						title={t("compareView.sendElsewhere")}
						className="bg-primary text-primary-foreground hover:bg-primary/90 border-primary-foreground/20 border-l px-1.5"
					>
						<ChevronDown className="size-3.5" />
					</button>
				</span>
			) : null}
		</div>
	);
}

/** Whether a comment went to a chat yet. */
function Status({ note }: { note: Pick<ReviewNote, "sentTo" | "kind"> }) {
	const { t } = useTranslation("reviews");
	if (note.kind === "question")
		return (
			<span className="text-primary shrink-0 text-[0.6875rem] font-medium">
				{t("overview.kind.question")}
			</span>
		);
	return note.sentTo ? (
		<span
			className="text-success shrink-0 truncate text-[0.6875rem] font-medium"
			title={t("reviewBar.sentTo", { title: note.sentTo })}
		>
			{t("reviewBar.sent")}
		</span>
	) : (
		<span className="shrink-0 text-[0.6875rem] font-medium text-amber-600 dark:text-amber-400">
			{t("reviewBar.draft")}
		</span>
	);
}
