import { useProject } from "@/modules/projects";
import type { useReviewAgent } from "@/modules/reviews/review/hooks";
import { StartForm } from "@/modules/sessions";
import { useTranslation } from "@/shared/i18n";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/shared/ui/dialog";

/**
 * The agents that can write to a review (they run `ahab reviews`), as for
 * tasks: another one's replies and summary stay in its chat.
 */
const REVIEW_AGENTS = new Set(["claude-code", "codex"]);

/**
 * Starting the review's session, when something is sent to it before it
 * has one: a start form holding what was sent, as its first message.
 */
export function ReviewStart({
	projectId,
	reviewId,
	agent,
}: {
	projectId: string;
	reviewId: string | undefined;
	agent: ReturnType<typeof useReviewAgent>;
}) {
	const { t } = useTranslation("reviews");
	const project = useProject(projectId);
	return (
		<Dialog
			open={Boolean(agent.draft)}
			onOpenChange={(open) => {
				if (!open) agent.dismiss();
			}}
		>
			<DialogContent size="lg">
				<DialogHeader>
					<DialogTitle>{t("agent.startTitle")}</DialogTitle>
					<DialogDescription>{t("agent.startIntro")}</DialogDescription>
				</DialogHeader>
				<DialogBody>
					{project.data && reviewId && agent.draft ? (
						<StartForm
							key={agent.draft.at}
							autoFocus
							placeholder={t("agent.ask")}
							initialMessage={agent.draft.text}
							agentNote={(id) => (REVIEW_AGENTS.has(id) ? undefined : t("agent.noTools"))}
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
				</DialogBody>
			</DialogContent>
		</Dialog>
	);
}
