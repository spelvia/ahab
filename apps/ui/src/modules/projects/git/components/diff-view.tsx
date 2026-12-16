import { cn } from "cn";
import {
	Bot,
	ChevronsUpDown,
	CircleHelp,
	FileText,
	MessageSquare,
	Minus,
	Pencil,
	Plus,
	Trash2,
	X,
} from "lucide-react";
import {
	createContext,
	Fragment,
	memo,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import { useDiff, useGitActions } from "@/modules/projects/git/api";
import type { ReviewNote } from "@/modules/projects/git/model";
import {
	allBut,
	applyLines,
	type Cell,
	fold,
	type Hunk,
	hunks,
	hunkText,
	mediaKind,
	mediaSides,
	selectedLines,
	type Row,
	sideBySide,
	type Taken,
} from "@/modules/projects/git/model";
import type { GitDiffGroup } from "@/shared/api/generated/ahab.schemas";
import { explain } from "@/shared/api/problems";
import { AddToChat } from "@/shared/chat-context/add-to-chat";
import { useChatContext } from "@/shared/chat-context/context";
import { type ContextReference, referenceId } from "@/shared/chat-context/model";
import type { HighlightToken } from "@/shared/editor/model";
import { t as translate, useTranslation } from "@/shared/i18n";
import { useCoarsePointer } from "@/shared/media";
import { HighlightedLine, useHighlightedLines } from "@/shared/syntax/code";
import { IconButton } from "@/shared/ui/icon-button";
import { Note } from "@/shared/ui/note";
import { toast, toastError } from "@/shared/ui/toast";

const GROUPS = {
	changes: "diffView.group.changes",
	staged: "diffView.group.staged",
	untracked: "diffView.group.untracked",
	conflicts: "diffView.group.conflicts",
	commit: "diffView.group.commit",
	compare: "diffView.group.compare",
} as const satisfies Record<GitDiffGroup, string>;

/** "line 12" or "lines 12–15"; no line (0): the file as a whole. */
function linesLabel(start: number, end: number): string {
	if (start === 0) return translate("diffView.wholeFile", { ns: "projects" });
	return start === end
		? translate("diffView.line", { ns: "projects", line: start })
		: translate("diffView.lines", { ns: "projects", start, end });
}

/**
 * A change to an image or a video: its two sides whole, before and after,
 * side by side (one above the other when narrow); a side that is not
 * there says so.
 */
function MediaDiff({
	projectId,
	repository,
	path,
	oldPath,
	sides,
}: {
	projectId: string;
	repository?: string;
	path: string;
	oldPath?: string;
	sides: { old?: string; new?: string };
}) {
	const { t } = useTranslation("projects");
	const url = (file: string, rev: string) => {
		const query = new URLSearchParams({ path: file, rev });
		if (repository) query.set("repository", repository);
		return `/api/v1/projects/${encodeURIComponent(projectId)}/git/blob?${query}`;
	};
	const kind = mediaKind(path);
	return (
		<div className="grid gap-3 p-3 font-sans sm:grid-cols-2">
			<MediaSide
				label={t("diffView.before")}
				kind={kind}
				src={sides.old ? url(oldPath ?? path, sides.old) : undefined}
				tone="old"
			/>
			<MediaSide
				label={t("diffView.after")}
				kind={kind}
				src={sides.new ? url(path, sides.new) : undefined}
				tone="new"
			/>
		</div>
	);
}

function MediaSide({
	label,
	kind,
	src,
	tone,
}: {
	label: string;
	kind: "image" | "video" | undefined;
	src?: string;
	tone: "old" | "new";
}) {
	const { t } = useTranslation("projects");
	const [missing, setMissing] = useState(!src);
	return (
		<figure className="flex min-w-0 flex-col gap-1.5">
			<figcaption
				className={cn("text-xs font-medium", tone === "old" ? "text-destructive" : "text-success")}
			>
				{label}
			</figcaption>
			<div
				className={cn(
					"border-border grid min-h-32 place-items-center overflow-hidden rounded-md border",
					// A checkerboard, so transparent parts show.
					"bg-[length:16px_16px] bg-[position:0_0,8px_8px] [background-image:linear-gradient(45deg,var(--muted)_25%,transparent_25%,transparent_75%,var(--muted)_75%),linear-gradient(45deg,var(--muted)_25%,transparent_25%,transparent_75%,var(--muted)_75%)]",
				)}
			>
				{missing || !src ? (
					<p className="text-muted-foreground p-6 text-xs">{t("diffView.notThere")}</p>
				) : kind === "video" ? (
					// oxlint-disable-next-line jsx-a11y/media-has-caption -- a file of the repository, shown as it is
					<video
						src={src}
						controls
						preload="metadata"
						className="max-h-[28rem] max-w-full"
						onError={() => setMissing(true)}
					/>
				) : (
					<img
						src={src}
						alt={label}
						loading="lazy"
						className="max-h-[28rem] max-w-full object-contain"
						onError={() => setMissing(true)}
					/>
				)}
			</div>
		</figure>
	);
}

/** Rows chosen from `anchor` to `at`, in order. */
function span(anchor: number, at: number) {
	return { anchor, from: Math.min(anchor, at), to: Math.max(anchor, at) };
}

/** The context a hunk gives a chat: its diff, at the file's new lines. */
function hunkContext(rows: Row[], hunk: Hunk, projectId: string, path: string): ContextReference[] {
	const { text, startLine, endLine } = hunkText(rows, hunk);
	return [{ id: referenceId(), kind: "diffHunk", projectId, path, startLine, endLine, text }];
}

const EMPTY_ROWS: Row[] = [];

/** Large rewrites belong off the thread that paints and handles input. */
function useDiffRows(before: string, after: string) {
	const offload = typeof Worker !== "undefined" && before.length + after.length > 24_000;
	const [computed, setComputed] = useState<{ before: string; after: string; rows: Row[] }>();
	useEffect(() => {
		if (!offload) return;
		const fallback = () => setComputed({ before, after, rows: sideBySide(before, after) });
		let worker: Worker;
		try {
			worker = new Worker(new URL("./diff-worker.ts", import.meta.url), { type: "module" });
		} catch {
			const timer = setTimeout(fallback, 0);
			return () => clearTimeout(timer);
		}
		worker.addEventListener(
			"message",
			(event: MessageEvent<Row[]>) => {
				setComputed({ before, after, rows: event.data });
				worker.terminate();
			},
			{ once: true },
		);
		worker.addEventListener(
			"error",
			() => {
				worker.terminate();
				fallback();
			},
			{ once: true },
		);
		worker.postMessage({ before, after }, []);
		return () => worker.terminate();
	}, [before, after, offload]);
	return useMemo(() => {
		if (!before && !after) return EMPTY_ROWS;
		if (!offload) return sideBySide(before, after);
		if (computed?.before === before && computed.after === after) return computed.rows;
	}, [before, after, offload, computed]);
}

/**
 * A file's changes in one column, as GitLab shows them: each line's old and
 * new number, removed lines above the added ones that replace them,
 * changed words marked, long unchanged stretches folded.
 */
export function DiffView({
	projectId,
	repository,
	path,
	oldPath,
	group,
	commit,
	base,
	head,
	embedded = false,
	review,
	onOpenFile,
	filePath,
}: {
	projectId: string;
	/** A repository inside the project's folder; absent for the one it is in. */
	repository?: string;
	/** Relative to the repository. */
	path: string;
	oldPath?: string;
	group: GitDiffGroup;
	commit?: string;
	/** With `group="compare"`: the commits the two sides are at (`head` absent: the files as they are). */
	base?: string;
	head?: string;
	/** Inside a review of many files: no header of its own, and no scrolling of its own. */
	embedded?: boolean;
	/** Comments on this file's lines, in a review (a comparison's). */
	review?: {
		notes: readonly ReviewNote[];
		/** The comment jumped to, shown as such. */
		focused?: string;
		add: (note: Omit<ReviewNote, "id">) => void;
		update: (id: string, comment: string) => void;
		remove: (id: string) => void;
		/** Writing a comment on the file as a whole, above its lines. */
		commentingFile?: boolean;
		onCommentingFileDone?: () => void;
	};
	/** Opens the file itself (when it exists in the working tree). */
	onOpenFile?: () => void;
	/** The file as a path of the project, for context sent to a chat. */
	filePath?: string;
}) {
	const { t } = useTranslation("projects");
	const chat = useChatContext();
	const diff = useDiff(projectId, { path, oldPath, group, commit, base, head, repository });

	const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
	const plainDiff = diff.data && !diff.data.binary && !diff.data.tooLarge ? diff.data : undefined;
	const calculated = useDiffRows(plainDiff?.old ?? "", plainDiff?.new ?? "");
	const rows = calculated ?? EMPTY_ROWS;
	const shown = useMemo(() => fold(rows, open), [rows, open]);
	// Both sides highlighted as the file's language.
	const oldTokens = useHighlightedLines(diff.data?.old ?? undefined, { path: oldPath ?? path });
	const newTokens = useHighlightedLines(diff.data?.new ?? undefined, { path });
	const tokens = useMemo(() => ({ old: oldTokens, new: newTokens }), [oldTokens, newTokens]);
	const changed = rows.some((row) => row.kind !== "same");
	const width = String(rows.length + 1).length;

	// Staging part of the file: a hunk at a time, or chosen lines.
	const actions = useGitActions(projectId);
	const unstaging = group === "staged";
	const partial = Boolean(diff.data?.partial) && !commit && group !== "compare";
	// Chosen rows belong to the rows they were chosen in: when the diff
	// changes underneath, they are dropped rather than point elsewhere.
	const [choice, setChoice] = useState<{ rows: Row[]; set: ReadonlySet<number> }>({
		rows,
		set: new Set(),
	});
	const chosen: ReadonlySet<number> = choice.rows === rows ? choice.set : new Set();
	const setChosen = (
		next: ReadonlySet<number> | ((set: ReadonlySet<number>) => ReadonlySet<number>),
	) =>
		setChoice((current) => {
			const kept = current.rows === rows ? current.set : new Set<number>();
			return { rows, set: typeof next === "function" ? next(kept) : next };
		});
	const [last, setLast] = useState<number>();
	// Lines chosen for a review comment (rows `from`–`to`, from `anchor`),
	// by dragging over their numbers, Shift-clicking or, by touch, tapping
	// the first then the last.
	const [selection, setSelection] = useState<{ anchor: number; from: number; to: number }>();
	// While the pointer drags over line numbers: the comment box waits for
	// it to let go, so the lines stay where they are under it.
	const [dragging, setDragging] = useState(false);
	useEffect(() => {
		if (!dragging) return;
		const stop = () => setDragging(false);
		window.addEventListener("pointerup", stop);
		window.addEventListener("pointercancel", stop);
		return () => {
			window.removeEventListener("pointerup", stop);
			window.removeEventListener("pointercancel", stop);
		};
	}, [dragging]);
	// Anywhere on a line chooses it, as in GitLab; dragging chooses the lines passed over.
	// A finger (or pen) chooses with a tap: touching a line to scroll past it
	// chooses nothing, so the comment box (and the keyboard) stays away.
	const touching = useRef(false);
	const startChoosing = (index: number, event: React.PointerEvent) => {
		touching.current = event.pointerType !== "mouse";
		if (event.button !== 0 || touching.current) return;
		const extend = selection && event.shiftKey;
		setSelection(extend ? span(selection.anchor, index) : span(index, index));
		if (!event.shiftKey) setDragging(true);
	};
	// A tap: the first line, then the last.
	const tapChoosing = (index: number) => {
		if (!touching.current) return;
		setSelection(selection ? span(selection.anchor, index) : span(index, index));
	};
	// Each line's row on its side, so a comment shows under the lines it is about.
	const rowOf = useMemo(() => {
		const now = new Map<number, number>();
		const before = new Map<number, number>();
		rows.forEach((row, index) => {
			if ("right" in row) now.set(row.right.line, index);
			if ("left" in row) before.set(row.left.line, index);
		});
		return { new: now, old: before };
	}, [rows]);
	const position = useMemo(() => new Map(rows.map((row, index) => [row, index])), [rows]);
	// Each row's comments (those ending on its line), looked up once rather than per row.
	const reviewNotes = review?.notes;
	const notesAt = useMemo(() => {
		const map = new Map<number, ReviewNote[]>();
		for (const note of reviewNotes ?? []) {
			const at = rowOf[note.side].get(note.endLine);
			if (at === undefined) continue;
			const here = map.get(at);
			if (here) here.push(note);
			else map.set(at, [note]);
		}
		return map;
	}, [reviewNotes, rowOf]);
	const firstOf = useMemo(() => new Map(hunks(rows).map((hunk) => [hunk.at, hunk])), [rows]);
	const linesOf = (indices: Iterable<number>): Taken => {
		const removed = new Set<number>();
		const added = new Set<number>();
		for (const index of indices) {
			const row = rows[index];
			if (!row || row.kind === "same" || row.kind === "fold") continue;
			if ("left" in row) removed.add(row.left.line);
			if ("right" in row) added.add(row.right.line);
		}
		return { removed, added };
	};
	/** Stages the lines taken; `lines` counts them, absent for a hunk. */
	const stage = (take: Taken, lines?: number) => {
		if (!diff.data) return;
		const before = diff.data.old ?? "";
		const after = diff.data.new ?? "";
		const content = applyLines(before, after, unstaging ? allBut(rows, take) : take);
		actions.stagePart.mutate(
			{
				id: projectId,
				params: repository ? { repository } : undefined,
				data: { path, content, index: diff.data.index ?? null },
			},
			{
				onSuccess: () => {
					setChosen(new Set());
					toast(
						lines === undefined
							? unstaging
								? t("diffView.hunkUnstaged")
								: t("diffView.hunkStaged")
							: unstaging
								? t("diffView.linesUnstaged", { count: lines })
								: t("diffView.linesStaged", { count: lines }),
					);
				},
				onError: toastError,
			},
		);
	};
	const choose = (index: number, range: boolean) => {
		setChosen((set) => {
			const next = new Set(set);
			if (range && last !== undefined) {
				const [from, to] = last < index ? [last, index] : [index, last];
				for (let i = from; i <= to; i++) if (rows[i]?.kind !== "same") next.add(i);
			} else if (next.has(index)) next.delete(index);
			else next.add(index);
			return next;
		});
		setLast(index);
	};
	const pick = partial ? choose : undefined;

	return (
		<div className={embedded ? "bg-background" : "bg-background flex h-full min-h-0 flex-col"}>
			<div
				hidden={embedded}
				className="text-muted-foreground flex h-8 shrink-0 items-center gap-2 px-4 text-xs"
			>
				<span className="text-foreground truncate font-mono">
					{oldPath && oldPath !== path ? `${oldPath} → ${path}` : path}
				</span>
				<span className="bg-muted rounded px-1.5 py-0.5 text-[0.6875rem]">
					{t(GROUPS[group])}
					{commit ? ` ${commit.slice(0, 7)}` : ""}
				</span>
				<span className="ml-auto flex items-center gap-0.5">
					{partial && chosen.size > 0 ? (
						<>
							<button
								type="button"
								disabled={actions.stagePart.isPending}
								onClick={() => stage(linesOf(chosen), chosen.size)}
								className="bg-primary text-primary-foreground hover:bg-primary/90 flex h-6 items-center gap-1 rounded px-2 text-xs font-medium disabled:opacity-60"
							>
								{unstaging ? <Minus className="size-3" /> : <Plus className="size-3" />}
								{unstaging
									? t("diffView.unstageLines", { count: chosen.size })
									: t("diffView.stageLines", { count: chosen.size })}
							</button>
							<IconButton label={t("diffView.clearChosen")} onClick={() => setChosen(new Set())}>
								<X />
							</IconButton>
						</>
					) : null}
					{onOpenFile ? (
						<IconButton label={t("diffView.openFile")} onClick={onOpenFile}>
							<FileText />
						</IconButton>
					) : null}
				</span>
			</div>
			<div className={embedded ? "overflow-x-auto" : "min-h-0 flex-1 overflow-auto"}>
				{review ? (
					<FileComments
						notes={review.notes}
						focused={review.focused}
						writing={review.commentingFile ?? false}
						onUpdate={review.update}
						onRemove={review.remove}
						onDone={() => review.onCommentingFileDone?.()}
						onAdd={(comment, kind) =>
							review.add({
								path,
								side: "new",
								startLine: 0,
								endLine: 0,
								diff: "",
								comment,
								kind,
							})
						}
					/>
				) : null}
				{diff.isPending ? (
					<Note>{t("state.loading", { ns: "common" })}</Note>
				) : diff.isError ? (
					<Note>{explain(diff.error, t("diffView.cannotShow"))}</Note>
				) : (diff.data.binary || diff.data.tooLarge) && mediaKind(path) ? (
					<MediaDiff
						projectId={projectId}
						repository={repository}
						path={path}
						oldPath={oldPath}
						sides={mediaSides({ group, commit, base, head })}
					/>
				) : diff.data.binary ? (
					<Note>{t("diffView.binary")}</Note>
				) : diff.data.tooLarge ? (
					<Note>{t("diffView.tooLarge")}</Note>
				) : !calculated ? (
					<Note>{t("state.loading", { ns: "common" })}</Note>
				) : !changed ? (
					<Note>{t("diffView.noChanges")}</Note>
				) : (
					<DiffTokens.Provider value={tokens}>
						<div
							className="min-w-max py-1 font-mono text-[0.7812rem] leading-5"
							style={{ "--gutter": `${width + 2}ch` } as React.CSSProperties}
						>
							{shown.map((row) => {
								if (row.kind === "fold")
									return (
										<button
											key={`fold-${row.at}`}
											type="button"
											onClick={() => setOpen((set) => new Set(set).add(row.at))}
											className="text-muted-foreground bg-muted/40 hover:bg-muted flex w-full items-center gap-2 px-4 py-0.5 text-left text-xs"
										>
											<ChevronsUpDown className="size-3.5" />
											{t("diffView.unchangedLines", { count: row.hidden })}
										</button>
									);
								const index = position.get(row) ?? -1;
								// In a review, comments come from chosen lines: no bar on each hunk.
								const hunk = partial || (chat && !review) ? firstOf.get(index) : undefined;
								const said = notesAt.get(index) ?? NO_NOTES;
								const chosenHere =
									selection !== undefined && index >= selection.from && index <= selection.to;
								// In a review every line's number is chosen with the pointer (see `startChoosing`).
								const onPick = review
									? PICKED_BY_POINTER
									: pick && row.kind !== "same"
										? (range: boolean) => pick(index, range)
										: undefined;
								const Shown = UnifiedRow;
								return (
									<Fragment key={key(row)}>
										{hunk ? (
											<HunkBar
												unstaging={unstaging}
												disabled={actions.stagePart.isPending}
												onStage={
													partial
														? () =>
																stage({
																	removed: new Set(hunk.removed),
																	added: new Set(hunk.added),
																})
														: undefined
												}
												context={
													chat
														? () => hunkContext(rows, hunk, projectId, filePath ?? path)
														: undefined
												}
											/>
										) : null}
										<div
											data-review-line={review ? "" : undefined}
											className={review ? "cursor-pointer select-none" : undefined}
											onPointerDown={review ? (event) => startChoosing(index, event) : undefined}
											onClick={review ? () => tapChoosing(index) : undefined}
											onPointerEnter={
												review
													? () => {
															if (dragging && selection)
																setSelection((current) => {
																	if (!current) return current;
																	const next = span(current.anchor, index);
																	// The same lines: no new render.
																	return next.from === current.from && next.to === current.to
																		? current
																		: next;
																});
														}
													: undefined
											}
										>
											<Shown row={row} chosen={chosen.has(index) || chosenHere} onPick={onPick} />
										</div>
										{said.map((note) => (
											<ReviewComment
												key={note.id}
												note={note}
												lines={linesLabel(note.startLine, note.endLine)}
												focused={review?.focused === note.id}
												onEdit={(comment) => review?.update(note.id, comment)}
												onRemove={() => review?.remove(note.id)}
											/>
										))}
										{review && !dragging && selection?.to === index ? (
											<CommentBox
												lines={(() => {
													const chosenLines = selectedLines(rows, selection.from, selection.to);
													return linesLabel(chosenLines.startLine, chosenLines.endLine);
												})()}
												onCancel={() => setSelection(undefined)}
												onSave={(comment) => {
													const chosenLines = selectedLines(rows, selection.from, selection.to);
													review.add({ path, ...chosenLines, comment });
													setSelection(undefined);
												}}
												onAsk={(comment) => {
													const chosenLines = selectedLines(rows, selection.from, selection.to);
													review.add({ path, ...chosenLines, comment, kind: "question" });
													setSelection(undefined);
												}}
											/>
										) : null}
									</Fragment>
								);
							})}
						</div>
					</DiffTokens.Provider>
				)}
			</div>
		</div>
	);
}

const NO_NOTES: readonly ReviewNote[] = [];

/** The comments on a file as a whole (no lines), above its lines, and the box writing one. */
function FileComments({
	notes,
	focused,
	writing,
	onAdd,
	onUpdate,
	onRemove,
	onDone,
}: {
	notes: readonly ReviewNote[];
	focused?: string;
	writing: boolean;
	onAdd: (comment: string, kind: "review" | "question") => void;
	onUpdate: (id: string, comment: string) => void;
	onRemove: (id: string) => void;
	onDone: () => void;
}) {
	const whole = notes.filter((note) => note.startLine === 0);
	if (!whole.length && !writing) return null;
	const lines = linesLabel(0, 0);
	return (
		<div className="font-sans">
			{whole.map((note) => (
				<ReviewComment
					key={note.id}
					note={note}
					lines={lines}
					focused={focused === note.id}
					onEdit={(comment) => onUpdate(note.id, comment)}
					onRemove={() => onRemove(note.id)}
				/>
			))}
			{writing ? (
				<CommentBox
					lines={lines}
					onCancel={onDone}
					onSave={(comment) => {
						onAdd(comment, "review");
						onDone();
					}}
					onAsk={(comment) => {
						onAdd(comment, "question");
						onDone();
					}}
				/>
			) : null}
		</div>
	);
}
/** A review's rows are chosen by the pointer on the whole line: one handler for all, so rows can skip re-rendering. */
const PICKED_BY_POINTER: OnPick = () => undefined;

function key(row: Exclude<Row, { kind: "fold" }>): string {
	const left = "left" in row ? row.left.line : "";
	const right = "right" in row ? row.right.line : "";
	return `${left}:${right}`;
}

const TONE = {
	remove: "bg-destructive/15",
	add: "bg-success/18",
	removeWord: "bg-destructive/35 rounded-[2px]",
	addWord: "bg-success/40 rounded-[2px]",
};

/** Each side's tokens by line (from 0), once highlighted. */
const DiffTokens = createContext<{
	old: HighlightToken[][] | null;
	new: HighlightToken[][] | null;
}>({
	old: null,
	new: null,
});

/** Where a changed piece of a line is, for marking it. */
function changedRanges(pieces: NonNullable<Cell["pieces"]>): { from: number; to: number }[] {
	const ranges: { from: number; to: number }[] = [];
	let at = 0;
	for (const piece of pieces) {
		if (piece.changed) ranges.push({ from: at, to: at + piece.text.length });
		at += piece.text.length;
	}
	return ranges;
}

/** Picks a changed row (shift: the rows since the last one picked). */
type OnPick = (range: boolean) => void;

function Line({
	cell,
	side,
	tone,
	words,
	chosen,
	onPick,
	numbers,
}: {
	cell?: Cell;
	/** Which version of the file the cell's line is from. */
	side: "old" | "new";
	tone?: "remove" | "add";
	words?: "removeWord" | "addWord";
	chosen?: boolean;
	onPick?: OnPick;
	/** The line's number on each side it is on, as GitLab shows them: old, then new. */
	numbers: { old?: number; new?: number };
}) {
	const { t } = useTranslation("projects");
	const tokens = useContext(DiffTokens)[side];
	const lineTokens = cell ? tokens?.[cell.line - 1] : undefined;
	return (
		<div
			className={cn(
				"flex min-w-0 flex-1",
				tone && TONE[tone],
				!cell && "bg-muted/30",
				chosen && "shadow-[inset_3px_0_0_var(--primary)]",
			)}
		>
			<span
				aria-hidden
				className="text-muted-foreground/60 shrink-0 pr-2 text-right select-none"
				style={{ width: "var(--gutter)" }}
			>
				{numbers.old ?? ""}
			</span>
			{onPick && cell ? (
				<button
					type="button"
					aria-label={
						chosen
							? t("diffView.unchooseLine", { line: cell.line })
							: t("diffView.chooseLine", { line: cell.line })
					}
					aria-pressed={chosen}
					title={t("diffView.chooseLineTitle")}
					onClick={(event) => onPick(event.shiftKey)}
					className={cn(
						"hover:text-foreground shrink-0 cursor-pointer pr-2 text-right select-none",
						chosen ? "text-primary font-semibold" : "text-muted-foreground/70",
					)}
					style={{ width: "var(--gutter)" }}
				>
					{numbers.new ?? ""}
				</button>
			) : (
				<span
					aria-hidden
					className="text-muted-foreground/70 shrink-0 pr-2 text-right select-none"
					style={{ width: "var(--gutter)" }}
				>
					{numbers.new ?? ""}
				</span>
			)}
			<span
				aria-hidden
				className={cn(
					"w-4 shrink-0 text-center select-none",
					tone === "remove" ? "text-destructive" : tone === "add" ? "text-success" : "",
				)}
			>
				{tone === "remove" ? "−" : tone === "add" ? "+" : " "}
			</span>
			<span className="pr-4 whitespace-pre">
				{cell ? (
					<HighlightedLine
						text={cell.text}
						tokens={lineTokens}
						marks={cell.pieces && words ? changedRanges(cell.pieces) : undefined}
						markClass={words ? TONE[words] : undefined}
					/>
				) : null}
				{cell && !cell.text ? " " : null}
			</span>
		</div>
	);
}

interface RowProps {
	row: Exclude<Row, { kind: "fold" }>;
	chosen: boolean;
	onPick?: OnPick;
}

/**
 * A row as one column, removed lines above added ones, as GitLab shows
 * changes. Drawn again only when it changes, so choosing lines in a long
 * diff (each line passed over re-renders the diff) stays quick.
 */
const UnifiedRow = memo(function UnifiedRow({ row, chosen, onPick }: RowProps) {
	if (row.kind === "same")
		return (
			<Line
				cell={row.right}
				side="new"
				numbers={{ old: row.left.line, new: row.right.line }}
				chosen={chosen}
				onPick={onPick}
			/>
		);
	return (
		<>
			{"left" in row ? (
				<Line
					cell={row.left}
					side="old"
					tone="remove"
					words="removeWord"
					numbers={{ old: row.left.line }}
					chosen={chosen}
					onPick={onPick}
				/>
			) : null}
			{"right" in row ? (
				<Line
					cell={row.right}
					side="new"
					tone="add"
					words="addWord"
					numbers={{ new: row.right.line }}
					chosen={chosen}
					onPick={"left" in row ? undefined : onPick}
				/>
			) : null}
		</>
	);
});

/** Above each hunk: stage (or unstage) it at once; add it to a chat. */
function HunkBar({
	unstaging,
	disabled,
	onStage,
	context,
}: {
	unstaging: boolean;
	disabled: boolean;
	onStage?: () => void;
	context?: () => ContextReference[];
}) {
	const { t } = useTranslation("projects");
	return (
		<div className="bg-muted/40 border-border/60 flex h-7 items-center border-y font-sans">
			{/* Pinned to the left edge: the lines may be far wider than the view. */}
			<span className="sticky left-1 flex items-center gap-1.5">
				{onStage ? (
					<button
						type="button"
						disabled={disabled}
						onClick={onStage}
						className="text-muted-foreground hover:text-foreground hover:bg-accent flex h-5 items-center gap-1 rounded px-1.5 text-[0.6875rem] disabled:opacity-60"
					>
						{unstaging ? <Minus className="size-3" /> : <Plus className="size-3" />}
						{unstaging ? t("diffView.unstageHunk") : t("diffView.stageHunk")}
					</button>
				) : null}
				{context ? <AddToChat compact references={context} className="h-5" /> : null}
			</span>
		</div>
	);
}

/**
 * A review comment under the lines it is about, as a card: its lines, the
 * comment, whether it went to a chat yet; edited in place or deleted.
 */
function ReviewComment({
	note,
	lines,
	focused,
	onEdit,
	onRemove,
}: {
	note: ReviewNote;
	/** "line 12" or "lines 12–15". */
	lines: string;
	/** Jumped to: marked out. */
	focused: boolean;
	onEdit: (comment: string) => void;
	onRemove: () => void;
}) {
	const { t } = useTranslation("projects");
	const [editing, setEditing] = useState(false);
	if (editing)
		return (
			<CommentBox
				lines={lines}
				initial={note.comment}
				onCancel={() => setEditing(false)}
				onSave={(comment) => {
					onEdit(comment);
					setEditing(false);
				}}
			/>
		);
	return (
		<div
			id={`review-note-${note.id}`}
			className="bg-muted/30 border-border/60 border-y px-3 py-2 font-sans"
		>
			<article
				className={cn(
					"bg-card border-border sticky left-3 flex w-fit max-w-[min(36rem,70vw)] min-w-64 flex-col gap-1 rounded-lg border px-3 py-2 shadow-sm transition-shadow",
					focused && "ring-primary/60 ring-2",
				)}
			>
				<header className="flex items-center gap-2 text-[0.6875rem]">
					{note.kind === "question" ? (
						<CircleHelp aria-hidden className="text-primary size-3.5 shrink-0" />
					) : (
						<MessageSquare aria-hidden className="text-primary size-3.5 shrink-0" />
					)}
					<span className="text-muted-foreground font-mono">{lines}</span>
					{note.agent ? (
						<span className="text-primary flex items-center gap-0.5 font-medium">
							<Bot aria-hidden className="size-3" />
							{t("diffView.byAgent")}
						</span>
					) : null}
					{note.kind === "question" ? (
						<span className="bg-primary/10 text-primary rounded px-1.5 font-medium">
							{t("diffView.question")}
						</span>
					) : note.sentTo ? (
						<span className="text-success font-medium" title={note.sentTo}>
							{t("reviewBar.sentToShort", { title: note.sentTo })}
						</span>
					) : (
						<span className="rounded bg-amber-500/15 px-1.5 font-medium text-amber-700 dark:text-amber-300">
							{t("reviewBar.draft")}
						</span>
					)}
					<span className="flex items-center gap-0.5">
						<button
							type="button"
							onClick={() => setEditing(true)}
							aria-label={t("diffView.editComment")}
							title={t("diffView.editComment")}
							className="text-muted-foreground hover:text-foreground hover:bg-accent grid size-6 place-items-center rounded"
						>
							<Pencil className="size-3" />
						</button>
						<button
							type="button"
							onClick={onRemove}
							aria-label={t("diffView.removeComment")}
							title={t("diffView.removeComment")}
							className="text-muted-foreground hover:text-destructive hover:bg-accent grid size-6 place-items-center rounded"
						>
							<Trash2 className="size-3" />
						</button>
					</span>
				</header>
				<p className="text-sm text-pretty whitespace-pre-wrap">{note.comment}</p>
			</article>
		</div>
	);
}

/** Writing a comment on the lines chosen: Ctrl or ⌘ Enter adds it, Escape gives up. */
function CommentBox({
	lines,
	initial = "",
	onSave,
	onAsk,
	onCancel,
}: {
	/** The lines chosen: "line 12" or "lines 12–15". */
	lines: string;
	/** The comment being edited, if one is. */
	initial?: string;
	onSave: (comment: string) => void;
	/** Asks it of the review's agent instead, as a question on these lines. */
	onAsk?: (question: string) => void;
	onCancel: () => void;
}) {
	const { t } = useTranslation("projects");
	// By touch, the keyboard waits for a tap on the box: it would cover the lines chosen.
	const coarse = useCoarsePointer();
	const [text, setText] = useState(initial);
	const save = () => {
		if (text.trim()) onSave(text.trim());
	};
	const ask = () => {
		if (text.trim()) onAsk?.(text.trim());
	};
	return (
		<div className="border-border/60 bg-muted/30 border-b px-3 py-2 font-sans">
			<div className="bg-popover border-border sticky left-3 flex max-w-[min(42rem,80vw)] flex-col gap-1.5 rounded-lg border p-2 shadow-[0_8px_24px_-12px_rgb(0_0_0/0.35)]">
				<span className="text-muted-foreground text-[0.6875rem]">
					{t("diffView.commentOn", { lines })}
				</span>
				<textarea
					// oxlint-disable-next-line jsx-a11y/no-autofocus -- it opens for writing
					autoFocus={!coarse}
					value={text}
					rows={3}
					onChange={(event) => setText(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
							event.preventDefault();
							save();
						} else if (event.key === "Escape") onCancel();
					}}
					placeholder={t("diffView.commentPlaceholder")}
					aria-label={t("diffView.comment")}
					className="border-input bg-background focus-visible:ring-ring w-full resize-y rounded-md border px-2 py-1.5 text-xs outline-none focus-visible:ring-2"
				/>
				<span className="flex justify-end gap-1.5">
					<button
						type="button"
						onClick={onCancel}
						className="text-muted-foreground hover:text-foreground hover:bg-accent rounded-md px-2 py-1 text-xs"
					>
						{t("diffView.cancelComment")}
					</button>
					{onAsk ? (
						<button
							type="button"
							disabled={!text.trim()}
							onClick={ask}
							title={t("diffView.askAgentHint")}
							className="border-border hover:bg-accent flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50"
						>
							<CircleHelp aria-hidden className="size-3.5" />
							{t("diffView.askAgent")}
						</button>
					) : null}
					<button
						type="button"
						disabled={!text.trim()}
						onClick={save}
						className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-50"
					>
						{t("diffView.addComment")}
					</button>
				</span>
			</div>
		</div>
	);
}
