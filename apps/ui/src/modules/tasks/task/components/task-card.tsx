import { SquareCheck } from "lucide-react";

import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";

/**
 * A task on the board: its title, then a line of facts (type, number; later
 * priority, sub-tasks, labels and its sessions' state).
 */
export function TaskCard({ task }: { task: Task }) {
	const { t } = useTranslation("tasks");
	return (
		<article
			aria-label={t("card.label", { number: task.number, title: task.title })}
			className="bg-background hover:border-input rounded-md border px-3 py-2.5 transition-colors duration-150"
		>
			<p className="text-heading line-clamp-4 text-sm font-medium text-pretty break-words">
				{task.title}
			</p>
			<div className="text-muted-foreground mt-2 flex items-center gap-1.5 text-xs">
				<SquareCheck aria-label={t("card.type")} className="size-3.5" />
				<span className="font-mono tabular-nums">#{task.number}</span>
			</div>
		</article>
	);
}
