import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { readTaskOutput } from "@/modules/sessions/chat/api";
import { filterLines, TaskLog } from "@/modules/sessions/chat/components/task-log";
import { logRendering, stripAnsi } from "@/modules/sessions/chat/components/terminal-output";

vi.mock("@/modules/sessions/chat/api", () => ({
	readTaskOutput: vi.fn<typeof readTaskOutput>(),
}));

describe("logRendering", () => {
	it("keeps text without escapes plain", () => {
		expect(logRendering("a\nb")).toEqual({ mode: "plain", text: "a\nb" });
	});

	it("colours only the tail of a long log, from a line start", () => {
		const text = "\u001b[31mred\u001b[0m old\n" + "x".repeat(20) + "\nnew \u001b[32mok\u001b[0m";
		expect(logRendering(text, 15)).toEqual({
			mode: "ansi",
			head: "red old\n" + "x".repeat(20) + "\n",
			tail: "new \u001b[32mok\u001b[0m",
		});
		expect(logRendering("\u001b[1mx", 15)).toEqual({ mode: "ansi", head: "", tail: "\u001b[1mx" });
	});

	it("strips colour, cursor and title escapes", () => {
		expect(stripAnsi("\u001b[1;31ma\u001b[0m\u001b[2K\u001b]0;title\u0007b")).toBe("ab");
	});
});

describe("filterLines", () => {
	it("keeps matching lines, case-insensitively", () => {
		expect(filterLines("Error one\nok\nerror two", "ERROR")).toBe("Error one\nerror two");
		expect(filterLines("a\nb", "")).toBe("a\nb");
		expect(filterLines("a\nb", "z")).toBeNull();
	});
});

describe("TaskLog", () => {
	it("reads ahead a bounded amount and goes on when asked", async () => {
		const read = vi.mocked(readTaskOutput);
		let page = 0;
		read.mockImplementation(async () => {
			page++;
			return {
				text: "y".repeat(65_536),
				eof: false,
				nextCursor: String(page),
				availability: "complete",
			} as never;
		});
		render(
			<TaskLog
				chatId="c"
				task={{ id: "t", kind: { type: "command", command: "make" }, status: "completed" }}
				onClose={() => {}}
			/>,
		);
		const more = await screen.findByRole("button", { name: "Read more" });
		expect(read).toHaveBeenCalledTimes(8);
		await userEvent.click(more);
		await screen.findByRole("button", { name: "Read more" });
		await waitFor(() => expect(read).toHaveBeenCalledTimes(16));
	});

	it("shows the command once, in its block, under a short title", async () => {
		vi.mocked(readTaskOutput).mockResolvedValue({
			text: "",
			eof: true,
			availability: "complete",
		} as never);
		const command = "/bin/zsh -lc 'set -e\ncd app\npnpm test --filter ui'";
		const { rerender } = render(
			<TaskLog
				chatId="c"
				task={{ id: "t", kind: { type: "command", command }, status: "running" }}
				onClose={() => {}}
			/>,
		);
		const dialog = screen.getByRole("dialog", { name: /^Background task/ });
		expect(dialog).toHaveAccessibleDescription("The command it runs and its output.");
		expect(screen.getByRole("heading")).not.toHaveTextContent("pnpm");
		expect(screen.queryByText("Show the full command")).not.toBeInTheDocument();
		const full = screen.getByRole("region", { name: "Command" });
		expect(full).toHaveTextContent("set -e");
		expect(full).toHaveTextContent("pnpm test --filter ui");
		expect(full).not.toHaveTextContent("zsh -lc");
		expect(screen.getAllByText(/pnpm test --filter ui/)).toHaveLength(1);
		expect(screen.getByRole("button", { name: /Copy.*command/i })).toBeInTheDocument();
		rerender(
			<TaskLog
				chatId="c"
				task={{
					id: "t",
					kind: { type: "command", command },
					status: "completed",
					description: "Run the UI tests",
				}}
				onClose={() => {}}
			/>,
		);
		expect(screen.getByRole("heading")).toHaveTextContent("Run the UI tests");
	});
});
