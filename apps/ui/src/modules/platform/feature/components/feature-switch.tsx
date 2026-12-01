import { useSetFeatureEnabled } from "@/modules/platform/feature/api";
import type { CoreFeature } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Switch } from "@/shared/ui/switch";
import { toastError } from "@/shared/ui/toast";

/** Whether a feature is on, while a change to it is on its way. */
export function useFeatureOn(feature: CoreFeature) {
	const change = useSetFeatureEnabled();
	const pending = change.isPending ? change.variables?.data.enabled : undefined;
	return { on: pending ?? feature.enabled, change };
}

/** A feature's on/off switch for everyone, or that it is always on. */
export function FeatureSwitch({
	feature,
	state,
}: {
	feature: CoreFeature;
	state: ReturnType<typeof useFeatureOn>;
}) {
	const { t } = useTranslation("platform");
	const { on, change } = state;
	return feature.required ? (
		<span className="text-muted-foreground text-xs whitespace-nowrap">
			{t("features.alwaysOn")}
		</span>
	) : (
		<Switch
			checked={on}
			disabled={change.isPending}
			label={t(on ? "features.switchOn" : "features.switchOff", { feature: feature.name })}
			onCheckedChange={(enabled) =>
				change.mutate({ id: feature.id, data: { enabled } }, { onError: toastError })
			}
		/>
	);
}
