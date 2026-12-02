import { cn } from "cn";
import {
	ChevronDown,
	Columns3,
	Ellipsis,
	Import,
	List,
	MessagesSquare,
	Plus,
	Search,
	SlidersHorizontal,
	Trash2,
	X,
} from "lucide-react";
import type { RefObject } from "react";

import {
	type DisplayChoices,
	type Grouping,
	GROUPINGS,
	TASK_PROPERTIES,
} from "@/modules/tasks/task/model";
import { useTranslation } from "@/shared/i18n";
import type { TaskView } from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";

const ICON_BUTTON =
	"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground flex h-8 shrink-0 items-center gap-1.5 rounded-md text-sm outline-none focus-visible:ring-2 [&_svg]:size-4";

/** Board or List; icons alone in a narrow window. */
export function ViewSwitch({
	view,
	onChange,
	compact,
}: {
	view: TaskView;
	onChange: (view: TaskView) => void;
	compact: boolean;
}) {
	const { t } = useTranslation("tasks");
	return (
		<div
			role="radiogroup"
			aria-label={t("window.views")}
			className="flex shrink-0 rounded-md border p-0.5"
		>
			{(
				[
					["board", Columns3],
					["list", List],
				] as const
			).map(([value, Icon]) => (
				<button
					type="button"
					key={value}
					role="radio"
					aria-checked={view === value}
					aria-label={compact ? t(`window.${value}`) : undefined}
					title={compact ? t(`window.${value}`) : undefined}
					onClick={() => onChange(value)}
					className={cn(
						"focus-visible:ring-ring flex h-7 items-center gap-1 rounded text-xs outline-none focus-visible:ring-2 pointer-coarse:h-8",
						compact ? "w-7 justify-center pointer-coarse:w-8" : "px-2",
						view === value
							? "bg-accent text-heading"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					<Icon aria-hidden className="size-3.5" />
					{compact ? null : t(`window.${value}`)}
				</button>
			))}
		</div>
	);
}

/**
 * The tasks' search: a field, or in the narrowest windows an icon that
 * opens one (and closes it again once left empty).
 */
export function TaskSearch({
	query,
	onChange,
	collapsed,
	open,
	onOpenChange,
	field,
}: {
	query: string;
	onChange: (query: string) => void;
	collapsed: boolean;
	/** Collapsed, whether it shows as a field for now. */
	open: boolean;
	onOpenChange: (open: boolean) => void;
	field: RefObject<HTMLInputElement | null>;
}) {
	const { t } = useTranslation("tasks");
	if (collapsed && !open && !query)
		return (
			<button
				type="button"
				aria-label={t("task.search")}
				title={t("toolbar.searchKey", { name: t("task.search") })}
				onClick={() => {
					onOpenChange(true);
					requestAnimationFrame(() => field.current?.focus());
				}}
				className={cn(ICON_BUTTON, "w-8 justify-center")}
			>
				<Search aria-hidden />
			</button>
		);
	return (
		<label
			className={cn(
				"text-muted-foreground focus-within:ring-ring/40 focus-within:border-input flex h-8 min-w-0 items-center gap-1.5 rounded-md border px-2 focus-within:ring-2",
				collapsed ? "w-40 shrink" : "w-48 shrink",
			)}
		>
			<Search aria-hidden className="size-3.5 shrink-0" />
			<input
				ref={field}
				type="search"
				value={query}
				aria-label={t("task.search")}
				placeholder={t("task.search")}
				aria-keyshortcuts="/"
				onChange={(event) => onChange(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Escape" && query) {
						event.preventDefault();
						onChange("");
					}
				}}
				onBlur={() => onOpenChange(false)}
				className="text-foreground placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-xs outline-none [&::-webkit-search-cancel-button]:hidden"
			/>
			{query ? (
				<button
					type="button"
					aria-label={t("toolbar.clearSearch")}
					onClick={() => {
						onChange("");
						field.current?.focus();
					}}
					className="hover:text-foreground focus-visible:ring-ring -mr-1 grid size-5 shrink-0 place-items-center rounded outline-none focus-visible:ring-2"
				>
					<X aria-hidden className="size-3" />
				</button>
			) : null}
		</label>
	);
}

/**
 * The Display menu: how the List groups (List only), whether empty groups
 * show, and which properties rows and cards show.
 */
export function DisplayMenu({
	display,
	onChange,
	grouping,
	compact,
}: {
	display: DisplayChoices;
	onChange: (display: DisplayChoices) => void;
	/** The List's grouping choices show; the board is always by status. */
	grouping: boolean;
	compact: boolean;
}) {
	const { t } = useTranslation("tasks");
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={t("display.title")}
				title={t("display.title")}
				className={cn(ICON_BUTTON, compact ? "w-8 justify-center" : "px-2")}
			>
				<SlidersHorizontal aria-hidden />
				{compact ? null : <span>{t("display.title")}</span>}
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-56">
				{grouping ? (
					<>
						<DropdownMenuLabel>{t("display.groupBy")}</DropdownMenuLabel>
						<DropdownMenuRadioGroup
							value={display.groupBy}
							onValueChange={(value) => onChange({ ...display, groupBy: value as Grouping })}
						>
							{GROUPINGS.map((choice) => (
								<DropdownMenuRadioItem key={choice} value={choice}>
									{t(`display.grouping.${choice}`)}
								</DropdownMenuRadioItem>
							))}
						</DropdownMenuRadioGroup>
						<DropdownMenuSeparator />
						<DropdownMenuCheckboxItem
							checked={display.showEmpty}
							onSelect={(event) => event.preventDefault()}
							onCheckedChange={(showEmpty) => onChange({ ...display, showEmpty })}
						>
							{t("display.showEmpty")}
						</DropdownMenuCheckboxItem>
						<DropdownMenuSeparator />
					</>
				) : null}
				<DropdownMenuLabel>{t("display.properties")}</DropdownMenuLabel>
				{TASK_PROPERTIES.map((property) => (
					<DropdownMenuCheckboxItem
						key={property}
						checked={display.properties[property]}
						// It stays open to turn several on or off.
						onSelect={(event) => event.preventDefault()}
						onCheckedChange={(shown) =>
							onChange({ ...display, properties: { ...display.properties, [property]: shown } })
						}
					>
						{t(`display.property.${property}`)}
					</DropdownMenuCheckboxItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** The toolbar's ⋯: Import issues, and Recently deleted (a mode, left from its own bar). */
export function MoreMenu({ onImport, onDeleted }: { onImport: () => void; onDeleted: () => void }) {
	const { t } = useTranslation("tasks");
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={t("toolbar.more")}
				title={t("toolbar.more")}
				className={cn(ICON_BUTTON, "w-8 justify-center")}
			>
				<Ellipsis aria-hidden />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end">
				<DropdownMenuItem onSelect={onImport}>
					<Import />
					{t("toolbar.import")}
				</DropdownMenuItem>
				<DropdownMenuItem onSelect={onDeleted}>
					<Trash2 />
					{t("toolbar.deleted")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** New task, the primary button, with a menu of the ways to add: New task, Plan with agent…. */
export function NewTaskButton({
	onNew,
	onPlan,
	compact,
}: {
	onNew: () => void;
	onPlan: () => void;
	compact: boolean;
}) {
	const { t } = useTranslation("tasks");
	return (
		<div className="flex shrink-0">
			<Button
				size={compact ? "icon-sm" : "sm"}
				onClick={onNew}
				aria-label={compact ? t("window.newTask") : undefined}
				title={compact ? t("window.newTask") : undefined}
				className="rounded-r-none"
			>
				<Plus aria-hidden />
				{compact ? null : <span>{t("window.newTask")}</span>}
			</Button>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						size="icon-sm"
						aria-label={t("toolbar.addMenu")}
						title={t("toolbar.addMenu")}
						className="border-primary-foreground/25 w-6 rounded-l-none border-l"
					>
						<ChevronDown aria-hidden />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					<DropdownMenuItem onSelect={onNew}>
						<Plus />
						{t("window.newTask")}
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={onPlan}>
						<MessagesSquare />
						{t("toolbar.plan")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}
