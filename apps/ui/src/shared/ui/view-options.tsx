import { cn } from "cn";
import { Check, ListFilter } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";

/** A choice of one in a view's options: how it is sorted, grouped or shown. */
export interface ViewChoice<Value extends string = string> {
	title: string;
	value: Value;
	/** The choice a list starts with: any other marks the button. */
	initial: Value;
	options: readonly { value: Value; label: string; icon?: ReactNode }[];
	// A method, so a choice of its own values is a choice of strings.
	onChange(value: Value): void;
}

/** Something done to the view at once (open every folder). */
export interface ViewAction {
	label: string;
	icon?: ReactNode;
	onSelect: () => void;
}

const NO_ACTIONS: readonly ViewAction[] = [];

/**
 * How a list is shown, behind one button: each choice (Sort by, Group by,
 * Show as) a heading with its options ticked, then actions. The button is
 * marked while any choice differs from where the list starts. The same
 * everywhere: sessions, files, repositories, branches.
 */
export function ViewOptions({
	label,
	choices,
	actions = NO_ACTIONS,
	size = "md",
}: {
	/** What the button is, for its tooltip and assistive technology. */
	label: string;
	choices: readonly ViewChoice[];
	actions?: readonly ViewAction[];
	/** `sm` beside a section's heading, `md` beside a search field. */
	size?: "sm" | "md";
}) {
	const changed = choices.some((choice) => choice.value !== choice.initial);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={label}
				title={label}
				className={cn(
					"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground relative grid shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2",
					size === "md" ? "size-8 [&_svg]:size-4" : "size-6 [&_svg]:size-3.5",
				)}
			>
				<ListFilter />
				{changed ? (
					<span
						aria-hidden
						className={cn(
							"bg-primary absolute size-1.5 rounded-full",
							size === "md" ? "top-1.5 right-1.5" : "top-0.5 right-0.5",
						)}
					/>
				) : null}
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-56">
				{choices.map((choice, index) => (
					<Fragment key={choice.title}>
						{index ? <DropdownMenuSeparator /> : null}
						<p className="text-muted-foreground px-2 py-1 text-xs font-medium">{choice.title}</p>
						{choice.options.map((option) => (
							<DropdownMenuItem
								key={option.value}
								onSelect={() => choice.onChange(option.value)}
								aria-checked={option.value === choice.value}
								role="menuitemradio"
							>
								<Check className={option.value === choice.value ? "" : "invisible"} />
								<span className="flex-1">{option.label}</span>
								{option.icon ? (
									<span className="text-muted-foreground [&_svg]:size-3.5">{option.icon}</span>
								) : null}
							</DropdownMenuItem>
						))}
					</Fragment>
				))}
				{actions.length ? <DropdownMenuSeparator /> : null}
				{actions.map((action) => (
					<DropdownMenuItem key={action.label} onSelect={action.onSelect}>
						{action.icon ?? <span className="size-4" />}
						{action.label}
					</DropdownMenuItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
