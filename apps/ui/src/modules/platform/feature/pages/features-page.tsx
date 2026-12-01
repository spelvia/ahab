import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";

import { useFeatures } from "@/modules/platform/feature/api";
import { FeatureIcon } from "@/modules/platform/feature/components/feature-icon";
import { FeatureSwitch, useFeatureOn } from "@/modules/platform/feature/components/feature-switch";
import type { CoreFeature } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";

/**
 * Settings → Features: Ahab's own parts, each switched on or off for
 * everyone; each opens its page, with the settings that belong to it.
 */
export function FeaturesPage() {
	const { t } = useTranslation("platform");
	const features = useFeatures();

	return (
		<section className="space-y-8">
			<header className="space-y-1">
				<h1 className="text-2xl font-semibold">{t("features.title")}</h1>
				<p className="text-muted-foreground max-w-2xl text-sm text-pretty">{t("features.intro")}</p>
			</header>
			<ul className="border-border divide-border divide-y border-y">
				{(features.data?.items ?? []).map((feature) => (
					<FeatureRow key={feature.id} feature={feature} />
				))}
			</ul>
		</section>
	);
}

function FeatureRow({ feature }: { feature: CoreFeature }) {
	const { t } = useTranslation("platform");
	const state = useFeatureOn(feature);
	return (
		<li className="hover:bg-accent/40 flex items-center gap-4 px-3 py-4 transition-colors">
			<Link
				to="/settings/features/$id"
				params={{ id: feature.id }}
				aria-label={t("features.open", { feature: feature.name })}
				className="flex min-w-0 flex-1 items-center gap-4 outline-none"
			>
				<FeatureIcon id={feature.id} on={state.on} />
				<div className="min-w-0 flex-1">
					<p className={`font-semibold ${state.on ? "text-heading" : "text-muted-foreground"}`}>
						{feature.name}
					</p>
					<p className="text-muted-foreground text-sm text-pretty">{feature.description}</p>
				</div>
				<ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
			</Link>
			<FeatureSwitch feature={feature} state={state} />
		</li>
	);
}
