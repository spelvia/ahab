import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";

import type { Task } from "@/shared/api/generated/ahab.schemas";

/** How long a moved row or card stays marked; its colour fades in and out in 150ms. */
const MARKED = 1200;
/** A move not seen by then (it failed) is forgotten. */
const WAIT = 10_000;

interface Move {
	/** Where the task was: its status, priority, Module and board, as `placeOf` says. */
	from: string;
	/** The first task showing at the top, and how far below the top it was. */
	anchor?: { id: string; top: number };
	/** Every scroller's position: the window's, the board's, each column's. */
	scrolls: [HTMLElement, number, number][];
	/** What a polite live region says once it has moved, if anything. */
	announce?: (task: Task | undefined) => string | undefined;
	until: number;
}

/**
 * Keeping your place as tasks move between groups and columns: a change
 * announced with `expect` keeps the view where it was (the same task at the
 * top, the same columns in view), marks the moved row or card for a moment
 * if it shows, says where it went (`say`), and gives the focus back to it
 * if the focus was lost as it moved.
 */
export function useKeptPlace({
	main,
	say,
	items,
	placeOf,
}: {
	main: RefObject<HTMLElement | null>;
	/** Says it in a polite live region. */
	say: (text: string) => void;
	items: readonly Task[];
	/** Where a task shows, as a string that changes as it moves. */
	placeOf: (task: Task) => string;
}) {
	const moves = useRef(new Map<string, Move>());
	const place = useRef(placeOf);
	const speak = useRef(say);
	useLayoutEffect(() => {
		place.current = placeOf;
		speak.current = say;
	});

	const expect = useCallback(
		(task: Task, announce?: Move["announce"]) => {
			const box = main.current;
			if (!box) return;
			moves.current.set(task.id, {
				from: place.current(task),
				anchor: topTask(box, task.id),
				scrolls: scrollers(box).map((node) => [node, node.scrollTop, node.scrollLeft]),
				announce,
				until: Date.now() + WAIT,
			});
		},
		[main],
	);

	useLayoutEffect(() => {
		const box = main.current;
		if (!box) return;
		for (const [id, move] of moves.current) {
			const task = items.find((item) => item.id === id);
			if (Date.now() > move.until) {
				moves.current.delete(id);
				continue;
			}
			// Not moved yet: its change is still on its way.
			if (task && place.current(task) === move.from) continue;
			moves.current.delete(id);
			keep(box, move);
			const text = move.announce?.(task);
			if (text) speak.current(text);
			if (!task) continue;
			const node = box.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(id)}"]`);
			if (!node) continue;
			// The focus went with the row it was in: back to it, where it is now.
			if (!document.activeElement || document.activeElement === document.body)
				node.querySelector<HTMLElement>("[data-task-open]")?.focus({ preventScroll: true });
			if (showing(box, node)) mark(node);
		}
	}, [items, main]);

	return expect;
}

/** The first task (not `moving`) whose row or card shows at the top of `box`. */
function topTask(box: HTMLElement, moving: string) {
	const top = box.getBoundingClientRect().top;
	for (const node of box.querySelectorAll<HTMLElement>("[data-task-id]")) {
		const id = node.dataset.taskId;
		if (!id || id === moving) continue;
		const rect = node.getBoundingClientRect();
		if (rect.bottom > top) return { id, top: rect.top - top };
	}
	return undefined;
}

/** The scrollers in `box`, itself first: the board and its columns. */
function scrollers(box: HTMLElement) {
	return [box, ...box.querySelectorAll<HTMLElement>("[data-board], [data-column-tasks]")];
}

/** Puts the view back: each scroller where it was, then the top task where it was. */
function keep(box: HTMLElement, move: Move) {
	for (const [node, top, left] of move.scrolls) {
		if (!node.isConnected) continue;
		if (node.scrollTop !== top) node.scrollTop = top;
		if (node.scrollLeft !== left) node.scrollLeft = left;
	}
	if (!move.anchor) return;
	const anchor = box.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(move.anchor.id)}"]`);
	// Only in the window's own scroll: a board's columns scroll themselves.
	if (!anchor || anchor.closest("[data-column-tasks]")) return;
	const shift =
		anchor.getBoundingClientRect().top - box.getBoundingClientRect().top - move.anchor.top;
	if (shift) box.scrollTop += shift;
}

function showing(box: HTMLElement, node: HTMLElement) {
	const outer = box.getBoundingClientRect();
	const rect = node.getBoundingClientRect();
	return (
		rect.bottom > outer.top &&
		rect.top < outer.bottom &&
		rect.right > outer.left &&
		rect.left < outer.right
	);
}

/** Marks a moved row or card for a moment (a colour, no motion). */
function mark(node: HTMLElement) {
	node.dataset.moved = "";
	setTimeout(() => delete node.dataset.moved, MARKED);
}

/** The task a row's or card's element belongs to. */
function owner(node: HTMLElement) {
	return node.closest<HTMLElement>("[data-task-id]")?.dataset.taskId ?? null;
}

/**
 * One tab stop for the tasks (a roving tabindex): only the row or card last
 * focused (at first, the first) is in the Tab order; the arrows and `j`/`k`
 * move among the rest.
 */
export function useRovingTasks(main: RefObject<HTMLElement | null>) {
	const current = useRef<string | null>(null);
	useLayoutEffect(() => {
		const box = main.current;
		if (!box) return;
		const rove = () => {
			const items = [...box.querySelectorAll<HTMLElement>("[data-task-id] [data-task-open]")];
			const stop = items.find((node) => owner(node) === current.current) ?? items[0];
			for (const node of items) node.tabIndex = node === stop ? 0 : -1;
		};
		rove();
		const focused = (event: FocusEvent) => {
			const node = event.target as HTMLElement;
			if (!node.matches?.("[data-task-id] [data-task-open]")) return;
			current.current = owner(node);
			rove();
		};
		// Rows come and go as tasks change: the stop follows.
		const observer = new MutationObserver(rove);
		observer.observe(box, { childList: true, subtree: true });
		box.addEventListener("focusin", focused);
		return () => {
			observer.disconnect();
			box.removeEventListener("focusin", focused);
		};
	}, [main]);
}
