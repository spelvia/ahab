import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import {
	ActivityBar,
	SubagentList,
	TaskList,
} from "@/modules/sessions/chat/components/activity-bar";
import type { ObservedAgent, ObservedTask } from "@/modules/sessions/chat/model";

const agent: ObservedAgent = {
	id: "a",
	parent: { type: "root" },
	name: "Explorer",
	status: "running",
};
const task: ObservedTask = {
	id: "t",
	kind: { type: "command", command: "npm test" },
	status: "running",
};

it("names what each Stop stops, and shows each item's own stopping state", async () => {
	const stop = vi.fn<(id: string, name: string) => void>();
	render(
		<>
			<SubagentList agents={[agent]} onOpen={vi.fn<() => void>()} onStop={stop} stops={{}} />
			<TaskList
				tasks={[task]}
				onOpen={vi.fn<() => void>()}
				onStop={stop}
				stops={{ t: { phase: "stopping" } }}
			/>
		</>,
	);
	await userEvent.click(screen.getByRole("button", { name: "Stop subagent Explorer" }));
	expect(stop).toHaveBeenCalledWith("a", "Explorer");
	const busy = screen.getByRole("button", { name: "Stop task npm test: stopping…" });
	expect(busy).toBeDisabled();
	expect(busy).toHaveTextContent("Stopping…");
});

it("shows a refused stop as an error, and lets it be tried again", () => {
	render(
		<SubagentList
			agents={[agent]}
			onOpen={vi.fn<() => void>()}
			onStop={vi.fn<() => void>()}
			stops={{ a: { phase: "failed", message: "It is busy" } }}
		/>,
	);
	expect(screen.getByRole("alert")).toHaveTextContent(
		"The agent would not stop Explorer: It is busy",
	);
	expect(screen.getByRole("button", { name: "Stop subagent Explorer" })).toBeEnabled();
});

it("says when the agent has not reported the stop in time", () => {
	render(
		<TaskList
			tasks={[task]}
			onOpen={vi.fn<() => void>()}
			onStop={vi.fn<() => void>()}
			stops={{ t: { phase: "timedOut" } }}
		/>,
	);
	expect(screen.getByRole("status")).toHaveTextContent("npm test still runs");
});

it("lists a task by what it runs, without a live line of its output", () => {
	render(
		<TaskList
			tasks={[
				{
					...task,
					description: "Run the tests",
					progress: { summary: "PASS src/a.test.ts", lastToolName: "Bash" },
				} as ObservedTask,
			]}
			onOpen={vi.fn<() => void>()}
		/>,
	);
	expect(screen.getByText("npm test")).toBeInTheDocument();
	expect(screen.getByText("Run the tests")).toBeInTheDocument();
	expect(screen.queryByText("PASS src/a.test.ts")).not.toBeInTheDocument();
	expect(screen.queryByText("Bash")).not.toBeInTheDocument();
});

it("sums the side work up in one line of chips, each opening its list", async () => {
	const openAgent = vi.fn<(agent: ObservedAgent) => void>();
	const done: ObservedAgent = { ...agent, id: "b", name: "Reviewer", status: "completed" };
	render(
		<ActivityBar
			plan={[
				{ text: "Read the code", state: "complete" },
				{ text: "Fix the bug", state: "active" },
				{ text: "Test it", state: "pending" },
			]}
			agents={[agent, done]}
			tasks={[{ ...task, status: "completed" }]}
			onOpenAgent={openAgent}
			onOpenTask={vi.fn<() => void>()}
		/>,
	);
	const bar = screen.getByRole("group", { name: "Plan and side work" });
	expect(bar).toHaveTextContent("Plan 1/3");
	expect(
		// The step under way is said too: phones do not show it.
		screen.getByRole("button", {
			name: "Plan: 1 of 3 steps done, now: Fix the bug. Show the steps",
		}),
	).toBeInTheDocument();
	// Finished work is a count; nothing opens by itself, even while working.
	expect(
		screen.getByRole("button", { name: "1 background task, finished. Show the list" }),
	).toHaveAttribute("aria-expanded", "false");
	const agents = screen.getByRole("button", {
		name: "2 subagents · 1 running. Show the list",
	});
	expect(agents).toHaveAttribute("aria-expanded", "false");
	expect(screen.queryByText("Explorer")).not.toBeInTheDocument();

	await userEvent.click(agents);
	const list = screen.getByRole("dialog", { name: "Subagents" });
	expect(list).toHaveTextContent("Explorer");
	// The finished one waits under Completed, folded, while another works.
	expect(list).not.toHaveTextContent("Reviewer");
	await userEvent.click(screen.getByRole("button", { name: "Completed (1)" }));
	expect(list).toHaveTextContent("Reviewer");
	await userEvent.click(screen.getByTitle("Show Explorer's conversation"));
	expect(openAgent).toHaveBeenCalledWith(agent);
	expect(screen.queryByRole("dialog", { name: "Subagents" })).not.toBeInTheDocument();
});

it("shows nothing when there is no plan and no side work", () => {
	const { container } = render(
		<ActivityBar
			agents={[]}
			tasks={[]}
			onOpenAgent={vi.fn<() => void>()}
			onOpenTask={vi.fn<() => void>()}
		/>,
	);
	expect(container).toBeEmptyDOMElement();
});

it("marks the chip while a stop in its list did not go through", () => {
	render(
		<ActivityBar
			agents={[]}
			tasks={[task]}
			stops={{ t: { phase: "failed", message: "no" } }}
			onOpenAgent={vi.fn<() => void>()}
			onOpenTask={vi.fn<() => void>()}
		/>,
	);
	expect(
		screen.getByRole("button", { name: /Show the list\. A stop did not go through$/ }),
	).toBeInTheDocument();
});

it("folds the finished under Completed while some work, and remembers it per chat", async () => {
	const agents: ObservedAgent[] = [
		agent,
		{ ...agent, id: "b", name: "Reviewer", status: "failed" },
		{ ...agent, id: "c", name: "Tester", status: "completed" },
	];
	const list = (chatId: string) => (
		<SubagentList chatId={chatId} agents={agents} onOpen={vi.fn<() => void>()} />
	);
	const first = render(list("chat-1"));
	const completed = screen.getByRole("button", { name: "Completed (2)" });
	expect(completed).toHaveAttribute("aria-expanded", "false");
	expect(screen.queryByText("Reviewer")).not.toBeInTheDocument();
	completed.focus();
	await userEvent.keyboard("{Enter}");
	expect(completed).toHaveAttribute("aria-expanded", "true");
	// Failed keeps its colour among the completed.
	expect(screen.getByText("failed")).toHaveClass("text-destructive");
	first.unmount();
	const again = render(list("chat-1"));
	expect(screen.getByRole("button", { name: "Completed (2)" })).toHaveAttribute(
		"aria-expanded",
		"true",
	);
	again.unmount();
	render(list("chat-2"));
	expect(screen.getByRole("button", { name: "Completed (2)" })).toHaveAttribute(
		"aria-expanded",
		"false",
	);
});

it("opens Completed when nothing works any more", () => {
	render(
		<TaskList
			tasks={[
				{ ...task, status: "completed" },
				{ ...task, id: "u", status: "stopped" },
			]}
			onOpen={vi.fn<() => void>()}
		/>,
	);
	expect(screen.getByRole("button", { name: "Completed (2)" })).toHaveAttribute(
		"aria-expanded",
		"true",
	);
	expect(screen.getAllByText("npm test")).toHaveLength(2);
});

it("still lists a stopped chat's subagents and tasks, interrupted, and opens them", async () => {
	const openAgent = vi.fn<(agent: ObservedAgent) => void>();
	const openTask = vi.fn<(task: ObservedTask) => void>();
	const stopped = { ...agent, status: "interrupted" };
	const log = { ...task, status: "interrupted", background: true };
	render(
		<ActivityBar
			chatId="stopped-chat"
			agents={[stopped]}
			tasks={[log]}
			onOpenAgent={openAgent}
			onOpenTask={openTask}
		/>,
	);
	await userEvent.click(
		screen.getByRole("button", { name: "1 subagent, finished. Show the list" }),
	);
	// Nothing at work: Completed is open, and nothing can be stopped.
	expect(screen.getByRole("button", { name: "Completed (1)" })).toHaveAttribute(
		"aria-expanded",
		"true",
	);
	expect(screen.getByText("interrupted")).toBeInTheDocument();
	expect(screen.queryByRole("button", { name: /^Stop/ })).not.toBeInTheDocument();
	await userEvent.click(screen.getByTitle("Show Explorer's conversation"));
	expect(openAgent).toHaveBeenCalledWith(stopped);
	await userEvent.click(screen.getByRole("button", { name: /background task.*Show the list/ }));
	await userEvent.click(screen.getByText("npm test"));
	expect(openTask).toHaveBeenCalledWith(log);
});
