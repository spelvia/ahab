import { describe, expect, it } from "vitest";

import { extensionOf, filterCount, NO_FILTERS, passes } from "@/modules/reviews/review/model";

const file = {
	repository: "api",
	path: "src/cache.ts",
	status: "modified",
	viewed: false,
	comments: 0,
};

describe("file filters", () => {
	it("names extensions in lower case, none for a dotfile or a bare name", () => {
		expect(extensionOf("src/Cache.TS")).toBe(".ts");
		expect(extensionOf("Makefile")).toBe("");
		expect(extensionOf("config/.env")).toBe("");
		expect(extensionOf("a/b.test.tsx")).toBe(".tsx");
	});

	it("lets every file through with none on, and each filter narrows", () => {
		expect(passes(NO_FILTERS, file)).toBe(true);
		expect(passes({ ...NO_FILTERS, repositories: ["web"] }, file)).toBe(false);
		expect(passes({ ...NO_FILTERS, repositories: ["web", "api"] }, file)).toBe(true);
		expect(passes({ ...NO_FILTERS, extensions: [".rs"] }, file)).toBe(false);
		expect(passes({ ...NO_FILTERS, statuses: ["added"] }, file)).toBe(false);
		expect(passes({ ...NO_FILTERS, commented: true }, file)).toBe(false);
		expect(passes({ ...NO_FILTERS, commented: true }, { ...file, comments: 2 })).toBe(true);
		expect(passes({ ...NO_FILTERS, unviewed: true }, { ...file, viewed: true })).toBe(false);
		expect(filterCount({ ...NO_FILTERS, extensions: [".ts", ".md"], unviewed: true })).toBe(3);
	});
});
