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

import { useCatalog } from "@/modules/tasks/organization/api";
import { useTaskMarkers } from "@/modules/tasks/organization/components/organization-provider";
import { useTranslation } from "@/shared/i18n";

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

/** A label's icon alone, for menus and chips that name the label beside it. */
export function LabelGlyph({ icon, className }: { icon: string; className?: string }) {
	const Icon = Object.hasOwn(icons, icon) ? icons[icon as keyof typeof icons] : Tag;
	return <Icon aria-hidden className={className} />;
}

export function LabelIcon({ icon, name }: { icon: string; name: string }) {
	const Icon = Object.hasOwn(icons, icon) ? icons[icon as keyof typeof icons] : Tag;
	return (
		<span title={name} className="text-muted-foreground inline-flex shrink-0">
			<Icon className="size-3.5" aria-label={name} />
		</span>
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
