import { useRouter } from "@tanstack/react-router";
import { useCallback, useSyncExternalStore } from "react";

import {
	factsOf,
	outsideText,
	targetPath,
	targetUrl,
} from "@/modules/notifications/notification/model";
import type { Notification as AhabNotification } from "@/shared/api/generated/ahab.schemas";
import { app } from "@/shared/desktop/bridge";
import {
	type NotificationSound,
	notificationSound,
	rememberNotificationSound,
} from "@/shared/preferences/store";

/** Opens what a notification is about: a page of this app, or one outside it. */
export function useOpenTarget() {
	const router = useRouter();
	return useCallback(
		(target: unknown) => {
			const path = targetPath(target);
			if (path) {
				void router.navigate({ href: path });
				return;
			}
			const url = targetUrl(target);
			if (!url) return;
			// The desktop app opens it in the person's browser; a browser, in a new tab.
			void app.info().then((inApp) => {
				if (inApp) void app.openExternal(url);
				else window.open(url, "_blank", "noopener,noreferrer");
			});
		},
		[router],
	);
}

// --- The sound notifications make on this device -------------------------------

let sound = notificationSound();
const soundListeners = new Set<() => void>();

/** This device's notification sound, re-rendering when it changes. */
export function useNotificationSound(): NotificationSound {
	return useSyncExternalStore(
		(listener) => {
			soundListeners.add(listener);
			return () => soundListeners.delete(listener);
		},
		() => sound,
	);
}

/** The sound as it is now, outside React (as a notification arrives). */
export function currentNotificationSound(): NotificationSound {
	return sound;
}

export function changeNotificationSound(change: Partial<NotificationSound>) {
	sound = { ...sound, ...change };
	rememberNotificationSound(sound);
	for (const listener of soundListeners) listener();
}

/**
 * Shows `notification` as this browser's own notification. Through the
 * service worker when there is one (an installed app needs it, and a
 * click then opens it as a push's would), tagged as its push is: when
 * the push arrives too, it replaces this one quietly instead of showing
 * twice. A page's own notification otherwise.
 */
export async function showInBrowser(
	notification: Pick<
		AhabNotification,
		"id" | "kind" | "groupKey" | "title" | "body" | "headline" | "target"
	>,
	open: () => void,
) {
	const { title, body } = outsideText(notification);
	const agent = factsOf(notification).agent;
	const icon = (agent ? await agentIcon(agent) : undefined) ?? "/app-192.png";
	const tag = notification.groupKey ?? notification.id;
	const registration =
		"serviceWorker" in navigator
			? await navigator.serviceWorker.getRegistration("/").catch(() => undefined)
			: undefined;
	if (registration?.active) {
		await registration.showNotification(title, {
			body,
			tag,
			icon,
			badge: "/app-192.png",
			data: { path: targetPath(notification.target), url: targetUrl(notification.target) },
		});
		return;
	}
	const shown = new window.Notification(title, { body, tag, icon });
	shown.addEventListener("click", () => {
		window.focus();
		open();
		shown.close();
	});
}

/** Agents' logos as notification icons, drawn once each. */
const agentIcons = new Map<string, Promise<string | undefined>>();

/**
 * `agent`'s logo as a notification's icon, like the card's: a PNG (a
 * system's notifications take no SVG), the logo on a light rounded tile
 * so a one-colour one reads on any theme. None when it has no logo or
 * cannot be drawn: the notification shows Ahab's instead.
 */
function agentIcon(agent: string): Promise<string | undefined> {
	let icon = agentIcons.get(agent);
	if (!icon) {
		icon = drawAgentIcon(agent).catch(() => undefined);
		agentIcons.set(agent, icon);
	}
	return icon;
}

async function drawAgentIcon(agent: string): Promise<string | undefined> {
	const answer = await fetch(`/api/v1/agents/${encodeURIComponent(agent)}/logo`, {
		credentials: "same-origin",
	});
	if (!answer.ok) return undefined;
	const url = URL.createObjectURL(await answer.blob());
	try {
		const logo = new Image();
		logo.src = url;
		await logo.decode();
		const size = 128;
		const canvas = document.createElement("canvas");
		canvas.width = size;
		canvas.height = size;
		const context = canvas.getContext("2d");
		if (!context) return undefined;
		context.fillStyle = "#f4f4f2";
		context.beginPath();
		context.roundRect(0, 0, size, size, 28);
		context.fill();
		const inset = 24;
		context.drawImage(logo, inset, inset, size - inset * 2, size - inset * 2);
		return canvas.toDataURL("image/png");
	} finally {
		URL.revokeObjectURL(url);
	}
}
