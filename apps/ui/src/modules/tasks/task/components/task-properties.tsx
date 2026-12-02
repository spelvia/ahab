import { Layers, SquareDashedKanban, SquareKanban, Tag } from "lucide-react";

import {
	LabelGlyph,
	useCatalog,
	useEditOrganization,
	useTaskOrganization,
} from "@/modules/tasks/organization";
import { PriorityIcon } from "@/modules/tasks/task/components/priority-icon";
import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import { useActions } from "@/modules/tasks/task/components/task-actions";
import {
	type ChipOption,
	TaskPropertyChip,
} from "@/modules/tasks/task/components/task-property-chip";
import { PRIORITIES, STATUSES } from "@/modules/tasks/task/model";
import type { Task, TaskPriority, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { formatList, useTranslation } from "@/shared/i18n";
import { toastError } from "@/shared/ui/toast";

const NONE = "";

export function StatusChip({ task }: { task: Task }) {
	const { t } = useTranslation("tasks");
	const { update, pending } = useActions();
	const name = t(`status.${task.status}`);
	return (
		<TaskPropertyChip
			property={t("task.status")}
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
			<span className="truncate">{name}</span>
		</TaskPropertyChip>
	);
}

export function PriorityChip({ task }: { task: Task }) {
	const { t } = useTranslation("tasks");
	const { update, pending } = useActions();
	const priority: TaskPriority = PRIORITIES.includes(task.priority) ? task.priority : "none";
	const name = t(`priority.${priority}`);
	return (
		<TaskPropertyChip
			property={t("task.priority")}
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
			<span className={priority === "none" ? "text-muted-foreground" : undefined}>
				{priority === "none" ? t("task.priority") : name}
			</span>
		</TaskPropertyChip>
	);
}

export function BoardChip({ task }: { task: Task }) {
	const { t } = useTranslation("tasks");
	const { update, pending } = useActions();
	const value = task.onBoard ? "on" : "off";
	const Icon = task.onBoard ? SquareKanban : SquareDashedKanban;
	return (
		<TaskPropertyChip
			property={t("board.property")}
			valueLabel={t(`board.${value}`)}
			disabled={pending}
			selected={[value]}
			options={[
				{ value: "on", label: t("board.on"), icon: <SquareKanban /> },
				{ value: "off", label: t("board.off"), icon: <SquareDashedKanban /> },
			]}
			onSelect={(next) => {
				if (next !== value) update(task, { onBoard: next === "on" });
			}}
		>
			<Icon className="text-muted-foreground" />
			<span className={task.onBoard ? undefined : "text-muted-foreground"}>
				{t(`board.${value}`)}
			</span>
		</TaskPropertyChip>
	);
}

/** A task's Module, Type and other labels, each as a chip; nothing until they load. */
export function OrganizationChips({ task }: { task: Task }) {
	const { t } = useTranslation("tasks");
	const { pending } = useActions();
	const catalog = useCatalog();
	const organization = useTaskOrganization(task.projectId);
	const change = useEditOrganization(task.projectId);
	if (catalog.isError || organization.isError)
		return (
			<p role="alert" className="text-destructive text-xs">
				{catalog.error?.message ?? organization.error?.message}
			</p>
		);
	if (!organization.data || !catalog.data) return null;
	const { modules } = organization.data;
	const { labels, groups, typeGroupId } = catalog.data;
	const assignment = organization.data.assignments.find((row) => row.taskId === task.id);
	const ids = assignment?.labelIds ?? [];
	const busy = pending || change.isPending;
	const setLabel = (labelId: string, selected: boolean) =>
		change.mutate(
			{ kind: "assignLabel", taskId: task.id, revision: task.revision, labelId, selected },
			{ onError: toastError },
		);

	const module = modules.find((item) => item.id === assignment?.moduleId);
	const types = labels.filter((label) => label.groupId === typeGroupId);
	const type = types.find((label) => ids.includes(label.id));
	const groupName = new Map(groups.map((group) => [group.id, group.name]));
	const others = labels.filter((label) => label.groupId !== typeGroupId);
	// Grouped labels first, under their group's name, then the ungrouped.
	const otherOptions: ChipOption[] = [
		...others
			.filter((label) => label.groupId && groupName.has(label.groupId))
			.toSorted((a, b) =>
				(groupName.get(a.groupId ?? "") ?? "").localeCompare(groupName.get(b.groupId ?? "") ?? ""),
			)
			.map((label) => ({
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
	const chosen = others.filter((label) => ids.includes(label.id));
	const chosenNames = formatList(chosen.map((label) => label.name));

	return (
		<>
			{modules.length > 0 && (
				<TaskPropertyChip
					property={t("organization.module")}
					valueLabel={module?.name ?? t("organization.noModule")}
					disabled={busy}
					selected={[module?.id ?? NONE]}
					options={[
						{ value: NONE, label: t("organization.noModule") },
						...modules.map((item) => ({ value: item.id, label: item.name, icon: <Layers /> })),
					]}
					onSelect={(moduleId) => {
						if (moduleId === (module?.id ?? NONE)) return;
						change.mutate(
							{
								kind: "assignModule",
								taskId: task.id,
								revision: task.revision,
								moduleId: moduleId || null,
							},
							{ onError: toastError },
						);
					}}
				>
					<Layers className="text-muted-foreground" />
					<span className={module ? "truncate" : "text-muted-foreground"}>
						{module?.name ?? t("organization.module")}
					</span>
				</TaskPropertyChip>
			)}
			{types.length > 0 && (
				<TypeChip
					types={types}
					value={type?.id ?? null}
					disabled={busy}
					onChange={(next) => {
						if (next) setLabel(next, true);
						else if (type) setLabel(type.id, false);
					}}
				/>
			)}
			{otherOptions.length > 0 && (
				<TaskPropertyChip
					property={t("organization.labels")}
					valueLabel={chosen.length ? chosenNames : t("organization.none")}
					disabled={busy}
					multiple
					selected={chosen.map((label) => label.id)}
					options={otherOptions}
					onSelect={(labelId) => setLabel(labelId, !ids.includes(labelId))}
				>
					{chosen[0] ? (
						<LabelGlyph icon={chosen[0].icon} />
					) : (
						<Tag className="text-muted-foreground" />
					)}
					<span className={chosen.length ? "truncate" : "text-muted-foreground"}>
						{chosen[0]?.name ?? t("organization.labels")}
					</span>
					{chosen.length > 1 && (
						<span className="text-muted-foreground tabular-nums">
							{t("chip.more", { count: chosen.length - 1 })}
						</span>
					)}
				</TaskPropertyChip>
			)}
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
