import { cn } from "cn";
import { ChevronRight, Plus } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import { useDrop } from "@/modules/tasks/task/components/task-actions";
import { TaskComposer } from "@/modules/tasks/task/components/task-composer";
import { useTaskDisplay } from "@/modules/tasks/task/components/task-display";
import { TaskList } from "@/modules/tasks/task/components/task-list";
import { columns, STATUSES } from "@/modules/tasks/task/model";
import type { Task, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { formatNumber, useTranslation } from "@/shared/i18n";

/**
 * The List: tasks grouped by status under sticky headers that collapse.
 * New tasks start in To Do, added at the end of its group (or from its `+`).
 */
export function TaskGroups({
	projectId,
	tasks,
	onBoard,
	moduleId,
	composing,
	onCompose,
}: {
	projectId: string;
	tasks: readonly Task[];
	/** Whether a task added here goes on the board. */
	onBoard: boolean;
	/** The Module a task added here joins. */
	moduleId?: string;
	composing: boolean;
	onCompose: (open: boolean) => void;
}) {
	const groups = columns(tasks);
	const { showEmpty } = useTaskDisplay();
	// Closing the quick add (Esc, or Shift+Enter) hands focus back to its button.
	const refocus = useRef(false);
	const [folded, setFolded] = useState<ReadonlySet<TaskStatus>>(new Set());
	const toggle = (status: TaskStatus) =>
		setFolded((current) => {
			const next = new Set(current);
			if (!next.delete(status)) next.add(status);
			return next;
		});
	return (
		<>
			{STATUSES.filter(
				// The group a task is added to stays, to hold its quick add.
				(status) => showEmpty || status === "todo" || groups[status].length > 0,
			).map((status) => (
				<Group
					key={status}
					status={status}
					items={groups[status]}
					folded={folded.has(status)}
					onToggle={() => toggle(status)}
					onAdd={status === "todo" ? () => onCompose(true) : undefined}
				>
					{status !== "todo" ? null : composing ? (
						<TaskComposer
							row
							projectId={projectId}
							status="todo"
							onBoard={onBoard}
							moduleId={moduleId}
							onClose={() => {
								refocus.current = true;
								onCompose(false);
							}}
						/>
					) : (
						<QuickAdd
							onAdd={() => onCompose(true)}
							buttonRef={(node) => {
								if (node && refocus.current) {
									refocus.current = false;
									node.focus();
								}
							}}
						/>
					)}
				</Group>
			))}
		</>
	);
}

function QuickAdd({
	onAdd,
	buttonRef,
}: {
	onAdd: () => void;
	buttonRef: (node: HTMLButtonElement | null) => void;
}) {
	const { t } = useTranslation("tasks");
	return (
		<button
			ref={buttonRef}
			type="button"
			onClick={onAdd}
			className="text-muted-foreground hover:text-foreground hover:bg-accent/40 focus-visible:ring-ring flex h-10 w-full items-center gap-2 border-b pl-9 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset"
		>
			<Plus aria-hidden className="size-4" />
			{t("window.newTask")}
		</button>
	);
}

function Group({
	status,
	items,
	folded,
	onToggle,
	onAdd,
	children,
}: {
	status: TaskStatus;
	items: Task[];
	folded: boolean;
	onToggle: () => void;
	onAdd?: () => void;
	children: ReactNode;
}) {
	const { t } = useTranslation("tasks");
	const drop = useDrop(status);
	const name = t(`status.${status}`);
	const heading = `task-group-${status}`;
	return (
		<section {...drop} aria-labelledby={heading} className="data-[drop-active]:bg-accent/50">
			<header className="bg-background sticky top-0 z-10 flex h-9 items-center gap-2 border-b pr-2 pl-3">
				<button
					type="button"
					aria-expanded={!folded}
					onClick={onToggle}
					className="focus-visible:ring-ring -ml-1 flex min-w-0 items-center gap-2 rounded px-1 outline-none focus-visible:ring-2"
				>
					<ChevronRight
						aria-hidden
						className={cn(
							"text-muted-foreground size-3.5 shrink-0 transition-transform",
							!folded && "rotate-90",
						)}
					/>
					<StatusIcon status={status} />
					<h3 id={heading} className="text-heading text-sm font-semibold">
						{name}
					</h3>
					<span
						className="text-muted-foreground text-xs tabular-nums"
						aria-label={t("column.count", { count: items.length, status: name })}
					>
						{formatNumber(items.length)}
					</span>
				</button>
				{onAdd ? (
					<button
						type="button"
						onClick={onAdd}
						aria-label={t("column.addTo", { status: name })}
						title={t("column.addTo", { status: name })}
						className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring ml-auto grid size-6 place-items-center rounded-md outline-none focus-visible:ring-2 pointer-coarse:size-8"
					>
						<Plus className="size-4" />
					</button>
				) : null}
			</header>
			{folded ? null : (
				<>
					<TaskList items={items} />
					{children}
				</>
			)}
		</section>
	);
}
