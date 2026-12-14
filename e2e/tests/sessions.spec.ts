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

/** A long conversation: enough answers to scroll through; then what the agent observes. */
function conversation(title: string, observation?: Observation) {
	const items: { seq: number; createdAt: string; event: Record<string, unknown> }[] = [];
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
	if (observation)
		items.push({ seq: 41, createdAt: at, event: { type: "observation", ...observation } });
	return { items, historyBefore: 0, more: false };
}

/** The subagents and tasks a chat's agent runs, as Stubb observes them. */
interface Observation {
	agents: {
		id: string;
		parent: { type: string; id?: string };
		name?: string;
		status: string;
		description?: string;
	}[];
	tasks: {
		id: string;
		kind: { type: string; command: string };
		status: string;
		background?: boolean;
	}[];
}

/** A subagent's stored conversation: one answer. */
function agentHistory(text: string) {
	return {
		events: [{ type: "itemEnd", item: { id: `${text}-answer`, type: "agentMessage", text } }],
	};
}

/** The sessions, their chats and their conversations, stubbed: an agent's are its own to say. */
async function stubSessions(
	page: Page,
	project: string,
	sessions: ReturnType<typeof fakeSession>[],
	side?: { observation: Observation; histories: Record<string, string> },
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
			(route) => route.fulfill({ json: conversation(chat.title, side?.observation) }),
		);
		// oxlint-disable-next-line no-await-in-loop
		await page.route(
			(url) => url.pathname === `/api/v1/chats/${chat.id}/stream`,
			(route) => route.fulfill({ contentType: "text/event-stream", body: "retry: 60000\n\n" }),
		);
	}
	await page.route("**/api/v1/chats/*/agents/*/history", (route) => {
		const agent = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
		return route.fulfill({ json: agentHistory(side?.histories[agent] ?? "") });
	});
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

test("side work sums up in one line above the composer, each part a click away", async ({
	page,
}) => {
	const project = await openProject(page);
	await stubSessions(page, project, [fakeSession(project, "s-side", "Fix the parser")], {
		observation: {
			agents: [
				{ id: "a1", parent: { type: "unknown" }, name: "Explorer", status: "running" },
				{ id: "a2", parent: { type: "unknown" }, name: "Reviewer", status: "completed" },
			],
			tasks: [
				{
					id: "t1",
					kind: { type: "command", command: "npm test" },
					status: "running",
					background: true,
				},
			],
		},
		histories: { a1: "Explorer read the parser.", a2: "Reviewer found nothing." },
	});
	await page.goto(`/p/${project}`);
	await page
		.getByRole("list", { name: "Sessions" })
		.getByRole("button", { name: /^Fix the parser Claude Code/ })
		.dblclick();
	const bar = page.getByRole("group", { name: "Plan and side work" });
	await expect(bar).toBeVisible();
	// One line, closed: the conversation keeps its room.
	expect((await bar.boundingBox())?.height).toBeLessThanOrEqual(32);
	const agents = bar.getByRole("button", { name: "2 subagents · 1 running. Show the list" });
	await expect(agents).toHaveAttribute("aria-expanded", "false");
	await expect(
		bar.getByRole("button", { name: "1 background task running. Show the list" }),
	).toBeVisible();
	await expect(page.getByText("Explorer", { exact: true })).toHaveCount(0);

	// From the keyboard: the chip opens its list, Escape closes it.
	await agents.focus();
	await page.keyboard.press("Enter");
	const list = page.getByRole("dialog", { name: "Subagents" });
	await expect(list).toContainText("Explorer");
	await page.keyboard.press("Escape");
	await expect(list).toHaveCount(0);
	await expect(agents).toBeFocused();

	await agents.click();
	await list.getByRole("button", { name: /^Explorer/ }).click();
	await expect(list).toHaveCount(0);
	await expect(page.getByText("Explorer read the parser.")).toBeVisible();
});
