import { cn } from "cn";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { fittingChips } from "@/modules/tasks/task/model";
import { useTranslation } from "@/shared/i18n";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";

const GAP = 4;
const MORE = 32;
/** The title keeps this share of the row. */
const TITLE_SHARE = 0.4;

/**
 * A row's chips, right-aligned. Those that do not fit beside a title
 * keeping 40% of the row fold, from the end, into a "+N" chip that lists
 * them (the same chips, the same pickers). `fold` folds them all.
 */
export function FoldingChips({
	chips,
	fold = false,
	label,
}: {
	chips: { key: string; node: ReactNode }[];
	fold?: boolean;
	/** What the "+N" chip opens, for assistive technology: "More about #12". */
	label: string;
}) {
	const { t } = useTranslation("tasks");
	const box = useRef<HTMLDivElement>(null);
	const [shown, setShown] = useState(chips.length);
	const visible = fold ? 0 : Math.min(shown, chips.length);

	// How many chips fit now; chips are measured even when folded, as
	// invisible copies out of the flow.
	const measure = useRef(() => {});
	useLayoutEffect(() => {
		measure.current = () => {
			const element = box.current;
			const row = element?.parentElement;
			if (!element || !row || fold) return;
			const style = getComputedStyle(row);
			const inner =
				row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
			const gap = parseFloat(style.columnGap) || 0;
			let fixed = 0;
			let others = 0;
			for (const child of row.children) {
				if (child === element || !(child instanceof HTMLElement)) continue;
				others++;
				if (child.dataset.rowTitle === undefined) fixed += child.offsetWidth;
			}
			const space = inner - fixed - gap * others - inner * TITLE_SHARE;
			const widths = [...element.querySelectorAll<HTMLElement>(":scope > [data-chip]")].map(
				(chip) => chip.getBoundingClientRect().width,
			);
			const next = fittingChips(widths, space, GAP, MORE);
			setShown((current) => (current === next ? current : next));
		};
		measure.current();
	});
	// The row's width changes with the window and the panel beside it.
	useLayoutEffect(() => {
		const row = box.current?.parentElement;
		if (!row) return;
		const observer = new ResizeObserver(() => measure.current());
		observer.observe(row);
		return () => observer.disconnect();
	}, []);

	const folded = chips.slice(visible);
	return (
		<div ref={box} data-chips className="flex min-w-0 shrink-0 items-center justify-end gap-1">
			{chips.map((chip, index) => (
				<div
					key={chip.key}
					data-chip
					aria-hidden={index >= visible || undefined}
					inert={index >= visible}
					className={cn(
						"flex shrink-0 items-center",
						index >= visible && "pointer-events-none invisible absolute",
					)}
				>
					{chip.node}
				</div>
			))}
			{folded.length > 0 ? (
				<Popover>
					<PopoverTrigger
						aria-label={t("chip.folded", { count: folded.length, label })}
						className="text-muted-foreground hover:text-foreground hover:border-border focus-visible:ring-ring/40 data-[state=open]:border-border inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md border border-transparent px-1.5 text-xs tabular-nums outline-none focus-visible:ring-2 pointer-coarse:h-8 pointer-coarse:min-w-8"
					>
						{t("chip.more", { count: folded.length })}
					</PopoverTrigger>
					<PopoverContent
						align="end"
						className="flex w-auto max-w-72 flex-col items-start gap-1 p-1.5"
					>
						{folded.map((chip) => (
							<div key={chip.key} className="flex items-center">
								{chip.node}
							</div>
						))}
					</PopoverContent>
				</Popover>
			) : null}
		</div>
	);
}
