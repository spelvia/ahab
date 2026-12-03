import { describe, expect, it } from "vitest";

import { linkItem } from "@/modules/tasks/integration/model";

describe("linkItem", () => {
	it("knows GitHub issues and pull requests", () => {
		expect(linkItem("https://github.com/example/app/issues/9")).toMatchObject({
			provider: "github",
			kind: "issue",
			key: "example/app#9",
		});
		expect(linkItem("https://github.com/example/app/pull/42")).toMatchObject({
			kind: "review",
			key: "example/app#42",
		});
	});

	it("knows GitLab on any host by its /-/ paths", () => {
		expect(linkItem("https://code.example/group/sub/app/-/merge_requests/7")).toMatchObject({
			provider: "gitlab",
			kind: "review",
			key: "sub/app!7",
		});
		expect(linkItem("https://gitlab.com/g/p/-/issues/3")).toMatchObject({ key: "g/p#3" });
	});

	it("knows Jira issues by their key", () => {
		expect(linkItem("https://tracker.example/browse/AHAB-16")).toMatchObject({
			provider: "jira",
			key: "AHAB-16",
		});
	});

	it("leaves other addresses as plain links", () => {
		expect(linkItem("https://docs.example/guide/")).toEqual({
			kind: "link",
			key: "docs.example/guide",
			url: "https://docs.example/guide/",
		});
	});
});
