import { cn } from "cn";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { fittingChips } from "@/modules/tasks/task/model";
import { useTranslation } from "@/shared/i18n";
import { PopoverSheet } from "@/shared/ui/popover-sheet";

const GAP = 4;
const MORE = 32;
/** The title keeps this share of the row. */
const TITLE_SHARE = 0.4;

export interface FoldingChip {
	key: string;
	/** What the chip shows, named in the "+N" list: "Sub-tasks". */
	name: string;
	node: ReactNode;
	/** What it shows in the "+N" list, when not `node`: words where the row has an icon. */
	full?: ReactNode;
	/** Only ever in the "+N" list: a picker with nothing to show in the row. */
	foldOnly?: boolean;
	/** What the window is filtered on: never folded, and shown first. */
	pinned?: boolean;
	/** It shows a "+N" of its own (more labels): folded whenever others are, so a row has one "+N". */
	more?: boolean;
}

/**
 * A row's chips, right-aligned. Those that do not fit beside the title
 * (keeping its own width, up to 40% of the row) fold, from the end, into a
 * "+N" chip that lists them (the same chips, the same pickers). A row has
 * one "+N" at most, and what the window is filtered on never folds.
 */
export function FoldingChips({
	chips,
	label,
}: {
	chips: FoldingChip[];
	/** What the "+N" chip opens, for assistive technology: "More about #12". */
	label: string;
}) {
	const { t } = useTranslation("tasks");
	const box = useRef<HTMLDivElement>(null);
	const inline = [
		...chips.filter((chip) => !chip.foldOnly && chip.pinned),
		...chips.filter((chip) => !chip.foldOnly && !chip.pinned),
	];
	const pinned = inline.filter((chip) => chip.pinned).length;
	const [shown, setShown] = useState(inline.length);
	const visible = Math.max(pinned, Math.min(shown, inline.length));
	const folding = visible < inline.length || chips.some((chip) => chip.foldOnly);
	// Folded: past what fits, or (while others fold) one with a "+N" of its own.
	const hidden = (chip: FoldingChip, index: number) =>
		index >= visible || (folding && Boolean(chip.more) && !chip.pinned);

	// How many chips fit now; chips are measured even when folded, as
	// invisible copies out of the flow.
	const measure = useRef(() => {});
	useLayoutEffect(() => {
		measure.current = () => {
			const element = box.current;
			const row = element?.parentElement;
			if (!element || !row) return;
			const style = getComputedStyle(row);
			const inner =
				row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
			const gap = parseFloat(style.columnGap) || 0;
			let fixed = 0;
			let others = 0;
			let title = 0;
			for (const child of row.children) {
				if (child === element || !(child instanceof HTMLElement)) continue;
				others++;
				if (child.dataset.rowTitle === undefined) fixed += child.offsetWidth;
				// The title keeps the room its words take, up to its share.
				else title = Math.min(textWidth(child), inner * TITLE_SHARE);
			}
			const space = inner - fixed - gap * others - title;
			const widths = [...element.querySelectorAll<HTMLElement>(":scope > [data-chip]")].map(
				(chip) => chip.getBoundingClientRect().width,
			);
			const next = fittingChips(widths, space, GAP, MORE);
			setShown((current) => (current === next ? current : next));
		};
		measure.current();
	});
	// The row's width changes with the window and the panel beside it; a
	// chip's as what it shows arrives.
	const watch = useRef<ResizeObserver>(null);
	useLayoutEffect(() => {
		const row = box.current?.parentElement;
		if (!row) return;
		const observer = new ResizeObserver(() => measure.current());
		observer.observe(row);
		watch.current = observer;
		return () => observer.disconnect();
	}, []);
	useLayoutEffect(() => {
		// Watching one already watched changes nothing.
		for (const chip of box.current?.querySelectorAll(":scope > [data-chip]") ?? [])
			watch.current?.observe(chip);
	});

	const folded = [
		...inline.filter((chip, index) => hidden(chip, index)),
		...chips.filter((chip) => chip.foldOnly),
	];
	return (
		<div ref={box} data-chips className="flex min-w-0 shrink-0 items-center justify-end gap-1">
			{inline.map((chip, index) => (
				<div
					key={chip.key}
					data-chip
					aria-hidden={hidden(chip, index) || undefined}
					inert={hidden(chip, index)}
					className={cn(
						"flex shrink-0 items-center",
						hidden(chip, index) && "pointer-events-none invisible absolute",
					)}
				>
					{chip.node}
				</div>
			))}
			{folded.length > 0 ? (
				<PopoverSheet
					title={label}
					label={t("chip.folded", { count: folded.length, label })}
					triggerProps={{ title: undefined }}
					triggerClassName="text-muted-foreground hover:text-foreground hover:border-border focus-visible:ring-ring/40 data-[state=open]:border-border inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md border border-transparent px-1.5 text-xs tabular-nums outline-none focus-visible:ring-2 pointer-coarse:h-8 pointer-coarse:min-w-8"
					contentClassName="w-auto max-w-80 p-2"
					trigger={t("chip.more", { count: folded.length })}
				>
					<div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1">
						{folded.map((chip) => (
							<div key={chip.key} className="contents">
								<span className="text-muted-foreground text-xs">{chip.name}</span>
								<div className="flex min-w-0 items-center">{chip.full ?? chip.node}</div>
							</div>
						))}
					</div>
				</PopoverSheet>
			) : null}
		</div>
	);
}

/** How wide an element's text is, however much of it shows. */
function textWidth(element: HTMLElement) {
	const range = document.createRange();
	range.selectNodeContents(element);
	// Not every engine measures ranges (tests' do not): then the element's width.
	if (typeof range.getBoundingClientRect !== "function") return element.offsetWidth;
	const style = getComputedStyle(element);
	return Math.ceil(
		range.getBoundingClientRect().width +
			parseFloat(style.paddingLeft) +
			parseFloat(style.paddingRight),
	);
}
