import { cn } from "cn";
import { Circle, CircleCheck, CircleEllipsis, Contrast, type LucideIcon } from "lucide-react";

import type { TaskStatus } from "@/shared/api/generated/ahab.schemas";

const ICONS: Record<TaskStatus, LucideIcon> = {
	todo: Circle,
	inProgress: Contrast,
	inReview: CircleEllipsis,
	done: CircleCheck,
};

/** A status's mark: an empty circle filling up as the work goes; neutral, never an alarm. */
export function StatusIcon({ status, className }: { status: TaskStatus; className?: string }) {
	const Icon = ICONS[status] ?? Circle;
	return (
		<Icon
			aria-hidden
			className={cn(
				"size-4 shrink-0",
				status === "done" ? "text-foreground" : "text-muted-foreground",
				className,
			)}
		/>
	);
}
