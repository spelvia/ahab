import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	STOP_WAIT_MS,
	useFollowEnd,
	useSideWorkStops,
	useSubagentTrail,
} from "@/modules/sessions/chat/hooks";
import { stopOutcome } from "@/modules/sessions/chat/model";
import { toast } from "@/shared/ui/toast";
import { mockServer } from "@/testing/mock-server";

vi.mock("@/shared/ui/toast", () => ({ toast: vi.fn<(message: string) => void>() }));

afterEach(() => vi.useRealTimers());

function mount(chat: string, statuses: Record<string, string>) {
	const query = new QueryClient();
	const wrapper = ({ children }: PropsWithChildren) => (
		<QueryClientProvider client={query}>{children}</QueryClientProvider>
	);
	return renderHook(
		({ now }: { now: Record<string, string> }) => useSideWorkStops(chat, (id) => now[id]),
		{ wrapper, initialProps: { now: statuses } },
	);
}

function receipts(
	chat: string,
	answers: Record<string, { disposition: string; message?: string }>,
) {
	mockServer.use(
		http.post(`*/api/v1/chats/${chat}/stop-work`, async ({ request }) => {
			const { id } = (await request.json()) as { id: string };
			return HttpResponse.json(answers[id]);
		}),
	);
}

it("reads every provider answer to a stop", () => {
	expect(stopOutcome("requested")).toBe("stopping");
	expect(stopOutcome("accepted")).toBe("stopping");
	expect(stopOutcome("unconfirmed")).toBe("stopping");
	expect(stopOutcome("confirmed")).toBe("stopped");
	expect(stopOutcome("alreadyFinished")).toBe("finished");
	expect(stopOutcome("notRunning")).toBe("finished");
	expect(stopOutcome("rejected")).toBe("rejected");
	expect(stopOutcome("somethingNewer")).toBe("stopping");
});

it("keeps each accepted stop stopping until its agent reports it, separately", async () => {
	const chat = "stops";
	receipts(chat, {
		a: { disposition: "accepted" },
		b: { disposition: "rejected", message: "It is busy" },
		c: { disposition: "unconfirmed" },
	});
	const statuses = { a: "running", b: "running", c: "running" };
	const hook = mount(chat, statuses);
	await act(async () => {
		hook.result.current.stop("agent", "a", "Explorer");
		hook.result.current.stop("task", "b", "npm test");
		hook.result.current.stop("task", "c", "cargo build");
	});
	await vi.waitFor(() => expect(hook.result.current.stops.b?.phase).toBe("failed"));
	expect(hook.result.current.stops).toEqual({
		a: { phase: "stopping", unconfirmed: false },
		b: { phase: "failed", message: "It is busy" },
		c: { phase: "stopping", unconfirmed: true },
	});
	// A stop that failed is said, not only shown in the closed list.
	expect(toast).toHaveBeenCalledWith("The agent would not stop npm test: It is busy");
	// The agent reports a stopped: only it settles.
	hook.rerender({ now: { ...statuses, a: "stopped" } });
	expect(hook.result.current.stops.a).toBeUndefined();
	expect(hook.result.current.stops.c?.phase).toBe("stopping");
});

it("gives up waiting after a while, so it can be stopped again", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	const chat = "slow-stop";
	receipts(chat, { a: { disposition: "accepted" } });
	const hook = mount(chat, { a: "running" });
	await act(async () => hook.result.current.stop("agent", "a", "Explorer"));
	await vi.waitFor(() =>
		expect(hook.result.current.stops.a).toEqual({ phase: "stopping", unconfirmed: false }),
	);
	act(() => vi.advanceTimersByTime(STOP_WAIT_MS));
	expect(hook.result.current.stops.a).toEqual({ phase: "timedOut" });
	expect(toast).toHaveBeenCalledWith(
		"Explorer still runs: the agent has not reported it stopped. Stop it again, or wait.",
	);
});

/** A conversation's scrolled view, following its end. */
function View({ hold = false }: { hold?: boolean }) {
	const { ref, followingRef, readUpRef, scrolled } = useFollowEnd(() => hold);
	return (
		<div
			ref={ref}
			data-testid="view"
			onWheel={() => {
				followingRef.current = false;
				readUpRef.current = true;
			}}
			onScroll={(event) => scrolled(event.currentTarget)}
		>
			<div />
		</div>
	);
}

describe("following the end of a conversation", () => {
	// jsdom lays nothing out: the view's sizes, and its observers, are the test's.
	let resized: (() => void) | undefined;
	let seen: ((shown: boolean) => void) | undefined;
	beforeEach(() => {
		vi.stubGlobal(
			"ResizeObserver",
			class {
				constructor(callback: () => void) {
					resized = callback;
				}
				observe() {}
				disconnect() {}
			},
		);
		vi.stubGlobal(
			"IntersectionObserver",
			class {
				constructor(callback: (records: { isIntersecting: boolean }[]) => void) {
					seen = (shown) => callback([{ isIntersecting: shown }]);
				}
				observe() {}
				disconnect() {}
			},
		);
		vi.stubGlobal("requestAnimationFrame", (frame: () => void) => {
			frame();
			return 0;
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	function mountView(hold = false) {
		const shown = render(<View hold={hold} />);
		const view = shown.getByTestId("view");
		let height = 1000;
		Object.defineProperty(view, "scrollHeight", { get: () => height });
		Object.defineProperty(view, "clientHeight", { get: () => 200 });
		return {
			view,
			grow: (by: number) => {
				height += by;
				act(() => resized?.());
			},
			scrollTo: (top: number) => {
				view.scrollTop = top;
				act(() => view.dispatchEvent(new Event("scroll")));
			},
			readUp: (top: number) => {
				act(() => view.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true })));
				view.scrollTop = top;
				act(() => view.dispatchEvent(new Event("scroll")));
			},
			show: (now: boolean) => act(() => seen?.(now)),
		};
	}

	it("opens at the end and stays there as the content grows", () => {
		const chat = mountView();
		chat.show(true);
		expect(chat.view.scrollTop).toBe(1000);
		chat.grow(300);
		expect(chat.view.scrollTop).toBe(1300);
	});

	it("stays where the reader scrolled up to, as the content grows", () => {
		const chat = mountView();
		chat.show(true);
		chat.readUp(200);
		chat.grow(300);
		expect(chat.view.scrollTop).toBe(200);
	});

	it("follows again once the reader is back at the end, whatever moves it later", () => {
		const chat = mountView();
		chat.show(true);
		chat.readUp(200);
		chat.scrollTo(800);
		// A row laid out late moves the view up a little: not the reader.
		chat.scrollTo(500);
		chat.grow(300);
		expect(chat.view.scrollTop).toBe(1300);
	});

	it("lands at the end when shown again, even scrolled up before", () => {
		const chat = mountView();
		chat.show(true);
		chat.readUp(200);
		chat.show(false);
		// Hidden, its scroll position is lost.
		chat.view.scrollTop = 0;
		chat.show(true);
		expect(chat.view.scrollTop).toBe(1000);
		chat.grow(300);
		expect(chat.view.scrollTop).toBe(1300);
	});

	it("stays put when shown while a search is about to show a message", () => {
		const chat = mountView(true);
		chat.view.scrollTop = 0;
		chat.show(true);
		expect(chat.view.scrollTop).toBe(0);
	});
});

it("keeps the subagents a chat shows, by chat, after it is mounted again", () => {
	const first = renderHook(() => useSubagentTrail("chat-1"));
	act(() => first.result.current[1](["a", "b"]));
	first.unmount();
	expect(renderHook(() => useSubagentTrail("chat-1")).result.current[0]).toEqual(["a", "b"]);
	const other = renderHook(() => useSubagentTrail("chat-2"));
	expect(other.result.current[0]).toEqual([]);
	const again = renderHook(() => useSubagentTrail("chat-1"));
	act(() => again.result.current[1]([]));
	expect(again.result.current[0]).toEqual([]);
});

it("cuts a kept trail at a subagent no longer observed, once the observation loads", () => {
	const first = renderHook(() => useSubagentTrail("chat-3"));
	act(() => first.result.current[1](["a", "gone", "c"]));
	first.unmount();
	const again = renderHook(({ known }) => useSubagentTrail("chat-3", known), {
		initialProps: { known: undefined as ReadonlySet<string> | undefined },
	});
	// Not loaded yet: kept as it was.
	expect(again.result.current[0]).toEqual(["a", "gone", "c"]);
	again.rerender({ known: new Set(["a", "c"]) });
	expect(again.result.current[0]).toEqual(["a"]);
	// Later changes to what is observed leave the subagent shown alone.
	act(() => again.result.current[1](["a", "c"]));
	again.rerender({ known: new Set(["a"]) });
	expect(again.result.current[0]).toEqual(["a", "c"]);
});
