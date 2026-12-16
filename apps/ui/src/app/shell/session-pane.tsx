import { cn } from "cn";
import { MessageSquarePlus, MoreHorizontal } from "lucide-react";
import { type ReactNode, useContext, useEffect, useState } from "react";

import { Workbench } from "@/app/shell/workbench-tiles";
import { useFeatureFlags } from "@/modules/platform";
import {
	SessionMenu,
	SessionPartPicker,
	SessionView,
	touchChatTarget,
	useDraft,
	useSession,
} from "@/modules/sessions";
import { SessionTaskChips, type TaskSessionParts } from "@/modules/tasks";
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
 * target). Its controls are on its tab and its tab bar's end, in a task's
 * too ({@link taskSessionParts}).
 */
export function SessionPane({
	sessionId,
	active = true,
	compact,
	onGone,
	onActivity,
}: {
	sessionId: string;
	active?: boolean;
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
		/>
	);
}

/**
 * A session's tab inside a task (an agent tab, the dock's header) with what
 * its window's tab has: the context waiting in its composer and the ⌄ that
 * picks which of its chats and terminals shows (and starts another).
 */
function TaskSessionTab({
	sessionId,
	children,
	onActivate,
}: {
	sessionId: string;
	children: ReactNode;
	onActivate?: () => void;
}) {
	const session = useSession(sessionId);
	const { phone, terminals } = useContext(Workbench);
	if (!session.data) return children;
	return (
		<SessionPartPicker
			session={session.data}
			phone={phone}
			terminals={terminals}
			onActivate={onActivate}
		>
			{children}
			<HeldContext sessionId={sessionId} />
		</SessionPartPicker>
	);
}

/**
 * What a session window's tab bar ends with, inside a task while the
 * session is in front: its linked tasks (no chip for `taskId`, the task it
 * is in) and its ⋯ menu.
 */
function TaskSessionActions({
	sessionId,
	taskId,
	onRename,
	onGone,
}: {
	sessionId: string;
	taskId?: string;
	onRename: () => void;
	onGone?: () => void;
}) {
	const { t } = useTranslation("shell");
	const session = useSession(sessionId);
	const { terminals } = useContext(Workbench);
	if (!session.data) return null;
	return (
		<>
			<FrontSessionTasks sessionId={sessionId} currentTask={taskId} />
			<SessionMenu
				session={session.data}
				terminals={terminals}
				onRename={onRename}
				onArchived={onGone}
				onDeleted={onGone}
				trigger={
					<button
						type="button"
						aria-label={t("sessionHeader.actions")}
						title={t("sessionHeader.actions")}
						className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid size-6 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2 pointer-coarse:size-10"
					>
						<MoreHorizontal className="size-4" />
					</button>
				}
			/>
		</>
	);
}

/** A session in a task's agent tab or dock as its window shows it: its view, its tab's ⌄, its tab bar's end. */
export const taskSessionParts: TaskSessionParts = {
	pane: ({ sessionId, compact, active }) => (
		<SessionPane sessionId={sessionId} compact={compact} active={active} />
	),
	tab: (tab) => <TaskSessionTab {...tab} />,
	actions: (actions) => <TaskSessionActions {...actions} />,
};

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
