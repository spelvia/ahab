import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import { useFeatures } from "@/modules/platform/feature/api";
import { FeatureIcon } from "@/modules/platform/feature/components/feature-icon";
import { FeatureSwitch, useFeatureOn } from "@/modules/platform/feature/components/feature-switch";
import { AgentEditorSettings, EditorSettings, SettingsFields } from "@/modules/platform/setting";
import type { CoreFeature } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";

/** The settings that belong to each feature. */
const SETTINGS: Record<string, () => ReactNode> = {
	sessions: () => <AgentEditorSettings />,
	files: () => <EditorSettings />,
	git: () => <SettingsFields section="git" except={REVIEW_GIT_FIELDS} />,
	reviews: () => <ReviewSettings />,
};

/** Git's settings that are about reviewing its changes: shown with Reviews'. */
const REVIEW_GIT_FIELDS = ["largeDiffLines"];

/**
 * Settings → Features → a feature: whether it is on, and the settings that
 * belong to it (Sessions: the agent editor; Files: the file editor; Git:
 * worktrees; Reviews: folding large diffs, and when reviews are archived).
 */
export function FeaturePage({ id, children }: { id: string; children?: ReactNode }) {
	const { t } = useTranslation("platform");
	const features = useFeatures();
	const feature = features.data?.items.find((item) => item.id === id);
	return (
		<section className="space-y-8">
			<nav className="text-muted-foreground flex items-center gap-1 text-sm">
				<Link to="/settings/features" className="hover:text-foreground">
					{t("features.detail.back")}
				</Link>
				<ChevronRight className="size-3.5" aria-hidden />
				<span className="text-foreground">{feature?.name ?? id}</span>
			</nav>
			{feature ? (
				<Detail feature={feature}>{children}</Detail>
			) : features.isPending ? null : (
				<p className="text-muted-foreground text-sm">{t("features.detail.notFound")}</p>
			)}
		</section>
	);
}

/** Reviews' settings: how their diffs show (kept with Git's), then when they are archived. */
function ReviewSettings() {
	return (
		<>
			<SettingsFields section="git" only={REVIEW_GIT_FIELDS} />
			<SettingsFields section="reviews" />
		</>
	);
}

function Detail({ feature, children }: { feature: CoreFeature; children?: ReactNode }) {
	const { t } = useTranslation("platform");
	const state = useFeatureOn(feature);
	const settings = SETTINGS[feature.id];
	return (
		<>
			<header className="flex items-center gap-4">
				<FeatureIcon id={feature.id} on={state.on} large />
				<div className="min-w-0 flex-1 space-y-0.5">
					<h1 className="text-2xl font-semibold">{feature.name}</h1>
					<p className="text-muted-foreground max-w-2xl text-sm text-pretty">
						{feature.description}
					</p>
				</div>
				<FeatureSwitch feature={feature} state={state} />
			</header>
			{!state.on && (settings || children) ? (
				<p className="text-muted-foreground text-sm">{t("features.detail.off")}</p>
			) : null}
			{children ? (
				state.on ? (
					children
				) : null
			) : settings ? (
				settings()
			) : (
				<p className="text-muted-foreground text-sm">{t("features.detail.noSettings")}</p>
			)}
		</>
	);
}
