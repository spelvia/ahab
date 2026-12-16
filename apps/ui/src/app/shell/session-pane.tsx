import { cn } from "cn";
import { MessageSquarePlus, MoreHorizontal } from "lucide-react";
import { useContext, useEffect, useState } from "react";

import { Workbench } from "@/app/shell/workbench-tiles";
import { useFeatureFlags } from "@/modules/platform";
import {
	SessionMenu,
	SessionPartPicker,
	SessionView,
	TitleField,
	touchChatTarget,
	useDraft,
	useSession,
} from "@/modules/sessions";
import { SessionTaskChips } from "@/modules/tasks";
import type { Session } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";

/**
 * A session's linked tasks (while Tasks is on): its primary task's chip
 * and the Tasks button. Beside a session window's tab, in a phone's
 * session header and in a task's agent tab, where `currentTask` (that
 * task) leaves the button alone, counting the others.
 */
export function FrontSessionTasks({
	sessionId,
	chips = true,
	currentTask,
	triggerClassName,
}: {
	sessionId: string;
	chips?: boolean;
	currentTask?: string;
	triggerClassName?: string;
}) {
	const session = useSession(sessionId);
	const tasksOn = useFeatureFlags()("tasks", false);
	const { onShowTask } = useContext(Workbench);
	if (!session.data || !tasksOn) return null;
	return (
		<SessionTaskChips
			projectId={session.data.projectId}
			sessionId={sessionId}
			chips={chips}
			current={currentTask}
			triggerClassName={triggerClassName}
			onOpen={onShowTask ? (task) => onShowTask(task.number, true) : undefined}
		/>
	);
}

/**
 * A session as it shows wherever it shows: its window, or a task's agent
 * tab. Its chats and terminals with the workbench's file opening, terminals
 * and phone layout; while `active`, where context goes (the context
 * target). `controls`: what a window has in its tab and the tab bar's end
 * (which of its chats and terminals shows, the context waiting in its
 * composer, its linked tasks and its actions), floating at the top right of
 * its chat rather than in a row of their own above it.
 */
export function SessionPane({
	sessionId,
	active = true,
	controls = false,
	currentTask,
	compact,
	onGone,
	onActivity,
}: {
	sessionId: string;
	active?: boolean;
	controls?: boolean;
	/** The task it shows in: no chip beside its Tasks button. */
	currentTask?: string;
	compact?: boolean;
	onGone?: () => void;
	onActivity?: () => void;
}) {
	const session = useSession(sessionId);
	const { project, phone, terminals, onOpenFile, onOpenFileDiff } = useContext(Workbench);
	const chatIn =
		session.data && session.data.chats.length > 0 && !session.data.archivedAt
			? session.data.projectId
			: undefined;
	useEffect(() => {
		if (chatIn && active) touchChatTarget(chatIn, sessionId);
	}, [active, chatIn, sessionId]);
	return (
		<SessionView
			sessionId={sessionId}
			project={project}
			phone={phone}
			terminals={terminals}
			compact={compact}
			onOpenFile={onOpenFile}
			onOpenFileDiff={onOpenFileDiff}
			onGone={onGone}
			onActivity={onActivity}
			overlay={
				controls && session.data ? (
					<SessionControls session={session.data} currentTask={currentTask} onGone={onGone} />
				) : undefined
			}
		/>
	);
}

/**
 * A session's controls outside its own window, floating over its chat: what
 * that window's tab and tab bar hold. The chevron picks which of its chats
 * and terminals shows (and starts another); renaming takes their place.
 */
function SessionControls({
	session,
	currentTask,
	onGone,
}: {
	session: Session;
	currentTask?: string;
	onGone?: () => void;
}) {
	const { t } = useTranslation("shell");
	const { phone, terminals } = useContext(Workbench);
	const [renaming, setRenaming] = useState(false);
	return (
		<div
			role="toolbar"
			aria-label={t("sessionHeader.controls")}
			className="border-border bg-background/80 supports-[backdrop-filter]:bg-background/65 flex h-8 max-w-full min-w-0 items-center gap-0.5 rounded-lg border px-0.5 shadow-sm backdrop-blur-sm pointer-coarse:h-11"
		>
			{renaming ? (
				<TitleField
					session={session}
					onDone={() => setRenaming(false)}
					className="w-64 max-w-full min-w-0"
				/>
			) : (
				<>
					<SessionPartPicker session={session} phone={phone} terminals={terminals} />
					<HeldContext sessionId={session.id} />
					<FrontSessionTasks sessionId={session.id} currentTask={currentTask} />
					<SessionMenu
						session={session}
						terminals={terminals}
						onRename={() => setRenaming(true)}
						onArchived={onGone}
						onDeleted={onGone}
						trigger={
							<button
								type="button"
								aria-label={t("sessionHeader.actions")}
								title={t("sessionHeader.actions")}
								className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid size-7 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2 pointer-coarse:size-10"
							>
								<MoreHorizontal className="size-4" />
							</button>
						}
					/>
				</>
			)}
		</div>
	);
}

/** A session in a task's agent tab or dock: as its window shows it, its window's tab and tab bar floating over its chat. */
export function taskSessionPane({
	sessionId,
	taskId,
	compact,
	active,
}: {
	sessionId: string;
	taskId?: string;
	compact?: boolean;
	active?: boolean;
}) {
	return (
		<SessionPane
			sessionId={sessionId}
			controls
			currentTask={taskId}
			compact={compact}
			active={active}
		/>
	);
}

/**
 * The context waiting in a session's composer, counted wherever the
 * session's tab or header is; briefly brighter when it grows.
 */
export function HeldContext({ sessionId, className }: { sessionId: string; className?: string }) {
	const { t } = useTranslation("shell");
	const held = useDraft(sessionId).length;
	const [grew, setGrew] = useState(false);
	const [seen, setSeen] = useState(held);
	if (held !== seen) {
		setSeen(held);
		if (held > seen) setGrew(true);
	}
	useEffect(() => {
		if (!grew) return;
		const timer = setTimeout(() => setGrew(false), 2000);
		return () => clearTimeout(timer);
	}, [grew]);
	if (!held) return null;
	return (
		<span
			title={t("tab.context", { count: held })}
			aria-label={t("tab.context", { count: held })}
			className={cn(
				"text-muted-foreground flex shrink-0 items-center gap-0.5 rounded px-1 text-[0.6562rem]",
				grew && "bg-primary/20 text-primary animate-pulse",
				className,
			)}
		>
			<MessageSquarePlus className="size-3" />
			{held}
		</span>
	);
}
