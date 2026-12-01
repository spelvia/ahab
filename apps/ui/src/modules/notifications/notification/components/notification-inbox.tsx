import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { BellOff, Settings2, X } from "lucide-react";

import {
	useClearRead,
	useInbox,
	useMarkAllRead,
	useMarkRead,
} from "@/modules/notifications/notification/api";
import { NotificationCard } from "@/modules/notifications/notification/components/notification-card";
import { useOpenTarget } from "@/modules/notifications/notification/hooks";
import { byDay } from "@/modules/notifications/notification/model";
import type { Notification as AhabNotification } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { SheetClose } from "@/shared/ui/sheet";

/**
 * The inbox: newest first, by day; opening one marks it read.
 * `sheet` lays it out for a phone's sheet, which titles it: the whole
 * height, 44px targets, and a way to close it.
 */
export function NotificationInbox({
	onOpen,
	sheet = false,
}: {
	onOpen?: () => void;
	sheet?: boolean;
}) {
	const { t } = useTranslation(["notifications", "common"]);
	const inbox = useInbox();
	const read = useMarkRead();
	const readAll = useMarkAllRead();
	const clear = useClearRead();
	const openTarget = useOpenTarget();
	const items = inbox.data?.items ?? [];
	const unread = inbox.data?.unread ?? 0;
	const open = (notification: AhabNotification) => {
		if (!notification.readAt) read.mutate({ id: notification.id });
		openTarget(notification.target);
		onOpen?.();
	};
	return (
		<section
			aria-label={t("inbox.label")}
			className={cn(
				"flex flex-col",
				sheet ? "min-h-0 flex-1" : "max-h-[min(36rem,75vh)] w-[min(26rem,calc(100vw-2rem))]",
			)}
		>
			<header
				className={cn(
					"border-border flex items-center gap-2 border-b",
					sheet ? "px-3 pb-2" : "px-3 py-2",
				)}
			>
				{sheet ? (
					// The sheet's title counts the unread ones.
					<span className="flex-1" />
				) : (
					<h2 className="text-heading flex-1 text-sm font-semibold">
						{t("inbox.title")}
						{unread > 0 ? (
							<span className="text-muted-foreground font-normal">
								{" "}
								{t("inbox.unread", { count: unread })}
							</span>
						) : null}
					</h2>
				)}
				<Button
					size={sheet ? "sm" : "xs"}
					className={sheet ? "h-11" : undefined}
					variant="ghost"
					disabled={unread === 0 || readAll.isPending}
					onClick={() => readAll.mutate({ params: {} })}
				>
					{t("inbox.markAllRead")}
				</Button>
				<Button
					size={sheet ? "sm" : "xs"}
					className={sheet ? "h-11" : undefined}
					variant="ghost"
					disabled={items.every((item) => !item.readAt) || clear.isPending}
					onClick={() => clear.mutate()}
				>
					{t("inbox.clearRead")}
				</Button>
				<Link
					to="/settings/notifications"
					onClick={onOpen}
					aria-label={t("inbox.settings")}
					title={t("inbox.settings")}
					className={cn(
						"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid place-items-center rounded-md outline-none focus-visible:ring-2",
						sheet ? "size-11" : "size-6",
					)}
				>
					<Settings2 className="size-4" />
				</Link>
				{sheet ? (
					<SheetClose
						aria-label={t("common:actions.close")}
						title={t("common:actions.close")}
						className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid size-11 place-items-center rounded-md outline-none focus-visible:ring-2"
					>
						<X className="size-5" />
					</SheetClose>
				) : null}
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto">
				{inbox.isPending ? (
					<p className="text-muted-foreground px-3 py-6 text-center text-sm">
						{t("common:state.loading")}
					</p>
				) : items.length === 0 ? (
					<div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
						<BellOff className="text-muted-foreground size-5" />
						<p className="text-heading text-sm font-medium">{t("inbox.emptyTitle")}</p>
						<p className="text-muted-foreground text-xs text-pretty">
							{t("inbox.emptyDescription")}
						</p>
					</div>
				) : (
					byDay(items).map((day) => (
						<div key={day.label}>
							<p className="text-muted-foreground px-3 pt-3 pb-1 text-[0.6875rem] font-medium tracking-wide uppercase">
								{day.label}
							</p>
							<ul className="divide-border/60 divide-y">
								{day.items.map((item) => (
									<li key={item.id}>
										<button
											type="button"
											onClick={() => open(item)}
											className={cn(
												"hover:bg-accent/60 focus-visible:bg-accent/60 block w-full px-3 outline-none",
												sheet ? "py-3.5" : "py-2.5",
											)}
										>
											<NotificationCard notification={item} large={sheet} />
										</button>
									</li>
								))}
							</ul>
						</div>
					))
				)}
			</div>
		</section>
	);
}
