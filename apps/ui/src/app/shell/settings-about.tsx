import { Link } from "@tanstack/react-router";

import { ReleaseNotes, useServerVersion } from "@/modules/platform";
import { useDesktopApp } from "@/shared/desktop/hooks";
import { useTranslation } from "@/shared/i18n";

/**
 * Settings → About: the Ahab the server and this app run, and what changed
 * in each version. Ahab is updated on each machine's page (Machines).
 */
export function SettingsAbout() {
	const { t } = useTranslation("shell");
	const server = useServerVersion();
	const app = useDesktopApp();
	return (
		<section className="space-y-8">
			<header className="space-y-1">
				<h1 className="text-2xl font-semibold">{t("settings.about.title")}</h1>
				<p className="text-muted-foreground max-w-2xl text-sm text-pretty">
					{t("settings.about.intro")}
				</p>
			</header>
			<dl className="border-border divide-border divide-y border-y text-sm">
				<Row label={t("settings.about.server")} value={server} />
				{app ? (
					<Row
						label={
							app.platform === "android"
								? t("settings.about.phoneApp")
								: t("settings.about.desktopApp")
						}
						value={app.version}
					/>
				) : null}
			</dl>
			<p className="text-muted-foreground text-sm">
				{t("settings.about.updatesAt")}{" "}
				<Link to="/settings/machines" className="text-primary underline-offset-4 hover:underline">
					{t("settings.about.updatesLink")}
				</Link>
			</p>
			<ReleaseNotes />
		</section>
	);
}

function Row({ label, value, note }: { label: React.ReactNode; value?: string; note?: string }) {
	const { t } = useTranslation("shell");
	return (
		<div className="flex items-baseline gap-4 py-2.5">
			<dt className="w-40 shrink-0 font-medium">{label}</dt>
			<dd className="flex min-w-0 items-baseline gap-2">
				<span className="font-mono">{value ?? t("settings.about.unknown")}</span>
				{note ? <span className="text-warning text-xs font-medium">{note}</span> : null}
			</dd>
		</div>
	);
}
