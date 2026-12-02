import { useState } from "react";

import { TaskExternalLinks } from "@/modules/tasks/integration";
import { TaskOrganizationFields } from "@/modules/tasks/organization";
import { TaskSessions } from "@/modules/tasks/session";
import { useTaskHistory } from "@/modules/tasks/task/api";
import { StatusSelect, useActions } from "@/modules/tasks/task/components/task-actions";
import { TaskChecklist } from "@/modules/tasks/task/components/task-checklist";
import { TaskComposer } from "@/modules/tasks/task/components/task-composer";
import { TaskList } from "@/modules/tasks/task/components/task-list";
import type { Task, TaskPriority } from "@/shared/api/generated/ahab.schemas";
import { formatDate, useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { CopyButton } from "@/shared/ui/copy-button";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";

const priorities = ["none", "low", "medium", "high", "urgent"] as const;
export function TaskDetails({ task, close }: { task: Task; close: () => void }) {
	const { t } = useTranslation("tasks");
	const { items, open, pending, update, undo } = useActions();
	const [draft, setDraft] = useState<
		Partial<Record<"title" | "description", { base: string; value: string }>>
	>({});
	const [subtask, setSubtask] = useState(false);
	const history = useTaskHistory(task.id);
	const changed = draft.title !== undefined || draft.description !== undefined;
	const conflicts = (["title", "description"] as const).filter(
		(key) => draft[key] && draft[key].base !== task[key] && draft[key].value !== task[key],
	);
	function edit(field: "title" | "description", value: string) {
		setDraft((previous) => ({
			...previous,
			[field]:
				value === task[field] ? undefined : { base: previous[field]?.base ?? task[field], value },
		}));
	}
	const children = items.filter((item) => item.parentId === task.id);
	return (
		<Dialog
			open
			onOpenChange={(visible) => {
				if (!visible) close();
			}}
		>
			<DialogContent size="lg" aria-describedby={undefined}>
				<DialogHeader className="flex-row items-center gap-2">
					<DialogTitle>{t("task.details", { number: task.number })}</DialogTitle>
					<CopyButton
						text={new URL(`/p/${task.projectId}/t/${task.number}`, window.location.origin).href}
						label={t("task.linkLabel")}
					/>
				</DialogHeader>
				<DialogBody>
					{task.parentId && items.some((item) => item.id === task.parentId) && (
						<button
							className="text-muted-foreground text-left text-xs hover:underline"
							onClick={() => task.parentId && open(task.parentId)}
						>
							{t("task.parent")}
						</button>
					)}
					<form
						className="grid gap-3"
						onSubmit={(event) => {
							event.preventDefault();
							if (!changed || conflicts.length) return;
							update(
								task,
								{ title: draft.title?.value, description: draft.description?.value },
								() => setDraft({}),
							);
						}}
					>
						<label className="grid gap-1 text-sm font-medium">
							{t("task.title")}
							<input
								className="bg-background h-9 rounded-md border px-2 text-base"
								value={draft.title?.value ?? task.title}
								maxLength={200}
								readOnly={pending}
								required
								onChange={(e) => edit("title", e.target.value)}
							/>
						</label>
						<label className="grid gap-1 text-sm font-medium">
							{t("task.description")}
							<textarea
								rows={4}
								maxLength={100000}
								readOnly={pending}
								className="bg-background rounded-md border p-2 text-sm"
								value={draft.description?.value ?? task.description}
								onChange={(e) => edit("description", e.target.value)}
							/>
						</label>
						{changed && (
							<div className="flex items-center gap-2">
								<Button
									size="sm"
									type="submit"
									disabled={
										pending || conflicts.length > 0 || !(draft.title?.value ?? task.title).trim()
									}
								>
									{t("task.save")}
								</Button>
								<Button size="sm" type="button" variant="ghost" onClick={() => setDraft({})}>
									{t("task.discard")}
								</Button>
							</div>
						)}
						{conflicts.length > 0 && (
							<div role="alert" className="space-y-2 border-t pt-2 text-sm">
								<p>{t("task.stale")}</p>
								{conflicts.map((field) => (
									<div key={field}>
										<span className="font-semibold">{t(`task.${field}`)}</span>
										<p className="text-muted-foreground max-h-32 overflow-auto whitespace-pre-wrap">
											{task[field]}
										</p>
									</div>
								))}
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={() =>
										setDraft((previous) => {
											const next = { ...previous };
											for (const field of conflicts) {
												const value = next[field];
												if (value) next[field] = { value: value.value, base: task[field] };
											}
											return next;
										})
									}
								>
									{t("task.keepDraft")}
								</Button>
							</div>
						)}
					</form>
					<div className="flex flex-wrap items-end gap-3">
						<label className="grid gap-1 text-xs">
							{t("task.status")}
							<StatusSelect task={task} />
						</label>
						<label className="grid gap-1 text-xs">
							{t("task.priority")}
							<select
								disabled={pending}
								className="bg-background h-7 rounded border px-2"
								value={task.priority}
								onChange={(e) => update(task, { priority: e.target.value as TaskPriority })}
							>
								{priorities.map((value) => (
									<option key={value} value={value}>
										{t(`priority.${value}`)}
									</option>
								))}
							</select>
						</label>
						<Button
							size="sm"
							variant="outline"
							disabled={pending}
							onClick={() => update(task, { onBoard: !task.onBoard })}
						>
							{t(task.onBoard ? "task.off" : "task.on")}
						</Button>
					</div>
					<TaskChecklist task={task} />
					<TaskOrganizationFields
						projectId={task.projectId}
						taskId={task.id}
						revision={task.revision}
					/>
					<section className="grid gap-2 border-t pt-3">
						<h3 className="text-sm font-semibold">{t("task.subtasks")}</h3>
						{children.length > 0 && <TaskList items={children} />}
						{subtask ? (
							<TaskComposer
								projectId={task.projectId}
								parentId={task.id}
								onBoard={task.onBoard}
								status="todo"
								onClose={() => setSubtask(false)}
							/>
						) : (
							<Button
								size="sm"
								variant="outline"
								className="justify-self-start"
								onClick={() => setSubtask(true)}
							>
								{t("task.addSubtask")}
							</Button>
						)}
					</section>
					<TaskExternalLinks projectId={task.projectId} taskId={task.id} />
					<TaskSessions projectId={task.projectId} task={task} />
					<section className="space-y-2 border-t pt-3">
						<div className="flex items-center justify-between">
							<h3 className="text-sm font-semibold">{t("task.history")}</h3>
							{history.data?.[0] &&
							(history.data[0].fields.length > 0 || history.data[0].kind === "created") ? (
								<Button
									size="sm"
									variant="outline"
									disabled={pending || history.data[0].revision !== task.revision}
									onClick={() => undo(task)}
								>
									{t("task.undo")}
								</Button>
							) : null}
						</div>
						{history.error && <p role="alert">{history.error.message}</p>}
						<ol className="text-muted-foreground space-y-1 text-xs">
							{history.data?.map((event) => (
								<li key={event.revision} className="flex flex-wrap items-baseline gap-x-2">
									<span className="text-foreground">{t(eventKey(event.kind))}</span>
									{event.fields.length > 0 && (
										<span>{event.fields.map((field) => t(fieldKey(field))).join(", ")}</span>
									)}
									<span title={event.actor.id ?? undefined}>
										{event.actor.kind === "session" ? t("task.agent") : t("task.person")}
									</span>
									<time dateTime={event.at} className="ml-auto">
										{formatDate(event.at, {
											month: "short",
											day: "numeric",
											hour: "numeric",
											minute: "2-digit",
										})}
									</time>
								</li>
							))}
						</ol>
					</section>
				</DialogBody>
			</DialogContent>
		</Dialog>
	);
}

const eventKeys = {
	linked: "event.linked",
	unlinked: "event.unlinked",
	created: "event.created",
	edited: "event.edited",
	deleted: "event.deleted",
	restored: "event.restored",
	undone: "event.undone",
} as const;
const fieldKeys = {
	criteria: "field.criteria",
	links: "field.links",
	sessions: "field.sessions",
	module: "field.module",
	labels: "field.labels",
	title: "field.title",
	description: "field.description",
	onBoard: "field.onBoard",
	deleted: "field.deleted",
	sortKey: "field.sortKey",
	status: "field.status",
	priority: "field.priority",
} as const;
function eventKey(value: string) {
	return Object.hasOwn(eventKeys, value)
		? eventKeys[value as keyof typeof eventKeys]
		: "event.edited";
}
function fieldKey(value: string) {
	return Object.hasOwn(fieldKeys, value)
		? fieldKeys[value as keyof typeof fieldKeys]
		: "event.edited";
}
