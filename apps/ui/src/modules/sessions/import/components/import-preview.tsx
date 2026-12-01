import { ArrowUpRight, Import, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AgentIcon, agentLabel } from "@/modules/machines";
import { StoredConversation } from "@/modules/sessions/chat";
import {
	useAgentSessionTurns,
	useImportJob,
	useImportSessions,
	useInvalidateImportable,
} from "@/modules/sessions/import/api";
import type { ImportJob } from "@/shared/api/generated/ahab.schemas";
import { formatDate, useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";

/** What the list knows of the session being looked at. */
export interface PreviewedSession {
	agent: string;
	/** The agent's own ID for it. */
	id: string;
	name: string;
	model?: string | null;
	createdAt: string;
	updatedAt: string;
	active?: boolean;
	/** The Ahab session that has it already. */
	sessionId?: string | null;
}

/**
 * One of an agent's stored sessions, read-only, as it would look once
 * imported: what it is, its conversation from the start (more as you
 * scroll), and importing it, or opening it when it is in Ahab.
 */
export function ImportPreview({
	project,
	session,
	onOpenFile,
	onOpenSession,
}: {
	project: string;
	session: PreviewedSession;
	onOpenFile?: (path: string, line?: number) => void;
	/** Shows the Ahab session that holds it, in this window's place. */
	onOpenSession: (shown: { id: string; title: string }) => void;
}) {
	const { t } = useTranslation("sessions");
	const turns = useAgentSessionTurns(project, session.agent, session.id);
	const start = useImportSessions();
	const invalidate = useInvalidateImportable(project);
	const [job, setJob] = useState<ImportJob>();
	const progress = useImportJob(project, job);
	const made = progress.data?.sessions?.find(
		(item) => item.agent === session.agent && item.id === session.id,
	);
	const failed = progress.data?.failed.find(
		(item) => item.agent === session.agent && item.id === session.id,
	);
	const inAhab = session.sessionId ?? made?.sessionId;
	const importing = Boolean(start.isPending || (progress.data && !progress.data.finished));

	// Once imported, the list shows it in Ahab.
	const finished = progress.data?.finished;
	useEffect(() => {
		if (finished) invalidate();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- once per finished import
	}, [finished]);

	// More of it as its end comes into sight.
	const end = useRef<HTMLDivElement>(null);
	const { hasNextPage, isFetchingNextPage, fetchNextPage } = turns;
	useEffect(() => {
		const target = end.current;
		if (!target || !hasNextPage || typeof IntersectionObserver === "undefined") return;
		const watcher = new IntersectionObserver(
			(seen) => {
				if (seen.some((entry) => entry.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
			},
			{ rootMargin: "600px 0px" },
		);
		watcher.observe(target);
		return () => watcher.disconnect();
	}, [hasNextPage, isFetchingNextPage, fetchNextPage]);

	const events = turns.data?.pages.flatMap((page) => page.events) ?? [];
	const long = { dateStyle: "medium", timeStyle: "short" } as const;

	return (
		<div className="flex h-full flex-col overflow-hidden">
			<header className="border-border flex flex-wrap items-start gap-3 border-b px-4 py-3">
				<div className="min-w-0 flex-1">
					<h2 className="text-heading truncate text-base font-semibold" title={session.name}>
						{session.name}
					</h2>
					<p className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs">
						<AgentIcon agent={session.agent} className="size-3.5" />
						<span>{agentLabel(session.agent)}</span>
						{session.model ? <span>· {session.model}</span> : null}
					</p>
					<p className="text-muted-foreground mt-0.5 text-xs">
						{t("import.preview.dates", {
							created: formatDate(session.createdAt, long),
							updated: formatDate(session.updatedAt, long),
						})}
					</p>
					{session.active && !inAhab ? (
						<p className="text-warning mt-1 flex items-center gap-1 text-xs">
							<TriangleAlert className="size-3.5" />
							{t("import.preview.active")}
						</p>
					) : null}
				</div>
				{inAhab ? (
					<Button
						size="sm"
						variant="outline"
						onClick={() => onOpenSession({ id: inAhab, title: session.name })}
					>
						<ArrowUpRight />
						{t("import.preview.open")}
					</Button>
				) : (
					<Button
						size="sm"
						disabled={importing}
						onClick={() =>
							start.mutate(
								{
									project,
									data: { agents: [{ agent: session.agent, ids: [session.id] }] },
								},
								{ onSuccess: setJob },
							)
						}
					>
						<Import />
						{importing ? t("import.preview.importing") : t("import.preview.import")}
					</Button>
				)}
			</header>
			{start.error || failed ? (
				<p className="text-destructive border-border border-b px-4 py-2 text-sm">
					{failed?.message ?? start.error?.message}
				</p>
			) : null}
			<div data-chat-scroll tabIndex={0} className="min-h-0 flex-1 overflow-auto outline-none">
				<div className="mx-auto max-w-3xl px-4 py-4">
					<p className="text-muted-foreground mb-4 rounded-md border border-dashed px-3 py-2 text-xs">
						{t("import.preview.readOnly")}
					</p>
					{turns.isPending ? (
						<p className="text-muted-foreground text-sm">{t("import.preview.loading")}</p>
					) : turns.isError ? (
						<p className="text-destructive text-sm">
							{t("import.preview.failed", { message: turns.error.message })}
						</p>
					) : events.length === 0 ? (
						<p className="text-muted-foreground text-sm">{t("import.preview.empty")}</p>
					) : (
						<StoredConversation events={events} projectId={project} onOpenFile={onOpenFile} />
					)}
					<div ref={end} />
					{isFetchingNextPage ? (
						<p className="text-muted-foreground py-3 text-center text-xs">
							{t("import.preview.loadingMore")}
						</p>
					) : null}
				</div>
			</div>
		</div>
	);
}
