import { cn } from "cn";
import { ChevronRight, CornerDownRight } from "lucide-react";
import { memo } from "react";

import { TaskTypeIcon } from "@/modules/tasks/organization";
import { TaskSessionNeedsYou, TaskSessionStates } from "@/modules/tasks/session";
import {
	TaskMenu,
	useActions,
	useChecking,
	useIsChecked,
	useIsSelected,
	startDrag,
	useDrop,
	useOpenInWindow,
} from "@/modules/tasks/task/components/task-actions";
import { useTaskDisplay } from "@/modules/tasks/task/components/task-display";
import {
	LabelsChip,
	ModuleChip,
	PriorityChip,
	SubtaskProgress,
} from "@/modules/tasks/task/components/task-properties";
import { TaskCheck, useSelectClick } from "@/modules/tasks/task/components/task-selection";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";

/**
 * A task on the board: its type and number (and "Needs you" while a linked
 * session waits), the title in up to three lines, then its chips.
 */
interface TaskCardProps {
	task: Task;
	peers: Task[];
	/** Stacked under its parent's card: the parent is plain to see, and it is a layer down. */
	nested?: boolean;
	/** Its sub-tasks stacked under it: how many (none: no toggle), and whether they are folded away. */
	below?: number;
	folded?: boolean;
	/** Folds or unfolds the sub-tasks of the task with this id. */
	onToggle?: (id: string) => void;
}

/** A card redraws only when what it shows changes: opening another task leaves it be. */
export const TaskCard = memo(TaskCardView);

function TaskCardView({
	task,
	peers,
	nested = false,
	below = 0,
	folded = false,
	onToggle,
}: TaskCardProps) {
	const { t } = useTranslation("tasks");
	const { open, items, deletedTasks } = useActions();
	const selected = useIsSelected(task.id);
	const checked = useIsChecked(task.id);
	const checking = useChecking();
	const fold =
		below && onToggle ? { count: below, folded, onToggle: () => onToggle(task.id) } : undefined;
	const selectClick = useSelectClick();
	const inWindow = useOpenInWindow(task.id);
	const { properties } = useTaskDisplay();
	const parent =
		task.parentId && !nested
			? (items.find((item) => item.id === task.parentId) ??
				deletedTasks.find((item) => item.id === task.parentId))
			: undefined;
	const drop = useDrop(task.status, task);
	return (
		<article
			{...drop}
			data-task-id={task.id}
			data-selected={selected || undefined}
			data-checked={checked || undefined}
			draggable
			onDragStart={(e) => startDrag(e, task)}
			aria-label={t("card.label", { number: task.number, title: task.title })}
			data-nested={nested || undefined}
			className="group/card data-[drop-active]:ring-primary bg-background data-[nested]:bg-muted/40 hover:border-input data-[selected]:border-heading data-[selected]:bg-accent/70 data-[checked]:border-primary data-[checked]:bg-primary/10 data-[moved]:bg-accent data-[drop-nest]:bg-primary/5 data-[drop-nest]:ring-primary relative rounded-md border p-2.5 transition-colors duration-150 data-[drop-active]:ring-1 data-[drop-active]:ring-inset data-[drop-nest]:ring-2 data-[drop-nest]:ring-inset data-[nested]:p-2"
		>
			<div className="text-muted-foreground flex h-5 min-w-0 items-center gap-1.5 pr-7 text-xs">
				{/* While choosing, every card has its box (Ctrl or ⌘-click starts it). */}
				{checking ? <TaskCheck task={task} /> : null}
				{fold ? (
					<button
						type="button"
						aria-expanded={!fold.folded}
						aria-label={t(fold.folded ? "list.expand" : "list.collapse", {
							number: task.number,
							count: fold.count,
						})}
						title={t(fold.folded ? "list.expand" : "list.collapse", {
							number: task.number,
							count: fold.count,
						})}
						onClick={fold.onToggle}
						className="hover:text-foreground hover:bg-accent focus-visible:ring-ring -ml-1 grid size-5 shrink-0 place-items-center rounded outline-none focus-visible:ring-2 pointer-coarse:size-8"
					>
						<ChevronRight
							aria-hidden
							className={cn("size-3.5 transition-transform", !fold.folded && "rotate-90")}
						/>
					</button>
				) : null}
				{properties.type ? <TaskTypeIcon taskId={task.id} /> : null}
				<span className="shrink-0 font-mono tabular-nums">#{task.number}</span>
				{parent ? (
					// A sub-task says whose, muted: "↳ #4".
					<span
						title={t("list.parent", { number: parent.number })}
						aria-label={t("list.parent", { number: parent.number })}
						className="flex shrink-0 items-center gap-0.5 font-mono tabular-nums"
					>
						<CornerDownRight aria-hidden className="size-3" />#{parent.number}
					</span>
				) : null}
				{properties.sessions ? <TaskSessionNeedsYou taskId={task.id} /> : null}
			</div>
			<button
				type="button"
				data-task-open
				aria-current={selected || undefined}
				{...inWindow}
				onClick={(event) => {
					if (!selectClick(event, task)) open(task.id);
				}}
				className="text-heading focus-visible:ring-ring mt-1 line-clamp-3 w-full rounded text-left text-sm font-medium break-words outline-none hover:underline focus-visible:ring-2 pointer-coarse:min-h-8"
			>
				{task.title}
			</button>
			{/* After the title in tab order, though in the top corner. */}
			<TaskMenu
				task={task}
				peers={peers}
				className="absolute top-2 right-2 opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
			/>
			<div className="-mx-1.5 mt-1.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 empty:hidden">
				{properties.priority ? <PriorityChip task={task} compact quiet /> : null}
				{properties.labels ? <LabelsChip task={task} quiet /> : null}
				{properties.module ? <ModuleChip task={task} quiet /> : null}
				{properties.subtasks ? <SubtaskProgressChip task={task} /> : null}
				{properties.sessions ? <TaskSessionStates taskId={task.id} only="active" /> : null}
			</div>
		</article>
	);
}

function SubtaskProgressChip({ task }: { task: Task }) {
	const { childrenByParent } = useActions();
	if (!childrenByParent.get(task.id)?.length) return null;
	return (
		<span className="inline-flex h-6 items-center px-1.5">
			<SubtaskProgress task={task} />
		</span>
	);
}
