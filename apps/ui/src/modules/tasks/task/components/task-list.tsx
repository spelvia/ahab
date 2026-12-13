import { cn } from "cn";
import { ChevronRight, CornerDownRight, Plus } from "lucide-react";
import { Fragment, memo, type ReactNode, useCallback, useId, useMemo, useState } from "react";

import { TaskTypeIcon, useTaskMarkers } from "@/modules/tasks/organization";
import { TaskSessionStates } from "@/modules/tasks/session";
import { type FoldingChip, FoldingChips } from "@/modules/tasks/task/components/folding-chips";
import {
	TaskMenu,
	useActions,
	startDrag,
	useIsChecked,
	useIsSelected,
	useSectionDrop,
	useOpenInWindow,
} from "@/modules/tasks/task/components/task-actions";
import { useTaskDisplay } from "@/modules/tasks/task/components/task-display";
import { useTaskFold } from "@/modules/tasks/task/components/task-fold";
import {
	LabelsChip,
	ModuleChip,
	PriorityChip,
	StatusChip,
	SubtaskProgress,
} from "@/modules/tasks/task/components/task-properties";
import { ReadOnlyChips } from "@/modules/tasks/task/components/task-property-chip";
import { TaskCheck, useSelectClick } from "@/modules/tasks/task/components/task-selection";
import { SubtaskEntry } from "@/modules/tasks/task/components/task-subtasks";
import {
	foldedOf,
	LABELS,
	nestTasks,
	PRIORITIES,
	type TaskRowEntry,
} from "@/modules/tasks/task/model";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { useCoarsePointer } from "@/shared/media";

/** Left padding per level of sub-task. */
const INDENT = 20;
/** The deepest level that still indents; deeper ones say their level instead. */
const MAX_INDENT = 4;

/**
 * Tasks as rows, each sub-task under its parent (collapsible) when both are
 * here, else marked with its parent's number.
 */
export function TaskList({
	items,
	cycleId,
	drag,
}: {
	items: Task[];
	/** The section's cycle (`null`: the Backlog): what a row dropped here joins. */
	cycleId: string | null;
	/** Rows drag to other sections and take drops (not in a completed cycle). */
	drag: boolean;
}) {
	const { items: all, deletedTasks } = useActions();
	const { fold, folded, toggle: foldTask } = useTaskFold();
	const collapsed = useMemo(() => foldedOf(fold, items), [fold, items]);
	// The task whose row to add sub-tasks is open, under its own.
	const [adding, setAdding] = useState<string | null>(null);
	const entryId = useId();
	const rows = useMemo(
		() => nestTasks(items, [...all, ...deletedTasks], collapsed),
		[items, all, deletedTasks, collapsed],
	);
	// The same while nothing they use changes, so the rows need not redraw.
	const toggle = useCallback((id: string) => foldTask(id), [foldTask]);
	const startAdding = useCallback(
		(id: string) => {
			// Unfolded, so what it adds shows above the row.
			if (folded(id)) foldTask(id, false);
			setAdding(id);
		},
		[folded, foldTask],
	);
	if (!rows.length) return null;
	// The add row goes after the parent's last row below it.
	const at = rows.findIndex((row) => row.task.id === adding);
	const parentRow = at >= 0 ? rows[at] : undefined;
	const after = parentRow
		? rows.findIndex((row, index) => index > at && row.depth <= parentRow.depth)
		: -1;
	const end = !parentRow ? -1 : after === -1 ? rows.length - 1 : after - 1;
	return (
		// A completed cycle's rows only show (and open) their tasks.
		<ReadOnlyChips.Provider value={!drag}>
			<ul>
				{rows.map((row, index) => (
					<Fragment key={row.task.id}>
						<TaskRow
							row={row}
							peers={items}
							cycleId={cycleId}
							drag={drag}
							collapsed={collapsed.has(row.task.id)}
							onToggle={toggle}
							onAddSubtask={drag ? startAdding : undefined}
						/>
						{parentRow && index === end ? (
							<li
								className="border-b py-1 pr-2"
								style={{ paddingLeft: 12 + Math.min(parentRow.depth + 1, MAX_INDENT) * INDENT }}
							>
								<SubtaskEntry
									parent={parentRow.task}
									id={entryId}
									autoFocus
									onClose={() => setAdding(null)}
								/>
							</li>
						) : null}
					</Fragment>
				))}
			</ul>
		</ReadOnlyChips.Provider>
	);
}

interface TaskRowProps {
	row: TaskRowEntry;
	peers: Task[];
	cycleId: string | null;
	drag: boolean;
	collapsed: boolean;
	/** Folds or unfolds the sub-tasks of the task with this id. */
	onToggle: (id: string) => void;
	/** Opens the row to add sub-tasks under the task with this id (not in a completed cycle). */
	onAddSubtask?: (id: string) => void;
}

/**
 * A row redraws only when what it shows changes: its task, its place in the
 * tree, its section's order. Opening another task leaves it be.
 */
const TaskRow = memo(
	TaskRowView,
	(a: TaskRowProps, b: TaskRowProps) =>
		a.row.task === b.row.task &&
		a.row.depth === b.row.depth &&
		a.row.children === b.row.children &&
		a.row.parentNumber === b.row.parentNumber &&
		a.peers === b.peers &&
		a.cycleId === b.cycleId &&
		a.drag === b.drag &&
		a.collapsed === b.collapsed &&
		a.onToggle === b.onToggle &&
		a.onAddSubtask === b.onAddSubtask,
);

function TaskRowView({
	row,
	peers,
	cycleId,
	collapsed,
	onToggle: toggleTask,
	drag,
	onAddSubtask: addUnder,
}: TaskRowProps) {
	const { t } = useTranslation("tasks");
	const { open } = useActions();
	const selected = useIsSelected(row.task.id);
	const checked = useIsChecked(row.task.id);
	const onToggle = () => toggleTask(row.task.id);
	const onAddSubtask = addUnder ? () => addUnder(row.task.id) : undefined;
	const selectClick = useSelectClick();
	const inWindow = useOpenInWindow(row.task.id);
	const display = useTaskDisplay();
	const coarse = useCoarsePointer();
	const { task, depth } = row;
	const drop = useSectionDrop(cycleId, task);
	const noPriority = !PRIORITIES.includes(task.priority) || task.priority === "none";
	const priority = display.properties.priority;
	// On a touch screen an unset priority shows nothing (the panel sets it).
	const priorityShown = priority && !(coarse && noPriority);
	const chips = useRowChips(task);
	// Narrow, a row is two lines: the title, then what is known about it.
	const twoLine = display.size !== "regular";
	const label = t("card.label", { number: task.number, title: task.title });

	const toggle =
		row.children > 0 ? (
			<button
				type="button"
				aria-expanded={!collapsed}
				aria-label={t(collapsed ? "list.expand" : "list.collapse", {
					number: task.number,
					count: row.children,
				})}
				onClick={onToggle}
				className="text-muted-foreground hover:text-foreground focus-visible:ring-ring grid size-5 place-items-center rounded outline-none focus-visible:ring-2 pointer-coarse:size-8"
			>
				<ChevronRight
					aria-hidden
					className={cn("size-3.5 transition-transform", !collapsed && "rotate-90")}
				/>
			</button>
		) : null;
	// The toggle's slot is 16px wide; a finger's 32px button overhangs it.
	const slot = (
		<span className="grid size-4 shrink-0 place-items-center pointer-coarse:-mx-2 pointer-coarse:size-8">
			{toggle}
		</span>
	);
	const type = display.properties.type ? <TaskTypeIcon taskId={task.id} /> : null;
	// Past the deepest indent, the level, muted.
	const level =
		depth > MAX_INDENT ? (
			<span
				role="img"
				title={t("subtasks.level", { level: depth + 1 })}
				aria-label={t("subtasks.level", { level: depth + 1 })}
				className="text-muted-foreground flex shrink-0 items-center font-mono text-[10px]"
			>
				L{depth + 1}
			</span>
		) : null;
	const number =
		display.size === "tiny" && !twoLine ? null : (
			<span
				className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums"
				style={twoLine ? undefined : { width: `${display.digits + 1}ch` }}
			>
				#{task.number}
			</span>
		);
	const parent =
		row.parentNumber !== undefined ? (
			<span
				className="text-muted-foreground flex shrink-0 items-center gap-0.5 font-mono text-xs"
				title={t("list.parent", { number: row.parentNumber })}
			>
				<CornerDownRight aria-hidden className="size-3" />
				<span aria-label={t("list.parent", { number: row.parentNumber })}>#{row.parentNumber}</span>
			</span>
		) : null;
	const title = (
		<button
			type="button"
			data-row-title={twoLine ? undefined : ""}
			data-task-open
			aria-current={selected || undefined}
			title={task.title}
			{...inWindow}
			onClick={(event) => {
				if (!drag || !selectClick(event, task)) open(task.id);
			}}
			className={cn(
				"focus-visible:ring-ring min-w-0 flex-1 rounded text-left outline-none hover:underline focus-visible:ring-2",
				// Done: struck through, wherever it shows.
				task.status === "done" ? "text-muted-foreground line-through decoration-1" : "text-heading",
				twoLine
					? "line-clamp-2 py-0.5 break-words pointer-coarse:py-1.5"
					: "truncate py-1 pointer-coarse:py-2",
			)}
		>
			{task.title}
		</button>
	);
	const sessions = display.properties.sessions ? (
		// Session state is never folded away: it may be asking for you.
		<TaskSessionStates taskId={task.id} compact={twoLine} />
	) : null;
	const priorityChip = priorityShown ? (
		<div
			className={cn(
				"flex w-6 shrink-0 justify-center pointer-coarse:w-8",
				// No priority: the dash is only the picker's handle, on hover or focus.
				noPriority &&
					"opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-[[data-state=open]]:opacity-100",
			)}
		>
			<PriorityChip task={task} compact />
		</div>
	) : null;
	const status = (
		<div className={cn("flex shrink-0", twoLine ? "w-6 pointer-coarse:w-8" : "w-26")}>
			<StatusChip task={task} compact={twoLine} />
		</div>
	);
	const reveal =
		"opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100";
	// On hover, and always while choosing (with a finger, only then: ⋯ starts it).
	const tick = drag ? (
		<TaskCheck
			task={task}
			className={cn(
				"opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[checking]:opacity-100",
				"pointer-coarse:hidden pointer-coarse:data-[checking]:flex",
			)}
		/>
	) : null;
	const addLabel = t("list.addSubtask", { number: task.number });
	const menu = (
		<>
			{onAddSubtask && !coarse ? (
				// On a touch screen the ⋯ offers it instead: no hover to find it.
				<button
					type="button"
					aria-label={addLabel}
					title={addLabel}
					onClick={onAddSubtask}
					className={cn(
						"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid size-6 shrink-0 place-items-center rounded outline-none focus-visible:ring-2",
						reveal,
					)}
				>
					<Plus aria-hidden className="size-4" />
				</button>
			) : null}
			<TaskMenu
				task={task}
				peers={peers}
				readOnly={!drag}
				onAddSubtask={onAddSubtask}
				className={cn("-ml-1", reveal)}
			/>
		</>
	);
	const rowClass =
		// A drop before this row: a line along its top; under it (a sub-task): the
		// row outlined. A moved row is marked for a moment.
		"group/row data-[moved]:bg-accent transition-colors duration-150 hover:bg-accent/40 focus-within:bg-accent/40 data-[selected]:bg-accent/70 data-[checked]:bg-primary/10 relative min-w-0 border-b pr-1 text-sm data-[drop-active]:before:bg-primary data-[drop-active]:before:absolute data-[drop-active]:before:inset-x-0 data-[drop-active]:before:-top-px data-[drop-active]:before:h-0.5 data-[drop-nest]:bg-primary/10 data-[drop-nest]:ring-primary data-[drop-nest]:ring-1 data-[drop-nest]:ring-inset";
	return (
		<li
			{...(drag ? drop : {})}
			data-task-id={task.id}
			data-selected={selected || undefined}
			data-checked={checked || undefined}
			draggable={drag || undefined}
			onDragStart={drag ? (e) => startDrag(e, task) : undefined}
			style={{ paddingLeft: 12 + Math.min(depth, MAX_INDENT) * INDENT }}
			className={cn(
				rowClass,
				twoLine
					? "flex flex-col gap-0.5 py-1.5"
					: "flex h-10 items-center gap-2 pointer-coarse:h-12",
			)}
		>
			{twoLine ? (
				<>
					<div className="flex min-w-0 items-start gap-2">
						{tick}
						<span className="flex h-6 shrink-0 items-center">{slot}</span>
						{level}
						{title}
						{menu}
					</div>
					{/* Small, under the title, aligned with it. */}
					<div className="flex h-7 min-w-0 items-center gap-1.5 pl-6 text-xs pointer-coarse:h-8">
						{type}
						{number}
						{parent}
						<FoldingChips chips={chips} label={label} />
						<span className="ml-auto flex shrink-0 items-center gap-1">
							{sessions}
							{priorityChip}
							{status}
						</span>
					</div>
				</>
			) : (
				<>
					{tick}
					{slot}
					{level}
					{type}
					{number}
					{parent}
					{title}
					<FoldingChips chips={chips} label={label} />
					{sessions}
					{/* Priority and status keep fixed slots, so they line up down the list. */}
					{priorityChip}
					{status}
					{menu}
				</>
			)}
		</li>
	);
}

/** The chips a row folds when short of room, in order, leaving out those with nothing to say. */
function useRowChips(task: Task): FoldingChip[] {
	const { t } = useTranslation("tasks");
	const { childrenByParent, filters } = useActions();
	const { properties } = useTaskDisplay();
	const markers = useTaskMarkers(task.id);
	const chips: FoldingChip[] = [];
	const add = (key: keyof typeof properties, node: ReactNode, extra?: Partial<FoldingChip>) =>
		chips.push({ key, name: t(`chip.names.${key as ChipName}`), node, ...extra });
	const filtered = Object.keys(filters);
	if (properties.labels && markers?.labels.length)
		add("labels", <LabelsChip task={task} quiet />, {
			pinned: filtered.some((key) => key.startsWith(LABELS)),
			more: markers.labels.length > 1,
		});
	if (properties.module && markers?.module)
		add("module", <ModuleChip task={task} quiet />, { pinned: filtered.includes("module") });
	if (properties.subtasks && childrenByParent.get(task.id)?.length)
		add(
			"subtasks",
			<span className="px-1">
				<SubtaskProgress task={task} />
			</span>,
		);
	return chips;
}

type ChipName = "labels" | "module" | "subtasks";
