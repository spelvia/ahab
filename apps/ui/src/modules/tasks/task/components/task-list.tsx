import { cn } from "cn";
import { ChevronRight, CornerDownRight } from "lucide-react";
import { type ReactNode, useState } from "react";

import { TaskTypeIcon, useTaskMarkers } from "@/modules/tasks/organization";
import { TaskSessionStates } from "@/modules/tasks/session";
import { type FoldingChip, FoldingChips } from "@/modules/tasks/task/components/folding-chips";
import {
	TaskMenu,
	useActions,
	startDrag,
	useDrop,
} from "@/modules/tasks/task/components/task-actions";
import { ChecklistProgress } from "@/modules/tasks/task/components/task-checklist";
import { useTaskDisplay } from "@/modules/tasks/task/components/task-display";
import {
	BoardChip,
	LabelsChip,
	ModuleChip,
	PriorityChip,
	StatusChip,
	SubtaskProgress,
} from "@/modules/tasks/task/components/task-properties";
import { nestTasks, PRIORITIES, type TaskRowEntry } from "@/modules/tasks/task/model";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { usePhone } from "@/shared/media";

/** Left padding per level of sub-task. */
const INDENT = 20;

/**
 * Tasks as rows, each sub-task under its parent (collapsible) when both are
 * here, else marked with its parent's number.
 */
export function TaskList({
	items,
	drag,
}: {
	items: Task[];
	/** Rows drag to other groups and take drops (grouped by status only). */
	drag: boolean;
}) {
	const { items: all } = useActions();
	const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
	const rows = nestTasks(items, all, collapsed);
	const toggle = (id: string) =>
		setCollapsed((current) => {
			const next = new Set(current);
			if (!next.delete(id)) next.add(id);
			return next;
		});
	if (!rows.length) return null;
	return (
		<ul>
			{rows.map((row) => (
				<TaskRow
					key={row.task.id}
					row={row}
					peers={items}
					drag={drag}
					collapsed={collapsed.has(row.task.id)}
					onToggle={() => toggle(row.task.id)}
				/>
			))}
		</ul>
	);
}

function TaskRow({
	row,
	peers,
	collapsed,
	onToggle,
	drag,
}: {
	row: TaskRowEntry;
	peers: Task[];
	drag: boolean;
	collapsed: boolean;
	onToggle: () => void;
}) {
	const { t } = useTranslation("tasks");
	const { open, selected } = useActions();
	const display = useTaskDisplay();
	const phone = usePhone();
	const { task, depth } = row;
	const drop = useDrop(task.status, task);
	const chips = useRowChips(task);
	const tiny = display.size === "tiny";
	// A phone gives the title the room a status label would take.
	const iconStatus = tiny || phone;
	const noPriority = !PRIORITIES.includes(task.priority) || task.priority === "none";
	return (
		<li
			{...(drag ? drop : {})}
			data-task-id={task.id}
			data-selected={selected === task.id || undefined}
			draggable={drag || undefined}
			onDragStart={drag ? (e) => startDrag(e, task) : undefined}
			style={{ paddingLeft: 12 + depth * INDENT }}
			className="group/row data-[drop-active]:ring-primary hover:bg-accent/40 focus-within:bg-accent/40 data-[selected]:bg-accent/70 relative flex h-10 min-w-0 items-center gap-2 border-b pr-1 text-sm data-[drop-active]:ring-1 data-[drop-active]:ring-inset pointer-coarse:h-12"
		>
			<span className="grid size-4 shrink-0 place-items-center">
				{row.children > 0 ? (
					<button
						type="button"
						aria-expanded={!collapsed}
						aria-label={t(collapsed ? "list.expand" : "list.collapse", {
							number: task.number,
							count: row.children,
						})}
						onClick={onToggle}
						className="text-muted-foreground hover:text-foreground focus-visible:ring-ring relative grid size-5 place-items-center rounded outline-none focus-visible:ring-2 pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 pointer-coarse:after:content-['']"
					>
						<ChevronRight
							aria-hidden
							className={cn("size-3.5 transition-transform", !collapsed && "rotate-90")}
						/>
					</button>
				) : null}
			</span>
			{display.properties.type ? <TaskTypeIcon taskId={task.id} /> : null}
			{display.size === "tiny" ? null : (
				<span
					className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums"
					style={{ width: `${display.digits + 1}ch` }}
				>
					#{task.number}
				</span>
			)}
			{row.parentNumber !== undefined ? (
				<span
					className="text-muted-foreground flex shrink-0 items-center gap-0.5 font-mono text-xs"
					title={t("list.parent", { number: row.parentNumber })}
				>
					<CornerDownRight aria-hidden className="size-3" />
					<span aria-label={t("list.parent", { number: row.parentNumber })}>
						#{row.parentNumber}
					</span>
				</span>
			) : null}
			<button
				type="button"
				data-row-title
				data-task-open
				aria-current={selected === task.id || undefined}
				title={task.title}
				onClick={() => open(task.id)}
				className="text-heading focus-visible:ring-ring min-w-0 flex-1 truncate rounded py-1 text-left outline-none hover:underline focus-visible:ring-2 pointer-coarse:py-2"
			>
				{task.title}
			</button>
			<FoldingChips
				chips={chips}
				fold={display.size !== "regular"}
				label={t("card.label", { number: task.number, title: task.title })}
			/>
			{/* Session state is never folded away: it may be asking for you. */}
			{display.properties.sessions ? (
				<TaskSessionStates taskId={task.id} compact={display.size !== "regular"} />
			) : null}
			{/* Priority and status keep fixed slots, so they line up down the list. */}
			{display.properties.priority && display.grouping !== "priority" ? (
				<div
					className={cn(
						"flex w-6 shrink-0 justify-center pointer-coarse:w-8",
						// No priority: the dash is only the picker's handle, on hover or focus.
						noPriority &&
							"opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100",
					)}
				>
					<PriorityChip task={task} compact />
				</div>
			) : null}
			<div className={cn("flex shrink-0", iconStatus ? "w-6 pointer-coarse:w-8" : "w-26")}>
				<StatusChip task={task} compact={iconStatus} />
			</div>
			<TaskMenu
				task={task}
				peers={peers}
				className="-ml-1 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
			/>
		</li>
	);
}

/** The chips a row folds when short of room, in order, leaving out those with nothing to say. */
function useRowChips(task: Task): FoldingChip[] {
	const { t } = useTranslation("tasks");
	const { childrenByParent } = useActions();
	const { properties, hideModule, grouping } = useTaskDisplay();
	const markers = useTaskMarkers(task.id);
	const chips: FoldingChip[] = [];
	const add = (key: keyof typeof properties, node: ReactNode) =>
		chips.push({ key, name: t(`chip.names.${key as ChipName}`), node });
	if (properties.labels && markers?.labels.length) add("labels", <LabelsChip task={task} quiet />);
	if (properties.module && !hideModule && grouping !== "module" && markers?.module)
		add("module", <ModuleChip task={task} quiet />);
	if (properties.subtasks && childrenByParent.get(task.id)?.length)
		add(
			"subtasks",
			<span className="px-1">
				<SubtaskProgress task={task} />
			</span>,
		);
	if (properties.criteria && task.criteria.length)
		add(
			"criteria",
			<span className="px-1">
				<ChecklistProgress criteria={task.criteria} />
			</span>,
		);
	if (properties.onBoard && task.onBoard) add("onBoard", <BoardChip task={task} compact />);
	return chips;
}

type ChipName = "labels" | "module" | "subtasks" | "criteria" | "onBoard";
