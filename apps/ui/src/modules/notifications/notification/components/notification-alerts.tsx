import { useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";

import { useInbox, useNotificationSettings } from "@/modules/notifications/notification/api";
import {
	NotificationCard,
	NotificationStrip,
} from "@/modules/notifications/notification/components/notification-card";
import {
	currentNotificationSound,
	showInBrowser,
	useOpenTarget,
} from "@/modules/notifications/notification/hooks";
import { outsideText, showing } from "@/modules/notifications/notification/model";
import { useNotificationEvents } from "@/modules/notifications/notification/stream";
import { tellWorking, useBackground, usePhoneApp } from "@/modules/notifications/phone";
import { usePushNavigation } from "@/modules/notifications/push";
import type { Notification as AhabNotification } from "@/shared/api/generated/ahab.schemas";
import { usePaired } from "@/shared/api/pairing";
import { app } from "@/shared/desktop/bridge";
import { useTranslation } from "@/shared/i18n";
import {
	askedBrowserNotifications,
	askedPhoneNotifications,
	rememberAskedBrowserNotifications,
	rememberAskedPhoneNotifications,
} from "@/shared/preferences/store";
import { playTone } from "@/shared/sound";
import { toast } from "@/shared/ui/toast";

/** Whether this browser may show notifications outside the page. */
function browserMayNotify() {
	return (
		typeof window !== "undefined" &&
		"Notification" in window &&
		window.Notification.permission === "granted"
	);
}

/**
 * New notifications as they come: a toast in the app, unless
 * its session is already in front; outside the app when that is allowed
 * (the desktop app natively, a browser through its notifications); and
 * the unread count on the desktop app's tray; and, in the phone app, how
 * many agents work, so it stays connected while they do. Mounted once.
 */
export function NotificationAlerts() {
	const { t } = useTranslation("notifications");
	const paired = usePaired();
	const openTarget = useOpenTarget();
	usePushNavigation();
	const path = useRouterState({ select: (state) => state.location.pathname });
	const settings = useNotificationSettings();
	const unread = useInbox().data?.unread;
	const outside = settings.data?.outside ?? true;

	useEffect(() => {
		if (unread !== undefined) void app.badge(unread);
	}, [unread]);

	// The phone app: keeps this server for its background
	// connection, and asks once, after pairing, to tell about agents.
	const phone = usePhoneApp();
	const background = useBackground(phone);
	const permission = background.status?.permission;
	const ask = background.ask;
	useEffect(() => {
		if (!phone || !paired || permission !== "prompt" || askedPhoneNotifications()) return;
		rememberAskedPhoneNotifications();
		toast(t("alerts.askPhone"), {
			action: { label: t("alerts.allow"), run: () => void ask({ action: "allow" }) },
			duration: 20_000,
		});
	}, [phone, paired, permission, ask, t]);

	// A browser: asks once, like the sites that tell you of new mail, to
	// show notifications outside the page. Only the permission: an open tab
	// shows them itself, over this server's own connection. Pushes with
	// Ahab closed go through the browser's push service, so they stay an
	// opt-in in Settings. The browser asks only from a click.
	useEffect(() => {
		if (phone || !paired || !outside || askedBrowserNotifications()) return;
		if (typeof window === "undefined" || !("Notification" in window)) return;
		if (window.Notification.permission !== "default") return;
		let current = true;
		void app.info().then((info) => {
			// The desktop app shows the system's own notifications.
			if (!current || info) return;
			rememberAskedBrowserNotifications();
			toast(t("alerts.askBrowser"), {
				body: t("alerts.askBrowserBody"),
				tone: "info",
				native: false,
				action: {
					label: t("alerts.turnOn"),
					run: () => void window.Notification.requestPermission(),
				},
				duration: 20_000,
			});
		});
		return () => {
			current = false;
		};
	}, [phone, paired, outside, t]);

	useNotificationEvents(
		paired,
		(notification: AhabNotification) => {
			const visible = typeof document !== "undefined" && document.visibilityState === "visible";
			const focused = visible && document.hasFocus();
			if (focused && showing(path, notification.target)) return;
			// This device's sound (Settings → Notifications), for every kind shown.
			const sound = currentNotificationSound();
			if (sound.on) playTone(sound.tone, sound.volume);
			// Outside the app only as its kind allows (shown inside, always).
			const goesOutside =
				outside &&
				(settings.data?.kinds.find((kind) => kind.id === notification.kind)?.outside ?? true);
			const open = () => openTarget(notification.target);
			// The card in the app; in the desktop app, in a window in the
			// background, the system's notification too (shared/ui/toast).
			const text = outsideText(notification);
			// A phone's screen is small: a two-line strip, gone after a moment.
			const small = phone || window.matchMedia?.("(max-width: 639px)").matches;
			toast(notification.title, {
				body: notification.body ?? undefined,
				tone: notification.level,
				native: goesOutside,
				nativeText: text,
				duration: small ? 4000 : 8000,
				compact: small,
				render: (close) =>
					small ? (
						<NotificationStrip
							notification={notification}
							onOpen={() => {
								close();
								open();
							}}
						/>
					) : (
						<NotificationCard
							banner
							notification={notification}
							onClose={close}
							actions={
								<button
									type="button"
									onClick={() => {
										close();
										open();
									}}
									className="border-border hover:bg-accent focus-visible:ring-ring rounded-md border px-2.5 py-1 text-xs font-medium outline-none focus-visible:ring-2"
								>
									{t("alerts.open")}
								</button>
							}
						/>
					),
			});
			// Not in front (hidden, or another window has the focus): the
			// system's notification too. Also when this browser gets pushes,
			// tagged as the push is, so a push that never comes (a push
			// service out of reach) still leaves one, and one that does
			// replaces it.
			if (goesOutside && !focused && browserMayNotify())
				void showInBrowser(notification, open).catch(() => undefined);
		},
		phone ? tellWorking : undefined,
	);
	return null;
}
