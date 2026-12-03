import { cn } from "cn";
import {
	CalendarRange,
	ChevronDown,
	Inbox,
	Layers,
	ListFilter,
	Plus,
	Settings2,
	Shapes,
	Tag,
	X,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import {
	LabelGlyph,
	ManageModules,
	ModuleDialog,
	ModuleProgress,
	moduleProgress,
	useCatalog,
	useTaskOrganization,
} from "@/modules/tasks/organization";
import { PriorityIcon } from "@/modules/tasks/task/components/priority-icon";
import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import { useActions } from "@/modules/tasks/task/components/task-actions";
import { type ChipOption, ChipOptions } from "@/modules/tasks/task/components/task-property-chip";
import {
	BACKLOG,
	LABELS,
	NO_MODULE,
	PRIORITIES,
	STATUSES,
	type TaskFilters,
	toggleFilter,
	withFilter,
} from "@/modules/tasks/task/model";
import { useTranslation } from "@/shared/i18n";
import { PopoverSheet } from "@/shared/ui/popover-sheet";

/** Between a property and a value in an option's value: `status=todo`. */
const SEP = "=";

/** A property that can be filtered: its name and values. */
interface FilterProperty {
	key: string;
	name: string;
	options: { value: string; label: string; icon?: ReactNode; trailing?: ReactNode }[];
}

/** Which properties a filter menu offers. */
type FilterKind = "filter" | "module" | "type" | "label" | "all";

/** The Filter menu's own properties, when Module, Type and Label have menus of their own. */
const FILTER_KEYS = new Set(["status", "priority", "cycle", "agents"]);

function offers(kind: FilterKind, key: string, typeGroup: string | undefined) {
	switch (kind) {
		case "all":
			return true;
		case "filter":
			return FILTER_KEYS.has(key);
		case "module":
			return key === "module";
		case "type":
			return key === LABELS + typeGroup;
		case "label":
			return key.startsWith(LABELS) && key !== LABELS + typeGroup;
	}
}

/**
 * The properties filters offer: status, priority, cycle, Module (with each
 * one's progress), each label group and the ungrouped labels. `omit`
 * leaves some out: the cycle on the Board, which shows one.
 */
function useFilterProperties(
	projectId: string,
	omit: readonly string[],
	kind: FilterKind = "all",
): FilterProperty[] {
	const { t } = useTranslation("tasks");
	const catalog = useCatalog().data;
	const organization = useTaskOrganization(projectId).data;
	const modules = organization?.modules ?? [];
	const { items, cycles } = useActions();
	const progress = moduleProgress(items, organization);
	const properties: FilterProperty[] = [
		{
			key: "status",
			name: t("task.status"),
			options: STATUSES.map((status) => ({
				value: status,
				label: t(`status.${status}`),
				icon: <StatusIcon status={status} />,
			})),
		},
		{
			key: "priority",
			name: t("task.priority"),
			options: PRIORITIES.toReversed().map((priority) => ({
				value: priority,
				label: priority === "none" ? t("filter.noPriority") : t(`priority.${priority}`),
				icon: <PriorityIcon priority={priority} />,
			})),
		},
		{
			key: "cycle",
			name: t("cycle.property"),
			options: [
				...cycles.map((cycle) => ({
					value: cycle.id,
					label:
						cycle.state === "completed"
							? t("cycle.completedName", { name: cycle.name })
							: cycle.name,
					icon: <CalendarRange />,
				})),
				{ value: BACKLOG, label: t("cycle.backlog"), icon: <Inbox /> },
			],
		},
		{
			key: "module",
			name: t("organization.module"),
			options: [
				...modules.map((module) => ({
					value: module.id,
					label: module.name,
					icon: <Layers />,
					trailing: <ModuleProgress progress={progress(module.id)} />,
				})),
				{ value: NO_MODULE, label: t("organization.noModule"), icon: <Layers /> },
			],
		},
	];
	for (const group of catalog?.groups ?? []) {
		const labels = catalog?.labels.filter((label) => label.groupId === group.id) ?? [];
		if (labels.length)
			properties.push({
				key: LABELS + group.id,
				name: group.name,
				options: labels.map((label) => ({
					value: label.id,
					label: label.name,
					icon: <LabelGlyph icon={label.icon} />,
				})),
			});
	}
	const known = new Set(catalog?.groups.map((group) => group.id));
	const ungrouped =
		catalog?.labels.filter((label) => !label.groupId || !known.has(label.groupId)) ?? [];
	if (ungrouped.length)
		properties.push({
			key: LABELS,
			name: t("organization.labels"),
			options: ungrouped.map((label) => ({
				value: label.id,
				label: label.name,
				icon: <LabelGlyph icon={label.icon} />,
			})),
		});
	properties.push({
		key: "agents",
		name: t("agents.filter"),
		options: (["needsYou", "finished", "working"] as const).map((state) => ({
			value: state,
			label: t(`agents.state.${state}`),
			icon: <i aria-hidden className={cn("size-2 rounded-full", AGENT_DOTS[state])} />,
		})),
	});
	return properties.filter(
		(property) => !omit.includes(property.key) && offers(kind, property.key, catalog?.typeGroupId),
	);
}

/** The Agents filter's dots, as rows show them. */
const AGENT_DOTS = {
	needsYou: "bg-warning",
	finished: "bg-heading",
	working: "bg-success",
} as const;

/** The filters' list: every property's values under its name; several per property. */
function FilterList({
	properties,
	filters,
	onChange,
}: {
	properties: FilterProperty[];
	filters: TaskFilters;
	onChange: (filters: TaskFilters) => void;
}) {
	const { t } = useTranslation("tasks");
	// One property (a chip's): its values alone, under its name.
	const single = properties.length === 1 ? properties[0] : undefined;
	const options: ChipOption[] = properties.flatMap((property) =>
		property.options.map((option) => ({
			...option,
			value: property.key + SEP + option.value,
			group: single ? undefined : property.name,
		})),
	);
	const selected = Object.entries(filters).flatMap(([key, values]) =>
		values.map((value) => key + SEP + value),
	);
	return (
		<ChipOptions
			property={single?.name ?? t("filter.title")}
			searchLabel={single ? undefined : t("filter.search")}
			options={options}
			selected={selected}
			multiple
			onSelect={(value) => {
				const at = value.indexOf(SEP);
				onChange(toggleFilter(filters, value.slice(0, at), value.slice(at + 1)));
			}}
		/>
	);
}

/** How many values the filters pick, across their properties. */
function filterCount(filters: TaskFilters) {
	return Object.values(filters).reduce((sum, values) => sum + values.length, 0);
}

/**
 * The toolbar's Filter button and its menu: status, priority and cycle, or
 * every property where Module, Type and Label have no menus of their own (a
 * phone).
 */
export function FilterMenu({
	projectId,
	filters,
	onChange,
	omit,
	all,
	compact,
}: {
	projectId: string;
	filters: TaskFilters;
	onChange: (filters: TaskFilters) => void;
	omit: readonly string[];
	/** Every property, Module, Type and labels too. */
	all: boolean;
	/** Its icon alone, in a narrow window. */
	compact: boolean;
}) {
	const { t } = useTranslation("tasks");
	const properties = useFilterProperties(projectId, omit, all ? "all" : "filter");
	const keys = new Set(properties.map((property) => property.key));
	const count = filterCount(
		Object.fromEntries(Object.entries(filters).filter(([key]) => keys.has(key))),
	);
	const label = count ? t("filter.active", { count }) : t("filter.title");
	return (
		<PopoverSheet
			title={t("filter.title")}
			label={label}
			triggerClassName={cn(
				"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground relative flex h-8 shrink-0 items-center gap-1.5 rounded-md text-sm outline-none focus-visible:ring-2 [&_svg]:size-4",
				compact ? "w-8 justify-center" : "px-2",
				count > 0 && "text-foreground",
			)}
			contentClassName="w-64 p-1"
			trigger={
				<>
					<ListFilter aria-hidden />
					{compact ? null : <span>{t("filter.title")}</span>}
					{count > 0 ? (
						compact ? (
							<span
								aria-hidden
								className="bg-primary absolute top-1.5 right-1.5 size-1.5 rounded-full"
							/>
						) : (
							<span aria-hidden className="bg-accent rounded px-1 text-xs tabular-nums">
								{count}
							</span>
						)
					) : null}
				</>
			}
		>
			<FilterList properties={properties} filters={filters} onChange={onChange} />
		</PopoverSheet>
	);
}

/**
 * A quick filter beside Filter: `Module ▾` (each Module with its progress,
 * then New module and Manage modules), `Type ▾` or `Label ▾`. Several values
 * at once; nothing while there is nothing to pick.
 */
export function QuickFilter({
	projectId,
	kind,
	filters,
	onChange,
	compact,
}: {
	projectId: string;
	kind: "module" | "type" | "label";
	filters: TaskFilters;
	onChange: (filters: TaskFilters) => void;
	compact: boolean;
}) {
	const { t } = useTranslation("tasks");
	const { items } = useActions();
	const properties = useFilterProperties(projectId, [], kind);
	const [open, setOpen] = useState(false);
	const [creating, setCreating] = useState(false);
	const [managing, setManaging] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	const keys = new Set(properties.map((property) => property.key));
	const count = filterCount(
		Object.fromEntries(Object.entries(filters).filter(([key]) => keys.has(key))),
	);
	if (kind !== "module" && !properties.some((property) => property.options.length)) return null;
	const name = t(`quick.${kind}`);
	const Icon = kind === "module" ? Layers : kind === "type" ? Shapes : Tag;
	const modules = properties[0]?.options.length ?? 0;
	return (
		<>
			<PopoverSheet
				triggerRef={trigger}
				open={open}
				onOpenChange={setOpen}
				title={name}
				label={count ? t("quick.active", { name, count }) : name}
				align="start"
				triggerClassName={cn(
					"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground relative flex h-8 shrink-0 items-center gap-1 rounded-md text-sm outline-none focus-visible:ring-2 [&_svg]:size-4",
					compact ? "w-8 justify-center" : "px-2",
					count > 0 && "text-foreground",
				)}
				contentClassName={cn("p-1", kind === "module" ? "w-80" : "w-64")}
				trigger={
					<>
						<Icon aria-hidden />
						{compact ? null : (
							<>
								<span>{name}</span>
								{count > 0 ? (
									<span aria-hidden className="bg-accent rounded px-1 text-xs tabular-nums">
										{count}
									</span>
								) : null}
								<ChevronDown aria-hidden className="text-muted-foreground -mr-0.5 size-3.5!" />
							</>
						)}
						{compact && count > 0 ? (
							<span
								aria-hidden
								className="bg-primary absolute top-1.5 right-1.5 size-1.5 rounded-full"
							/>
						) : null}
					</>
				}
			>
				{/* No Module alone is no list: the foot says how to make one. */}
				{kind === "module" && modules <= 1 ? (
					<p className="text-muted-foreground px-2 py-1.5 text-sm">
						{t("organization.emptyModules")}
					</p>
				) : (
					<FilterList properties={properties} filters={filters} onChange={onChange} />
				)}
				{kind === "module" ? (
					<div className="mt-1 border-t pt-1">
						<button
							type="button"
							onClick={() => {
								setOpen(false);
								setCreating(true);
							}}
							className="hover:bg-accent focus-visible:bg-accent flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-sm outline-none pointer-coarse:h-10 [&_svg]:size-4"
						>
							<Plus aria-hidden className="text-muted-foreground" />
							{t("quick.newModule")}
						</button>
						<button
							type="button"
							onClick={() => {
								setOpen(false);
								setManaging(true);
							}}
							className="hover:bg-accent focus-visible:bg-accent flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-sm outline-none pointer-coarse:h-10 [&_svg]:size-4"
						>
							<Settings2 aria-hidden className="text-muted-foreground" />
							{t("organization.manageModulesMenu")}
						</button>
					</div>
				) : null}
			</PopoverSheet>
			{kind === "module" ? (
				<>
					<ModuleDialog
						projectId={projectId}
						module={creating ? "new" : undefined}
						returnFocus={() => trigger.current}
						onClose={() => setCreating(false)}
					/>
					<ManageModules
						projectId={projectId}
						tasks={items}
						open={managing}
						onOpenChange={setManaging}
						returnFocus={() => trigger.current}
					/>
				</>
			) : null}
		</>
	);
}

/**
 * The filters that apply, as chips under the toolbar (`Module: Refunds ×`),
 * then `+` for more and Clear; nothing while none apply.
 */
export function FilterChips({
	projectId,
	filters,
	onChange,
	omit,
}: {
	projectId: string;
	filters: TaskFilters;
	onChange: (filters: TaskFilters) => void;
	omit: readonly string[];
}) {
	const { t } = useTranslation("tasks");
	const properties = useFilterProperties(projectId, omit);
	const applied = properties.flatMap((property) => {
		const values = filters[property.key] ?? [];
		const names = property.options
			.filter((option) => values.includes(option.value))
			.map((option) => option.label);
		return names.length ? [{ property, names }] : [];
	});
	const [adding, setAdding] = useState(false);
	if (!applied.length) return null;
	return (
		<div
			role="group"
			aria-label={t("filter.applied")}
			className="flex min-h-10 shrink-0 flex-wrap items-center gap-1.5 border-b px-2 py-1.5"
		>
			{applied.map(({ property, names }) => (
				<AppliedFilter
					key={property.key}
					property={property}
					names={names}
					filters={filters}
					onChange={onChange}
				/>
			))}
			<PopoverSheet
				open={adding}
				onOpenChange={setAdding}
				title={t("filter.title")}
				label={t("filter.add")}
				align="start"
				triggerClassName="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent grid size-6 place-items-center rounded-md outline-none focus-visible:ring-2 pointer-coarse:size-8"
				contentClassName="w-64 p-1"
				trigger={<Plus aria-hidden className="size-3.5" />}
			>
				<FilterList properties={properties} filters={filters} onChange={onChange} />
			</PopoverSheet>
			{applied.length ? (
				<button
					type="button"
					onClick={() =>
						onChange(
							Object.fromEntries(Object.entries(filters).filter(([key]) => omit.includes(key))),
						)
					}
					className="text-muted-foreground hover:text-foreground focus-visible:ring-ring rounded px-1.5 text-xs outline-none hover:underline focus-visible:ring-2"
				>
					{t("filter.clear")}
				</button>
			) : null}
		</div>
	);
}

/** A filter that applies: its values, which open the property's own list to change them, and ×. */
function AppliedFilter({
	property,
	names,
	filters,
	onChange,
}: {
	property: FilterProperty;
	names: string[];
	filters: TaskFilters;
	onChange: (filters: TaskFilters) => void;
}) {
	const { t } = useTranslation("tasks");
	const values = names.join(", ");
	const text = t("chip.label", { property: property.name, value: values });
	return (
		<span className="text-foreground bg-accent/60 inline-flex h-6 max-w-72 min-w-0 items-center rounded-md text-xs pointer-coarse:h-8">
			<PopoverSheet
				title={property.name}
				label={t("filter.edit", { filter: text })}
				align="start"
				triggerProps={{ title: undefined }}
				triggerClassName="hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent flex h-full min-w-0 items-center rounded-l-md pr-1 pl-2 outline-none focus-visible:ring-2"
				contentClassName="w-60 p-1"
				trigger={
					<span className="truncate">
						<span className="text-muted-foreground">{property.name}:</span> {values}
					</span>
				}
			>
				<FilterList properties={[property]} filters={filters} onChange={onChange} />
			</PopoverSheet>
			<button
				type="button"
				aria-label={t("filter.remove", { filter: text })}
				title={t("filter.remove", { filter: text })}
				onClick={() => onChange(withFilter(filters, property.key, []))}
				className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid h-full w-6 shrink-0 place-items-center rounded-r-md outline-none focus-visible:ring-2 pointer-coarse:w-8"
			>
				<X aria-hidden className="size-3" />
			</button>
		</span>
	);
}
