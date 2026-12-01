import { describe, expect, it } from "vitest";

import { compareVersions, grouped, releaseOf, sorted } from "@/modules/platform/release/model";

const notes = (version: string, current = false) => ({ version, notes: "", current });

describe("the changelog's order and groups", () => {
	it("orders versions as semver does", () => {
		const versions = ["0.1.0", "0.1.0-rc.10", "0.1.1-rc.1", "0.1.0-rc.2", "0.2.0", "0.1.0-rc.1"];
		expect(versions.toSorted(compareVersions)).toEqual([
			"0.1.0-rc.1",
			"0.1.0-rc.2",
			"0.1.0-rc.10",
			"0.1.0",
			"0.1.1-rc.1",
			"0.2.0",
		]);
		expect(releaseOf("0.1.0-rc.2")).toBe("0.1.0");
	});

	it("sorts newest or oldest first", () => {
		const items = [notes("0.1.0-rc.1"), notes("0.1.0-rc.2")];
		expect(sorted(items, "newest").map((item) => item.version)).toEqual([
			"0.1.0-rc.2",
			"0.1.0-rc.1",
		]);
		expect(sorted(items, "oldest").map((item) => item.version)).toEqual([
			"0.1.0-rc.1",
			"0.1.0-rc.2",
		]);
	});

	it("groups candidates under the release they lead to", () => {
		const groups = grouped(
			[notes("0.1.0-rc.1"), notes("0.1.0"), notes("0.1.1-rc.1", true), notes("0.1.0-rc.2")],
			"newest",
		);
		expect(groups.map((group) => [group.release, group.released, group.current])).toEqual([
			["0.1.1", false, true],
			["0.1.0", true, false],
		]);
		expect(groups[1]!.items.map((item) => item.version)).toEqual([
			"0.1.0",
			"0.1.0-rc.2",
			"0.1.0-rc.1",
		]);
		expect(grouped([notes("0.1.0-rc.2"), notes("0.1.1")], "oldest").map((g) => g.release)).toEqual([
			"0.1.0",
			"0.1.1",
		]);
	});
});
