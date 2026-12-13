import { cn } from "cn";
import {
	Bot,
	ChevronRight,
	CornerDownRight,
	Ellipsis,
	PanelRightOpen,
	Plus,
	Trash2,
} from "lucide-react";
import { type ClipboardEvent, type FormEvent, type KeyboardEvent, useRef, useState } from "react";

import { StartAgentDialog, TaskSessionStates } from "@/modules/tasks/session";
import { useCreateTask } from "@/modules/tasks/task/api";
import { useActions, useOpenInWindow } from "@/modules/tasks/task/components/task-actions";
import {
	PriorityChip,
	StatusChip,
	SubtaskProgress,
} from "@/modules/tasks/task/components/task-properties";
import { ReadOnlyChips } from "@/modules/tasks/task/components/task-property-chip";
import { TITLE_MAX, titleLength } from "@/modules/tasks/task/model";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { toastRefusal } from "@/shared/ui/toast";

/** The deepest level of the tree that still indents. */
const MAX_INDENT = 4;

/** A row of the tree: a sub-task at its depth below the panel's task (0: a direct one). */
interface Row {
	task: Task;
	depth: number;
	children: number;
}

/**
 * The panel's Sub-tasks: its direct sub-tasks with a progress ring, each
 * unfolding into its own (at any depth), then a title-only row to add more,
 * always there (the one way to add a sub-task). A completed cycle's task
 * shows its tree, if any, and nothing to add.
 */
export function TaskSubtasks({
	task,
	frozen,
	entryId,
}: {
	task: Task;
	/** A completed cycle's task: the tree shows, nothing changes. */
	frozen: boolean;
	entryId: string;
}) {
	const { t } = useTranslation("tasks");
	const { childrenByParent } = useActions();
	const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set());
	const direct = childrenByParent.get(task.id) ?? [];
	if (!direct.length && frozen) return null;
	const rows: Row[] = [];
	const seen = new Set([task.id]);
	const visit = (parent: string, depth: number) => {
		for (const child of childrenByParent.get(parent) ?? []) {
			if (seen.has(child.id)) continue;
			seen.add(child.id);
			const below = childrenByParent.get(child.id)?.length ?? 0;
			rows.push({ task: child, depth, children: below });
			if (below && unfolded.has(child.id)) visit(child.id, depth + 1);
		}
	};
	visit(task.id, 0);
	const toggle = (id: string) =>
		setUnfolded((current) => {
			const next = new Set(current);
			if (!next.delete(id)) next.add(id);
			return next;
		});
	return (
		// A container: a narrow panel overlays each row's ⋯ rather than giving it room.
		<section className="@container grid grid-cols-1 gap-1.5" data-subtasks>
			<div className="flex min-h-7 items-center gap-2">
				<h3 tabIndex={-1} className="text-heading text-sm font-semibold outline-none">
					{t("task.subtasks")}
				</h3>
				<SubtaskProgress task={task} />
				{direct.length ? <ProgressBar tasks={direct} /> : null}
			</div>
			{rows.length ? (
				<ReadOnlyChips.Provider value={frozen}>
					<ul className="-mx-1.5 grid grid-cols-1">
						{rows.map((row) => (
							<SubtaskRow
								key={row.task.id}
								row={row}
								frozen={frozen}
								unfolded={unfolded.has(row.task.id)}
								onToggle={() => toggle(row.task.id)}
							/>
						))}
					</ul>
				</ReadOnlyChips.Provider>
			) : null}
			{frozen ? null : <SubtaskEntry parent={task} id={entryId} />}
		</section>
	);
}

/** How far the direct sub-tasks are: a thin bar beside the count. */
function ProgressBar({ tasks }: { tasks: readonly Task[] }) {
	const done = tasks.filter((item) => item.status === "done").length;
	return (
		<span aria-hidden className="bg-muted ml-auto h-1 w-16 shrink-0 overflow-hidden rounded-full">
			<span
				className="bg-heading/60 block h-full rounded-full transition-[width] duration-300"
				style={{ width: `${(done / tasks.length) * 100}%` }}
			/>
		</span>
	);
}

function SubtaskRow({
	row,
	frozen,
	unfolded,
	onToggle,
}: {
	row: Row;
	frozen: boolean;
	unfolded: boolean;
	onToggle: () => void;
}) {
	const { t } = useTranslation("tasks");
	const { open } = useActions();
	const { task, depth, children } = row;
	const inWindow = useOpenInWindow(task.id);
	const deeper = depth > MAX_INDENT;
	return (
		<li
			data-subtask-id={task.id}
			className="group/sub hover:bg-accent/50 focus-within:bg-accent/50 relative flex min-h-8 min-w-0 items-center gap-1.5 rounded-md pr-1 pl-1.5 transition-colors duration-150 pointer-coarse:min-h-10"
		>
			{/* One guide per level above it: the tree reads without boxes. */}
			{Array.from({ length: Math.min(depth, MAX_INDENT) }, (_, level) => (
				<span
					key={level}
					aria-hidden
					className="relative w-3.5 shrink-0 self-stretch before:absolute before:inset-y-0 before:left-[7px] before:border-l"
				/>
			))}
			<span className="grid size-4 shrink-0 place-items-center pointer-coarse:size-8">
				{children ? (
					<button
						type="button"
						aria-expanded={unfolded}
						aria-label={t(unfolded ? "list.collapse" : "list.expand", { number: task.number })}
						onClick={onToggle}
						className="text-muted-foreground hover:text-foreground focus-visible:ring-ring grid size-5 place-items-center rounded outline-none focus-visible:ring-2 pointer-coarse:size-8"
					>
						<ChevronRight
							aria-hidden
							className={cn("size-3.5 transition-transform duration-150", unfolded && "rotate-90")}
						/>
					</button>
				) : null}
			</span>
			{deeper ? (
				// Past the deepest indent: the level, muted, instead of more indent.
				<span
					className="text-muted-foreground flex shrink-0 items-center font-mono text-[10px]"
					title={t("subtasks.level", { level: depth + 1 })}
					aria-label={t("subtasks.level", { level: depth + 1 })}
					role="img"
				>
					L{depth + 1}
				</span>
			) : null}
			{/* The status in words, as the List says it; a narrow panel keeps the icon. */}
			<span className="-mx-1 flex w-26 shrink-0 @max-[380px]:w-auto">
				<StatusChip task={task} labelClassName="@max-[380px]:hidden" />
			</span>
			<button
				type="button"
				onClick={() => open(task.id)}
				{...inWindow}
				title={task.title}
				aria-label={t("card.label", { number: task.number, title: task.title })}
				className={cn(
					"focus-visible:ring-ring min-w-0 flex-1 truncate rounded py-1 text-left text-sm outline-none focus-visible:ring-2 pointer-coarse:py-2",
					task.status === "done"
						? "text-muted-foreground line-through decoration-1"
						: "text-heading",
				)}
			>
				{task.title}
			</button>
			<SubtaskProgress task={task} single={false} />
			<TaskSessionStates taskId={task.id} compact />
			{/* Priority shows on hover, unless it asks for attention. */}
			<span
				className={cn(
					"flex w-6 shrink-0 justify-center transition-opacity pointer-coarse:w-8",
					task.priority !== "high" &&
						task.priority !== "urgent" &&
						"opacity-0 group-focus-within/sub:opacity-100 group-hover/sub:opacity-100 pointer-coarse:opacity-100",
				)}
			>
				<PriorityChip task={task} compact quiet />
			</span>
			<span className="text-muted-foreground w-8 shrink-0 text-right font-mono text-[11px] tabular-nums @max-[380px]:hidden">
				#{task.number}
			</span>
			<SubtaskMenu task={task} frozen={frozen} />
		</li>
	);
}

/** A sub-task's ⋯: Open, Move under…, Start agent, Delete (Open alone when it only reads). */
function SubtaskMenu({ task, frozen }: { task: Task; frozen: boolean }) {
	const { t } = useTranslation("tasks");
	const { open, remove, moveUnder, pending } = useActions();
	const [agent, setAgent] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	// Move under… and Delete open dialogs of their own: the menu leaves the focus to them.
	const handedOn = useRef(false);
	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button
						ref={trigger}
						type="button"
						disabled={pending}
						aria-label={t("task.actions", { title: task.title })}
						className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent @max-[380px]:bg-background grid size-6 shrink-0 place-items-center rounded opacity-0 outline-none group-focus-within/sub:opacity-100 group-hover/sub:opacity-100 focus-visible:ring-2 data-[state=open]:opacity-100 @max-[380px]:absolute @max-[380px]:right-0.5 pointer-coarse:static pointer-coarse:size-8 pointer-coarse:opacity-100"
					>
						<Ellipsis className="size-4" />
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent
					align="end"
					onCloseAutoFocus={(event) => {
						if (!handedOn.current) return;
						handedOn.current = false;
						event.preventDefault();
					}}
				>
					<DropdownMenuItem onSelect={() => open(task.id)}>
						<PanelRightOpen />
						{t("task.open")}
					</DropdownMenuItem>
					{frozen ? null : (
						<>
							<DropdownMenuItem
								onSelect={() => {
									handedOn.current = true;
									moveUnder(task, trigger.current);
								}}
							>
								<CornerDownRight />
								{t("move.menu")}
							</DropdownMenuItem>
							<DropdownMenuItem
								onSelect={() => {
									handedOn.current = true;
									setAgent(true);
								}}
							>
								<Bot />
								{t("subtasks.startAgent")}
							</DropdownMenuItem>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								variant="destructive"
								onSelect={() => {
									handedOn.current = true;
									remove(task, trigger.current);
								}}
							>
								<Trash2 />
								{t("task.delete")}
							</DropdownMenuItem>
						</>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
			{agent ? (
				<StartAgentDialog
					task={task}
					open={agent}
					onOpenChange={setAgent}
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						trigger.current?.focus();
					}}
				/>
			) : null}
		</>
	);
}

/**
 * Adding sub-tasks, Linear-style: one title per Enter, and the row stays for
 * the next; several lines pasted at once make one sub-task each, in order.
 * Each takes the parent's cycle.
 */
/**
 * A title-only row that adds sub-tasks to `parent`: Enter adds one and stays
 * for the next, several lines pasted add one each. Esc clears what is
 * written; with nothing written, `onClose` (if any) closes it.
 */
export function SubtaskEntry({
	parent,
	id,
	onClose,
	autoFocus = false,
}: {
	parent: Task;
	id: string;
	onClose?: () => void;
	autoFocus?: boolean;
}) {
	const { t } = useTranslation("tasks");
	const create = useCreateTask(parent.projectId);
	const [title, setTitle] = useState("");
	const length = titleLength(title);
	const tooLong = length > TITLE_MAX;
	const [saving, setSaving] = useState(0);
	const add = (titles: string[]) => {
		setSaving((count) => count + titles.length);
		// One after another, so they keep the order they were written in.
		void titles
			.reduce<Promise<unknown>>(
				(previous, text) =>
					previous.then(() =>
						create
							.mutateAsync({
								project: parent.projectId,
								data: {
									title: text,
									status: "todo",
									parentId: parent.id,
									cycleId: parent.cycleId ?? undefined,
								},
							})
							.finally(() => setSaving((count) => count - 1)),
					),
				Promise.resolve(),
			)
			.catch((error: Error) => {
				setSaving(0);
				toastRefusal(error);
			});
	};
	const keys = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "Escape") {
			// Esc clears what is written; with nothing written, it closes the row
			// (or, in the panel, the panel).
			if (!title) {
				if (!onClose) return;
				event.preventDefault();
				event.stopPropagation();
				onClose();
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			setTitle("");
		}
	};
	// Enter submits the form: a phone's keyboard sends its Enter (or Go) as
	// that, once the word being typed is in, where a key press may not come.
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const text = title.trim();
		if (!text || titleLength(text) > TITLE_MAX) return;
		setTitle("");
		add([text]);
	};
	const paste = (event: ClipboardEvent<HTMLInputElement>) => {
		const text = event.clipboardData.getData("text/plain");
		if (!/\r?\n/.test(text.trim())) return;
		event.preventDefault();
		const field = event.currentTarget;
		// What was typed before the cursor starts the first line; after it ends the last.
		const before = title.slice(0, field.selectionStart ?? title.length);
		const after = title.slice(field.selectionEnd ?? title.length);
		const lines = `${before}${text}${after}`
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean);
		// The lines that fit are added; the first too long for a title stays
		// in the field, which says why.
		const fit = lines.filter((line) => titleLength(line) <= TITLE_MAX);
		setTitle(lines.find((line) => titleLength(line) > TITLE_MAX) ?? "");
		if (fit.length) add(fit);
	};
	return (
		<form
			onSubmit={submit}
			className="group/add focus-within:bg-accent/50 hover:bg-accent/30 -mx-1.5 flex h-8 min-w-0 items-center gap-1.5 rounded-md pr-1 pl-1.5 transition-colors pointer-coarse:h-10"
		>
			<span className="grid size-4 shrink-0 place-items-center" />
			<Plus
				aria-hidden
				className="text-muted-foreground group-focus-within/add:text-heading size-4 shrink-0"
			/>
			<input
				id={id}
				data-field-focus="subtasks"
				// Opened by hand, from a row: the focus goes straight to it.
				// oxlint-disable-next-line jsx-a11y/no-autofocus
				autoFocus={autoFocus}
				value={title}
				aria-label={t("subtasks.add")}
				aria-invalid={tooLong || undefined}
				aria-describedby={tooLong ? `${id}-too-long` : `${id}-hint`}
				placeholder={t("subtasks.add")}
				onChange={(event) => setTitle(event.target.value)}
				onKeyDown={keys}
				onPaste={paste}
				enterKeyHint="enter"
				autoComplete="off"
				className="placeholder:text-muted-foreground h-7 min-w-0 flex-1 bg-transparent px-1 text-sm outline-none"
			/>
			<span id={`${id}-hint`} className="sr-only">
				{t("subtasks.hint")}
			</span>
			{tooLong ? (
				<span
					id={`${id}-too-long`}
					role="alert"
					title={t("titleTooLong", { max: TITLE_MAX, count: length })}
					className="text-destructive max-w-64 shrink truncate text-xs"
				>
					{t("titleTooLong", { max: TITLE_MAX, count: length })}
				</span>
			) : null}
			{saving > 0 ? (
				<span role="status" className="text-muted-foreground shrink-0 text-xs">
					{t("subtasks.adding", { count: saving })}
				</span>
			) : null}
		</form>
	);
}
