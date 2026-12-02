import {
	BookOpen,
	Bug,
	Flag,
	FlaskConical,
	Sparkles,
	SquareCheck,
	Tag,
	Wrench,
} from "lucide-react";

import {
	useCatalog,
	useEditOrganization,
	useTaskOrganization,
} from "@/modules/tasks/organization/api";
import { useTaskMarkers } from "@/modules/tasks/organization/components/organization-provider";
import { useTranslation } from "@/shared/i18n";
import { toastError } from "@/shared/ui/toast";

export const icons = {
	tag: Tag,
	bug: Bug,
	sparkles: Sparkles,
	"square-check": SquareCheck,
	"flask-conical": FlaskConical,
	wrench: Wrench,
	flag: Flag,
	"book-open": BookOpen,
};
export const fieldClass =
	"bg-background border-input text-foreground focus-visible:ring-ring h-8 max-w-full rounded-md border px-2 text-sm outline-none focus-visible:ring-2";

export function LabelIcon({ icon, name }: { icon: string; name: string }) {
	const Icon = Object.hasOwn(icons, icon) ? icons[icon as keyof typeof icons] : Tag;
	return (
		<span title={name} className="text-muted-foreground inline-flex shrink-0">
			<Icon className="size-3.5" aria-label={name} />
		</span>
	);
}

export function TaskTypePicker({
	value,
	onChange,
}: {
	value?: string | null;
	onChange: (value: string) => void;
}) {
	const { t } = useTranslation("tasks");
	const catalog = useCatalog().data;
	const choices = catalog?.labels.filter((label) => label.groupId === catalog.typeGroupId);
	if (!choices?.length) return null;
	return (
		<select
			className={fieldClass}
			aria-label={t("organization.type")}
			value={value ?? ""}
			onChange={(e) => onChange(e.target.value)}
		>
			<option value="">{t("organization.noType")}</option>
			{choices.map((label) => (
				<option key={label.id} value={label.id}>
					{label.name}
				</option>
			))}
		</select>
	);
}

export function TaskTypeIcon({ taskId }: { projectId?: string; taskId: string }) {
	const { t } = useTranslation("tasks");
	const type = useTaskMarkers(taskId)?.type;
	return <LabelIcon icon={type?.icon ?? "square-check"} name={type?.name ?? t("card.type")} />;
}
export function TaskModuleTag({ taskId }: { projectId?: string; taskId: string }) {
	const module = useTaskMarkers(taskId)?.module;
	return module ? (
		<span
			className="text-muted-foreground hidden max-w-36 truncate rounded border px-1.5 text-xs sm:inline"
			title={module.name}
		>
			{module.name}
		</span>
	) : null;
}
export function TaskLabelFilter({
	value,
	onChange,
}: {
	projectId?: string;
	value?: string | null;
	onChange: (id: string) => void;
}) {
	const catalog = useCatalog().data;
	const { t } = useTranslation("tasks");
	if (!catalog?.labels.length) return null;
	return (
		<select
			aria-label={t("organization.filter")}
			className={fieldClass}
			value={value ?? ""}
			onChange={(e) => onChange(e.target.value)}
		>
			<option value="">{t("organization.allLabels")}</option>
			{catalog.labels.map((label) => (
				<option value={label.id} key={label.id}>
					{label.name}
				</option>
			))}
		</select>
	);
}

export function TaskOrganizationFields({
	projectId,
	taskId,
	revision,
}: {
	projectId: string;
	taskId: string;
	revision: number;
}) {
	const { t } = useTranslation("tasks");
	const catalog = useCatalog();
	const organization = useTaskOrganization(projectId);
	const change = useEditOrganization(projectId);
	const assignment = organization.data?.assignments.find((row) => row.taskId === taskId);
	const ids = assignment?.labelIds ?? [];
	const toggle = (labelId: string, selected: boolean) =>
		change.mutate(
			{ kind: "assignLabel", taskId, revision, labelId, selected },
			{ onError: toastError },
		);
	if (catalog.isError || organization.isError)
		return <p role="alert">{catalog.error?.message ?? organization.error?.message}</p>;
	if (!organization.data || !catalog.data) return null;
	return (
		<fieldset disabled={change.isPending} className="space-y-3">
			<label className="grid gap-1 text-xs">
				{t("organization.module")}
				<select
					className={fieldClass}
					value={assignment?.moduleId ?? ""}
					onChange={(e) =>
						change.mutate(
							{ kind: "assignModule", taskId, revision, moduleId: e.target.value || null },
							{ onError: toastError },
						)
					}
				>
					<option value="">{t("organization.noModule")}</option>
					{organization.data.modules.map((module) => (
						<option key={module.id} value={module.id}>
							{module.name}
						</option>
					))}
				</select>
			</label>
			{catalog.data.groups.map((group) => {
				const choices = catalog.data.labels.filter((label) => label.groupId === group.id);
				if (!choices.length) return null;
				const selected = choices.find((label) => ids.includes(label.id))?.id ?? "";
				return (
					<label className="grid gap-1 text-xs" key={group.id}>
						{group.name}
						<select
							className={fieldClass}
							value={selected}
							onChange={(e) => toggle(e.target.value || selected, Boolean(e.target.value))}
						>
							<option value="">{t("organization.none")}</option>
							{choices.map((label) => (
								<option key={label.id} value={label.id}>
									{label.name}
								</option>
							))}
						</select>
					</label>
				);
			})}
			{catalog.data.labels.some((label) => !label.groupId) ? (
				<fieldset className="flex flex-wrap gap-3">
					<legend className="mb-1 text-xs">{t("organization.labels")}</legend>
					{catalog.data.labels
						.filter((label) => !label.groupId)
						.map((label) => (
							<label key={label.id} className="flex items-center gap-1.5 text-sm">
								<input
									type="checkbox"
									checked={ids.includes(label.id)}
									onChange={(e) => toggle(label.id, e.target.checked)}
								/>
								{label.name}
							</label>
						))}
				</fieldset>
			) : null}
		</fieldset>
	);
}
