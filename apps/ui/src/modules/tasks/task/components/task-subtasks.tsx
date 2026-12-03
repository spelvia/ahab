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
import { type ClipboardEvent, type KeyboardEvent, useRef, useState } from "react";

import { StartAgentDialog, TaskSessionStates } from "@/modules/tasks/session";
import { useCreateTask } from "@/modules/tasks/task/api";
import { useActions } from "@/modules/tasks/task/components/task-actions";
import {
	PriorityChip,
	StatusChip,
	SubtaskProgress,
} from "@/modules/tasks/task/components/task-properties";
import { ReadOnlyChips } from "@/modules/tasks/task/components/task-property-chip";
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

/** Indent per level of the tree, and the deepest level that still indents. */
const INDENT = 16;
const MAX_INDENT = 4;

/** A row of the tree: a sub-task at its depth below the panel's task (0: a direct one). */
interface Row {
	task: Task;
	depth: number;
	children: number;
}

/**
 * The panel's Sub-tasks: its direct sub-tasks with a progress ring, each
 * unfolding into its own (at any depth), then a title-only row to add more.
 * Shows only when there are some, or one is being added (`adding`).
 */
export function TaskSubtasks({
	task,
	frozen,
	adding,
	onAddingChange,
	entryId,
}: {
	task: Task;
	/** A completed cycle's task: the tree shows, nothing changes. */
	frozen: boolean;
	adding: boolean;
	onAddingChange: (adding: boolean) => void;
	/** The add row's field, for the action row's + Sub-task to come back to. */
	entryId: string;
}) {
	const { t } = useTranslation("tasks");
	const { childrenByParent } = useActions();
	const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set());
	const direct = childrenByParent.get(task.id) ?? [];
	if (!direct.length && !adding) return null;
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
		<section className="grid grid-cols-1 gap-1" data-subtasks>
			<div className="flex items-center gap-2">
				<h3 tabIndex={-1} className="text-heading text-sm font-semibold outline-none">
					{t("task.subtasks")}
				</h3>
				<SubtaskProgress task={task} focusable />
			</div>
			{rows.length ? (
				<ReadOnlyChips.Provider value={frozen}>
					<ul className="grid grid-cols-1 border-t">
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
			{frozen ? null : (
				<SubtaskEntry
					parent={task}
					id={entryId}
					autoFocus={adding}
					onClose={() => onAddingChange(false)}
				/>
			)}
		</section>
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
	const deeper = depth > MAX_INDENT;
	return (
		<li
			data-subtask-id={task.id}
			className="group/sub hover:bg-accent/40 focus-within:bg-accent/40 flex min-h-9 min-w-0 items-center gap-1.5 border-b pr-0.5 transition-colors duration-150"
			style={{ paddingLeft: Math.min(depth, MAX_INDENT) * INDENT }}
		>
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
					<CornerDownRight aria-hidden className="size-3" />
					{depth + 1}
				</span>
			) : null}
			<StatusChip task={task} compact />
			<span className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums">
				#{task.number}
			</span>
			<button
				type="button"
				onClick={() => open(task.id)}
				title={task.title}
				aria-label={t("card.label", { number: task.number, title: task.title })}
				className={cn(
					"focus-visible:ring-ring min-w-0 flex-1 truncate rounded py-1 text-left text-sm outline-none hover:underline focus-visible:ring-2 pointer-coarse:py-2",
					task.status === "done" ? "text-muted-foreground" : "text-heading",
				)}
			>
				{task.title}
			</button>
			<SubtaskProgress task={task} />
			<TaskSessionStates taskId={task.id} compact />
			<span className="flex w-6 shrink-0 justify-center pointer-coarse:w-8">
				<PriorityChip task={task} compact quiet />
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
						className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent grid size-6 shrink-0 place-items-center rounded opacity-0 outline-none group-focus-within/sub:opacity-100 group-hover/sub:opacity-100 focus-visible:ring-2 data-[state=open]:opacity-100 pointer-coarse:size-8 pointer-coarse:opacity-100"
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
function SubtaskEntry({
	parent,
	id,
	autoFocus,
	onClose,
}: {
	parent: Task;
	id: string;
	autoFocus: boolean;
	onClose: () => void;
}) {
	const { t } = useTranslation("tasks");
	const create = useCreateTask(parent.projectId);
	const [title, setTitle] = useState("");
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
			// Esc leaves the row, not the panel.
			event.preventDefault();
			event.stopPropagation();
			setTitle("");
			event.currentTarget.blur();
			onClose();
		} else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
			event.preventDefault();
			const text = title.trim();
			if (!text) return;
			setTitle("");
			add([text]);
		}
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
		setTitle("");
		add(lines);
	};
	return (
		<div className="flex h-9 min-w-0 items-center gap-1.5 pr-1">
			<Plus aria-hidden className="text-muted-foreground size-4 shrink-0" />
			<input
				id={id}
				// The row is asked for: it takes the focus as it opens.
				autoFocus={autoFocus}
				value={title}
				maxLength={200}
				aria-label={t("subtasks.add")}
				aria-describedby={`${id}-hint`}
				placeholder={t("subtasks.add")}
				onChange={(event) => setTitle(event.target.value)}
				onKeyDown={keys}
				onPaste={paste}
				className="placeholder:text-muted-foreground focus-visible:ring-ring/40 h-8 min-w-0 flex-1 rounded-md bg-transparent px-1 text-sm outline-none focus-visible:ring-2"
			/>
			<span id={`${id}-hint`} className="sr-only">
				{t("subtasks.hint")}
			</span>
			{saving > 0 ? (
				<span role="status" className="text-muted-foreground shrink-0 text-xs">
					{t("subtasks.adding", { count: saving })}
				</span>
			) : null}
		</div>
	);
}
