import { ArrowLeft, Bot } from "lucide-react";

import { useProject } from "@/modules/projects";
import type { useReviewAgent } from "@/modules/reviews/review/hooks";
import { ChatView, StartForm } from "@/modules/sessions";
import { useTranslation } from "@/shared/i18n";

/**
 * The agents that can write to a review (they run `ahab reviews`), as for
 * tasks: another one's summary and answers stay in its chat.
 */
const REVIEW_AGENTS = new Set(["claude-code", "codex"]);

/**
 * The chat about a review, beside its Overview: a start form until it has
 * one (holding what was asked meanwhile), then the chat itself.
 */
export function ReviewAgent({
	projectId,
	reviewId,
	agent,
	onBack,
}: {
	projectId: string;
	reviewId: string | undefined;
	agent: ReturnType<typeof useReviewAgent>;
	/** On a narrow screen, where it takes the Overview's place: back to it. */
	onBack?: () => void;
}) {
	const { t } = useTranslation("reviews");
	const project = useProject(projectId);
	return (
		<section aria-label={t("agent.title")} className="flex h-full min-h-0 flex-col">
			<header className="border-border flex h-10 shrink-0 items-center gap-2 border-b px-3">
				{onBack ? (
					<button
						type="button"
						onClick={onBack}
						aria-label={t("agent.back")}
						title={t("agent.back")}
						className="text-muted-foreground hover:text-foreground hover:bg-accent -ml-1 grid size-7 place-items-center rounded-md"
					>
						<ArrowLeft className="size-4" />
					</button>
				) : null}
				<Bot aria-hidden className="text-primary size-4 shrink-0" />
				<h3 className="text-heading text-sm font-semibold">{t("agent.title")}</h3>
			</header>
			{agent.chat ? (
				<div className="min-h-0 flex-1">
					<ChatView
						compact
						chatId={agent.chat.chatId}
						sessionId={agent.chat.sessionId}
						root={project.data?.path}
					/>
				</div>
			) : (
				<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3">
					<p className="text-muted-foreground text-sm text-pretty">{t("agent.intro")}</p>
					{project.data && reviewId ? (
						<StartForm
							// What was asked before the chat exists starts it.
							key={agent.draft?.at ?? 0}
							autoFocus={Boolean(agent.draft)}
							placeholder={t("agent.ask")}
							initialMessage={agent.draft?.text}
							agentNote={(id) => (REVIEW_AGENTS.has(id) ? undefined : t("agent.noTools"))}
							draftKey={`reviews:${reviewId}:agent`}
							clearReferencesOnStart
							projectId={projectId}
							machineId={project.data.machineId}
							machineName={project.data.machineName}
							offline={project.data.availability !== "available"}
							pending={agent.pending}
							error={agent.error}
							onStart={agent.start}
						/>
					) : null}
				</div>
			)}
		</section>
	);
}
