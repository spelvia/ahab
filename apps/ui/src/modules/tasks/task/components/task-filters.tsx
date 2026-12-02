import { cn } from "cn";
import { Layers, ListFilter, Plus, SquareDashedKanban, SquareKanban, X } from "lucide-react";
import { type ReactNode, useState } from "react";

import { LabelGlyph, useCatalog, useTaskOrganization } from "@/modules/tasks/organization";
import { PriorityIcon } from "@/modules/tasks/task/components/priority-icon";
import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import { type ChipOption, ChipOptions } from "@/modules/tasks/task/components/task-property-chip";
import {
	LABELS,
	NO_MODULE,
	PRIORITIES,
	STATUSES,
	type TaskFilters,
	toggleFilter,
	withFilter,
} from "@/modules/tasks/task/model";
import { useTranslation } from "@/shared/i18n";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";

/** Between a property and a value in an option's value: `status=todo`. */
const SEP = "=";

/** A property that can be filtered: its name and values. */
interface FilterProperty {
	key: string;
	name: string;
	options: { value: string; label: string; icon?: ReactNode }[];
}

/**
 * The properties the Filter menu offers: status, priority, Module, each
 * label group and the ungrouped labels, and the board. `omit` leaves some
 * out: the Module on a Module's page, the board on the board.
 */
function useFilterProperties(projectId: string, omit: readonly string[]): FilterProperty[] {
	const { t } = useTranslation("tasks");
	const catalog = useCatalog().data;
	const modules = useTaskOrganization(projectId).data?.modules ?? [];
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
			key: "module",
			name: t("organization.module"),
			options: [
				...modules.map((module) => ({ value: module.id, label: module.name, icon: <Layers /> })),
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
		key: "board",
		name: t("board.property"),
		options: [
			{ value: "on", label: t("board.on"), icon: <SquareKanban /> },
			{ value: "off", label: t("board.off"), icon: <SquareDashedKanban /> },
		],
	});
	return properties.filter((property) => !omit.includes(property.key));
}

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

/** The toolbar's Filter button and its menu. */
export function FilterMenu({
	projectId,
	filters,
	onChange,
	omit,
	compact,
}: {
	projectId: string;
	filters: TaskFilters;
	onChange: (filters: TaskFilters) => void;
	omit: readonly string[];
	/** Its icon alone, in a narrow window. */
	compact: boolean;
}) {
	const { t } = useTranslation("tasks");
	const properties = useFilterProperties(projectId, omit);
	const count = filterCount(withoutOmitted(filters, omit));
	const label = count ? t("filter.active", { count }) : t("filter.title");
	return (
		<Popover>
			<PopoverTrigger
				aria-label={label}
				title={label}
				className={cn(
					"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground relative flex h-8 shrink-0 items-center gap-1.5 rounded-md text-sm outline-none focus-visible:ring-2 [&_svg]:size-4",
					compact ? "w-8 justify-center" : "px-2",
					count > 0 && "text-foreground",
				)}
			>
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
			</PopoverTrigger>
			<PopoverContent align="end" className="w-64 p-1" aria-label={t("filter.title")}>
				<FilterList properties={properties} filters={filters} onChange={onChange} />
			</PopoverContent>
		</Popover>
	);
}

function withoutOmitted(filters: TaskFilters, omit: readonly string[]): TaskFilters {
	return Object.fromEntries(Object.entries(filters).filter(([key]) => !omit.includes(key)));
}

/**
 * The filters that apply, as chips under the toolbar (`Module: Refunds ×`),
 * then `+` for more and Clear; nothing while none apply. `fixed` comes first
 * and cannot be removed: a Module's page keeps to its Module.
 */
export function FilterChips({
	projectId,
	filters,
	onChange,
	omit,
	fixed,
}: {
	projectId: string;
	filters: TaskFilters;
	onChange: (filters: TaskFilters) => void;
	omit: readonly string[];
	fixed?: { name: string; title: string };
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
	if (!applied.length && !fixed) return null;
	return (
		<div
			role="group"
			aria-label={t("filter.applied")}
			className="flex min-h-10 shrink-0 flex-wrap items-center gap-1.5 border-b px-2 py-1.5"
		>
			{fixed ? (
				<span
					title={fixed.title}
					className="text-foreground inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-xs"
				>
					<Layers aria-hidden className="text-muted-foreground size-3.5" />
					{fixed.name}
				</span>
			) : null}
			{applied.map(({ property, names }) => (
				<AppliedFilter
					key={property.key}
					property={property}
					names={names}
					filters={filters}
					onChange={onChange}
				/>
			))}
			<Popover open={adding} onOpenChange={setAdding}>
				<PopoverTrigger
					aria-label={t("filter.add")}
					title={t("filter.add")}
					className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent grid size-6 place-items-center rounded-md outline-none focus-visible:ring-2 pointer-coarse:size-8"
				>
					<Plus aria-hidden className="size-3.5" />
				</PopoverTrigger>
				<PopoverContent align="start" className="w-64 p-1" aria-label={t("filter.title")}>
					<FilterList properties={properties} filters={filters} onChange={onChange} />
				</PopoverContent>
			</Popover>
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
			<Popover>
				<PopoverTrigger
					aria-label={t("filter.edit", { filter: text })}
					className="hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent flex h-full min-w-0 items-center rounded-l-md pr-1 pl-2 outline-none focus-visible:ring-2"
				>
					<span className="truncate">
						<span className="text-muted-foreground">{property.name}:</span> {values}
					</span>
				</PopoverTrigger>
				<PopoverContent align="start" className="w-60 p-1" aria-label={property.name}>
					<FilterList properties={[property]} filters={filters} onChange={onChange} />
				</PopoverContent>
			</Popover>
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
