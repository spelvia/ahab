import { describe, expect, it } from "vitest";

import { linkItem, type LinkProvider } from "@/modules/tasks/integration/model";

describe("linkItem", () => {
	it("leaves addresses as plain links", () => {
		expect(linkItem("https://github.com/example/app/issues/9")).toMatchObject({ kind: "link" });
		expect(linkItem("https://docs.example/guide/")).toEqual({
			kind: "link",
			key: "docs.example/guide",
			url: "https://docs.example/guide/",
		});
	});

	it("lets a provider recognise its items", () => {
		const tracker: LinkProvider = {
			id: "tracker",
			name: "Tracker",
			recognise: (url) => {
				const [, key] = /\/browse\/([A-Z]+-\d+)$/.exec(url.pathname) ?? [];
				return key ? { kind: "issue", key } : null;
			},
		};
		expect(linkItem("https://tracker.example/browse/AHAB-16", [tracker])).toEqual({
			provider: "tracker",
			providerName: "Tracker",
			kind: "issue",
			key: "AHAB-16",
			url: "https://tracker.example/browse/AHAB-16",
		});
	});
});
