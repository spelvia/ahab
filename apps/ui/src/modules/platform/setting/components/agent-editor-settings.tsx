import type { ReactNode } from "react";

import { SettingsFields } from "@/modules/platform/setting/components/settings-fields";
import { CHAT_FIELDS } from "@/modules/platform/setting/model";
import { type Appearance, changeAppearance, useAppearance } from "@/shared/appearance";
import { useTranslation } from "@/shared/i18n";
import { Switch } from "@/shared/ui/switch";

type Toggle = keyof Pick<
	Appearance,
	| "expandThinking"
	| "expandCommands"
	| "expandCommandText"
	| "expandCommandOutput"
	| "expandFileChanges"
	| "expandMcp"
	| "expandSkills"
	| "expandOtherTools"
	| "showTokens"
	| "showCost"
>;

/**
 * The Sessions feature's settings: how chats with agents read and how you
 * write to them, and when sessions are archived by themselves. The transcript and what Session usage shows are this
 * device's (phones and desktops differ); the composer's fields are the
 * server's.
 */
export function AgentEditorSettings() {
	const { t } = useTranslation("platform");
	const shown = useAppearance();
	const row = (key: Toggle, label: string, description: string, inner = false) => (
		<li key={key} className={`flex items-center gap-4 py-3.5 pr-3 ${inner ? "pl-9" : "pl-3"}`}>
			<div className="min-w-0 flex-1">
				<p className="text-heading text-sm font-semibold">{label}</p>
				<p className="text-muted-foreground text-sm text-pretty">{description}</p>
			</div>
			<Switch
				label={label}
				checked={shown[key]}
				onCheckedChange={(checked) => changeAppearance({ [key]: checked })}
			/>
		</li>
	);
	return (
		<div className="max-w-3xl space-y-10">
			<Group
				title={t("agentEditor.transcript.title")}
				description={t("agentEditor.transcript.description")}
			>
				<ul className="border-border divide-border divide-y border-y">
					{row(
						"expandThinking",
						t("agentEditor.transcript.thinking"),
						t("agentEditor.transcript.thinkingDescription"),
					)}
					{row(
						"expandCommands",
						t("agentEditor.transcript.commands"),
						t("agentEditor.transcript.commandsDescription"),
					)}
					{row(
						"expandCommandText",
						t("agentEditor.transcript.commandText"),
						t("agentEditor.transcript.commandTextDescription"),
						true,
					)}
					{row(
						"expandCommandOutput",
						t("agentEditor.transcript.commandOutput"),
						t("agentEditor.transcript.commandOutputDescription"),
						true,
					)}
					{row(
						"expandFileChanges",
						t("agentEditor.transcript.fileChanges"),
						t("agentEditor.transcript.fileChangesDescription"),
					)}
					{row(
						"expandMcp",
						t("agentEditor.transcript.mcp"),
						t("agentEditor.transcript.mcpDescription"),
					)}
					{row(
						"expandSkills",
						t("agentEditor.transcript.skills"),
						t("agentEditor.transcript.skillsDescription"),
					)}
					{row(
						"expandOtherTools",
						t("agentEditor.transcript.otherTools"),
						t("agentEditor.transcript.otherToolsDescription"),
					)}
				</ul>
			</Group>
			<Group title={t("agentEditor.usage.title")} description={t("agentEditor.usage.description")}>
				<ul className="border-border divide-border divide-y border-y">
					{row(
						"showTokens",
						t("agentEditor.usage.tokens"),
						t("agentEditor.usage.tokensDescription"),
					)}
					{row("showCost", t("agentEditor.usage.cost"), t("agentEditor.usage.costDescription"))}
				</ul>
			</Group>
			<Group
				title={t("agentEditor.composer.title")}
				description={t("agentEditor.composer.description")}
			>
				<SettingsFields section="editor" only={CHAT_FIELDS} />
			</Group>
			<Group
				title={t("agentEditor.archiving.title")}
				description={t("agentEditor.archiving.description")}
			>
				<SettingsFields section="sessions" />
			</Group>
		</div>
	);
}

function Group({
	title,
	description,
	children,
}: {
	title: string;
	description: string;
	children: ReactNode;
}) {
	return (
		<section className="space-y-3">
			<div className="space-y-0.5">
				<h2 className="text-heading text-base font-bold">{title}</h2>
				<p className="text-muted-foreground text-sm">{description}</p>
			</div>
			{children}
		</section>
	);
}
