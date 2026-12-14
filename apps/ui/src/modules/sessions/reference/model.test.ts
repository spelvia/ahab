import { describe, expect, it } from "vitest";

import { splitReferences } from "@/modules/sessions/reference/model";
import {
	chatQuote,
	QUOTE_AGENT,
	QUOTE_USER,
	referenceLabel,
	toWire,
} from "@/shared/chat-context/model";

describe("splitReferences", () => {
	it("reads back what the server sends", () => {
		const sent = [
			"Why is this slow?",
			"",
			"Context: src/join.rs, lines 40–58 (changed on disk since it was selected)",
			"````rust",
			"let a = 1;",
			"```nested```",
			"````",
			"",
			"Context: README.md (the whole file)",
			"",
			"Context: the diff of src/a.rs, line 3",
			"```diff",
			"+ added",
			"```",
			"",
			"Context: terminal output from cargo test",
			"```text",
			"1 failed",
			"```",
			"",
			"Context: search results for join",
			"```text",
			"src/a.rs:1: join",
			"```",
		].join("\n");
		const { text, references } = splitReferences(sent);
		expect(text).toBe("Why is this slow?");
		expect(references).toEqual([
			{
				kind: "lines",
				path: "src/join.rs",
				startLine: 40,
				endLine: 58,
				stale: true,
				text: "let a = 1;\n```nested```",
			},
			{ kind: "file", path: "README.md", stale: false, text: undefined },
			{
				kind: "diffHunk",
				path: "src/a.rs",
				startLine: 3,
				endLine: 3,
				stale: false,
				text: "+ added",
			},
			{ kind: "terminalOutput", label: "cargo test", stale: false, text: "1 failed" },
			{ kind: "searchResults", label: "join", stale: false, text: "src/a.rs:1: join" },
		]);
	});

	it("reads back a fork's chat history", () => {
		const { text, references } = splitReferences(
			"Go on\n\nContext: chat history from Fix the join\n```markdown\n## You\n\nHi\n```",
		);
		expect(text).toBe("Go on");
		expect(references).toEqual([
			{ kind: "chatHistory", stale: false, label: "Fix the join", text: "## You\n\nHi" },
		]);
	});

	it("reads a message of context only", () => {
		const { text, references } = splitReferences("Context: a.txt, line 3\n```txt\nx\n```");
		expect(text).toBe("");
		expect(references).toHaveLength(1);
	});

	it("leaves a message that only looks like it alone", () => {
		for (const message of [
			"Context: see below\nand more words",
			"Hello\n\nContext: a.rs, line 1\n```rs\nnever closed",
			"Plain text",
		]) {
			expect(splitReferences(message)).toEqual({ text: message, references: [] });
		}
	});
});

describe("a review comment sent to a chat", () => {
	it("reads back as its comment, file and lines", () => {
		const message =
			"Please fix these.\n\nContext: a review comment on app/src/x.ts, lines 3–5: “Rename this: it reads badly”\n```diff\n-a\n+b\n```";
		const { text, references } = splitReferences(message);
		expect(text).toBe("Please fix these.");
		expect(references).toEqual([
			{
				kind: "reviewComment",
				stale: false,
				label: "Rename this: it reads badly",
				path: "app/src/x.ts",
				startLine: 3,
				endLine: 5,
				text: "-a\n+b",
			},
		]);
	});
});

describe("a task given to an agent", () => {
	it("reads back as its number, title, purpose and ID, the body hidden", () => {
		// As the server's `a_task_says_its_number_title_purpose_and_id_then_its_body` renders it.
		const message =
			"Mind the tests.\n\nContext: task #22 “Fix the join now”, to work on (ID 0190f5a3-7c1e-7d2a-9b4f-2a1c3d4e5f60)\n```markdown\nWork on task #22. Use the ahab tasks CLI to read and update it.\n\nFix the join\n```";
		const { text, references } = splitReferences(message);
		expect(text).toBe("Mind the tests.");
		expect(references).toEqual([
			{
				kind: "task",
				stale: false,
				taskNumber: 22,
				label: "Fix the join now",
				taskId: "0190f5a3-7c1e-7d2a-9b4f-2a1c3d4e5f60",
				taskPurpose: "work",
				text: "Work on task #22. Use the ahab tasks CLI to read and update it.\n\nFix the join",
			},
		]);
	});

	it("reads a task sent alone, its purpose unsaid", () => {
		const { text, references } = splitReferences(
			"Context: task #3 “A “quoted” title” (ID 0190f5a3-7c1e-7d2a-9b4f-2a1c3d4e5f60)\n```markdown\nRefine it\n```",
		);
		expect(text).toBe("");
		expect(references).toEqual([
			{
				kind: "task",
				stale: false,
				taskNumber: 3,
				label: "A “quoted” title",
				taskId: "0190f5a3-7c1e-7d2a-9b4f-2a1c3d4e5f60",
				text: "Refine it",
			},
		]);
	});

	it("leaves the old plain-text task brief as text", () => {
		const old =
			"Work on task #22. Use ahab tasks to read and update it.\n\nFix the join\n\nDetails";
		expect(splitReferences(old)).toEqual({ text: old, references: [] });
	});
});

describe("a quote from the chat", () => {
	it("reads back as who said it and what", () => {
		// As `crates/ahab/src/modules/sessions/reference/model.rs` renders it.
		const message =
			"Why this?\n\nContext: a quote from the agent in this chat\n```text\nUse a pool.\n```\n\nContext: a quote from the user in this chat\n```text\nKeep it short\n```\n\nContext: a quote from this chat\n```text\nx\n```";
		const { text, references } = splitReferences(message);
		expect(text).toBe("Why this?");
		expect(references).toEqual([
			{ kind: "chatQuote", stale: false, label: QUOTE_AGENT, text: "Use a pool." },
			{ kind: "chatQuote", stale: false, label: QUOTE_USER, text: "Keep it short" },
			{ kind: "chatQuote", stale: false, text: "x" },
		]);
	});

	it("goes to the API as its kind, text and speaker", () => {
		const quote = chatQuote("Use a pool.", "agent");
		expect(toWire(quote)).toMatchObject({
			kind: "chatQuote",
			text: "Use a pool.",
			label: QUOTE_AGENT,
			path: null,
		});
		expect(referenceLabel(quote)).toBe("Quote from the agent");
		expect(referenceLabel(chatQuote("Hi", "user"))).toBe("Quote from you");
	});
});
