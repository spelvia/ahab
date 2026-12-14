import { type ComponentProps, type ReactNode, type Ref, useState } from "react";

import { usePhone } from "@/shared/media";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { Sheet, SheetContent, SheetTrigger } from "@/shared/ui/sheet";

/**
 * Details a tap away: a popover beside its trigger on wider screens, a
 * sheet from the bottom on phones, where a popover would cover the
 * keyboard's neighbourhood and be hard to reach.
 */
export function PopoverSheet({
	title,
	label,
	triggerClassName,
	trigger,
	contentClassName,
	open,
	onOpenChange,
	align = "end",
	side,
	triggerRef,
	triggerProps,
	children,
}: {
	/** The sheet's heading on phones; the popover's accessible name elsewhere. */
	title: string;
	/** The trigger's accessible name and tooltip. */
	label: string;
	triggerClassName?: string;
	trigger: ReactNode;
	/** For the popover only: its width and padding. */
	contentClassName?: string;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	/** Which edge of the trigger the popover lines up with. */
	align?: "start" | "center" | "end";
	/** Which side of the trigger the popover opens on, room allowing (below by default). */
	side?: "top" | "bottom" | "left" | "right";
	triggerRef?: Ref<HTMLButtonElement>;
	/** More for the trigger: `disabled`, `aria-haspopup`, data attributes. */
	triggerProps?: Omit<ComponentProps<"button">, "children" | "className" | "ref"> &
		Record<`data-${string}`, string | undefined>;
	children: ReactNode;
}) {
	const phone = usePhone();
	// Drawn as a plain button until first used: a list's every row has a few,
	// and a popover's machinery is the most of what a row costs to draw.
	const [live, setLive] = useState(false);
	const [ownOpen, setOwnOpen] = useState(false);
	const shown = open ?? ownOpen;
	const change = (next: boolean) => {
		if (open === undefined) setOwnOpen(next);
		onOpenChange?.(next);
	};
	if (!live && !shown)
		return (
			<button
				ref={triggerRef}
				type="button"
				aria-label={label}
				title={label}
				aria-haspopup="dialog"
				aria-expanded={false}
				data-state="closed"
				className={triggerClassName}
				{...triggerProps}
				onClick={(event) => {
					triggerProps?.onClick?.(event);
					if (event.defaultPrevented) return;
					setLive(true);
					change(true);
				}}
			>
				{trigger}
			</button>
		);
	if (phone)
		return (
			<Sheet open={shown} onOpenChange={change}>
				<SheetTrigger
					ref={triggerRef}
					aria-label={label}
					title={label}
					className={triggerClassName}
					{...triggerProps}
				>
					{trigger}
				</SheetTrigger>
				<SheetContent title={title}>
					<div className="min-h-0 overflow-y-auto px-5 pb-2">{children}</div>
				</SheetContent>
			</Sheet>
		);
	return (
		<Popover open={shown} onOpenChange={change}>
			<PopoverTrigger
				ref={triggerRef}
				aria-label={label}
				title={label}
				className={triggerClassName}
				{...triggerProps}
			>
				{trigger}
			</PopoverTrigger>
			<PopoverContent align={align} side={side} aria-label={title} className={contentClassName}>
				{children}
			</PopoverContent>
		</Popover>
	);
}
