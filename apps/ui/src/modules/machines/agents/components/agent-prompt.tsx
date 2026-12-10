import { useState } from "react";

import { useAgentInstructions } from "@/modules/machines/agents/api";
import { promptSetting } from "@/modules/machines/agents/model";
import { useChangeSettings, useSettings } from "@/modules/platform";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { toast, toastError } from "@/shared/ui/toast";

/**
 * What an agent is told after its own system prompt in every session:
 * Ahab's instructions (in sessions that may use Ahab), then the user's own
 * text for this agent, saved on the server for every machine.
 */
export function AgentPrompt({ agent }: { agent: string }) {
	const { t } = useTranslation("machines");
	const field = promptSetting(agent);
	const instructions = useAgentInstructions();
	const settings = useSettings("agents");
	const change = useChangeSettings();
	const saved = field ? String(settings.data?.values[field] ?? "") : "";
	const [draft, setDraft] = useState<string | undefined>(undefined);
	const text = draft ?? saved;
	if (!field) return null;

	const save = () =>
		change.mutate(
			{ section: "agents", data: { [field]: text } },
			{
				onSuccess: () => {
					setDraft(undefined);
					toast(t("prompt.saved"), { tone: "success" });
				},
				onError: toastError,
			},
		);

	return (
		<div className="space-y-3">
			<div className="space-y-1">
				<p className="text-muted-foreground text-xs">{t("prompt.ahab")}</p>
				<p className="border-border bg-muted/40 rounded-md border px-3 py-2 text-xs whitespace-pre-wrap">
					{instructions.data?.ahab ?? "…"}
				</p>
			</div>
			<label className="block space-y-1">
				<span className="text-muted-foreground text-xs">{t("prompt.own")}</span>
				<textarea
					value={text}
					onChange={(event) => setDraft(event.target.value)}
					disabled={settings.isPending || change.isPending}
					rows={6}
					placeholder={t("prompt.placeholder")}
					className="border-input bg-background focus-visible:ring-ring block w-full rounded-md border px-3 py-2 font-mono text-xs outline-none focus-visible:ring-2"
				/>
			</label>
			<div className="flex items-center gap-2">
				<Button
					size="xs"
					disabled={draft === undefined || draft === saved || change.isPending}
					onClick={save}
				>
					{t("prompt.save")}
				</Button>
				{draft !== undefined && draft !== saved && (
					<Button size="xs" variant="ghost" onClick={() => setDraft(undefined)}>
						{t("prompt.discard")}
					</Button>
				)}
				<span className="text-muted-foreground ml-auto text-xs">{t("prompt.when")}</span>
			</div>
		</div>
	);
}
