import { cn } from "cn";
import {
	CalendarRange,
	ChevronDown,
	Columns3,
	Ellipsis,
	Import,
	Inbox,
	Keyboard,
	List,
	MessagesSquare,
	Plus,
	Search,
	SlidersHorizontal,
	Trash2,
	X,
} from "lucide-react";
import { type ReactNode, type Ref, type RefObject, useLayoutEffect, useRef, useState } from "react";

import { BACKLOG, type DisplayChoices, TASK_PROPERTIES } from "@/modules/tasks/task/model";
import type { TaskCycle } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import type { TaskView } from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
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

/**
 * How many of the toolbar's labels to drop so its controls fit `box`:
 * measured, not guessed. `content` is the controls at their natural width;
 * each time they overflow one more label goes, and each comes back once the
 * room it needed is there again.
 */
export function useDroppedLabels(
	box: RefObject<HTMLElement | null>,
	content: RefObject<HTMLElement | null>,
	most: number,
) {
	const [dropped, setDropped] = useState(0);
	// The width the controls needed with each number of labels dropped.
	const [needed] = useState<number[]>(() => []);
	const measure = useRef(() => {});
	useLayoutEffect(() => {
		measure.current = () => {
			const outer = box.current;
			const inner = content.current;
			if (!outer || !inner) return;
			const room = outer.clientWidth;
			const width = inner.offsetWidth;
			setDropped((current) => {
				if (width > room && current < most) {
					needed[current] = width;
					return current + 1;
				}
				const wider = needed[current - 1];
				if (current > 0 && wider !== undefined && room >= wider) return current - 1;
				return current;
			});
		};
		measure.current();
	});
	useLayoutEffect(() => {
		const outer = box.current;
		if (!outer) return;
		const observer = new ResizeObserver(() => measure.current());
		observer.observe(outer);
		return () => observer.disconnect();
	}, [box]);
	return dropped;
}

const ICON_BUTTON =
	"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground flex h-8 shrink-0 items-center gap-1.5 rounded-md text-sm outline-none focus-visible:ring-2 [&_svg]:size-4";

/** The Board's cycle: the open cycles, then the Backlog. */
export function CyclePicker({
	cycles,
	value,
	onChange,
	size,
}: {
	cycles: readonly TaskCycle[];
	/** The cycle shown; `null`: the Backlog. */
	value: string | null;
	onChange: (value: string | null) => void;
	/**
	 * How much of the name shows: narrower as the toolbar runs out of room;
	 * `icon`, none (its tooltip and accessible name still say it).
	 */
	size: "full" | "narrow" | "tiny" | "icon";
}) {
	const { t } = useTranslation("tasks");
	const open = cycles.filter((cycle) => cycle.state !== "completed");
	const name = open.find((cycle) => cycle.id === value)?.name ?? t("cycle.backlog");
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={t("cycle.pickerLabel", { name })}
				title={t("cycle.pickerLabel", { name })}
				className="text-heading hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent flex h-8 shrink-0 items-center gap-1 rounded-md px-1.5 text-sm font-semibold outline-none focus-visible:ring-2 [&_svg]:size-4"
			>
				{value ? (
					<CalendarRange aria-hidden className="text-muted-foreground shrink-0" />
				) : (
					<Inbox aria-hidden className="text-muted-foreground shrink-0" />
				)}
				{size === "icon" ? null : (
					<span
						className={cn(
							"truncate",
							size === "full" ? "max-w-44" : size === "narrow" ? "max-w-20" : "max-w-10",
						)}
					>
						{name}
					</span>
				)}
				<ChevronDown aria-hidden className="text-muted-foreground size-3.5! shrink-0" />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="max-w-72 min-w-48">
				<DropdownMenuRadioGroup
					value={value ?? BACKLOG}
					onValueChange={(next) => onChange(next === BACKLOG ? null : next)}
				>
					{open.length ? <DropdownMenuLabel>{t("cycle.cycles")}</DropdownMenuLabel> : null}
					{open.map((cycle) => (
						<DropdownMenuRadioItem key={cycle.id} value={cycle.id}>
							<span className="truncate">{cycle.name}</span>
						</DropdownMenuRadioItem>
					))}
					{open.length ? <DropdownMenuSeparator /> : null}
					<DropdownMenuRadioItem value={BACKLOG}>{t("cycle.backlog")}</DropdownMenuRadioItem>
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** List or Board; icons alone in a narrow window. */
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
					["list", List],
					["board", Columns3],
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
	const search = (
		<label
			className={cn(
				"text-muted-foreground focus-within:ring-ring/40 focus-within:border-input flex h-8 min-w-0 items-center gap-1.5 rounded-md border px-2 focus-within:ring-2",
				// Collapsed, it takes the toolbar's row while open.
				collapsed ? "flex-1" : "w-40 shrink-0",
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
				onBlur={(event) => {
					// Not when the focus goes to its own Close.
					if (!event.currentTarget.parentElement?.parentElement?.contains(event.relatedTarget))
						onOpenChange(false);
				}}
				className="text-foreground placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-xs outline-none [&::-webkit-search-cancel-button]:hidden"
			/>
			{/* Collapsed, its Close clears it too. */}
			{query && !collapsed ? (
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
	if (!collapsed) return search;
	return (
		<div className="flex min-w-0 flex-1 items-center gap-1">
			{search}
			<button
				type="button"
				aria-label={t("toolbar.closeSearch")}
				title={t("toolbar.closeSearch")}
				onClick={() => {
					onChange("");
					onOpenChange(false);
				}}
				className={cn(ICON_BUTTON, "w-8 justify-center")}
			>
				<X aria-hidden />
			</button>
		</div>
	);
}

/**
 * "Needs you", while an agent on a task waits for you: it filters the tasks
 * to those (a task counts when an agent under it waits). Pressed while that
 * filter applies.
 */
export function NeedsYouChip({
	count,
	active,
	onChange,
	compact,
}: {
	/** How many agents need you. */
	count: number;
	active: boolean;
	onChange: (active: boolean) => void;
	compact: boolean;
}) {
	const { t } = useTranslation("tasks");
	if (!count) return null;
	return (
		<button
			type="button"
			aria-pressed={active}
			aria-label={t("agents.needsYouFilter", { count })}
			title={t("agents.needsYouFilter", { count })}
			onClick={() => onChange(!active)}
			className={cn(
				ICON_BUTTON,
				"text-warning gap-1.5 px-2 font-medium tabular-nums",
				active && "bg-warning/15 hover:bg-warning/20",
			)}
		>
			<i aria-hidden className="bg-warning size-2 shrink-0 rounded-full" />
			{compact ? null : <span>{t("agents.needsYou")}</span>}
			<span>{count}</span>
		</button>
	);
}

/** The Display menu: whether empty sections show (List only), and which properties rows and cards show. */
export function DisplayMenu({
	display,
	onChange,
	sections,
	compact,
}: {
	display: DisplayChoices;
	onChange: (display: DisplayChoices) => void;
	/** The List's "Show empty sections"; else the Board's "Show sub-tasks on the board". */
	sections: boolean;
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
				{sections ? (
					<DropdownMenuCheckboxItem
						checked={display.showEmpty}
						onSelect={(event) => event.preventDefault()}
						onCheckedChange={(showEmpty) => onChange({ ...display, showEmpty })}
					>
						{t("display.showEmpty")}
					</DropdownMenuCheckboxItem>
				) : (
					<DropdownMenuCheckboxItem
						checked={display.boardSubtasks}
						onSelect={(event) => event.preventDefault()}
						onCheckedChange={(boardSubtasks) => onChange({ ...display, boardSubtasks })}
					>
						{t("display.boardSubtasks")}
					</DropdownMenuCheckboxItem>
				)}
				<DropdownMenuSeparator />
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

/**
 * The toolbar's ⋯: Show completed cycles (List only), Import issues, and
 * Recently deleted (a mode, left from its own bar).
 */
export function MoreMenu({
	onPlan,
	onImport,
	onDeleted,
	completed,
	onCompletedChange,
	onShortcuts,
	triggerRef,
	lead,
}: {
	/** Items first in the menu: a toolbar button with no room left in the bar. */
	lead?: ReactNode;
	/** Plan with an agent; absent where it means nothing (Recently deleted). */
	onPlan?: () => void;
	onImport: () => void;
	onShortcuts: () => void;
	/** Recently deleted takes the focus to its own heading. */
	onDeleted: () => void;
	/** Whether completed cycles show; `undefined` where it means nothing (the Board). */
	completed?: boolean;
	onCompletedChange: (shown: boolean) => void;
	triggerRef: Ref<HTMLButtonElement>;
}) {
	const { t } = useTranslation("tasks");
	const [leaving, setLeaving] = useState(false);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				ref={triggerRef}
				aria-label={t("toolbar.more")}
				title={t("toolbar.more")}
				className={cn(ICON_BUTTON, "w-8 justify-center")}
			>
				<Ellipsis aria-hidden />
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align="end"
				onCloseAutoFocus={(event) => {
					// Recently deleted focuses its heading rather than this button.
					if (leaving) event.preventDefault();
					setLeaving(false);
				}}
			>
				{lead}
				{onPlan ? (
					<>
						<DropdownMenuItem onSelect={onPlan}>
							<MessagesSquare />
							{t("toolbar.plan")}
						</DropdownMenuItem>
						<DropdownMenuSeparator />
					</>
				) : null}
				{completed === undefined ? null : (
					<>
						<DropdownMenuCheckboxItem checked={completed} onCheckedChange={onCompletedChange}>
							{t("cycle.showCompleted")}
						</DropdownMenuCheckboxItem>
						<DropdownMenuSeparator />
					</>
				)}
				<DropdownMenuItem onSelect={onImport}>
					<Import />
					{t("toolbar.import")}
				</DropdownMenuItem>
				<DropdownMenuItem
					onSelect={() => {
						setLeaving(true);
						onDeleted();
					}}
				>
					<Trash2 />
					{t("toolbar.deleted")}
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuItem onSelect={onShortcuts}>
					<Keyboard />
					{t("keys.title")}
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
						className="border-primary-foreground/25 w-6 rounded-l-none border-l pointer-coarse:w-8"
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

/** The Tasks window's keys, in groups, as the ⋯ menu's Keyboard shortcuts lists them. */
const SHORTCUTS = [
	{
		group: "tasks",
		keys: [
			{ keys: ["c"], does: "new" },
			{ keys: ["/"], does: "search" },
			{ keys: ["↑", "↓"], also: ["k", "j"], does: "move" },
			{ keys: ["←", "→"], also: ["h", "l"], does: "columns" },
			{ keys: ["Enter"], does: "open" },
			{ keys: ["x"], does: "check" },
			{ keys: ["Esc"], does: "close" },
		],
	},
	{
		group: "panel",
		keys: [
			{ keys: ["s"], does: "status" },
			{ keys: ["p"], does: "priority" },
			{ keys: ["m"], does: "module" },
			{ keys: ["l"], does: "labels" },
			{ keys: ["y"], does: "cycle" },
		],
	},
] as const;

/** The Keyboard shortcuts dialog. */
export function ShortcutsDialog({
	open,
	onOpenChange,
	returnFocus,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Where the focus goes as it closes: ⋯, which opened it through its menu. */
	returnFocus: RefObject<HTMLElement | null>;
}) {
	const { t } = useTranslation("tasks");
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				size="sm"
				aria-describedby={undefined}
				onCloseAutoFocus={(event) => {
					if (!returnFocus.current) return;
					event.preventDefault();
					returnFocus.current.focus();
				}}
			>
				<DialogHeader>
					<DialogTitle>{t("keys.title")}</DialogTitle>
				</DialogHeader>
				<DialogBody className="space-y-4">
					<p className="text-muted-foreground text-xs">{t("keys.when")}</p>
					{SHORTCUTS.map((section) => (
						<section key={section.group} aria-labelledby={`task-keys-${section.group}`}>
							<h3
								id={`task-keys-${section.group}`}
								className="text-heading mb-1 text-sm font-semibold"
							>
								{t(`keys.group.${section.group}`)}
							</h3>
							<dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-sm">
								{section.keys.map((entry) => (
									<div key={entry.does} className="contents">
										<dt>{t(`keys.does.${entry.does}`)}</dt>
										<dd className="flex items-center gap-1">
											<Keys keys={entry.keys} />
											{"also" in entry ? (
												<>
													<span className="text-muted-foreground text-xs">{t("keys.or")}</span>
													<Keys keys={entry.also} />
												</>
											) : null}
										</dd>
									</div>
								))}
							</dl>
						</section>
					))}
				</DialogBody>
			</DialogContent>
		</Dialog>
	);
}

function Keys({ keys }: { keys: readonly string[] }) {
	return keys.map((key) => (
		<kbd
			key={key}
			className="bg-muted text-foreground min-w-6 rounded border px-1.5 text-center font-mono text-xs"
		>
			{key}
		</kbd>
	));
}
