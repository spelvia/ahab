import { cn } from "cn";
import { MessageSquarePlus } from "lucide-react";
import { useMemo, useState } from "react";

import { useDiff } from "@/modules/projects/git/api";
import {
	CommentBox,
	FileComments,
	linesLabel,
	ReviewComment,
} from "@/modules/projects/git/components/diff-view";
import {
	type MarkdownChange,
	markdownBlockDiff,
	markdownChanges,
	type ReviewNote,
} from "@/modules/projects/git/model";
import { explain } from "@/shared/api/problems";
import { useTranslation } from "@/shared/i18n";
import { Markdown } from "@/shared/ui/markdown";
import { Note } from "@/shared/ui/note";

const TONE: Record<MarkdownChange["kind"], string> = {
	same: "border-transparent",
	added: "border-success bg-success/[0.06]",
	removed: "border-destructive bg-destructive/[0.06]",
};

/** Whether comment `note` is on block `change`'s lines: shown below it. */
function onBlock(note: ReviewNote, change: MarkdownChange): boolean {
	return (
		note.startLine > 0 &&
		note.side === change.side &&
		note.endLine >= change.start &&
		note.endLine <= change.end
	);
}

/**
 * A Markdown file's changes, read rendered rather than as lines: the
 * document as it is now, each block added marked green and each removed
 * one (before what replaced it) red, the rest as it was. In a review, each
 * block takes comments on its lines, shown below it.
 */
export function MarkdownDiff({
	projectId,
	repository,
	path,
	oldPath,
	base,
	head,
	review,
}: {
	projectId: string;
	/** A repository inside the project's folder; absent for the one it is in. */
	repository?: string;
	/** Relative to the repository. */
	path: string;
	oldPath?: string;
	/** The commits the two sides are at (`head` absent: the files as they are). */
	base: string;
	head?: string;
	/** Comments on this file, in a review: as the diff of its lines takes them. */
	review?: {
		notes: readonly ReviewNote[];
		focused?: string;
		add: (note: Omit<ReviewNote, "id">, now?: boolean) => void;
		update: (id: string, comment: string) => void;
		remove: (id: string) => void;
		commentingFile?: boolean;
		onCommentingFileDone?: () => void;
	};
}) {
	const { t } = useTranslation("projects");
	// The same answer as the file's diff: asked for once.
	const diff = useDiff(projectId, { path, oldPath, group: "compare", base, head, repository });
	const text = diff.data && !diff.data.binary && !diff.data.tooLarge ? diff.data : undefined;
	const changes = useMemo(
		() => (text ? markdownChanges(text.old ?? "", text.new ?? "") : []),
		[text],
	);
	// The block a comment is being written on.
	const [writing, setWriting] = useState<number>();
	if (diff.isPending) return <Note>{t("state.loading", { ns: "common" })}</Note>;
	if (diff.isError) return <Note>{explain(diff.error, t("diffView.cannotShow"))}</Note>;
	if (!text) return <Note>{t("diffView.tooLarge")}</Note>;
	if (!changes.length) return <Note>{t("diffView.noChanges")}</Note>;
	const imageBase = { project: projectId, path: repository ? `${repository}/${path}` : path };
	const notes = review?.notes ?? [];
	// Comments on lines no block holds (blank ones): listed after the document.
	const placed = new Set(
		notes.filter((note) => changes.some((change) => onBlock(note, change))).map((note) => note.id),
	);
	const elsewhere = notes.filter((note) => note.startLine > 0 && !placed.has(note.id));
	const card = (note: ReviewNote) =>
		review ? (
			<ReviewComment
				key={note.id}
				note={note}
				lines={linesLabel(note.startLine, note.endLine)}
				focused={review.focused === note.id}
				onEdit={(comment) => review.update(note.id, comment)}
				onRemove={() => review.remove(note.id)}
			/>
		) : null;
	return (
		<div className="flex flex-col">
			{review ? (
				<FileComments
					notes={notes}
					focused={review.focused}
					writing={review.commentingFile ?? false}
					onAdd={(comment, now) =>
						review.add({ path, side: "new", startLine: 0, endLine: 0, diff: "", comment }, now)
					}
					onUpdate={review.update}
					onRemove={review.remove}
					onDone={() => review.onCommentingFileDone?.()}
				/>
			) : null}
			<div className="flex flex-col gap-1 px-2 py-3">
				{changes.map((change, index) => {
					const lines = linesLabel(change.start, change.end);
					const add = (comment: string, now: boolean) => {
						review?.add(
							{
								path,
								side: change.side,
								startLine: change.start,
								endLine: change.end,
								diff: markdownBlockDiff(change),
								comment,
							},
							now,
						);
						setWriting(undefined);
					};
					return (
						// A block's place is what it is: the list never reorders.
						// oxlint-disable-next-line react/no-array-index-key
						<div key={index} className="flex flex-col">
							<div
								data-change={change.kind}
								aria-label={change.kind === "same" ? undefined : t(`markdownDiff.${change.kind}`)}
								role={change.kind === "same" ? undefined : "group"}
								className={cn(
									"group/block relative rounded-r border-l-[3px] px-3 py-0.5",
									TONE[change.kind],
									review && "hover:bg-accent/30",
								)}
							>
								<div className={cn(change.kind === "removed" && "opacity-70")}>
									<Markdown html text={change.text} imageBase={imageBase} className="text-sm" />
								</div>
								{review ? (
									<button
										type="button"
										onClick={() => setWriting(index)}
										aria-label={t("markdownDiff.commentBlock", { lines })}
										title={t("markdownDiff.commentBlock", { lines })}
										className="text-muted-foreground hover:text-foreground bg-background border-border focus-visible:ring-ring absolute top-0.5 right-1 grid size-7 place-items-center rounded-md border opacity-0 shadow-sm outline-none group-hover/block:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 max-md:opacity-100"
									>
										<MessageSquarePlus className="size-3.5" />
									</button>
								) : null}
							</div>
							{notes.filter((note) => onBlock(note, change)).map(card)}
							{writing === index ? (
								<CommentBox
									lines={lines}
									onCancel={() => setWriting(undefined)}
									onSave={(comment) => add(comment, false)}
									onNow={(comment) => add(comment, true)}
								/>
							) : null}
						</div>
					);
				})}
			</div>
			{elsewhere.length ? (
				<div className="border-border border-t">
					<p className="text-muted-foreground px-3 pt-2 text-xs">{t("markdownDiff.elsewhere")}</p>
					{elsewhere.map(card)}
				</div>
			) : null}
		</div>
	);
}
