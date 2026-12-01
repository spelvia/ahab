import { cn } from "cn";
import { Check, Minus } from "lucide-react";
import { Checkbox as Primitive } from "radix-ui";

/**
 * A checkbox (shadcn's, on Radix), in the app's palette. `"some"` shows a
 * dash: part of what it stands for is chosen, such as some of a group.
 */
export function Checkbox({
	checked,
	onCheckedChange,
	disabled,
	label,
	className,
}: {
	checked: boolean | "some";
	onCheckedChange: () => void;
	disabled?: boolean;
	/** Read by screen readers; the checkbox shows no text. */
	label: string;
	className?: string;
}) {
	return (
		<Primitive.Root
			checked={checked === "some" ? "indeterminate" : checked}
			onCheckedChange={onCheckedChange}
			disabled={disabled}
			aria-label={label}
			className={cn(
				"border-input bg-background focus-visible:ring-ring/50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground grid size-4 shrink-0 cursor-pointer place-content-center rounded-[4px] border shadow-xs transition-colors outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50",
				className,
			)}
		>
			<Primitive.Indicator>
				{checked === "some" ? (
					<Minus className="size-3" strokeWidth={3} />
				) : (
					<Check className="size-3" strokeWidth={3} />
				)}
			</Primitive.Indicator>
		</Primitive.Root>
	);
}
