import { Bot } from "lucide-react";
import { type Ref } from "react";

import { Status } from "@/modules/sessions/chat/components/activity-bar";
import { agentName, type ObservedAgent } from "@/modules/sessions/chat/model";
import { useTranslation } from "@/shared/i18n";

/**
 * Over a subagent's conversation: which subagent it is (its name, what it
 * was asked, how it stands). The way back is in the bar under it.
 */
export function SubagentHeader({
	agent,
	headingRef,
}: {
	/** The subagent shown; undefined once it is no longer observed. */
	agent: ObservedAgent | undefined;
	headingRef?: Ref<HTMLHeadingElement>;
}) {
	const { t } = useTranslation("sessions");
	const name = agent ? agentName(agent) : t("activity.subagent");
	return (
		<section
			aria-label={t("subagent.header", { name })}
			data-subagent-header
			className="border-primary/40 bg-primary/5 shrink-0 border-b px-3 py-2"
		>
			<div className="flex min-w-0 items-center gap-2 text-sm">
				<Bot className="text-primary size-4 shrink-0" aria-hidden />
				<h2
					ref={headingRef}
					tabIndex={-1}
					className="text-heading truncate font-medium outline-none"
				>
					{name}
				</h2>
				{agent ? (
					<span className="border-border bg-background shrink-0 rounded-full border px-2 text-xs">
						<Status status={agent.status} />
					</span>
				) : null}
				{agent?.model ? (
					<span className="text-muted-foreground hidden shrink-0 text-xs sm:inline">
						{agent.model}
					</span>
				) : null}
			</div>
			{agent?.description ? (
				<p className="text-muted-foreground mt-0.5 truncate pl-6 text-xs" title={agent.description}>
					{agent.description}
				</p>
			) : null}
		</section>
	);
}
