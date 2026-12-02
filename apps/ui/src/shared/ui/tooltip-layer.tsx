import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** How long the pointer rests before a tooltip shows; at once right after another. */
const DELAY = 450;
const WARM = 400;
/** Keys that move focus, and how soon after one the focus it brings shows a tooltip. */
const NAVIGATION_KEYS = new Set([
	"Tab",
	"ArrowUp",
	"ArrowDown",
	"ArrowLeft",
	"ArrowRight",
	"Home",
	"End",
	"F6",
]);
const NAVIGATION_MS = 300;
/** Space kept between a tooltip, its element and the window's edges. */
const GAP = 6;

/**
 * `title` text, and a keyboard shortcut at its end in brackets ("Toggle the
 * left sidebar (⌘B)", "Add to chat (Ctrl+L)"), as the shortcut's keys.
 */
export function tooltipParts(text: string): { label: string; keys: string[] } {
	const found = /^(.*?)\s*\(([^()]*?(?:⌘|⇧|⌥|⌃|Ctrl|Alt|Shift|Cmd|Meta)[^()]*)\)$/su.exec(text);
	if (!found?.[1] || !found[2]) return { label: text, keys: [] };
	const shortcut = found[2].trim();
	// "Ctrl+Shift+L" is three keys; "⇧⌘L" one chip, as macOS writes it.
	const keys = shortcut.includes("+") ? shortcut.split("+").map((key) => key.trim()) : [shortcut];
	return { label: found[1], keys: keys.filter(Boolean) };
}

/** The element an event is on that has a tooltip: a `title`, or the one shown now. */
function owner(node: EventTarget | null, shown: Element | null): Element | null {
	if (!(node instanceof Element)) return null;
	if (shown?.contains(node)) return shown;
	return node.closest("[title]:not(iframe)");
}

/**
 * Ahab's tooltips, for the whole app: every element with a `title` shows
 * this instead of the browser's box (the attribute stays, for screen readers
 * and for React; it is only borrowed while the tooltip shows), after a short rest of the pointer (at
 * once when moving between neighbours), or on keyboard focus. Above the
 * element, or below it when there is no room; kept inside the window. Not
 * on touch screens, which have no hover. Mounted once.
 */
export function TooltipLayer() {
	const [tip, setTip] = useState<{ text: string; rect: DOMRect } | null>(null);
	const box = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (typeof window === "undefined") return;
		// The element whose tooltip shows (or is about to), and its `title`:
		// borrowed while it does, so the browser's own box never shows, and
		// given back after, so React's attribute stays React's.
		let target: Element | null = null;
		let title = "";
		let timer: ReturnType<typeof setTimeout> | undefined;
		let hidden = 0;
		const hide = () => {
			clearTimeout(timer);
			if (target) {
				hidden = Date.now();
				// Unless React set a new one meanwhile.
				if (!target.hasAttribute("title")) target.setAttribute("title", title);
			}
			target = null;
			setTip(null);
		};
		const show = (element: Element, now = false) => {
			const text = element.getAttribute("title");
			if (!text?.trim()) return;
			target = element;
			title = text;
			element.removeAttribute("title");
			const wait = now || Date.now() - hidden < WARM ? 0 : DELAY;
			timer = setTimeout(() => {
				if (target === element && element.isConnected)
					setTip({ text, rect: element.getBoundingClientRect() });
			}, wait);
		};
		const over = (event: PointerEvent) => {
			if (event.pointerType === "touch") return;
			const element = owner(event.target, target);
			if (element === target) return;
			hide();
			if (element) show(element);
		};
		const out = (event: PointerEvent) => {
			// Left the window.
			if (!event.relatedTarget) hide();
		};
		// Keys that move focus: a tooltip shows on focus they bring, not on
		// focus a script hands back (after Escape closes a menu, say).
		let navigated = 0;
		const focus = (event: FocusEvent) => {
			const element = event.target;
			if (
				element instanceof Element &&
				element.hasAttribute("title") &&
				element.matches(":focus-visible") &&
				Date.now() - navigated < NAVIGATION_MS
			) {
				hide();
				show(element, true);
			}
		};
		// Out of the way (a click, Escape, scrolling), but still borrowed: it
		// shows again only once the pointer has been elsewhere.
		const dismiss = () => {
			clearTimeout(timer);
			setTip(null);
		};
		const key = (event: KeyboardEvent) => {
			if (event.key === "Escape") dismiss();
			navigated = NAVIGATION_KEYS.has(event.key) ? Date.now() : 0;
		};
		document.addEventListener("pointerover", over);
		document.addEventListener("pointerout", out);
		document.addEventListener("pointerdown", dismiss, true);
		document.addEventListener("focusin", focus);
		document.addEventListener("focusout", dismiss);
		document.addEventListener("keydown", key, true);
		window.addEventListener("scroll", dismiss, true);
		window.addEventListener("blur", hide);
		return () => {
			hide();
			document.removeEventListener("pointerover", over);
			document.removeEventListener("pointerout", out);
			document.removeEventListener("pointerdown", dismiss, true);
			document.removeEventListener("focusin", focus);
			document.removeEventListener("focusout", dismiss);
			document.removeEventListener("keydown", key, true);
			window.removeEventListener("scroll", dismiss, true);
			window.removeEventListener("blur", hide);
		};
	}, []);

	// Placed once its size is known: centred on the element, above it unless
	// there is no room, inside the window.
	useLayoutEffect(() => {
		const element = box.current;
		if (!element || !tip) return;
		const { width, height } = element.getBoundingClientRect();
		const { rect } = tip;
		const above = rect.top - height - GAP >= GAP;
		const top = above ? rect.top - height - GAP : rect.bottom + GAP;
		const left = Math.min(
			Math.max(GAP, rect.left + rect.width / 2 - width / 2),
			window.innerWidth - width - GAP,
		);
		element.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
		element.dataset.side = above ? "top" : "bottom";
		element.style.visibility = "visible";
	}, [tip]);

	if (!tip || typeof document === "undefined") return null;
	const { label, keys } = tooltipParts(tip.text);
	return createPortal(
		<div
			ref={box}
			role="tooltip"
			style={{ visibility: "hidden" }}
			className="bg-foreground text-background animate-in fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-1 data-[side=top]:slide-in-from-bottom-1 pointer-events-none fixed top-0 left-0 z-[200] flex max-w-xs items-center gap-2 rounded-md px-2.5 py-1.5 text-xs leading-snug whitespace-pre-line shadow-md duration-100"
		>
			<span className="min-w-0 text-pretty">{label}</span>
			{keys.length ? (
				<span className="flex shrink-0 items-center gap-0.5">
					{keys.map((name) => (
						<kbd
							key={name}
							className="border-background/25 bg-background/10 rounded border px-1 font-sans text-[0.6875rem] leading-4"
						>
							{name}
						</kbd>
					))}
				</span>
			) : null}
		</div>,
		document.body,
	);
}
