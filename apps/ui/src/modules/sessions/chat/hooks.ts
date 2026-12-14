import {
	type RefObject,
	useCallback,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

import { useMachines } from "@/modules/machines";
import { useStopWork } from "@/modules/sessions/chat/api";
import {
	active,
	improvesPrompts,
	type StopState,
	stopOutcome,
} from "@/modules/sessions/chat/model";
import { t } from "@/shared/i18n";
import { toast } from "@/shared/ui/toast";

/**
 * A message to show once its chat is open: a search found it. Only the
 * last asked for is kept; the conversation that holds it takes it.
 */
let wanted: { chatId: string; seq: number } | null = null;
const listeners = new Set<() => void>();

/** Asks the chat's conversation to scroll to its message `seq`, when shown. */
export function revealMessage(chatId: string, seq: number) {
	wanted = { chatId, seq };
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useWantedMessage(chatId: string | undefined) {
	const asked = useSyncExternalStore(subscribe, () => wanted);
	return asked?.chatId === chatId ? asked : null;
}

/**
 * Scrolls `list` to the message a search asked for in `chatId`, and marks
 * it for a moment, once its row (`data-seq`) is there; `version` changes
 * as rows arrive.
 */
export function useRevealedMessage(
	chatId: string | undefined,
	list: RefObject<HTMLElement | null>,
	version: unknown,
) {
	const asked = useWantedMessage(chatId);
	useEffect(() => {
		if (!chatId || !asked || asked.chatId !== chatId) return;
		const row = list.current?.querySelector<HTMLElement>(`[data-seq="${asked.seq}"]`);
		if (!row) return;
		wanted = null;
		for (const listener of listeners) listener();
		row.scrollIntoView({ block: "center" });
		row.dataset.revealed = "";
		setTimeout(() => delete row.dataset.revealed, 2_000);
		// `version` is what changes as rows arrive: then the row is looked for again.
		// oxlint-disable-next-line react/exhaustive-effect-dependencies
	}, [chatId, asked, list, version]);
}

/** How long a stop the agent accepted waits for it to report the work stopped. */
export const STOP_WAIT_MS = 20_000;

/**
 * Stopping a chat's subagents and background tasks, each on its own: a stop
 * the agent accepts shows "Stopping…" until the agent reports the work no
 * longer runs (`statusOf`), or a while passes; a refusal shows as an error
 * in its row; what is settled says so in a toast.
 */
export function useSideWorkStops(chatId: string, statusOf: (id: string) => string | undefined) {
	const stopWork = useStopWork().mutateAsync;
	const [stops, setStops] = useState<Readonly<Record<string, StopState>>>({});
	const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
	const names = useRef(new Map<string, string>());
	// Read by the timers, which outlive a render.
	const latest = useRef(stops);
	useEffect(() => {
		latest.current = stops;
	}, [stops]);
	const put = useCallback((id: string, state: StopState | undefined) => {
		const timer = timers.current.get(id);
		if (timer) clearTimeout(timer);
		timers.current.delete(id);
		if (state?.phase === "stopping")
			timers.current.set(
				id,
				setTimeout(() => {
					timers.current.delete(id);
					// Said where it is seen, not only in the list behind the chip.
					if (latest.current[id]?.phase === "stopping")
						toast(t("sessions:activity.stop.timedOut", { name: names.current.get(id) ?? "" }));
					setStops((all) =>
						all[id]?.phase === "stopping" ? { ...all, [id]: { phase: "timedOut" } } : all,
					);
				}, STOP_WAIT_MS),
			);
		setStops((all) => {
			if (!state) {
				if (!(id in all)) return all;
				const { [id]: _gone, ...rest } = all;
				return rest;
			}
			return { ...all, [id]: state };
		});
	}, []);
	useEffect(() => {
		const pending = timers.current;
		return () => {
			for (const timer of pending.values()) clearTimeout(timer);
		};
	}, []);
	// The agent reports it no longer runs: stopped (or finished meanwhile).
	// Its stop is over; it is said once, and its row shows no stop state.
	const settled = new Set(
		Object.keys(stops).filter((id) => {
			const status = statusOf(id);
			return status !== undefined && !active(status);
		}),
	);
	const settledKey = [...settled].join("\n");
	const said = useRef(new Set<string>());
	const announce = useEffectEvent((key: string) => {
		for (const id of key.split("\n")) {
			if (said.current.has(id)) continue;
			said.current.add(id);
			const timer = timers.current.get(id);
			if (timer) clearTimeout(timer);
			timers.current.delete(id);
			if (stops[id]?.phase === "stopping")
				toast(t("sessions:activity.stop.stopped", { name: names.current.get(id) ?? "" }));
		}
	});
	useEffect(() => {
		if (settledKey) announce(settledKey);
	}, [settledKey]);
	const shown = useMemo(() => {
		if (!settledKey) return stops;
		const gone = new Set(settledKey.split("\n"));
		return Object.fromEntries(Object.entries(stops).filter(([id]) => !gone.has(id)));
	}, [stops, settledKey]);
	const stop = useCallback(
		(type: "agent" | "task", id: string, name: string) => {
			names.current.set(id, name);
			said.current.delete(id);
			put(id, { phase: "stopping" });
			stopWork({ id: chatId, data: { type, id } }).then(
				(receipt) => {
					const outcome = stopOutcome(receipt.disposition);
					if (outcome === "rejected") {
						put(id, { phase: "failed", message: receipt.message ?? undefined });
						toast(
							receipt.message
								? t("sessions:activity.stop.rejectedBecause", { name, message: receipt.message })
								: t("sessions:activity.stop.rejected", { name }),
						);
					} else if (outcome === "stopping")
						put(id, { phase: "stopping", unconfirmed: receipt.disposition === "unconfirmed" });
					else {
						put(id, undefined);
						toast(
							t(
								outcome === "stopped"
									? "sessions:activity.stop.stopped"
									: "sessions:activity.stop.finished",
								{ name },
							),
						);
					}
				},
				(error: Error) => {
					put(id, { phase: "failed", message: error.message });
					toast(t("sessions:activity.stop.rejectedBecause", { name, message: error.message }));
				},
			);
		},
		[chatId, put, stopWork],
	);
	return { stops: shown, stop };
}

/** Within this of the end, a conversation is at its end and follows it. */
const AT_END_PX = 80;

/**
 * Following the end of a scrolled conversation: whatever changes its height
 * (text streaming in, a row laid out late) keeps it at the end, unless the
 * reader scrolled up to read. Back at the end, it follows again.
 *
 * Shown again (another tab or window was in front, another project), it
 * lands at the end: hidden, its scroll position was lost, and what was read
 * before is no longer where the reader looks. `hold` keeps it where it is
 * instead (a search is about to show a message).
 */
export function useFollowEnd(hold: () => boolean) {
	const following = useRef(true);
	// The reader's touch or pointer on the scroll bar, scrolling now.
	const reading = useRef(false);
	// The reader scrolled up (a wheel, keys): until back at the end.
	const readUp = useRef(false);
	const scroller = useRef<HTMLDivElement | null>(null);
	// What `hold` says now, for the observer to ask.
	const holdRef = useRef(hold);
	useLayoutEffect(() => {
		holdRef.current = hold;
	});
	/** Follows again, and goes to the end, there still as late rows settle. */
	const land = useCallback(() => {
		following.current = true;
		readUp.current = false;
		reading.current = false;
		const box = scroller.current;
		if (!box) return;
		const stick = () => {
			if (following.current && box.isConnected) box.scrollTop = box.scrollHeight;
		};
		stick();
		requestAnimationFrame(() => {
			stick();
			requestAnimationFrame(stick);
		});
	}, []);
	// Followed from when the view is mounted, each time: it can be mounted
	// again as the chat loads, and the new one is followed in its turn.
	const ref = useCallback(
		(box: HTMLDivElement | null) => {
			scroller.current = box;
			if (!box) return;
			const stick = () => {
				if (following.current) box.scrollTop = box.scrollHeight;
			};
			const resized = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(stick);
			// The content growing, and the view itself shrinking (the composer
			// growing, the window).
			if (box.firstElementChild) resized?.observe(box.firstElementChild);
			resized?.observe(box);
			// Shown, after being hidden (or for the first time): to the end.
			let shown = false;
			const seen =
				typeof IntersectionObserver === "undefined"
					? undefined
					: new IntersectionObserver((records) => {
							const now = records.at(-1)?.isIntersecting ?? shown;
							if (now && !shown && !holdRef.current()) land();
							shown = now;
						});
			seen?.observe(box);
			stick();
			return () => {
				resized?.disconnect();
				seen?.disconnect();
			};
		},
		[land],
	);
	/**
	 * After the view scrolled: at the end, it follows again; scrolled up by
	 * the reader, it stops. Content moving under it does not stop it.
	 * Returns how far from the end it is.
	 */
	const scrolled = useCallback((view: HTMLElement, paging = false) => {
		const below = view.scrollHeight - view.scrollTop - view.clientHeight;
		if (below < AT_END_PX && !paging) {
			following.current = true;
			readUp.current = false;
		} else if (reading.current || readUp.current) following.current = false;
		return below;
	}, []);
	return {
		followingRef: following,
		readingRef: reading,
		readUpRef: readUp,
		scrollerRef: scroller,
		ref,
		land,
		scrolled,
	};
}

/**
 * Which subagents a chat shows, from its own agent down, by chat: kept
 * while the app runs, so a chat shown again (another tab or window was in
 * front) is where it was left.
 */
const trails = new Map<string, readonly string[]>();
const trailListeners = new Set<() => void>();
const MAIN: readonly string[] = [];

function subscribeTrails(listener: () => void) {
	trailListeners.add(listener);
	return () => trailListeners.delete(listener);
}

/**
 * The subagents `chatId` shows (empty: its own conversation), and a way to
 * change them. `known` are the subagents observed now (`undefined` until the
 * observation loads): once it has, a trail kept from before is cut at the
 * first subagent no longer there, so a chat shown again never reopens on one.
 */
export function useSubagentTrail(chatId: string, known?: ReadonlySet<string>) {
	const trail = useSyncExternalStore(subscribeTrails, () => trails.get(chatId) ?? MAIN);
	const setTrail = useCallback(
		(agents: readonly string[]) => {
			if (agents.length) trails.set(chatId, agents);
			else trails.delete(chatId);
			for (const listener of trailListeners) listener();
		},
		[chatId],
	);
	// Checked once per showing: a subagent that leaves the observation while
	// it is shown stays shown.
	const checked = useRef<string | null>(null);
	useEffect(() => {
		if (!known || checked.current === chatId) return;
		checked.current = chatId;
		const kept = trails.get(chatId) ?? MAIN;
		const gone = kept.findIndex((id) => !known.has(id));
		if (gone !== -1) setTrail(kept.slice(0, gone));
	}, [chatId, known, setTrail]);
	return [trail, setTrail] as const;
}

/**
 * Why Improve prompt cannot run with `agent` on `machine`: an agent that
 * cannot be held to read-only (only Claude Code and Codex can), or a daemon
 * that is an older Ahab without it; `undefined` when it can (or while that
 * is unknown: the server then refuses with its own error).
 */
export function useImproveUnavailable(
	machine: string | undefined,
	agent: string | undefined,
): string | undefined {
	const machines = useMachines();
	if (agent && !improvesPrompts(agent)) return t("sessions:improve.unsupported");
	const found = machines.data?.items.find((item) => item.id === machine);
	return found?.missingMethods?.includes("chats.improvePrompt")
		? t("sessions:improve.outdated")
		: undefined;
}
