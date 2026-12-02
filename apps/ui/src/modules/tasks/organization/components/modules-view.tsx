import { ArrowLeft, ChevronRight, Layers, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useTaskOrganization, useEditOrganization } from "@/modules/tasks/organization/api";
import { fieldClass } from "@/modules/tasks/organization/components/task-fields";
import type { Task, TaskModule } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import {
	Dialog,
	DialogContent,
	DialogBody,
	DialogHeader,
	DialogFooter,
	DialogTitle,
} from "@/shared/ui/dialog";

export function ModulesView({
	projectId,
	tasks,
	renderTasks,
	renderCreate,
}: {
	projectId: string;
	tasks: Task[];
	renderTasks: (tasks: Task[]) => ReactNode;
	renderCreate: (id: string) => ReactNode;
}) {
	const { t } = useTranslation("tasks");
	const org = useTaskOrganization(projectId);
	const [selected, select] = useState<string>();
	const [edit, setEdit] = useState<TaskModule | "new">();
	const [remove, setRemove] = useState(false);
	const change = useEditOrganization(projectId);
	if (org.isError)
		return (
			<p role="alert" className="p-4">
				{org.error.message}
			</p>
		);
	if (!org.data) return <p className="p-4 text-sm">{t("organization.loading")}</p>;
	const members = new Map(org.data.assignments.map((row) => [row.taskId, row.moduleId]));
	const counts = new Map<string, { total: number; done: number }>();
	for (const task of tasks) {
		const module = members.get(task.id);
		if (!module || task.deletedAt) continue;
		const count = counts.get(module) ?? { total: 0, done: 0 };
		count.total++;
		if (task.status === "done") count.done++;
		counts.set(module, count);
	}
	const progress = (id: string) =>
		t("organization.progress", counts.get(id) ?? { total: 0, done: 0 });
	const current = org.data.modules.find((item) => item.id === selected);
	return (
		<section className="flex h-full min-h-0 flex-col overflow-auto">
			{current ? (
				<>
					<div className="space-y-2 border-b px-4 py-3">
						<Button size="xs" variant="ghost" onClick={() => select(undefined)}>
							<ArrowLeft />
							{t("organization.modules")}
						</Button>
						<div className="flex flex-wrap items-center gap-2">
							<h3 className="text-heading min-w-0 flex-1 font-semibold break-words">
								{current.name}
							</h3>
							<span className="text-muted-foreground text-xs">{progress(current.id)}</span>
							<Button variant="ghost" size="xs" onClick={() => setEdit(current)}>
								{t("organization.edit")}
							</Button>
						</div>
						{current.description ? (
							<p className="text-muted-foreground text-sm break-words whitespace-pre-wrap">
								{current.description}
							</p>
						) : null}
					</div>
					{renderCreate(current.id)}
					<div className="min-h-0 flex-1">
						{renderTasks(
							tasks.filter((task) => members.get(task.id) === current.id && !task.deletedAt),
						)}
					</div>
				</>
			) : (
				<>
					<header className="flex items-center gap-2 border-b px-4 py-2">
						<h3 className="text-heading flex-1 font-semibold">{t("organization.modules")}</h3>
						<Button size="sm" onClick={() => setEdit("new")}>
							<Plus />
							{t("organization.newModule")}
						</Button>
					</header>
					{!org.data.modules.length ? (
						<p className="text-muted-foreground p-4 text-sm">{t("organization.emptyModules")}</p>
					) : null}
					{org.data.modules.map((module) => (
						<button
							type="button"
							className="hover:bg-accent/50 flex min-h-11 w-full items-center gap-3 border-b px-4 text-left"
							key={module.id}
							onClick={() => select(module.id)}
						>
							<Layers className="text-muted-foreground size-4 shrink-0" />
							<span className="text-heading min-w-0 flex-1 truncate text-sm font-medium">
								{module.name}
							</span>
							<span className="text-muted-foreground shrink-0 text-xs tabular-nums">
								{progress(module.id)}
							</span>
							<ChevronRight className="text-muted-foreground size-3.5" />
						</button>
					))}
				</>
			)}
			{edit ? (
				<ModuleEditor
					module={edit === "new" ? undefined : edit}
					pending={change.isPending}
					error={change.error?.message}
					close={() => {
						change.reset();
						setEdit(undefined);
					}}
					remove={() => {
						setEdit(undefined);
						setRemove(true);
					}}
					save={(name, description) =>
						change.mutate(
							{
								kind: "module",
								id: edit === "new" ? undefined : edit.id,
								data: { name, description },
							},
							{
								onSuccess: (id) => {
									select(id);
									setEdit(undefined);
								},
							},
						)
					}
				/>
			) : null}
			{current ? (
				<ConfirmDialog
					open={remove}
					onOpenChange={setRemove}
					title={t("organization.deleteModule")}
					description={t("organization.deleteModuleDescription", { name: current.name })}
					action={t("organization.remove")}
					destructive
					pending={change.isPending}
					error={change.error?.message}
					onConfirm={() =>
						change.mutate(
							{ kind: "removeModule", id: current.id },
							{
								onSuccess: () => {
									setRemove(false);
									select(undefined);
								},
							},
						)
					}
				/>
			) : null}
		</section>
	);
}

function ModuleEditor({
	module,
	close,
	save,
	remove,
	pending,
	error,
}: {
	module?: TaskModule;
	close: () => void;
	remove: () => void;
	save: (name: string, description: string) => void;
	pending: boolean;
	error?: string;
}) {
	const { t } = useTranslation("tasks");
	const [name, setName] = useState(module?.name ?? "");
	const [description, setDescription] = useState(module?.description ?? "");
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<DialogContent size="sm">
				<DialogHeader>
					<DialogTitle>
						{t(module ? "organization.editModule" : "organization.newModule")}
					</DialogTitle>
				</DialogHeader>
				<form
					onSubmit={(e) => {
						e.preventDefault();
						if (name.trim()) save(name.trim(), description);
					}}
				>
					<DialogBody className="space-y-3">
						<label className="grid gap-1 text-xs">
							{t("organization.name")}
							<input
								autoFocus
								className={fieldClass}
								value={name}
								maxLength={100}
								onChange={(e) => setName(e.target.value)}
							/>
						</label>
						<label className="grid gap-1 text-xs">
							{t("organization.description")}
							<textarea
								className={fieldClass + " h-20 py-2"}
								value={description}
								onChange={(e) => setDescription(e.target.value)}
							/>
						</label>
						{error ? <p role="alert">{error}</p> : null}
					</DialogBody>
					<DialogFooter>
						{module ? (
							<Button
								type="button"
								variant="ghost"
								className="text-destructive mr-auto"
								onClick={remove}
							>
								{t("organization.remove")}
							</Button>
						) : null}
						<Button type="button" variant="ghost" onClick={close}>
							{t("organization.cancel")}
						</Button>
						<Button disabled={pending || !name.trim()}>{t("organization.save")}</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
