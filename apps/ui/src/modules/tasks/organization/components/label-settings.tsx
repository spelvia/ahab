import { Pencil, Plus } from "lucide-react";
import { useState } from "react";

import {
	useCatalog,
	useOrganizationUpdates,
	useSaveDefinition,
} from "@/modules/tasks/organization/api";
import { fieldClass, icons, LabelIcon } from "@/modules/tasks/organization/components/task-fields";
import type { TaskLabel, TaskLabelGroup } from "@/shared/api/generated/ahab.schemas";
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

type Target =
	| { kind: "group"; group?: TaskLabelGroup }
	| { kind: "label"; groupId?: string; label?: TaskLabel };
export function TaskLabelSettings() {
	const { t } = useTranslation("tasks");
	const catalog = useCatalog();
	const change = useSaveDefinition();
	const [target, setTarget] = useState<Target>();
	const [removing, setRemoving] = useState(false);
	useOrganizationUpdates();
	if (catalog.isError) return <p role="alert">{catalog.error.message}</p>;
	if (!catalog.data)
		return <p className="text-muted-foreground text-sm">{t("organization.loading")}</p>;
	const close = () => {
		setTarget(undefined);
		setRemoving(false);
		change.reset();
	};
	const groups = [...catalog.data.groups, undefined];
	const data = catalog.data;
	return (
		<section className="max-w-3xl space-y-3">
			<header className="flex items-center justify-between gap-2">
				<h2 className="text-heading font-semibold">{t("organization.labels")}</h2>
				<Button size="sm" variant="outline" onClick={() => setTarget({ kind: "group" })}>
					<Plus />
					{t("organization.newGroup")}
				</Button>
			</header>
			{groups.map((group) => {
				const labels = data.labels.filter((item) => (item.groupId ?? undefined) === group?.id);
				return (
					<section key={group?.id ?? "ungrouped"} className="border-t py-2">
						<header className="flex flex-wrap items-center gap-1">
							<h3 className="text-heading text-sm font-medium">
								{group?.name ?? t("organization.ungrouped")}
							</h3>
							{group && group.id !== data.typeGroupId ? (
								<Button
									variant="ghost"
									size="icon-xs"
									className="pointer-coarse:size-8"
									aria-label={t("organization.editNamed", { name: group.name })}
									onClick={() => setTarget({ kind: "group", group })}
								>
									<Pencil />
								</Button>
							) : null}
							<Button
								className="ml-auto pointer-coarse:h-8"
								size="xs"
								variant="ghost"
								onClick={() => setTarget({ kind: "label", groupId: group?.id })}
							>
								<Plus />
								{t("organization.newLabel")}
							</Button>
						</header>
						{group?.id === data.typeGroupId ? (
							<p className="text-muted-foreground my-1 text-xs">{t("organization.typeHint")}</p>
						) : null}
						{labels.map((label) => (
							<button
								type="button"
								className="hover:bg-accent/50 flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-sm"
								key={label.id}
								onClick={() => setTarget({ kind: "label", groupId: group?.id, label })}
							>
								<LabelIcon icon={label.icon} name={label.name} />
								<span className="min-w-0 flex-1 truncate text-left">{label.name}</span>
								<Pencil aria-hidden className="text-muted-foreground size-3.5" />
							</button>
						))}
					</section>
				);
			})}
			{target && !removing ? (
				<DefinitionEditor
					target={target}
					pending={change.isPending}
					error={change.error?.message}
					close={close}
					remove={() => setRemoving(true)}
					save={(name, icon) => {
						const changes =
							target.kind === "group"
								? { kind: "group" as const, id: target.group?.id, name }
								: {
										kind: "label" as const,
										id: target.label?.id,
										data: { name, icon, groupId: target.groupId },
									};
						change.mutate(changes, { onSuccess: close });
					}}
				/>
			) : null}
			{target && removing ? (
				<ConfirmDialog
					open
					onOpenChange={(open) => {
						if (!open) setRemoving(false);
					}}
					title={t(
						target.kind === "label" ? "organization.deleteLabel" : "organization.deleteGroup",
					)}
					description={t(
						target.kind === "label"
							? "organization.deleteLabelDescription"
							: "organization.deleteGroupDescription",
					)}
					action={t("organization.remove")}
					destructive
					pending={change.isPending}
					error={change.error?.message}
					onConfirm={() => {
						const id = target.kind === "group" ? target.group?.id : target.label?.id;
						if (id)
							change.mutate(
								{ kind: target.kind === "group" ? "removeGroup" : "removeLabel", id },
								{ onSuccess: close },
							);
					}}
				/>
			) : null}
		</section>
	);
}

function DefinitionEditor({
	target,
	save,
	remove,
	close,
	pending,
	error,
}: {
	target: Target;
	save: (name: string, icon: string) => void;
	remove: () => void;
	close: () => void;
	pending: boolean;
	error?: string;
}) {
	const { t } = useTranslation("tasks");
	const item = target.kind === "group" ? target.group : target.label;
	const [name, setName] = useState(item?.name ?? "");
	const [icon, setIcon] = useState(target.kind === "label" ? (target.label?.icon ?? "tag") : "tag");
	const title =
		target.kind === "group"
			? item
				? "organization.editGroup"
				: "organization.newGroup"
			: item
				? "organization.editLabel"
				: "organization.newLabel";
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<DialogContent size="sm">
				<DialogHeader>
					<DialogTitle>{t(title)}</DialogTitle>
				</DialogHeader>
				<form
					onSubmit={(e) => {
						e.preventDefault();
						if (name.trim()) save(name.trim(), icon);
					}}
				>
					<DialogBody>
						<label className="grid gap-1 text-xs">
							{t("organization.name")}
							<input
								autoFocus
								className={fieldClass}
								maxLength={100}
								value={name}
								onChange={(e) => setName(e.target.value)}
							/>
						</label>
						{target.kind === "label" ? (
							<fieldset>
								<legend className="mb-1 text-xs">{t("organization.icon")}</legend>
								<div className="flex flex-wrap gap-1">
									{Object.entries(icons).map(([id, Icon]) => (
										<label
											key={id}
											title={t(`organization.icons.${id as keyof typeof icons}`)}
											className="relative"
										>
											<input
												type="radio"
												name="label-icon"
												value={id}
												checked={id === icon}
												onChange={() => setIcon(id)}
												aria-label={t(`organization.icons.${id as keyof typeof icons}`)}
												className="peer sr-only"
											/>
											<span className="border-input peer-checked:bg-accent peer-checked:text-primary peer-checked:border-primary peer-focus-visible:ring-ring flex size-8 cursor-pointer items-center justify-center rounded-md border peer-focus-visible:ring-2">
												<Icon aria-hidden className="size-4" />
											</span>
										</label>
									))}
								</div>
							</fieldset>
						) : null}
						{error ? (
							<p role="alert" className="text-destructive text-sm">
								{error}
							</p>
						) : null}
					</DialogBody>
					<DialogFooter>
						{item ? (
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
