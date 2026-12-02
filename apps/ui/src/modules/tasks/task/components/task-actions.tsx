import { cn } from "cn";
import { ArrowDown, ArrowUp, Ellipsis, ListMinus, ListPlus, Trash2 } from "lucide-react";
import { createContext, useContext, useState, type DragEvent } from "react";

import type { useTaskActions } from "@/modules/tasks/task/api";
import type { Task, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import {
	DropdownMenu,
	DropdownMenuTrigger,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
} from "@/shared/ui/dropdown-menu";

type Actions = ReturnType<typeof useTaskActions> & {
	dropTarget: string | null;
	setDropTarget: (key: string | null) => void;
	items: Task[];
	childrenByParent: Map<string, Task[]>;
	open: (id: string) => void;
	/** The task open in the panel, if any. */
	selected: string | null;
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
				<DropdownMenuItem onSelect={() => update(task, { onBoard: !task.onBoard })}>
					{task.onBoard ? <ListMinus /> : <ListPlus />}
					{t(task.onBoard ? "task.off" : "task.on")}
				</DropdownMenuItem>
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
