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
 * task) is not the chip.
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
 * target). `bar`: the session's own row above it (where a window has its
 * tab and the tab bar's end): which of its chats and terminals shows, the
 * context waiting in its composer, its linked tasks and its actions.
 */
export function SessionPane({
	sessionId,
	active = true,
	bar = false,
	currentTask,
	compact,
	onGone,
	onActivity,
}: {
	sessionId: string;
	active?: boolean;
	bar?: boolean;
	/** The task it shows in: not among the bar's chips. */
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
	const view = (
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
		/>
	);
	if (!bar || !session.data) return view;
	return (
		<div className="flex h-full min-h-0 flex-col">
			<SessionBar session={session.data} currentTask={currentTask} onGone={onGone} />
			<div className="min-h-0 flex-1">{view}</div>
		</div>
	);
}

/** A session's row above it, outside its own window: what that window's tab and tab bar hold. */
function SessionBar({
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
		<div className="border-border flex h-9 shrink-0 items-center gap-1 border-b px-2 pointer-coarse:h-12">
			{renaming ? (
				<TitleField
					session={session}
					onDone={() => setRenaming(false)}
					className="min-w-0 flex-1"
				/>
			) : (
				<>
					<SessionPartPicker session={session} phone={phone} terminals={terminals} />
					<HeldContext sessionId={session.id} />
					<span className="ml-auto flex min-w-0 items-center gap-0.5">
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
									className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid size-7 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2"
								>
									<MoreHorizontal className="size-4" />
								</button>
							}
						/>
					</span>
				</>
			)}
		</div>
	);
}

/** A session in a task's agent tab or dock: as its window shows it, with the window's tab and tab bar as its bar. */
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
		<SessionPane sessionId={sessionId} bar currentTask={taskId} compact={compact} active={active} />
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
