import { ListChecks, Pencil, Plus, X } from "lucide-react";
import { useState } from "react";

import { useActions } from "@/modules/tasks/task/components/task-actions";
import type { Task, TaskCriterion } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";

export function ChecklistProgress({ criteria }: { criteria: TaskCriterion[] }) {
	const { t } = useTranslation("tasks");
	if (!criteria.length) return null;
	const done = criteria.filter((item) => item.done).length;
	const label = t("checklist.progress", { done, total: criteria.length });
	return (
		<span
			className="text-muted-foreground inline-flex items-center gap-1 text-xs whitespace-nowrap tabular-nums"
			title={label}
		>
			<ListChecks aria-hidden className="size-3.5" />
			<span aria-hidden>
				{done}/{criteria.length}
			</span>
			<span className="sr-only">{label}</span>
		</span>
	);
}

/** A task's Done-when list; `readOnly` shows it without a way to change it. */
export function TaskChecklist({ task, readOnly = false }: { task: Task; readOnly?: boolean }) {
	const { t } = useTranslation("tasks");
	const { pending, update } = useActions();
	const [text, setText] = useState("");
	if (readOnly && !task.criteria.length) return null;
	return (
		<section className="grid grid-cols-1 gap-2">
			<div className="flex items-center gap-2">
				<h3 tabIndex={-1} className="text-heading text-sm font-semibold outline-none">
					{t("checklist.heading")}
				</h3>
				<ChecklistProgress criteria={task.criteria} />
			</div>
			{task.criteria.length > 0 && (
				<ul className="grid grid-cols-1 divide-y">
					{task.criteria.map((item) => (
						<ChecklistItem key={item.id} task={task} item={item} readOnly={readOnly} />
					))}
				</ul>
			)}
			{readOnly ? null : (
				<form
					className="flex flex-wrap items-center gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (!text.trim() || pending) return;
						update(task, { criterion: { action: "add", text: text.trim() } }, () => setText(""));
					}}
				>
					<input
						aria-label={t("checklist.newItem")}
						placeholder={t("checklist.newItem")}
						maxLength={1000}
						value={text}
						readOnly={pending}
						onChange={(event) => setText(event.target.value)}
						className="bg-background placeholder:text-muted-foreground h-8 min-w-40 flex-1 rounded border px-2 text-sm"
					/>
					<Button size="sm" type="submit" variant="outline" disabled={!text.trim() || pending}>
						<Plus />
						{t("checklist.add")}
					</Button>
				</form>
			)}
		</section>
	);
}

function ChecklistItem({
	task,
	item,
	readOnly,
}: {
	task: Task;
	item: TaskCriterion;
	readOnly: boolean;
}) {
	const { t } = useTranslation("tasks");
	const { pending, update } = useActions();
	const [draft, setDraft] = useState<{ base: string; text: string } | null>(null);
	const conflict = draft && draft.base !== item.text && draft.text !== item.text;
	return (
		<li className="flex min-h-8 min-w-0 items-start gap-2 py-1">
			<input
				type="checkbox"
				className="accent-primary mt-1.5 size-4 shrink-0 pointer-coarse:mt-1 pointer-coarse:size-6"
				aria-label={item.text}
				checked={item.done}
				disabled={pending || readOnly}
				onChange={(event) =>
					update(task, {
						criterion: { action: event.target.checked ? "check" : "uncheck", item: item.id },
					})
				}
			/>
			{draft ? (
				<form
					data-focus-fallback={`checklist-edit-${item.id}`}
					className="grid min-w-0 flex-1 gap-1.5"
					onSubmit={(event) => {
						event.preventDefault();
						if (!draft.text.trim() || pending || conflict) return;
						update(task, { criterion: { action: "edit", item: item.id, text: draft.text } }, () =>
							setDraft(null),
						);
					}}
				>
					<input
						autoFocus
						maxLength={1000}
						aria-label={t("checklist.itemText")}
						className="bg-background h-8 w-full rounded border px-2 text-sm"
						value={draft.text}
						readOnly={pending}
						onChange={(event) => setDraft({ ...draft, text: event.target.value })}
						onKeyDown={(event) => {
							if (event.key === "Escape") {
								event.preventDefault();
								event.stopPropagation();
								setDraft(null);
							}
						}}
					/>
					{conflict && (
						<p role="alert" className="text-muted-foreground text-xs">
							{t("checklist.conflict", { text: item.text })}
						</p>
					)}
					<div className="flex flex-wrap gap-2">
						<Button size="sm" type="submit" disabled={!draft.text.trim() || pending || !!conflict}>
							{t("task.save")}
						</Button>
						{conflict && (
							<Button
								size="sm"
								variant="outline"
								type="button"
								onClick={() => setDraft({ ...draft, base: item.text })}
							>
								{t("task.keepDraft")}
							</Button>
						)}
						<Button size="sm" type="button" variant="ghost" onClick={() => setDraft(null)}>
							{t("task.discard")}
						</Button>
					</div>
				</form>
			) : (
				<>
					<span
						className={`min-w-0 flex-1 py-1 text-sm break-words ${item.done ? "text-muted-foreground line-through" : ""}`}
					>
						{item.text}
					</span>
					{readOnly ? null : (
						<>
							<button
								type="button"
								id={`checklist-edit-${item.id}`}
								className="text-muted-foreground hover:bg-accent grid size-7 shrink-0 place-items-center rounded pointer-coarse:size-8"
								aria-label={t("checklist.edit", { text: item.text })}
								disabled={pending}
								onClick={() => setDraft({ base: item.text, text: item.text })}
							>
								<Pencil className="size-3.5" />
							</button>
							<button
								type="button"
								className="text-muted-foreground hover:text-destructive grid size-7 shrink-0 place-items-center rounded pointer-coarse:size-8"
								aria-label={t("checklist.remove", { text: item.text })}
								disabled={pending}
								onClick={() => update(task, { criterion: { action: "remove", item: item.id } })}
							>
								<X className="size-3.5" />
							</button>
						</>
					)}
				</>
			)}
		</li>
	);
}
