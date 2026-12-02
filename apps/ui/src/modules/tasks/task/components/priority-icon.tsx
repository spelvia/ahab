import { cn } from "cn";

import type { TaskPriority } from "@/shared/api/generated/ahab.schemas";

const BARS = { low: 1, medium: 2, high: 3 } as const;

/**
 * A priority's mark: a dash for none, one to three rising bars, and a
 * clay square with a `!` for urgent, the only priority in colour.
 */
export function PriorityIcon({
	priority,
	className,
}: {
	priority: TaskPriority;
	className?: string;
}) {
	const base = cn("size-4 shrink-0", className);
	if (priority === "urgent")
		return (
			<svg aria-hidden viewBox="0 0 16 16" className={cn(base, "text-destructive")}>
				<rect x="2" y="2" width="12" height="12" rx="3" fill="currentColor" />
				<rect x="7.1" y="4.5" width="1.8" height="4.6" rx="0.9" className="fill-background" />
				<circle cx="8" cy="11.2" r="1.05" className="fill-background" />
			</svg>
		);
	const filled = Object.hasOwn(BARS, priority) ? BARS[priority as keyof typeof BARS] : 0;
	if (!filled)
		return (
			<svg aria-hidden viewBox="0 0 16 16" className={cn(base, "text-muted-foreground")}>
				<rect x="3.5" y="7.25" width="9" height="1.5" rx="0.75" fill="currentColor" />
			</svg>
		);
	return (
		<svg aria-hidden viewBox="0 0 16 16" className={cn(base, "text-foreground")}>
			{[0, 1, 2].map((bar) => (
				<rect
					key={bar}
					x={2.5 + bar * 4}
					y={10 - bar * 3}
					width="3"
					height={4 + bar * 3}
					rx="1"
					fill="currentColor"
					opacity={bar < filled ? 1 : 0.28}
				/>
			))}
		</svg>
	);
}
