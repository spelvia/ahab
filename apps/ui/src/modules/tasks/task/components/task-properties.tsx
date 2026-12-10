import { cn } from "cn";
import { CalendarRange, Inbox, Layers, Tag } from "lucide-react";
import { useContext } from "react";

import {
	LabelGlyph,
	useCatalog,
	useEditOrganization,
	useTaskOrganization,
} from "@/modules/tasks/organization";
import { PriorityIcon } from "@/modules/tasks/task/components/priority-icon";
import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import { TaskActionsContext, useActions } from "@/modules/tasks/task/components/task-actions";
import {
	type ChipOption,
	TaskPropertyChip,
} from "@/modules/tasks/task/components/task-property-chip";
import { LABELS, PRIORITIES, STATUSES } from "@/modules/tasks/task/model";
import type { Task, TaskPriority, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { formatList, useTranslation } from "@/shared/i18n";
import { toastRefusal } from "@/shared/ui/toast";

const NONE = "";

/**
 * A task's direct sub-tasks as a ring filled by the share done, with
 * `done/total`. Its name (and its tooltip, on hover) breaks them down by
 * status: it is no tab stop, so a screen reader reads it with the rest.
 * Nothing without any; `single` false: nothing for a lone sub-task either
 * (a ring at 0/1 or 1/1 says little where room is short).
 */
export function SubtaskProgress({ task, single = true }: { task: Task; single?: boolean }) {
	const { t } = useTranslation("tasks");
	const { childrenByParent } = useActions();
	const children = childrenByParent.get(task.id) ?? [];
	if (!children.length || (!single && children.length === 1)) return null;
	const done = children.filter((item) => item.status === "done").length;
	const breakdown = formatList(
		STATUSES.flatMap((status) => {
			const count = children.filter((item) => item.status === status).length;
			return count ? [t("task.statusCount", { count, status: t(`status.${status}`) })] : [];
		}),
	);
	const label = t("task.progress", { done, total: children.length, breakdown });
	return (
		<span
			role="img"
			aria-label={label}
			title={label}
			data-progress
			className="text-muted-foreground inline-flex items-center gap-1 text-xs whitespace-nowrap tabular-nums"
		>
			<ProgressRing share={done / children.length} />
			<span aria-hidden>
				{done}/{children.length}
			</span>
		</span>
	);
}

/** A 14px ring, filled clockwise from the top by `share` (0–1). */
function ProgressRing({ share }: { share: number }) {
	const radius = 5.25;
	const length = 2 * Math.PI * radius;
	return (
		<svg aria-hidden viewBox="0 0 14 14" className="size-3.5 shrink-0 -rotate-90">
			<circle
				cx="7"
				cy="7"
				r={radius}
				fill="none"
				stroke="currentColor"
				strokeOpacity={0.3}
				strokeWidth={1.5}
			/>
			{share > 0 ? (
				<circle
					cx="7"
					cy="7"
					r={radius}
					fill="none"
					stroke="currentColor"
					strokeWidth={1.5}
					strokeLinecap={share < 1 ? "round" : undefined}
					strokeDasharray={`${share * length} ${length}`}
					className="text-heading"
				/>
			) : null}
		</svg>
	);
}

/** `compact`: the status icon alone (rows in the narrowest windows). */
export function StatusChip({
	task,
	compact = false,
	labelClassName,
}: {
	task: Task;
	compact?: boolean;
	/** For the status's name: where it gives way to the icon alone. */
	labelClassName?: string;
}) {
	const { t } = useTranslation("tasks");
	const { update, pending } = useActions();
	const name = t(`status.${task.status}`);
	return (
		<TaskPropertyChip
			property={t("task.status")}
			kind="status"
			valueLabel={name}
			disabled={pending}
			selected={[task.status]}
			options={STATUSES.map((status) => ({
				value: status,
				label: t(`status.${status}`),
				icon: <StatusIcon status={status} />,
			}))}
			onSelect={(status) => {
				if (status !== task.status) update(task, { status: status as TaskStatus });
			}}
		>
			<StatusIcon status={task.status} />
			{compact ? null : <span className={cn("truncate", labelClassName)}>{name}</span>}
		</TaskPropertyChip>
	);
}

/** `compact`: the glyph alone (rows, cards); `quiet`: nothing while there is no priority. */
export function PriorityChip({
	task,
	compact = false,
	quiet = false,
}: {
	task: Task;
	compact?: boolean;
	quiet?: boolean;
}) {
	const { t } = useTranslation("tasks");
	const { update, pending } = useActions();
	const priority: TaskPriority = PRIORITIES.includes(task.priority) ? task.priority : "none";
	const name = t(`priority.${priority}`);
	if (quiet && priority === "none") return null;
	return (
		<TaskPropertyChip
			property={t("task.priority")}
			kind="priority"
			valueLabel={name}
			disabled={pending}
			selected={[priority]}
			options={PRIORITIES.map((value) => ({
				value,
				label: t(`priority.${value}`),
				icon: <PriorityIcon priority={value} />,
			}))}
			onSelect={(value) => {
				if (value !== task.priority) update(task, { priority: value as TaskPriority });
			}}
		>
			<PriorityIcon priority={priority} />
			{compact ? null : (
				<span className={priority === "none" ? "text-muted-foreground" : undefined}>
					{priority === "none" ? t("task.priority") : name}
				</span>
			)}
		</TaskPropertyChip>
	);
}

/** A task's cycle, or the Backlog: the panel's Cycle chip. Completed cycles take no tasks. */
export function CycleChip({ task }: { task: Task }) {
	const { t } = useTranslation("tasks");
	const { update, pending, cycles, items } = useActions();
	// A sub-task is always in its parent's cycle: moving the parent moves it.
	const parent = task.parentId ? items.find((item) => item.id === task.parentId) : undefined;
	const current = cycles.find((cycle) => cycle.id === task.cycleId);
	const choices = cycles.filter((cycle) => cycle.state !== "completed" || cycle.id === current?.id);
	const name = current?.name ?? t("cycle.backlog");
	return (
		<TaskPropertyChip
			property={parent ? t("cycle.followsParent", { number: parent.number }) : t("cycle.property")}
			kind="cycle"
			valueLabel={name}
			disabled={pending || Boolean(parent)}
			selected={[current?.id ?? NONE]}
			options={[
				...choices.map((cycle) => ({
					value: cycle.id,
					label:
						cycle.state === "completed"
							? t("cycle.completedName", { name: cycle.name })
							: cycle.name,
					icon: <CalendarRange />,
				})),
				{ value: NONE, label: t("cycle.backlog"), icon: <Inbox /> },
			]}
			onSelect={(next) => {
				if (next === (current?.id ?? NONE)) return;
				if (cycles.find((cycle) => cycle.id === next)?.state === "completed") return;
				update(task, { cycleId: next || null });
			}}
		>
			{current ? (
				<CalendarRange className="text-muted-foreground" />
			) : (
				<Inbox className="text-muted-foreground" />
			)}
			<span className={current ? "truncate" : "text-muted-foreground"}>{name}</span>
		</TaskPropertyChip>
	);
}

/** What a task's organization chips need: its assignment, the definitions, and a way to change them. */
function useOrganization(task: Task) {
	const { pending } = useActions();
	const catalog = useCatalog();
	const organization = useTaskOrganization(task.projectId);
	const change = useEditOrganization(task.projectId);
	const assignment = organization.data?.assignments.find((row) => row.taskId === task.id);
	const ids = assignment?.labelIds ?? [];
	return {
		catalog: catalog.data,
		organization: organization.data,
		error: catalog.error ?? organization.error,
		assignment,
		ids,
		busy: pending || change.isPending,
		change,
		setLabel: (labelId: string, selected: boolean) =>
			change.mutate(
				{ kind: "assignLabel", taskId: task.id, revision: task.revision, labelId, selected },
				{ onError: toastRefusal },
			),
	};
}

/**
 * A task's Module chip. `quiet` (rows and cards) shows nothing without a
 * Module; the panel offers one to pick.
 */
export function ModuleChip({ task, quiet = false }: { task: Task; quiet?: boolean }) {
	const { t } = useTranslation("tasks");
	const { organization, assignment, busy, change } = useOrganization(task);
	const expectMove = useContext(TaskActionsContext)?.expectMove;
	if (!organization?.modules.length) return null;
	const { modules } = organization;
	const module = modules.find((item) => item.id === assignment?.moduleId);
	if (quiet && !module) return null;
	return (
		<TaskPropertyChip
			property={t("organization.module")}
			kind="module"
			valueLabel={module?.name ?? t("organization.noModule")}
			disabled={busy}
			selected={[module?.id ?? NONE]}
			options={[
				{ value: NONE, label: t("organization.noModule") },
				...modules.map((item) => ({ value: item.id, label: item.name, icon: <Layers /> })),
			]}
			onSelect={(moduleId) => {
				if (moduleId === (module?.id ?? NONE)) return;
				expectMove?.(
					task,
					modules.find((item) => item.id === moduleId)?.name ?? t("organization.noModule"),
				);
				change.mutate(
					{
						kind: "assignModule",
						taskId: task.id,
						revision: task.revision,
						moduleId: moduleId || null,
					},
					{ onError: toastRefusal },
				);
			}}
		>
			<Layers className="text-muted-foreground" />
			<span className={module ? "truncate" : "text-muted-foreground"}>
				{module?.name ?? t("organization.module")}
			</span>
		</TaskPropertyChip>
	);
}

/** A task's Type chip (one label of the Type group); nothing while no types are defined. */
function TaskTypeChip({ task }: { task: Task }) {
	const { catalog, ids, busy, setLabel } = useOrganization(task);
	const types = catalog?.labels.filter((label) => label.groupId === catalog.typeGroupId) ?? [];
	if (!types.length) return null;
	const type = types.find((label) => ids.includes(label.id));
	return (
		<TypeChip
			types={types}
			value={type?.id ?? null}
			disabled={busy}
			onChange={(next) => {
				if (next) setLabel(next, true);
				else if (type) setLabel(type.id, false);
			}}
		/>
	);
}

/**
 * A task's other labels, several at once (one per group). `quiet` shows
 * nothing without any.
 */
export function LabelsChip({ task, quiet = false }: { task: Task; quiet?: boolean }) {
	const { t } = useTranslation("tasks");
	const { catalog, ids, busy, setLabel } = useOrganization(task);
	const filters = useContext(TaskActionsContext)?.filters;
	if (!catalog) return null;
	const { labels, groups, typeGroupId } = catalog;
	const groupName = new Map(groups.map((group) => [group.id, group.name]));
	const others = labels.filter((label) => label.groupId !== typeGroupId);
	if (!others.length) return null;
	// A label the window is filtered on comes first: it is the one that shows
	// when the others fold into "+n".
	const matched = new Set(
		Object.entries(filters ?? {}).flatMap(([key, values]) =>
			key.startsWith(LABELS) ? values : [],
		),
	);
	const chosen = others
		.filter((label) => ids.includes(label.id))
		.toSorted((a, b) => Number(matched.has(b.id)) - Number(matched.has(a.id)));
	if (quiet && !chosen.length) return null;
	// Grouped labels first, under their group's name, then the ungrouped.
	const grouped = others
		.filter((label) => label.groupId && groupName.has(label.groupId))
		.toSorted((a, b) =>
			(groupName.get(a.groupId ?? "") ?? "").localeCompare(groupName.get(b.groupId ?? "") ?? ""),
		);
	const options: ChipOption[] = [
		...grouped.map((label) => ({
			value: label.id,
			label: label.name,
			icon: <LabelGlyph icon={label.icon} />,
			group: groupName.get(label.groupId ?? ""),
		})),
		...others
			.filter((label) => !label.groupId || !groupName.has(label.groupId))
			.map((label) => ({
				value: label.id,
				label: label.name,
				icon: <LabelGlyph icon={label.icon} />,
				group: groups.length ? t("organization.ungrouped") : undefined,
			})),
	];
	return (
		<TaskPropertyChip
			property={t("organization.labels")}
			kind="labels"
			valueLabel={
				chosen.length ? formatList(chosen.map((label) => label.name)) : t("organization.none")
			}
			disabled={busy}
			multiple
			selected={chosen.map((label) => label.id)}
			options={options}
			onSelect={(labelId) => setLabel(labelId, !ids.includes(labelId))}
		>
			{chosen[0] ? <LabelGlyph icon={chosen[0].icon} /> : <Tag className="text-muted-foreground" />}
			<span className={chosen.length ? "truncate" : "text-muted-foreground"}>
				{chosen[0]?.name ?? t("organization.labels")}
			</span>
			{chosen.length > 1 && (
				<span className="text-muted-foreground tabular-nums">
					{t("chip.more", { count: chosen.length - 1 })}
				</span>
			)}
		</TaskPropertyChip>
	);
}

/** The panel's Module, Type and Labels chips; an error once if the definitions cannot load. */
export function OrganizationChips({ task }: { task: Task }) {
	const { error } = useOrganization(task);
	if (error)
		return (
			<p role="alert" className="text-destructive text-xs">
				{error.message}
			</p>
		);
	return (
		<>
			<ModuleChip task={task} />
			<TaskTypeChip task={task} />
			<LabelsChip task={task} />
		</>
	);
}

/** The Type chip, controlled: for a task, or for one still being written. */
function TypeChip({
	types,
	value,
	disabled,
	onChange,
}: {
	types: { id: string; name: string; icon: string }[];
	value: string | null;
	disabled?: boolean;
	onChange: (value: string | null) => void;
}) {
	const { t } = useTranslation("tasks");
	const type = types.find((label) => label.id === value);
	return (
		<TaskPropertyChip
			property={t("organization.type")}
			valueLabel={type?.name ?? t("organization.noType")}
			disabled={disabled}
			selected={[type?.id ?? NONE]}
			options={[
				{ value: NONE, label: t("organization.noType") },
				...types.map((label) => ({
					value: label.id,
					label: label.name,
					icon: <LabelGlyph icon={label.icon} />,
				})),
			]}
			onSelect={(next) => {
				if (next !== (type?.id ?? NONE)) onChange(next || null);
			}}
		>
			<LabelGlyph icon={type?.icon ?? "square-check"} className="text-muted-foreground" />
			<span className={type ? "truncate" : "text-muted-foreground"}>
				{type?.name ?? t("organization.type")}
			</span>
		</TaskPropertyChip>
	);
}

/** The Type of a task being written, before it exists; nothing when no types are defined. */
export function TypeChoice({
	value,
	onChange,
}: {
	value: string | null;
	onChange: (value: string | null) => void;
}) {
	const catalog = useCatalog().data;
	const types = catalog?.labels.filter((label) => label.groupId === catalog.typeGroupId);
	if (!types?.length) return null;
	return <TypeChip types={types} value={value} onChange={onChange} />;
}
