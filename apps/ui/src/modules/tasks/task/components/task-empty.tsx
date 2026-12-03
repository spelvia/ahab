import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useEditCycles } from "@/modules/tasks/cycle";
import { useRefreshTasks } from "@/modules/tasks/task/api";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { NameDialog } from "@/shared/ui/name-dialog";

/** The dashed empty state (DESIGN.md: the one dashed border). */
function EmptyBox({ title, line, children }: { title: string; line: string; children: ReactNode }) {
	return (
		<div className="m-4 grid justify-items-center gap-1 rounded-[10px] border border-dashed p-4 text-center">
			<p className="text-heading text-sm font-semibold">{title}</p>
			<p className="text-muted-foreground max-w-80 text-sm">{line}</p>
			<div className="mt-3 flex flex-wrap justify-center gap-2">{children}</div>
		</div>
	);
}

/** A project with no tasks and no cycles: where to start. */
export function EmptyTasks({
	projectId,
	onCreateTask,
	onCreatingCycle,
}: {
	projectId: string;
	onCreateTask: () => void;
	/**
	 * A cycle by this name is on its way: show it and put the focus on it once
	 * it comes (by then this has gone, with the empty state).
	 */
	onCreatingCycle: (name: string) => void;
}) {
	const { t } = useTranslation("tasks");
	const edit = useEditCycles(projectId, useRefreshTasks(projectId));
	const [creating, setCreating] = useState(false);
	return (
		<>
			<EmptyBox title={t("empty.title")} line={t("empty.line")}>
				<Button size="sm" onClick={onCreateTask} data-empty-start>
					<Plus aria-hidden />
					{t("cycle.createTask")}
				</Button>
				<Button size="sm" variant="outline" onClick={() => setCreating(true)}>
					<Plus aria-hidden />
					{t("cycle.create")}
				</Button>
			</EmptyBox>
			<NameDialog
				open={creating}
				onOpenChange={setCreating}
				title={t("cycle.create")}
				label={t("cycle.name")}
				action={t("cycle.create")}
				pending={edit.isPending}
				onSubmit={(name) => {
					onCreatingCycle(name);
					edit.mutate({ kind: "create", name }, { onSuccess: () => setCreating(false) });
				}}
			/>
		</>
	);
}

/** A search or filters that hide every task: says so, with the way back. */
export function NoMatches({
	query,
	filters,
	onClearSearch,
	onClearFilters,
}: {
	query: string;
	/** Whether filters apply. */
	filters: boolean;
	onClearSearch: () => void;
	onClearFilters: () => void;
}) {
	const { t } = useTranslation("tasks");
	const words = query.trim();
	return (
		<EmptyBox
			title={words ? t("empty.noMatch", { query: words }) : t("empty.noMatchFilters")}
			line={t("empty.noMatchLine")}
		>
			{words ? (
				<Button size="sm" variant="outline" onClick={onClearSearch}>
					{t("empty.clearSearch")}
				</Button>
			) : null}
			{filters ? (
				<Button size="sm" variant="outline" onClick={onClearFilters}>
					{t("empty.clearFilters")}
				</Button>
			) : null}
		</EmptyBox>
	);
}
