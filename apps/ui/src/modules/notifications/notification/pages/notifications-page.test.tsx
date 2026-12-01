import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NotificationsPage } from "@/modules/notifications/notification/pages/notifications-page";
import type { NotificationSettings } from "@/shared/api/generated/ahab.schemas";
import { mockServer } from "@/testing/mock-server";
import { renderWithRouter } from "@/testing/render";

const settings: NotificationSettings = {
	enabled: true,
	keepDays: 30,
	outside: true,
	kinds: [],
};

describe("NotificationsPage", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("shows a test as this browser's own notification, without a push service", async () => {
		const shown: { title: string; options?: NotificationOptions }[] = [];
		class FakeNotification extends EventTarget {
			static permission: NotificationPermission = "granted";
			static requestPermission = async () => "granted" as const;
			constructor(title: string, options?: NotificationOptions) {
				super();
				shown.push({ title, options });
			}
		}
		vi.stubGlobal("Notification", FakeNotification);
		mockServer.use(
			http.get("*/api/v1/notification-settings", () => HttpResponse.json(settings)),
			http.get("*/api/v1/push-subscriptions", () => HttpResponse.json([])),
		);
		renderWithRouter(<NotificationsPage />);
		await userEvent.click(await screen.findByRole("button", { name: "Show a test" }));
		expect(await screen.findByText(/A test was shown/)).toBeInTheDocument();
		expect(shown).toHaveLength(1);
		// Laid out as an agent's: what happened, the preview, where.
		expect(shown[0]?.title).toBe("Ahab can notify you here");
		expect(shown[0]?.options?.body).toBe(
			"Finished\nThis is how an agent's notification looks, shown by this tab without a push service.\nA test",
		);
	});

	it("asks for the permission first", async () => {
		const asked = vi.fn<() => Promise<NotificationPermission>>(async () => "granted");
		vi.stubGlobal("Notification", { permission: "default", requestPermission: asked });
		mockServer.use(
			http.get("*/api/v1/notification-settings", () => HttpResponse.json(settings)),
			http.get("*/api/v1/push-subscriptions", () => HttpResponse.json([])),
		);
		renderWithRouter(<NotificationsPage />);
		expect(await screen.findByText(/Off: allow this browser/)).toBeInTheDocument();
		const allow = screen.getAllByRole("button", { name: "Allow" })[0];
		if (allow) await userEvent.click(allow);
		expect(asked).toHaveBeenCalled();
		expect(await screen.findByRole("button", { name: "Show a test" })).toBeInTheDocument();
	});
});
