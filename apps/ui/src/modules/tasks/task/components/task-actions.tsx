import { cn } from "cn";
import { ArrowDown, ArrowUp, CalendarRange, Ellipsis, Inbox, Trash2 } from "lucide-react";
import { createContext, useContext, useState, type DragEvent } from "react";

import type { useTaskActions } from "@/modules/tasks/task/api";
import { sectionKey } from "@/modules/tasks/task/model";
import type { Task, TaskCycle, TaskPatch, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import {
	DropdownMenu,
	DropdownMenuTrigger,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
} from "@/shared/ui/dropdown-menu";

type Actions = ReturnType<typeof useTaskActions> & {
	dropTarget: string | null;
	setDropTarget: (key: string | null) => void;
	items: Task[];
	childrenByParent: Map<string, Task[]>;
	open: (id: string) => void;
	/** The task open in the panel, if any. */
	selected: string | null;
	/** The project's cycles, in order. */
	cycles: TaskCycle[];
};
export const TaskActionsContext = createContext<Actions | null>(null);
export function useActions() {
	const value = useContext(TaskActionsContext);
	if (!value) throw new Error("Missing Tasks window");
	return value;
}

const DRAG_TYPE = "application/x-ahab-task";
export function startDrag(event: DragEvent, task: Task) {
	event.dataTransfer.setData(DRAG_TYPE, task.id);
	event.dataTransfer.effectAllowed = "move";
}

export function useDrop(status: TaskStatus, before?: Task) {
	const { items, update, dropTarget, setDropTarget } = useActions();
	const key = before?.id ?? status;
	return {
		"data-drop-active": dropTarget === key || undefined,
		onDragOver(event: DragEvent) {
			if (event.dataTransfer.types.includes(DRAG_TYPE)) {
				event.preventDefault();
				event.stopPropagation();
				setDropTarget(key);
				event.dataTransfer.dropEffect = "move";
			}
		},
		onDrop(event: DragEvent) {
			const id = event.dataTransfer.getData(DRAG_TYPE);
			if (!id) return;
			event.preventDefault();
			setDropTarget(null);
			event.stopPropagation();
			const item = items.find((task) => task.id === id);
			if (item && id !== before?.id) update(item, { status, beforeId: before?.id, atEnd: !before });
		},
	};
}

/**
 * A List section's drops: a task dropped on the section goes into its cycle
 * (or the Backlog); dropped on a row, it also goes before that row when both
 * have the same status (a section lists each status in its own order).
 */
export function useSectionDrop(cycleId: string | null, before?: Task) {
	const { items, update, dropTarget, setDropTarget } = useActions();
	const key = before?.id ?? sectionKey(cycleId);
	return {
		"data-drop-active": dropTarget === key || undefined,
		onDragOver(event: DragEvent) {
			if (event.dataTransfer.types.includes(DRAG_TYPE)) {
				event.preventDefault();
				event.stopPropagation();
				setDropTarget(key);
				event.dataTransfer.dropEffect = "move";
			}
		},
		onDrop(event: DragEvent) {
			const id = event.dataTransfer.getData(DRAG_TYPE);
			if (!id) return;
			event.preventDefault();
			event.stopPropagation();
			setDropTarget(null);
			const item = items.find((task) => task.id === id);
			if (!item || id === before?.id) return;
			const patch: Omit<TaskPatch, "revision"> = {};
			if ((item.cycleId ?? null) !== cycleId) patch.cycleId = cycleId;
			if (before && before.status === item.status) patch.beforeId = before.id;
			if (Object.keys(patch).length) update(item, patch);
		},
	};
}

/** "Move to cycle ▸" (the open cycles it is not in) and "Move to Backlog", for a task's menus. */
export function CycleMoves({ task }: { task: Task }) {
	const { t } = useTranslation("tasks");
	const { update, cycles } = useActions();
	const open = cycles.filter((cycle) => cycle.state !== "completed" && cycle.id !== task.cycleId);
	return (
		<>
			{open.length ? (
				<DropdownMenuSub>
					<DropdownMenuSubTrigger>
						<CalendarRange />
						{t("cycle.moveTo")}
					</DropdownMenuSubTrigger>
					<DropdownMenuSubContent>
						{open.map((cycle) => (
							<DropdownMenuItem key={cycle.id} onSelect={() => update(task, { cycleId: cycle.id })}>
								<span className="truncate">{cycle.name}</span>
							</DropdownMenuItem>
						))}
					</DropdownMenuSubContent>
				</DropdownMenuSub>
			) : null}
			{task.cycleId ? (
				<DropdownMenuItem onSelect={() => update(task, { cycleId: null })}>
					<Inbox />
					{t("cycle.moveToBacklog")}
				</DropdownMenuItem>
			) : null}
		</>
	);
}

/** A task's actions behind ⋯; `className` places and reveals the trigger. */
export function TaskMenu({
	task,
	peers,
	className,
}: {
	task: Task;
	peers: Task[];
	className?: string;
}) {
	const { t } = useTranslation("tasks");
	const { update, pending } = useActions();
	const [menuOpen, setMenuOpen] = useState(false);
	const siblings = menuOpen ? peers.filter((item) => item.status === task.status) : [];
	const index = siblings.findIndex((item) => task.id === item.id);
	return (
		<DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					disabled={pending}
					aria-label={t("task.actions", { title: task.title })}
					className={cn(
						"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent grid size-6 shrink-0 place-items-center rounded outline-none focus-visible:ring-2 pointer-coarse:size-8",
						className,
					)}
				>
					<Ellipsis className="size-4" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent>
				<CycleMoves task={task} />
				<DropdownMenuItem
					disabled={index <= 0}
					onSelect={() => update(task, { beforeId: siblings[index - 1]?.id })}
				>
					<ArrowUp />
					{t("task.up")}
				</DropdownMenuItem>
				<DropdownMenuItem
					disabled={index < 0 || index >= siblings.length - 1}
					onSelect={() =>
						update(task, { beforeId: siblings[index + 2]?.id, atEnd: !siblings[index + 2] })
					}
				>
					<ArrowDown />
					{t("task.down")}
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuItem variant="destructive" onSelect={() => update(task, { deleted: true })}>
					<Trash2 />
					{t("task.delete")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
