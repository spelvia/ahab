import { ArrowDown, ArrowUp, Layers, Pencil, Trash2 } from "lucide-react";
import { useRef, useState } from "react";

import { useEditOrganization, useTaskOrganization } from "@/modules/tasks/organization/api";
import { fieldClass } from "@/modules/tasks/organization/components/task-fields";
import type { Task, TaskModule, TaskOrganization } from "@/shared/api/generated/ahab.schemas";
import { formatNumber, useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/shared/ui/dialog";

type Progress = { total: number; done: number };

/** Where the focus goes as a dialog closes; nothing: where it was before. */
type ReturnFocus = () => HTMLElement | null | undefined;

function returnTo(target: ReturnFocus | undefined) {
	return (event: Event) => {
		const element = target?.();
		if (!element?.isConnected) return;
		event.preventDefault();
		element.focus();
	};
}

/** Each Module's tasks (not deleted), and how many are done. */
export function moduleProgress(
	tasks: readonly Task[],
	organization: TaskOrganization | undefined,
): (id: string) => Progress {
	const members = new Map(organization?.assignments.map((row) => [row.taskId, row.moduleId]));
	const counts = new Map<string, Progress>();
	for (const task of tasks) {
		const module = members.get(task.id);
		if (!module || task.deletedAt) continue;
		const count = counts.get(module) ?? { total: 0, done: 0 };
		count.total++;
		if (task.status === "done") count.done++;
		counts.set(module, count);
	}
	return (id) => counts.get(id) ?? { total: 0, done: 0 };
}

/**
 * Manage modules: each Module with its progress, to rename and describe,
 * move up or down, or delete (its tasks stay in the project).
 */
export function ManageModules({
	projectId,
	tasks,
	open,
	onOpenChange,
	returnFocus,
}: {
	projectId: string;
	tasks: readonly Task[];
	open: boolean;
	onOpenChange: (open: boolean) => void;
	returnFocus?: ReturnFocus;
}) {
	const { t } = useTranslation("tasks");
	const org = useTaskOrganization(projectId);
	const change = useEditOrganization(projectId);
	const [edit, setEdit] = useState<TaskModule | "new">();
	const [removing, setRemoving] = useState<TaskModule>();
	const modules = org.data?.modules ?? [];
	const progress = moduleProgress(tasks, org.data);
	// What opened the Module dialog, for the focus to go back to inside this one.
	const opener = useRef<HTMLElement | null>(null);
	const editModule = (next: TaskModule | "new") => {
		opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		setEdit(next);
	};
	const move = (index: number, step: -1 | 1) => {
		const ids = modules.map((module) => module.id);
		const [moved] = ids.splice(index, 1);
		if (!moved) return;
		ids.splice(index + step, 0, moved);
		change.mutate({ kind: "orderModules", ids });
	};
	return (
		<>
			<Dialog open={open} onOpenChange={onOpenChange}>
				<DialogContent size="lg" onCloseAutoFocus={returnTo(returnFocus)}>
					<DialogHeader>
						<DialogTitle>{t("organization.manageModules")}</DialogTitle>
					</DialogHeader>
					<DialogBody className="p-0">
						{org.isError ? (
							<p role="alert" className="px-6 py-3 text-sm">
								{org.error.message}
							</p>
						) : !modules.length ? (
							<p className="text-muted-foreground px-6 py-3 text-sm">
								{t("organization.emptyModules")}
							</p>
						) : (
							<ul className="border-t">
								{modules.map((module, index) => (
									<li
										key={module.id}
										className="flex min-h-12 min-w-0 items-center gap-3 border-b px-6 py-1.5"
									>
										<Layers aria-hidden className="text-muted-foreground size-4 shrink-0" />
										<div className="min-w-0 flex-1">
											<p className="text-heading truncate text-sm font-semibold">{module.name}</p>
											{module.description ? (
												<p className="text-muted-foreground truncate text-xs">
													{module.description}
												</p>
											) : null}
										</div>
										<ModuleProgress progress={progress(module.id)} />
										<div className="flex shrink-0 items-center">
											<Button
												variant="ghost"
												size="icon-sm"
												disabled={index === 0 || change.isPending}
												aria-label={t("organization.moveUp", { name: module.name })}
												title={t("organization.moveUp", { name: module.name })}
												onClick={() => move(index, -1)}
											>
												<ArrowUp aria-hidden />
											</Button>
											<Button
												variant="ghost"
												size="icon-sm"
												disabled={index === modules.length - 1 || change.isPending}
												aria-label={t("organization.moveDown", { name: module.name })}
												title={t("organization.moveDown", { name: module.name })}
												onClick={() => move(index, 1)}
											>
												<ArrowDown aria-hidden />
											</Button>
											<Button
												variant="ghost"
												size="icon-sm"
												aria-label={t("organization.editNamed", { name: module.name })}
												title={t("organization.editNamed", { name: module.name })}
												onClick={() => editModule(module)}
											>
												<Pencil aria-hidden />
											</Button>
											<Button
												variant="ghost"
												size="icon-sm"
												aria-label={t("organization.removeNamed", { name: module.name })}
												title={t("organization.removeNamed", { name: module.name })}
												onClick={() => setRemoving(module)}
											>
												<Trash2 aria-hidden />
											</Button>
										</div>
									</li>
								))}
							</ul>
						)}
					</DialogBody>
					<DialogFooter>
						<Button variant="ghost" className="mr-auto" onClick={() => editModule("new")}>
							{t("organization.newModule")}
						</Button>
						<Button onClick={() => onOpenChange(false)}>{t("organization.done")}</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<ModuleDialog
				projectId={projectId}
				module={edit}
				returnFocus={() => opener.current}
				onClose={() => setEdit(undefined)}
				onRemove={(module) => {
					setEdit(undefined);
					setRemoving(module);
				}}
			/>
			<ConfirmDialog
				open={Boolean(removing)}
				onOpenChange={(next) => {
					if (!next) setRemoving(undefined);
				}}
				title={t("organization.deleteModule")}
				description={t("organization.deleteModuleDescription", { name: removing?.name ?? "" })}
				action={t("organization.remove")}
				destructive
				pending={change.isPending}
				error={change.error?.message}
				onConfirm={() =>
					removing &&
					change.mutate(
						{ kind: "removeModule", id: removing.id },
						{ onSuccess: () => setRemoving(undefined) },
					)
				}
			/>
		</>
	);
}

/** A Module's name and description, new (`"new"`) or to edit; nothing while `module` is unset. */
export function ModuleDialog({
	projectId,
	module,
	onClose,
	onRemove,
	onSaved,
	returnFocus,
}: {
	projectId: string;
	module: TaskModule | "new" | undefined;
	/** Where the focus goes as it closes; else where it was. */
	returnFocus?: ReturnFocus;
	onClose: () => void;
	onRemove?: (module: TaskModule) => void;
	onSaved?: (id: string) => void;
}) {
	const change = useEditOrganization(projectId);
	if (!module) return null;
	const existing = module === "new" ? undefined : module;
	return (
		<ModuleEditor
			module={existing}
			returnFocus={returnFocus}
			pending={change.isPending}
			error={change.error?.message}
			close={() => {
				change.reset();
				onClose();
			}}
			remove={existing && onRemove ? () => onRemove(existing) : undefined}
			save={(name, description) =>
				change.mutate(
					{ kind: "module", id: existing?.id, data: { name, description } },
					{
						onSuccess: (id) => {
							onSaved?.(id);
							onClose();
						},
					},
				)
			}
		/>
	);
}

/** Done of total: a 40px neutral bar and the numbers. */
export function ModuleProgress({ progress }: { progress: Progress }) {
	const { t } = useTranslation("tasks");
	const share = progress.total ? progress.done / progress.total : 0;
	return (
		<span
			className="flex shrink-0 items-center gap-2"
			role="img"
			aria-label={t("organization.progress", progress)}
		>
			<span
				aria-hidden
				// The track is a visible rule in both themes; narrow, the bar goes.
				className="bg-muted-foreground/30 h-1 w-10 overflow-hidden rounded-full max-[420px]:hidden @max-[340px]:hidden"
			>
				<span
					className="bg-heading block h-full rounded-full"
					style={{ width: `${Math.round(share * 100)}%` }}
				/>
			</span>
			<span aria-hidden className="text-muted-foreground min-w-9 text-right text-xs tabular-nums">
				{formatNumber(progress.done)} / {formatNumber(progress.total)}
			</span>
		</span>
	);
}

function ModuleEditor({
	module,
	returnFocus,
	close,
	save,
	remove,
	pending,
	error,
}: {
	module?: TaskModule;
	returnFocus?: ReturnFocus;
	close: () => void;
	remove?: () => void;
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
			<DialogContent size="sm" onCloseAutoFocus={returnTo(returnFocus)}>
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
						{module && remove ? (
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
