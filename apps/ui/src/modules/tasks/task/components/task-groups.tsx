import { cn } from "cn";
import { ChevronRight, Layers, Plus } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { useTaskOrganization } from "@/modules/tasks/organization";
import { PriorityIcon } from "@/modules/tasks/task/components/priority-icon";
import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import { useDrop } from "@/modules/tasks/task/components/task-actions";
import { TaskComposer } from "@/modules/tasks/task/components/task-composer";
import { useTaskDisplay } from "@/modules/tasks/task/components/task-display";
import { TaskList } from "@/modules/tasks/task/components/task-list";
import type { TaskGroup } from "@/modules/tasks/task/model";
import type { TaskPriority, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { formatNumber, useTranslation } from "@/shared/i18n";

/**
 * The List: tasks in groups (by status, Module or priority) under sticky
 * headers that collapse, or one list. A task added to a group gets its
 * value: grouped by status only To Do takes new tasks; any group otherwise.
 * Tasks drag between groups only when grouped by status.
 */
export function TaskGroups({
	projectId,
	groups,
	onBoard,
	moduleId,
	composing,
	onCompose,
}: {
	projectId: string;
	groups: readonly TaskGroup[];
	/** Whether a task added here goes on the board. */
	onBoard: boolean;
	/** The Module every task added here joins (a Module's page). */
	moduleId?: string;
	/** The key of the group whose quick add is open, if any. */
	composing: string | null;
	onCompose: (key: string | null) => void;
}) {
	const { t } = useTranslation("tasks");
	const { showEmpty } = useTaskDisplay();
	const modules = useTaskOrganization(projectId).data?.modules;
	const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
	// Closing a quick add (Esc, or Shift+Enter) hands focus back to its button.
	const refocus = useRef<string | null>(null);
	const toggle = (key: string) =>
		setFolded((current) => {
			const next = new Set(current);
			if (!next.delete(key)) next.add(key);
			return next;
		});
	const nameOf = (group: TaskGroup) => {
		switch (group.grouping) {
			case "status":
				return t(`status.${group.value as TaskStatus}`);
			case "priority":
				return group.value === "none"
					? t("filter.noPriority")
					: t(`priority.${group.value as TaskPriority}`);
			case "module":
				return group.value
					? (modules?.find((module) => module.id === group.value)?.name ?? "")
					: t("organization.noModule");
			case "none":
				return t("display.grouping.none");
		}
	};
	const shown = groups.filter(
		(group) =>
			showEmpty ||
			group.tasks.length > 0 ||
			group.key === composing ||
			// To Do holds the quick add, so it stays.
			(group.grouping === "status" && group.value === "todo"),
	);
	return (
		<>
			{shown.map((group) => {
				const name = nameOf(group);
				const quickAdd = !addable(group) ? null : composing === group.key ? (
					<TaskComposer
						row
						projectId={projectId}
						status={group.grouping === "status" ? (group.value as TaskStatus) : "todo"}
						priority={group.grouping === "priority" ? (group.value as TaskPriority) : undefined}
						moduleId={
							moduleId ?? (group.grouping === "module" ? (group.value ?? undefined) : undefined)
						}
						onBoard={onBoard}
						place={name}
						onClose={() => {
							refocus.current = group.key;
							onCompose(null);
						}}
					/>
				) : (
					<QuickAdd
						onAdd={() => onCompose(group.key)}
						buttonRef={(node) => {
							if (node && refocus.current === group.key) {
								refocus.current = null;
								node.focus();
							}
						}}
					/>
				);
				if (group.grouping === "none")
					return (
						<section key={group.key} aria-label={name}>
							<TaskList items={group.tasks} drag={false} />
							{quickAdd}
						</section>
					);
				return (
					<Group
						key={group.key}
						group={group}
						name={name}
						folded={folded.has(group.key)}
						onToggle={() => toggle(group.key)}
						onAdd={addable(group) ? () => onCompose(group.key) : undefined}
					>
						{quickAdd}
					</Group>
				);
			})}
		</>
	);
}

/** Grouped by status only To Do takes new tasks; any other group does. */
function addable(group: TaskGroup) {
	return group.grouping !== "status" || group.value === "todo";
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

function GroupIcon({ group }: { group: TaskGroup }) {
	switch (group.grouping) {
		case "status":
			return <StatusIcon status={group.value as TaskStatus} />;
		case "priority":
			return <PriorityIcon priority={group.value as TaskPriority} />;
		case "module":
			return <Layers aria-hidden className="text-muted-foreground size-3.5 shrink-0" />;
		case "none":
			return null;
	}
}

function Group({
	group,
	name,
	folded,
	onToggle,
	onAdd,
	children,
}: {
	group: TaskGroup;
	name: string;
	folded: boolean;
	onToggle: () => void;
	onAdd?: () => void;
	children: ReactNode;
}) {
	const { t } = useTranslation("tasks");
	const drag = group.grouping === "status";
	const drop = useDrop((group.value ?? "todo") as TaskStatus);
	const heading = `task-group-${group.key.replace(/[^\w-]/g, "-")}`;
	const count = group.tasks.length;
	return (
		<section
			{...(drag ? drop : {})}
			aria-labelledby={heading}
			className="data-[drop-active]:bg-accent/50"
		>
			<header className="bg-background sticky top-0 z-10 flex h-9 items-center gap-2 border-b pr-1 pl-3">
				<button
					type="button"
					aria-expanded={!folded}
					onClick={onToggle}
					className="focus-visible:ring-ring -ml-1 flex min-w-0 items-center gap-2 rounded px-1 outline-none focus-visible:ring-2 pointer-coarse:h-8"
				>
					<ChevronRight
						aria-hidden
						className={cn(
							"text-muted-foreground size-3.5 shrink-0 transition-transform",
							!folded && "rotate-90",
						)}
					/>
					<GroupIcon group={group} />
					<h3 id={heading} className="text-heading truncate text-sm font-semibold">
						{name}
					</h3>
					<span
						className="text-muted-foreground text-xs tabular-nums"
						aria-label={t("column.count", { count, status: name })}
					>
						{formatNumber(count)}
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
					<TaskList items={group.tasks} drag={drag} />
					{children}
				</>
			)}
		</section>
	);
}
