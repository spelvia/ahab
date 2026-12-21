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

test("a chat scrolled up a little stays there, the smooth scroll after a wheel included", async ({
	page,
}) => {
	const project = await openProject(page);
	await stubSessions(page, project, [fakeSession(project, "s-up", "Fix the parser")]);
	await page.goto(`/p/${project}`);
	await page
		.getByRole("list", { name: "Sessions" })
		.getByRole("button", { name: /^Fix the parser Claude Code/ })
		.dblclick();
	await expect(page.getByText("Fix the parser: answer 40.")).toBeVisible();
	await expect.poll(() => belowEnd(page)).toBeLessThan(80);
	const view = page.locator("[data-chat-scroll]:visible");
	await view.hover();
	// One notch of the wheel, then the browser's smooth scroll carrying it
	// on with no more wheel events: past where the button to the end shows.
	await page.mouse.wheel(0, -30);
	await view.evaluate(
		(node) =>
			new Promise<void>((done) => {
				let steps = 6;
				const step = () => {
					node.scrollBy({ top: -40 });
					if (--steps > 0) setTimeout(step, 50);
					else done();
				};
				step();
			}),
	);
	await page.waitForTimeout(500);
	expect(await belowEnd(page)).toBeGreaterThan(200);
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

test("inside a subagent: which one, its siblings, and the way back by button or key", async ({
	page,
}) => {
	const project = await openProject(page);
	const observation = {
		agents: [
			{
				id: "a1",
				parent: { type: "unknown" },
				name: "Explorer",
				status: "running",
				description: "Find the parser's tests",
			},
			{ id: "a2", parent: { type: "unknown" }, name: "Reviewer", status: "failed" },
		],
		tasks: [],
	};
	await stubSessions(
		page,
		project,
		[
			fakeSession(project, "s-sub", "Fix the parser"),
			fakeSession(project, "s-other", "Write the docs"),
		],
		{
			observation,
			histories: { a1: "Explorer read the parser.", a2: "Reviewer found nothing." },
		},
	);
	await page.goto(`/p/${project}`);
	const session = (title: string) =>
		page
			.getByRole("list", { name: "Sessions" })
			.getByRole("button", { name: new RegExp(`^${title} Claude Code`) });
	await session("Fix the parser").dblclick();
	const bar = page.getByRole("group", { name: "Plan and side work" }).first();
	await bar.getByRole("button", { name: /^2 subagents/ }).click();
	await page
		.getByRole("dialog", { name: "Subagents" })
		.getByRole("button", { name: /^Explorer/ })
		.click();

	// Its name, what it was asked and how it stands; its name has the focus.
	const header = page.getByRole("region", { name: "Subagent Explorer" });
	await expect(header.getByRole("heading", { name: "Explorer" })).toBeFocused();
	await expect(header).toContainText("running");
	await expect(header).toContainText("Find the parser's tests");
	await expect(page.getByText("Explorer read the parser.")).toBeVisible();
	// No composer: a bar says why, with the way back.
	await expect(page.getByRole("textbox", { name: "Message" })).toHaveCount(0);
	await expect(page.getByText("it takes no messages")).toBeVisible();

	// Its sibling, a click away.
	await header.getByRole("button", { name: "Next subagent: Reviewer" }).click();
	const reviewer = page.getByRole("region", { name: "Subagent Reviewer" });
	await expect(reviewer).toContainText("failed");
	await expect(reviewer).toContainText("2 of 2");
	await expect(page.getByText("Reviewer found nothing.")).toBeVisible();

	// Another window in front and back: still in the subagent.
	await session("Write the docs").dblclick();
	await expect(page.getByText("Write the docs: answer 40.")).toBeVisible();
	await session("Fix the parser").click();
	await expect(reviewer).toBeVisible();

	// Escape goes back to the chat.
	await reviewer.getByRole("heading", { name: "Reviewer" }).focus();
	await page.keyboard.press("Escape");
	await expect(reviewer).toHaveCount(0);
	await expect(page.getByText("Fix the parser: answer 40.")).toBeVisible();

	// So does Alt+Left, and the buttons.
	await bar.getByRole("button", { name: /^2 subagents/ }).click();
	await page
		.getByRole("dialog", { name: "Subagents" })
		.getByRole("button", { name: /^Explorer/ })
		.click();
	await expect(header).toBeVisible();
	await page.keyboard.press("Alt+ArrowLeft");
	await expect(header).toHaveCount(0);
	await bar.getByRole("button", { name: /^2 subagents/ }).click();
	await page
		.getByRole("dialog", { name: "Subagents" })
		.getByRole("button", { name: /^Explorer/ })
		.click();
	await page.getByRole("button", { name: "Back to main chat" }).last().click();
	await expect(header).toHaveCount(0);
	await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
});
