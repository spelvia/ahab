import { cn } from "cn";
import { Check, ChevronDown, ChevronUp, ListChecks, MessageSquare, Plus, Send } from "lucide-react";

import type { ReviewNote } from "@/modules/projects";
import type { ReviewTarget } from "@/modules/reviews/review/hooks";
import { commentPlace } from "@/modules/reviews/review/model";
import { useTranslation } from "@/shared/i18n";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";

/**
 * Whether a comment waits to be submitted: the person's, not sent yet. An
 * agent's own comments are for the person to read, not to send back.
 */
export function pending(note: Pick<ReviewNote, "sentTo" | "agent">): boolean {
	return !note.sentTo && !note.agent;
}

/**
 * A review's comments at a glance, kept at the bottom whichever tab shows:
 * how many and how many pending, the previous and next one (`p` and `n`),
 * every one listed with where it is, and submitting the pending ones to the
 * review's session (or, chosen here, another one: the review's from then on).
 */
export function ReviewBar({
	notes,
	focused,
	target,
	options,
	onJump,
	onSubmit,
}: {
	notes: readonly ReviewNote[];
	/** The comment last jumped to. */
	focused?: string;
	/** The review's session; none until one starts. */
	target?: ReviewTarget;
	/** Sessions the comments could go to instead. */
	options: readonly ReviewTarget[];
	onJump: (id: string) => void;
	/** Submits the pending comments (`to`: another session, the review's from now on; `fresh`: a new one). */
	onSubmit: (to?: ReviewTarget, fresh?: boolean) => void;
}) {
	const { t } = useTranslation("reviews");
	const waiting = notes.filter(pending);
	const at = notes.findIndex((note) => note.id === focused);
	const step = (by: number) => {
		if (!notes.length) return;
		const next = notes[(at + by + notes.length) % notes.length] ?? notes[0];
		if (next) onJump(next.id);
	};
	return (
		<div className="border-border bg-popover/95 pointer-events-auto mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-xl border px-2.5 py-1.5 text-sm shadow-[0_8px_24px_-8px_rgb(0_0_0/0.35)] backdrop-blur">
			<MessageSquare aria-hidden className="text-primary size-4 shrink-0" />
			<Popover>
				<PopoverTrigger className="hover:bg-accent flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left">
					<span className="font-medium">{t("reviewBar.comments", { count: notes.length })}</span>
					{waiting.length ? (
						<span className="bg-primary text-primary-foreground rounded-full px-1.5 text-[0.6875rem] font-semibold">
							{t("reviewBar.notSent", { count: waiting.length })}
						</span>
					) : null}
					<ListChecks aria-hidden className="text-muted-foreground size-3.5" />
				</PopoverTrigger>
				<PopoverContent align="start" side="top" className="w-96 p-0">
					<p className="border-border text-muted-foreground border-b px-3 py-2 text-xs">
						{t("reviewBar.overview", { count: notes.length, unsent: waiting.length })}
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
												? `${note.repository ? `${note.repository}/` : ""}${commentPlace(note)}`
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
			{waiting.length ? (
				<span className="inline-flex overflow-hidden rounded-md">
					<button
						type="button"
						onClick={() => onSubmit()}
						title={target ? t("reviewBar.to", { title: target.title }) : t("reviewBar.toNew")}
						className="bg-primary text-primary-foreground hover:bg-primary/90 flex max-w-72 items-center gap-1.5 px-3 py-1 text-xs font-medium"
					>
						<Send aria-hidden className="size-3.5 shrink-0" />
						<span className="truncate">{t("reviewBar.submit", { count: waiting.length })}</span>
					</button>
					<DropdownMenu>
						<DropdownMenuTrigger
							aria-label={t("reviewBar.chooseSession")}
							title={t("reviewBar.chooseSession")}
							className="bg-primary text-primary-foreground hover:bg-primary/90 border-primary-foreground/20 border-l px-1.5"
						>
							<ChevronDown className="size-3.5" />
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" side="top" className="max-h-80 w-72 overflow-auto">
							<DropdownMenuLabel className="text-muted-foreground text-xs font-normal text-pretty">
								{t("reviewBar.chooseSession")}
							</DropdownMenuLabel>
							<DropdownMenuSeparator />
							{options.map((option) => (
								<DropdownMenuItem key={option.chatId} onSelect={() => onSubmit(option)}>
									{option.chatId === target?.chatId ? (
										<Check aria-hidden className="size-3.5" />
									) : (
										<span aria-hidden className="size-3.5" />
									)}
									<span className="min-w-0 flex-1 truncate">{option.title}</span>
								</DropdownMenuItem>
							))}
							<DropdownMenuItem onSelect={() => onSubmit(undefined, true)}>
								<Plus aria-hidden className="size-3.5" />
								{t("reviewBar.newSession")}
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				</span>
			) : null}
		</div>
	);
}

/** Whether a comment went to a session yet. */
function Status({ note }: { note: Pick<ReviewNote, "sentTo" | "agent"> }) {
	const { t } = useTranslation("reviews");
	if (note.agent)
		return (
			<span className="text-primary shrink-0 text-[0.6875rem] font-medium">
				{t("overview.agentAuthor")}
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
