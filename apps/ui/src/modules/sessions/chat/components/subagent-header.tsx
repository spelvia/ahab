import { ArrowLeft, Bot, ChevronLeft, ChevronRight } from "lucide-react";
import { type Ref } from "react";

import { Status } from "@/modules/sessions/chat/components/activity-bar";
import { agentName, type ObservedAgent } from "@/modules/sessions/chat/model";
import { formatNumber, useTranslation } from "@/shared/i18n";
import { mac } from "@/shared/platform";
import { Button } from "@/shared/ui/button";

/**
 * Over a subagent's conversation: which subagent it is (its name, what it
 * was asked, how it stands), the way back to the chat (and to the subagent
 * that started it, when nested), and its siblings either side.
 */
export function SubagentHeader({
	agent,
	parent,
	nested,
	siblings,
	headingRef,
	onBack,
	onMain,
	onSibling,
}: {
	/** The subagent shown; undefined once it is no longer observed. */
	agent: ObservedAgent | undefined;
	/** The subagent that started it, when nested. */
	parent: ObservedAgent | undefined;
	/** Shown from inside another subagent. */
	nested: boolean;
	/** It and the other subagents its parent started, in order. */
	siblings: readonly ObservedAgent[];
	headingRef?: Ref<HTMLHeadingElement>;
	onBack: () => void;
	onMain: () => void;
	onSibling: (agent: ObservedAgent) => void;
}) {
	const { t } = useTranslation("sessions");
	const name = agent ? agentName(agent) : t("activity.subagent");
	const parentName = parent ? agentName(parent) : t("activity.subagent");
	const index = agent ? siblings.findIndex((item) => item.id === agent.id) : -1;
	const previous = index > 0 ? siblings[index - 1] : undefined;
	const next = index >= 0 ? siblings[index + 1] : undefined;
	return (
		<section
			aria-label={t("subagent.header", { name })}
			data-subagent-header
			className="border-primary/40 bg-primary/5 shrink-0 border-b px-3 py-2"
		>
			<div className="flex min-w-0 items-center gap-1.5">
				<Button
					size="sm"
					onClick={onMain}
					title={t("subagent.backHint", { key: mac ? "⌥←" : "Alt+←" })}
					aria-keyshortcuts={nested ? undefined : "Escape Alt+ArrowLeft"}
				>
					<ArrowLeft aria-hidden />
					{t("subagent.backToChat")}
				</Button>
				{nested ? (
					<Button
						size="sm"
						variant="ghost"
						onClick={onBack}
						title={t("subagent.backHint", { key: mac ? "⌥←" : "Alt+←" })}
						aria-keyshortcuts="Escape Alt+ArrowLeft"
						className="min-w-0"
					>
						<span className="truncate">{t("subagent.back", { name: parentName })}</span>
					</Button>
				) : null}
				{siblings.length > 1 && index >= 0 ? (
					<div className="ml-auto flex shrink-0 items-center gap-0.5">
						<Button
							size="icon-sm"
							variant="ghost"
							disabled={!previous}
							aria-label={
								previous
									? t("subagent.previous", { name: agentName(previous) })
									: t("subagent.noPrevious")
							}
							title={previous ? t("subagent.previous", { name: agentName(previous) }) : undefined}
							onClick={() => previous && onSibling(previous)}
						>
							<ChevronLeft aria-hidden />
						</Button>
						<span className="text-muted-foreground text-xs tabular-nums">
							{t("subagent.position", {
								index: formatNumber(index + 1),
								count: formatNumber(siblings.length),
							})}
						</span>
						<Button
							size="icon-sm"
							variant="ghost"
							disabled={!next}
							aria-label={
								next ? t("subagent.next", { name: agentName(next) }) : t("subagent.noNext")
							}
							title={next ? t("subagent.next", { name: agentName(next) }) : undefined}
							onClick={() => next && onSibling(next)}
						>
							<ChevronRight aria-hidden />
						</Button>
					</div>
				) : null}
			</div>
			<div className="mt-1.5 flex min-w-0 items-center gap-2 text-sm">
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
