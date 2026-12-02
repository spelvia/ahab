import { cn } from "cn";
import {
	ArrowUpCircle,
	Bell,
	CircleCheck,
	CircleHelp,
	CircleX,
	ClipboardList,
	Folder,
	Hand,
	Info,
	Monitor,
	ServerOff,
	TriangleAlert,
	X,
} from "lucide-react";
import type { ReactNode } from "react";

import { AgentIcon } from "@/modules/machines";
import { factsOf, statusOf, timeOf } from "@/modules/notifications/notification/model";
import type { Notification as AhabNotification } from "@/shared/api/generated/ahab.schemas";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";

/** Each status's icon and colour. */
const STATUS = {
	finished: { Icon: CircleCheck, tone: "text-emerald-500" },
	asks: { Icon: CircleHelp, tone: "text-amber-500" },
	plan: { Icon: ClipboardList, tone: "text-amber-500" },
	form: { Icon: ClipboardList, tone: "text-amber-500" },
	needsYou: { Icon: Hand, tone: "text-amber-500" },
	stopped: { Icon: CircleX, tone: "text-destructive" },
	offline: { Icon: ServerOff, tone: "text-amber-500" },
	behind: { Icon: Info, tone: "text-muted-foreground" },
	update: { Icon: ArrowUpCircle, tone: "text-primary" },
} as const;

/** By level, for a plugin's notification or an older one. */
const LEVEL = {
	success: STATUS.finished,
	warning: { Icon: TriangleAlert, tone: "text-amber-500" },
	error: STATUS.stopped,
	info: { Icon: Bell, tone: "text-muted-foreground" },
} as const;

/**
 * A notification's banner on a phone: two short lines, the agent's icon,
 * its title, and what happened; a tap opens it.
 */
export function NotificationStrip({
	notification,
	onOpen,
}: {
	notification: AhabNotification;
	onOpen: () => void;
}) {
	const { t } = useTranslation("notifications");
	const facts = factsOf(notification);
	const status = statusOf(notification);
	const look = status ? STATUS[status] : (LEVEL[notification.level] ?? LEVEL.info);
	const label = status ? t(`card.status.${status}`) : undefined;
	return (
		<button
			type="button"
			onClick={onOpen}
			className="flex w-full min-w-0 items-center gap-2.5 text-left outline-none"
		>
			<span className="bg-muted text-foreground grid size-8 shrink-0 place-items-center rounded-lg">
				{facts.agent ? (
					<AgentIcon agent={facts.agent} className="size-4" />
				) : (
					<look.Icon aria-hidden className={cn("size-4", look.tone)} />
				)}
			</span>
			<span className="min-w-0 flex-1">
				<span className="text-heading block truncate text-sm leading-tight font-semibold">
					{notification.title}
				</span>
				<span className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs leading-tight">
					<look.Icon aria-hidden className={cn("size-3 shrink-0", look.tone)} />
					<span className={cn("shrink-0 font-medium", look.tone)}>{label}</span>
					{facts.model ? <span className="truncate">· {facts.model}</span> : null}
					{!label && notification.body ? (
						<span className="truncate">{notification.body}</span>
					) : null}
				</span>
			</span>
		</button>
	);
}

/**
 * A notification as a card, the same in the banner and the inbox, on a
 * phone and on a desktop: its title on top (for an agent's, its session),
 * under it the agent's icon, what happened and the model, then a preview
 * of what it said, asked or why it stopped, and where (project, machine).
 */
export function NotificationCard({
	notification,
	banner = false,
	large = false,
	onClose,
	actions,
}: {
	notification: AhabNotification;
	/** In a banner: the time as "now", a close button, and room for actions. */
	banner?: boolean;
	/** A phone's inbox: roomier, for fingers. */
	large?: boolean;
	onClose?: () => void;
	actions?: ReactNode;
}) {
	const { t } = useTranslation(["notifications", "common"]);
	const facts = factsOf(notification);
	const status = statusOf(notification);
	const look = status ? STATUS[status] : (LEVEL[notification.level] ?? LEVEL.info);
	const unread = !banner && !notification.readAt;
	// A plugin's notification names its plugin; Ahab's say what happened.
	const label = status
		? t(`card.status.${status}`)
		: notification.source === "ahab"
			? undefined
			: notification.source;
	const when = banner ? ago(notification.createdAt) : timeOf(notification.createdAt);
	const where = [
		facts.project ? { Icon: Folder, text: facts.project } : undefined,
		facts.machine ? { Icon: Monitor, text: facts.machine } : undefined,
	].filter((part): part is { Icon: typeof Folder; text: string } => Boolean(part));
	return (
		<div className="flex min-w-0 flex-col gap-1.5 text-left">
			<div className="flex items-start gap-2">
				<p
					className={cn(
						"min-w-0 flex-1 text-sm leading-snug text-pretty",
						large ? "line-clamp-3" : "line-clamp-2",
						unread || banner ? "text-heading font-semibold" : "text-foreground font-medium",
					)}
				>
					{notification.title}
				</p>
				<time
					dateTime={notification.createdAt}
					title={new Date(notification.createdAt).toLocaleString()}
					className="text-muted-foreground mt-0.5 shrink-0 text-[0.6875rem] tabular-nums"
				>
					{when}
				</time>
				{unread ? (
					<span
						aria-label={t("inbox.unreadMark")}
						className="bg-primary mt-1.5 size-1.5 shrink-0 rounded-full"
					/>
				) : null}
				{onClose ? (
					<button
						type="button"
						aria-label={t("common:actions.close")}
						onClick={onClose}
						className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring -mt-1 -mr-1 shrink-0 rounded-md p-1 outline-none focus-visible:ring-2"
					>
						<X aria-hidden className="size-3.5" />
					</button>
				) : null}
			</div>

			<div className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
				{facts.agent ? (
					<span
						className="bg-muted text-foreground grid size-5 shrink-0 place-items-center rounded-md"
						title={facts.agentName}
					>
						<AgentIcon agent={facts.agent} className="size-3.5" />
						<span className="sr-only">{facts.agentName}</span>
					</span>
				) : null}
				<span className={cn("flex shrink-0 items-center gap-1 font-medium", look.tone)}>
					<look.Icon aria-hidden className="size-3.5" />
					{label}
				</span>
				{facts.model ? (
					<>
						<span aria-hidden>·</span>
						<span className="min-w-0 truncate">{facts.model}</span>
					</>
				) : null}
			</div>

			{notification.body ? (
				<p className="bg-muted/60 text-foreground/90 rounded-md px-2.5 py-1.5 text-xs leading-relaxed text-pretty break-words">
					<span className={cn("block", large ? "line-clamp-4" : "line-clamp-3")}>
						{notification.body}
					</span>
				</p>
			) : null}

			{where.length ? (
				<div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.6875rem]">
					{where.map((part) => (
						<span key={part.text} className="flex min-w-0 items-center gap-1">
							<part.Icon aria-hidden className="size-3 shrink-0" />
							<span className="truncate">{part.text}</span>
						</span>
					))}
				</div>
			) : null}

			{actions ? <div className="mt-1 flex gap-1.5">{actions}</div> : null}
		</div>
	);
}
