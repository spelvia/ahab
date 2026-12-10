import { Check, Download } from "lucide-react";

import { useAgentSkills, useAhabSkill } from "@/modules/machines/agents/api";
import type { Machine } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { toast } from "@/shared/ui/toast";

/** The agents with personal skills folders Ahab knows. */
export const SKILLED_AGENTS = ["claude-code", "codex", "pi"];

/**
 * An agent's skills on a machine: Ahab's own skill (how the agent works
 * with Ahab through its CLI) with a button to install, update or remove
 * it, and every other skill in the agent's skills folders.
 */
export function AgentSkills({ machine, agent }: { machine: Machine; agent: string }) {
	const { t } = useTranslation("machines");
	const skills = useAgentSkills(machine.id, machine.online);
	const ahab = useAhabSkill(machine.id);
	const mine = skills.data?.items.find((item) => item.agent === agent);

	if (skills.isPending)
		return (
			<p className="text-muted-foreground">
				{machine.online ? t("skills.loading") : t("skills.offline")}
			</p>
		);
	if (skills.isError)
		return (
			<p className="text-muted-foreground">
				{t("skills.loadFailed", { message: skills.error.message })}
			</p>
		);
	if (!mine) return null;

	const run = (action: "install" | "remove") =>
		ahab[action](agent).then(
			() =>
				toast(
					t(action === "install" ? "skills.installed" : "skills.removed", { agent: mine.label }),
					{ tone: "success" },
				),
			(error: Error) => toast(t("skills.failed", { message: error.message }), { tone: "error" }),
		);
	const others = mine.skills.filter((skill) => skill.name !== "ahab");

	return (
		<div className="space-y-3">
			<div className="border-border flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
				<div className="min-w-0 flex-1">
					<p className="flex items-center gap-1.5 font-medium">
						{mine.ahab === "installed" && <Check className="text-success size-3.5" aria-hidden />}
						{t("skills.ahab")}
						<span className={mine.ahab === "outdated" ? "pill pill-warn" : "pill"}>
							{t(`skills.state.${mine.ahab}`)}
						</span>
					</p>
					<p className="text-muted-foreground text-xs">{t("skills.ahabWhat")}</p>
				</div>
				{mine.ahab !== "installed" && (
					<Button
						size="xs"
						variant="outline"
						disabled={!machine.online || ahab.isPending}
						onClick={() => void run("install")}
					>
						<Download aria-hidden />
						{mine.ahab === "outdated" ? t("skills.update") : t("skills.install")}
					</Button>
				)}
				{mine.ahab !== "missing" && (
					<Button
						size="xs"
						variant="ghost"
						disabled={!machine.online || ahab.isPending}
						onClick={() => void run("remove")}
					>
						{t("skills.remove")}
					</Button>
				)}
			</div>
			{others.length === 0 ? (
				<p className="text-muted-foreground text-xs">{t("skills.none", { folder: mine.folder })}</p>
			) : (
				<ul className="divide-border divide-y">
					{others.map((skill) => (
						<li key={skill.path} className="py-1.5">
							<p className="font-mono text-xs" title={skill.path}>
								{skill.name}
							</p>
							{skill.description && (
								<p className="text-muted-foreground line-clamp-2 text-xs">{skill.description}</p>
							)}
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
