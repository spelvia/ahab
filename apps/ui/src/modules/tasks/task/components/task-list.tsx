import { cn } from "cn";
import { ChevronRight, CornerDownRight, ListTree } from "lucide-react";
import { type ReactNode, useState } from "react";

import { TaskTypeIcon, useTaskMarkers } from "@/modules/tasks/organization";
import { TaskSessionStates, useTaskSessionCount } from "@/modules/tasks/session";
import { FoldingChips } from "@/modules/tasks/task/components/folding-chips";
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
} from "@/modules/tasks/task/components/task-properties";
import { nestTasks, type TaskRowEntry } from "@/modules/tasks/task/model";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";

/** Left padding per level of sub-task. */
const INDENT = 20;

/**
 * Tasks as rows, each sub-task under its parent (collapsible) when both are
 * here, else marked with its parent's number.
 */
export function TaskList({ items }: { items: Task[] }) {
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
}: {
	row: TaskRowEntry;
	peers: Task[];
	collapsed: boolean;
	onToggle: () => void;
}) {
	const { t } = useTranslation("tasks");
	const { open, selected } = useActions();
	const display = useTaskDisplay();
	const { task, depth } = row;
	const drop = useDrop(task.status, task);
	const chips = useRowChips(task);
	return (
		<li
			{...drop}
			data-task-id={task.id}
			data-selected={selected === task.id || undefined}
			draggable
			onDragStart={(e) => startDrag(e, task)}
			style={{ paddingLeft: 12 + depth * INDENT }}
			className="group/row data-[drop-active]:ring-primary hover:bg-accent/40 focus-within:bg-accent/40 data-[selected]:bg-accent/70 relative flex h-10 min-w-0 items-center gap-2 border-b pr-2 text-sm data-[drop-active]:ring-1 data-[drop-active]:ring-inset pointer-coarse:h-12"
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
						className="text-muted-foreground hover:text-foreground focus-visible:ring-ring grid size-5 place-items-center rounded outline-none focus-visible:ring-2 pointer-coarse:size-8"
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
				className="text-heading focus-visible:ring-ring min-w-0 flex-1 truncate rounded py-1 text-left outline-none hover:underline focus-visible:ring-2"
			>
				{task.title}
			</button>
			<FoldingChips
				chips={chips}
				fold={display.size !== "regular"}
				label={t("card.label", { number: task.number, title: task.title })}
			/>
			{/* As wide as the longest status, so statuses line up down the list. */}
			<div className="flex w-26 shrink-0">
				<StatusChip task={task} />
			</div>
			<TaskMenu
				task={task}
				peers={peers}
				className="opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
			/>
		</li>
	);
}

/** The chips a row shows, in order, leaving out those with nothing to say. */
function useRowChips(task: Task) {
	const { t } = useTranslation("tasks");
	const { childrenByParent } = useActions();
	const { properties, hideModule } = useTaskDisplay();
	const markers = useTaskMarkers(task.id);
	const sessions = useTaskSessionCount(task.id);
	const children = childrenByParent.get(task.id) ?? [];
	const done = children.filter((item) => item.status === "done").length;
	const chips: { key: string; node: ReactNode }[] = [];
	if (properties.priority)
		chips.push({ key: "priority", node: <PriorityChip task={task} compact /> });
	if (properties.labels && markers?.labels.length)
		chips.push({ key: "labels", node: <LabelsChip task={task} quiet /> });
	if (properties.module && !hideModule && markers?.module)
		chips.push({ key: "module", node: <ModuleChip task={task} quiet /> });
	if (properties.subtasks && children.length)
		chips.push({
			key: "subtasks",
			node: (
				<span
					className="text-muted-foreground inline-flex items-center gap-1 px-1 text-xs tabular-nums"
					title={t("task.progress", { done, total: children.length })}
					aria-label={t("task.progress", { done, total: children.length })}
				>
					<ListTree aria-hidden className="size-3.5" />
					{done}/{children.length}
				</span>
			),
		});
	if (properties.criteria && task.criteria.length)
		chips.push({
			key: "criteria",
			node: (
				<span className="px-1">
					<ChecklistProgress criteria={task.criteria} />
				</span>
			),
		});
	if (properties.sessions && sessions)
		chips.push({ key: "sessions", node: <TaskSessionStates taskId={task.id} /> });
	if (properties.onBoard && task.onBoard)
		chips.push({ key: "onBoard", node: <BoardChip task={task} compact /> });
	return chips;
}
