import { describe, expect, it } from "vitest";

import {
	agentMark,
	everythingMark,
	flipAgent,
	flipEverything,
	flipSession,
	isPicked,
	NOTHING,
	pickedCount,
	toSelections,
	totalPicked,
} from "@/modules/sessions/import/model";

const agents = [
	{ agent: "claude-code", importable: 40 },
	{ agent: "codex", importable: 3 },
	// Everything of it is in Ahab already.
	{ agent: "pi", importable: 0 },
];

describe("choosing sessions to import", () => {
	it("chooses single sessions", () => {
		const pick = flipSession(flipSession(NOTHING, "a"), "b");
		expect(isPicked(pick, "a")).toBe(true);
		expect(pickedCount(pick, 40)).toBe(2);
		expect(agentMark(pick, 40)).toBe("some");
		expect(agentMark(flipSession(pick, "a"), 2)).toBe("some");
		expect(agentMark(flipSession(flipSession(pick, "a"), "b"), 40)).toBe("none");
	});

	it("chooses an agent's every session, pages not seen too, but some", () => {
		const all = flipAgent(NOTHING, 40);
		expect(agentMark(all, 40)).toBe("all");
		expect(isPicked(all, "on-page-9")).toBe(true);
		const butOne = flipSession(all, "a");
		expect(isPicked(butOne, "a")).toBe(false);
		expect(pickedCount(butOne, 40)).toBe(39);
		expect(agentMark(butOne, 40)).toBe("some");
		// Partly chosen, the agent's checkbox chooses all of it again.
		expect(agentMark(flipAgent(butOne, 40), 40)).toBe("all");
		expect(flipAgent(all, 40)).toBe(NOTHING);
		// Every session chosen one by one counts as all of them.
		expect(agentMark(flipSession(flipSession(NOTHING, "x"), "y"), 2)).toBe("all");
	});

	it("chooses every agent's sessions at once", () => {
		expect(everythingMark({}, agents)).toBe("none");
		const everything = flipEverything({}, agents);
		expect(everythingMark(everything, agents)).toBe("all");
		expect(totalPicked(everything, agents)).toBe(43);
		// An agent with nothing left to import is not chosen.
		expect(everything.pi).toBeUndefined();
		const some = { ...everything, codex: flipSession(everything.codex!, "c1") };
		expect(everythingMark(some, agents)).toBe("some");
		expect(everythingMark(flipEverything(some, agents), agents)).toBe("all");
		expect(flipEverything(everything, agents)).toEqual({});
	});

	it("sends the picks as rules, without agents with none", () => {
		const picks = {
			"claude-code": flipSession(flipAgent(NOTHING, 40), "a"),
			codex: flipSession(NOTHING, "c1"),
			pi: NOTHING,
		};
		expect(toSelections(picks, agents)).toEqual([
			{ agent: "claude-code", all: true, except: ["a"] },
			{ agent: "codex", all: false, ids: ["c1"] },
		]);
	});
});
