import { ChevronRight, Ellipsis, Layers, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useTaskOrganization, useEditOrganization } from "@/modules/tasks/organization/api";
import { fieldClass } from "@/modules/tasks/organization/components/task-fields";
import type { Task, TaskModule } from "@/shared/api/generated/ahab.schemas";
import { formatNumber, useTranslation } from "@/shared/i18n";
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
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";

type Progress = { total: number; done: number };

/**
 * The project's Modules, each with its progress; a Module opens its page:
 * its description and progress, then its tasks (`renderModule`).
 */
export function ModulesView({
	projectId,
	tasks,
	renderModule,
}: {
	projectId: string;
	tasks: Task[];
	/** A Module's tasks, as the Tasks list shows them. */
	renderModule: (module: TaskModule) => ReactNode;
}) {
	const { t } = useTranslation("tasks");
	const org = useTaskOrganization(projectId);
	const [selected, select] = useState<string>();
	const [edit, setEdit] = useState<TaskModule | "new">();
	const [removing, setRemoving] = useState<TaskModule>();
	const change = useEditOrganization(projectId);
	if (org.isError)
		return (
			<p role="alert" className="p-4">
				{org.error.message}
			</p>
		);
	if (!org.data) return <p className="p-4 text-sm">{t("organization.loading")}</p>;
	const members = new Map(org.data.assignments.map((row) => [row.taskId, row.moduleId]));
	const counts = new Map<string, Progress>();
	for (const task of tasks) {
		const module = members.get(task.id);
		if (!module || task.deletedAt) continue;
		const count = counts.get(module) ?? { total: 0, done: 0 };
		count.total++;
		if (task.status === "done") count.done++;
		counts.set(module, count);
	}
	const progress = (id: string) => counts.get(id) ?? { total: 0, done: 0 };
	const current = org.data.modules.find((item) => item.id === selected);
	return (
		<section className="flex min-h-full flex-col">
			{current ? (
				<>
					<div className="grid gap-2 border-b px-4 py-3">
						<nav
							aria-label={t("organization.breadcrumb")}
							className="text-muted-foreground flex min-w-0 items-center gap-1 text-sm"
						>
							<button
								type="button"
								onClick={() => select(undefined)}
								className="hover:text-foreground focus-visible:ring-ring shrink-0 rounded outline-none hover:underline focus-visible:ring-2"
							>
								{t("organization.modules")}
							</button>
							<ChevronRight aria-hidden className="size-3.5 shrink-0" />
							<span aria-current="page" className="text-foreground truncate">
								{current.name}
							</span>
						</nav>
						<div className="flex min-w-0 items-center gap-3">
							<h3 className="text-heading min-w-0 flex-1 text-base font-semibold break-words">
								{current.name}
							</h3>
							<ProgressBar progress={progress(current.id)} />
							<ModuleMenu module={current} onEdit={setEdit} onRemove={setRemoving} />
						</div>
						{current.description ? (
							<p className="text-muted-foreground max-w-prose text-sm break-words whitespace-pre-wrap">
								{current.description}
							</p>
						) : null}
						<div className="flex">
							<span
								className="text-foreground inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-xs"
								title={t("organization.fixedFilter")}
							>
								<Layers aria-hidden className="text-muted-foreground size-3.5" />
								{t("organization.moduleFilter", { name: current.name })}
							</span>
						</div>
					</div>
					<div className="min-h-0 flex-1">{renderModule(current)}</div>
				</>
			) : (
				<>
					<header className="flex h-11 items-center gap-2 border-b px-4">
						<h3 className="text-heading flex-1 text-sm font-semibold">
							{t("organization.modules")}
						</h3>
						<Button size="sm" onClick={() => setEdit("new")}>
							<Plus />
							{t("organization.newModule")}
						</Button>
					</header>
					{!org.data.modules.length ? (
						<p className="text-muted-foreground p-4 text-sm">{t("organization.emptyModules")}</p>
					) : (
						<ul>
							{org.data.modules.map((module) => (
								<li
									key={module.id}
									className="group/module hover:bg-accent/40 focus-within:bg-accent/40 flex h-12 min-w-0 items-center gap-3 border-b px-4"
								>
									<Layers aria-hidden className="text-muted-foreground size-4 shrink-0" />
									<button
										type="button"
										onClick={() => select(module.id)}
										className="focus-visible:ring-ring flex min-w-0 flex-1 items-baseline gap-3 rounded text-left outline-none focus-visible:ring-2"
									>
										<span className="text-heading shrink-0 truncate text-sm font-semibold hover:underline">
											{module.name}
										</span>
										{module.description ? (
											<span className="text-muted-foreground min-w-0 truncate text-sm">
												{module.description}
											</span>
										) : null}
									</button>
									<ProgressBar progress={progress(module.id)} />
									<ModuleMenu module={module} onEdit={setEdit} onRemove={setRemoving} />
								</li>
							))}
						</ul>
					)}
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
						if (edit !== "new") setRemoving(edit);
						setEdit(undefined);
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
			<ConfirmDialog
				open={Boolean(removing)}
				onOpenChange={(open) => {
					if (!open) setRemoving(undefined);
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
						{
							onSuccess: () => {
								if (selected === removing.id) select(undefined);
								setRemoving(undefined);
							},
						},
					)
				}
			/>
		</section>
	);
}

/** Done of total: a 64px neutral bar and the numbers. */
function ProgressBar({ progress }: { progress: Progress }) {
	const { t } = useTranslation("tasks");
	const share = progress.total ? progress.done / progress.total : 0;
	return (
		<span
			className="flex shrink-0 items-center gap-2"
			role="img"
			aria-label={t("organization.progress", progress)}
		>
			<span aria-hidden className="bg-border h-1 w-16 overflow-hidden rounded-full">
				<span
					className="bg-heading block h-full rounded-full"
					style={{ width: `${Math.round(share * 100)}%` }}
				/>
			</span>
			<span aria-hidden className="text-muted-foreground w-12 text-right text-xs tabular-nums">
				{formatNumber(progress.done)} / {formatNumber(progress.total)}
			</span>
		</span>
	);
}

function ModuleMenu({
	module,
	onEdit,
	onRemove,
}: {
	module: TaskModule;
	onEdit: (module: TaskModule) => void;
	onRemove: (module: TaskModule) => void;
}) {
	const { t } = useTranslation("tasks");
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={t("organization.actions", { name: module.name })}
				className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent grid size-6 shrink-0 place-items-center rounded outline-none focus-visible:ring-2 pointer-coarse:size-8"
			>
				<Ellipsis className="size-4" />
			</DropdownMenuTrigger>
			<DropdownMenuContent>
				<DropdownMenuItem onSelect={() => onEdit(module)}>
					<Pencil />
					{t("organization.edit")}
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuItem variant="destructive" onSelect={() => onRemove(module)}>
					<Trash2 />
					{t("organization.remove")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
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
