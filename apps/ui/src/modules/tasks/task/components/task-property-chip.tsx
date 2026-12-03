import { cn } from "cn";
import { Check, Search } from "lucide-react";
import {
	createContext,
	type KeyboardEvent,
	type ReactNode,
	type Ref,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";

import { matchOptions, moveActive } from "@/modules/tasks/task/model";
import { useTranslation } from "@/shared/i18n";
import { usePhone } from "@/shared/media";
import { PopoverSheet } from "@/shared/ui/popover-sheet";

export interface ChipOption {
	value: string;
	label: string;
	icon?: ReactNode;
	/** The group heading it sits under, such as a label group's name. */
	group?: string;
	/** Shown after the label, such as a Module's progress. */
	trailing?: ReactNode;
}

/**
 * Chips inside show their value without a picker: the tasks of a completed
 * cycle, which only Reopen makes editable again.
 */
export const ReadOnlyChips = createContext(false);

/** Lists longer than this get a search field. */
const SEARCH_FROM = 8;
const TYPE_AHEAD_MS = 600;

/**
 * One of a task's properties as a quiet chip (icon and text, a hairline only
 * on hover and focus) that opens its choices: arrows move, Enter picks, Esc
 * closes, and long lists filter as you type. The same for every property:
 * status, priority, Module, labels and the board.
 */
export function TaskPropertyChip({
	property,
	valueLabel,
	options,
	selected,
	onSelect,
	multiple = false,
	disabled,
	className,
	triggerRef,
	label,
	contentClassName,
	kind,
	children,
}: {
	/** What the chip sets: "Status". */
	property: string;
	/** Which property, for the panel's keys (`s` opens "status"). */
	kind?: string;
	/** What it is set to, in words, for assistive technology: "In Review". */
	valueLabel: string;
	options: readonly ChipOption[];
	selected: readonly string[];
	/** Picks an option, or toggles it when `multiple`. */
	onSelect: (value: string) => void;
	/** Several can be picked; the list stays open between picks. */
	multiple?: boolean;
	disabled?: boolean;
	className?: string;
	triggerRef?: Ref<HTMLButtonElement>;
	/** Its name when it is an action rather than a value ("Link a task"). */
	label?: string;
	contentClassName?: string;
	/** The chip's face: an icon and the value. */
	children: ReactNode;
}) {
	const { t } = useTranslation("tasks");
	const [open, setOpen] = useState(false);
	const readOnly = useContext(ReadOnlyChips);
	if (readOnly)
		return (
			<span
				role="img"
				aria-label={label ?? t("chip.label", { property, value: valueLabel })}
				className={cn(
					"text-foreground inline-flex h-6 max-w-48 min-w-0 shrink-0 items-center gap-1.5 px-1.5 text-xs pointer-coarse:h-8 [&_svg]:size-3.5 [&_svg]:shrink-0",
					className,
				)}
			>
				{children}
			</span>
		);
	return (
		<PopoverSheet
			open={open}
			onOpenChange={setOpen}
			title={property}
			label={label ?? t("chip.label", { property, value: valueLabel })}
			align="start"
			triggerRef={triggerRef}
			triggerProps={{
				type: "button",
				disabled,
				"aria-haspopup": "listbox",
				title: undefined,
				"data-property-chip": kind,
			}}
			triggerClassName={cn(
				"text-foreground hover:border-border data-[state=open]:border-border focus-visible:border-input focus-visible:ring-ring/40 inline-flex h-6 max-w-48 pointer-coarse:h-8 pointer-coarse:min-w-8 min-w-0 shrink-0 items-center gap-1.5 rounded-md border border-transparent px-1.5 text-xs outline-none focus-visible:ring-2 disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0",
				className,
			)}
			contentClassName={cn("w-60 p-1", contentClassName)}
			trigger={children}
		>
			<ChipOptions
				property={property}
				options={options}
				selected={selected}
				multiple={multiple}
				onSelect={(value) => {
					onSelect(value);
					if (!multiple) setOpen(false);
				}}
			/>
		</PopoverSheet>
	);
}

/**
 * A chip's choices as a list: arrows move, Enter picks, long lists filter
 * as you type. Also the Filter menu's list, every property's values in one.
 */
export function ChipOptions({
	property,
	options,
	selected,
	multiple,
	onSelect,
	searchLabel,
}: {
	property: string;
	options: readonly ChipOption[];
	selected: readonly string[];
	multiple: boolean;
	onSelect: (value: string) => void;
	/** The search field's name, when not "Search <property>". */
	searchLabel?: string;
}) {
	const { t } = useTranslation("tasks");
	const id = useId();
	// On a phone the list takes the focus, not the search: no keyboard over the sheet.
	const phone = usePhone();
	const searchable = options.length >= SEARCH_FROM;
	const [query, setQuery] = useState("");
	const shown = useMemo(
		() => (searchable ? matchOptions(options, query) : [...options]),
		[options, query, searchable],
	);
	const [active, setActive] = useState(() =>
		Math.max(
			0,
			options.findIndex((option) => selected.includes(option.value)),
		),
	);
	const list = useRef<HTMLDivElement>(null);
	const typed = useRef({ text: "", at: 0 });
	const current = shown[Math.min(active, shown.length - 1)];
	// Picking several, each pick starts the search afresh.
	const pick = (value: string) => {
		onSelect(value);
		if (multiple && query) {
			setQuery("");
			setActive(
				Math.max(
					0,
					options.findIndex((option) => option.value === value),
				),
			);
		}
	};
	const optionId = (value: string) => `${id}-${value}`;
	const activeId = current ? optionId(current.value) : undefined;

	useEffect(() => {
		if (activeId)
			list.current
				?.querySelector(`[id="${CSS.escape(activeId)}"]`)
				?.scrollIntoView?.({ block: "nearest" });
	}, [activeId]);

	function onKeyDown(event: KeyboardEvent) {
		const next = moveActive(Math.min(active, shown.length - 1), shown.length, event.key);
		if (next !== undefined) {
			event.preventDefault();
			setActive(next);
			return;
		}
		// While typing ahead, a space is part of what is typed ("in r").
		const typing =
			!searchable &&
			typed.current.text !== "" &&
			event.timeStamp - typed.current.at < TYPE_AHEAD_MS;
		if (event.key === "Enter" || (event.key === " " && !searchable && !typing)) {
			event.preventDefault();
			if (current) pick(current.value);
			return;
		}
		// Without a search field, typing jumps to the first option it starts.
		if (
			!searchable &&
			event.key.length === 1 &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey
		) {
			const now = event.timeStamp;
			const text =
				now - typed.current.at < TYPE_AHEAD_MS ? typed.current.text + event.key : event.key;
			typed.current = { text, at: now };
			const found = shown.findIndex((option) =>
				option.label.toLowerCase().startsWith(text.toLowerCase()),
			);
			if (found >= 0) setActive(found);
		}
	}

	const groups: { name?: string; options: ChipOption[] }[] = [];
	for (const option of shown) {
		const last = groups.at(-1);
		if (last && last.name === option.group) last.options.push(option);
		else groups.push({ name: option.group, options: [option] });
	}
	const renderOption = (option: ChipOption) => {
		const chosen = selected.includes(option.value);
		return (
			<div
				key={option.value}
				id={optionId(option.value)}
				role="option"
				aria-selected={chosen}
				data-active={option === current || undefined}
				onMouseDown={(event) => event.preventDefault()}
				onMouseMove={() => setActive(shown.indexOf(option))}
				onClick={() => pick(option.value)}
				className="data-[active]:bg-accent data-[active]:text-accent-foreground flex h-8 cursor-default items-center gap-2 rounded-sm px-2 text-sm select-none pointer-coarse:h-10 [&_svg]:size-4 [&_svg]:shrink-0"
			>
				{option.icon ? (
					<span className="text-muted-foreground inline-flex shrink-0">{option.icon}</span>
				) : null}
				<span className="min-w-0 flex-1 truncate">{option.label}</span>
				{option.trailing}
				{chosen ? (
					<Check aria-hidden className="text-foreground" />
				) : option.trailing ? (
					<span aria-hidden className="size-4 shrink-0" />
				) : null}
			</div>
		);
	};

	return (
		<>
			{searchable ? (
				<label className="border-border mb-1 flex h-8 items-center gap-1.5 border-b px-2">
					<Search aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
					<input
						autoFocus={!phone}
						role="combobox"
						aria-expanded
						aria-controls={`${id}-list`}
						aria-autocomplete="list"
						aria-activedescendant={activeId}
						aria-label={searchLabel ?? t("chip.search", { property })}
						placeholder={searchLabel ?? t("chip.search", { property })}
						value={query}
						onChange={(event) => {
							setQuery(event.target.value);
							setActive(0);
						}}
						onKeyDown={onKeyDown}
						className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
					/>
				</label>
			) : null}
			<div
				ref={list}
				id={`${id}-list`}
				role="listbox"
				aria-label={property}
				aria-multiselectable={multiple || undefined}
				aria-activedescendant={searchable && !phone ? undefined : activeId}
				tabIndex={searchable && !phone ? -1 : 0}
				autoFocus={!searchable || phone}
				onKeyDown={searchable && !phone ? undefined : onKeyDown}
				// In a sheet, the sheet scrolls.
				className={cn("overflow-y-auto outline-none", phone ? "max-h-none" : "max-h-72")}
			>
				{groups.map((group) =>
					group.name ? (
						<div key={group.options[0]?.value} role="group" aria-label={group.name}>
							<div aria-hidden className="text-muted-foreground px-2 pt-2 pb-1 text-xs font-medium">
								{group.name}
							</div>
							{group.options.map(renderOption)}
						</div>
					) : (
						group.options.map(renderOption)
					),
				)}
				{!shown.length ? (
					<p className="text-muted-foreground px-2 py-1.5 text-sm">{t("chip.noMatch")}</p>
				) : null}
			</div>
		</>
	);
}
