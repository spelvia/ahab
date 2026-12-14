import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { expect, test } from "./paired";

async function openProject(page: Page) {
	const folder = mkdtempSync(join(tmpdir(), "ahab-e2e-"));
	const app = join(folder, "chat");
	mkdirSync(app, { recursive: true });
	const opened = await page.request.post("/api/v1/projects/open", { data: { path: app } });
	expect(opened.ok()).toBeTruthy();
	const { project } = (await opened.json()) as { project: { id: string } };
	return project.id;
}

const at = "2026-01-01T00:00:00Z";

/** A chat session, its agent idle, as the server gives it; a chat for each of `chats`. */
function fakeSession(project: string, id: string, title: string, chats = [title]) {
	const chat = (name: string, index: number) => ({
		id: `${id}-chat${index ? `-${index}` : ""}`,
		sessionId: id,
		projectId: project,
		machineId: "machine",
		agent: "claude-code",
		title: name,
		state: "live",
		status: "idle",
		openRequests: [],
		resumable: true,
		unrestricted: false,
		createdAt: at,
		updatedAt: at,
	});
	return {
		id,
		projectId: project,
		kind: "chat",
		title,
		state: "idle",
		chats: chats.map(chat),
		terminals: [],
		waiting: 0,
		createdAt: at,
		updatedAt: at,
	};
}

/** A long conversation: enough answers to scroll through. */
function conversation(title: string) {
	const items = [];
	for (let seq = 1; seq <= 40; seq++)
		items.push({
			seq,
			createdAt: at,
			event: {
				type: "itemEnd",
				item: {
					id: `answer-${seq}`,
					type: "agentMessage",
					text: `${title}: answer ${seq}.\n\n${"A line that takes some room. ".repeat(12)}`,
				},
			},
		});
	return { items, historyBefore: 0, more: false };
}

/** The sessions, their chats and their conversations, stubbed: an agent's are its own to say. */
async function stubSessions(
	page: Page,
	project: string,
	sessions: ReturnType<typeof fakeSession>[],
) {
	await page.route(
		(url) => url.pathname === `/api/v1/projects/${project}/sessions`,
		(route) =>
			route.request().method() === "GET"
				? route.fulfill({ json: { items: sessions } })
				: route.fallback(),
	);
	for (const session of sessions) {
		// oxlint-disable-next-line no-await-in-loop
		await page.route(
			(url) => url.pathname === `/api/v1/sessions/${session.id}`,
			(route) => route.fulfill({ json: session }),
		);
	}
	for (const chat of sessions.flatMap((session) => session.chats)) {
		// oxlint-disable-next-line no-await-in-loop
		await page.route(
			(url) => url.pathname === `/api/v1/chats/${chat.id}`,
			(route) => route.fulfill({ json: chat }),
		);
		// oxlint-disable-next-line no-await-in-loop
		await page.route(
			(url) => url.pathname === `/api/v1/chats/${chat.id}/events`,
			(route) => route.fulfill({ json: conversation(chat.title) }),
		);
		// oxlint-disable-next-line no-await-in-loop
		await page.route(
			(url) => url.pathname === `/api/v1/chats/${chat.id}/stream`,
			(route) => route.fulfill({ contentType: "text/event-stream", body: "retry: 60000\n\n" }),
		);
	}
	await page.route("**/api/v1/machines/*/agents", (route) =>
		route.fulfill({ json: { items: [] } }),
	);
	await page.route("**/api/v1/machines/*/agents/*/models**", (route) =>
		route.fulfill({ json: { items: [] } }),
	);
}

/** How far the shown chat is from its end, once its conversation is there. */
async function belowEnd(page: Page) {
	const view = page.locator("[data-chat-scroll]:visible");
	await expect(view).toHaveCount(1);
	return view.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight);
}

test("a chat shown again, after another window was in front, is at its end", async ({ page }) => {
	const project = await openProject(page);
	await stubSessions(page, project, [
		fakeSession(project, "s-one", "Fix the parser"),
		fakeSession(project, "s-two", "Write the docs"),
	]);
	await page.goto(`/p/${project}`);

	const session = (title: string) =>
		page
			.getByRole("list", { name: "Sessions" })
			.getByRole("button", { name: new RegExp(`^${title} Claude Code`) });
	// Each kept in its own window (a double click), the windows tabs of one tile.
	await session("Fix the parser").dblclick();
	await expect(page.getByText("Fix the parser: answer 40.")).toBeVisible();
	await expect.poll(() => belowEnd(page)).toBeLessThan(80);

	// Scrolled up to read, the reader stays there.
	await page.locator("[data-chat-scroll]:visible").hover();
	await page.mouse.wheel(0, -3000);
	await expect.poll(() => belowEnd(page)).toBeGreaterThan(200);

	// Another window in front, then this one again: at its end.
	await session("Write the docs").dblclick();
	await expect(page.getByText("Write the docs: answer 40.")).toBeVisible();
	await expect.poll(() => belowEnd(page)).toBeLessThan(80);
	await session("Fix the parser").click();
	await expect(page.getByText("Fix the parser: answer 40.")).toBeVisible();
	await expect.poll(() => belowEnd(page)).toBeLessThan(80);
});

test("a chat's tab chosen again, after another chat's, is at its end", async ({ page }) => {
	const project = await openProject(page);
	await stubSessions(page, project, [
		fakeSession(project, "s-both", "Fix the parser", ["Fix the parser", "Second opinion"]),
	]);
	await page.goto(`/p/${project}`);
	await page
		.getByRole("list", { name: "Sessions" })
		.getByRole("button", { name: /^Fix the parser Claude Code/ })
		.dblclick();
	// A chat's tab, in the session window's list of tabs.
	const tab = async (title: string) => {
		await page.getByRole("button", { name: /^Show tabs in Fix the parser/ }).click();
		await page
			.getByRole("dialog", { name: "Fix the parser" })
			.locator(`button[title^="${title} · "]`)
			.click();
	};
	await tab("Fix the parser");
	await expect(page.getByText("Fix the parser: answer 40.")).toBeVisible();
	await expect.poll(() => belowEnd(page)).toBeLessThan(80);
	await page.locator("[data-chat-scroll]:visible").hover();
	await page.mouse.wheel(0, -3000);
	await expect.poll(() => belowEnd(page)).toBeGreaterThan(200);

	await tab("Second opinion");
	await expect(page.getByText("Second opinion: answer 40.")).toBeVisible();
	await expect.poll(() => belowEnd(page)).toBeLessThan(80);
	await tab("Fix the parser");
	await expect(page.getByText("Fix the parser: answer 40.")).toBeVisible();
	await expect.poll(() => belowEnd(page)).toBeLessThan(80);
});
