import { cn } from "cn";
import { ListOrdered } from "lucide-react";
import {
	type CSSProperties,
	type RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";

import { revealMessage } from "@/modules/sessions/chat/hooks";
import type { RailTurn } from "@/modules/sessions/chat/model";
import { formatDate, useTranslation } from "@/shared/i18n";
import { PopoverSheet } from "@/shared/ui/popover-sheet";

/**
 * Down the conversation's left edge: a mark for each turn (each of your
 * messages), the whole chat's, loaded or not. The one in view is brighter;
 * clicking one scrolls to it, loading the older history it is in first,
 * and hovering shows what you asked and when. Every turn has its mark: the
 * marks share the rail's height, closer together the more turns there are,
 * and the hovered list (taller, a row each) scrolls, opening at the turn in
 * view. Where there is no room for it (a phone, a compact chat) the same
 * turns are a list behind a button at the top left, in a popover (a sheet
 * on phones), opening at the turn in view (the latest at first).
 */
export function TurnRail({
	chatId,
	turns,
	scroller,
	compact = false,
}: {
	chatId: string;
	turns: RailTurn[];
	/** The conversation's scrolling element, whose rows carry `data-seq`. */
	scroller: RefObject<HTMLElement | null>;
	/** No room for the rail, at any width: the list alone. */
	compact?: boolean;
}) {
	const { t } = useTranslation("sessions");
	const [current, setCurrent] = useState<number>();
	const [open, setOpen] = useState(false);
	const rail = useRef<HTMLElement>(null);
	// The rail's list, scrolled so the turn in view is in its middle.
	const centre = useCallback(() => {
		const nav = rail.current;
		const mark = nav?.querySelector<HTMLElement>('[aria-current="true"]');
		if (nav && mark) nav.scrollTop = mark.offsetTop - (nav.clientHeight - mark.offsetHeight) / 2;
	}, []);
	useEffect(() => {
		if (current !== undefined) centre();
	}, [current, centre]);
	// The list opens at the turn in view, else the latest.
	const opened = useCallback((list: HTMLOListElement | null) => {
		const row =
			list?.querySelector('[aria-current="true"]') ??
			list?.lastElementChild?.querySelector("button");
		row?.scrollIntoView?.({ block: "center" });
	}, []);
	useEffect(() => {
		const view = scroller.current;
		if (!view || !turns.length) return;
		// The loaded turn whose message was last scrolled past the top third.
		const update = () => {
			const top = view.getBoundingClientRect().top + view.clientHeight / 3;
			let found: number | undefined;
			for (const turn of turns) {
				const row = view.querySelector(`[data-seq="${turn.seq}"]`);
				if (!row) continue;
				if (found === undefined || row.getBoundingClientRect().top <= top) found = turn.seq;
			}
			setCurrent(found);
		};
		update();
		view.addEventListener("scroll", update, { passive: true });
		return () => view.removeEventListener("scroll", update);
	}, [turns, scroller]);
	if (!turns.length) return null;
	const go = (seq: number) => {
		const row = scroller.current?.querySelector(`[data-seq="${seq}"]`);
		if (row) row.scrollIntoView({ block: "start", behavior: "auto" });
		else revealMessage(chatId, seq);
	};
	const label = (index: number, text: string) =>
		t("turnRail.turnLabel", { number: index + 1, text: text.slice(0, 60) });
	const list = (
		<PopoverSheet
			title={t("turnRail.label")}
			label={t("turnRail.label")}
			open={open}
			onOpenChange={setOpen}
			align="start"
			contentClassName="max-h-[60dvh] w-80 overflow-y-auto p-1"
			triggerClassName={cn(
				"bg-background/80 border-border text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring absolute top-2 left-2 z-10 grid size-8 place-items-center rounded-md border shadow-sm outline-none focus-visible:ring-2",
				!compact && "md:hidden",
			)}
			trigger={<ListOrdered aria-hidden className="size-4" />}
		>
			{/* One column no wider than the list: a long prompt is cut short, its time kept at the right. */}
			<ol ref={opened} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5 overflow-x-hidden">
				{turns.map((turn, index) => (
					<li key={turn.seq} className="min-w-0">
						<button
							type="button"
							onClick={() => {
								setOpen(false);
								go(turn.seq);
							}}
							aria-label={label(index, turn.text)}
							aria-current={turn.seq === current ? "true" : undefined}
							className={cn(
								"hover:bg-accent focus-visible:ring-ring flex min-h-9 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2",
								turn.seq === current && "bg-accent",
							)}
						>
							<span className="text-muted-foreground shrink-0 text-xs tabular-nums">
								{index + 1}
							</span>
							<span className="min-w-0 flex-1 truncate">{turn.text.split("\n")[0]}</span>
							<SentAt at={turn.at} />
						</button>
					</li>
				))}
			</ol>
		</PopoverSheet>
	);
	if (compact) return list;
	return (
		<>
			{list}
			{/* Collapsed, the rail is as tall as its marks at full spacing, up to
			    70% of the chat; past that the marks close up (to 2px each) so all
			    fit. Hovered, it is a list of rows that scrolls. */}
			<nav
				ref={rail}
				aria-label={t("turnRail.label")}
				onPointerEnter={() => requestAnimationFrame(centre)}
				style={{ "--rail-turns": turns.length } as CSSProperties}
				className="group/rail hover:bg-popover focus-within:bg-popover absolute top-1/2 left-1 z-10 flex h-[min(70%,calc(var(--rail-turns)*0.5rem+0.75rem))] max-h-[70%] max-w-[80%] -translate-y-1/2 [scrollbar-width:none] flex-col overflow-y-auto rounded-md py-1.5 focus-within:h-auto focus-within:[scrollbar-width:thin] focus-within:shadow-md hover:h-auto hover:[scrollbar-width:thin] hover:shadow-md max-md:hidden"
			>
				{turns.map((turn, index) => (
					<button
						key={turn.seq}
						type="button"
						onClick={() => go(turn.seq)}
						title={
							turn.at === undefined
								? turn.text.slice(0, 120)
								: t("turnRail.tooltip", { time: sentAt(turn.at), text: turn.text.slice(0, 120) })
						}
						aria-label={label(index, turn.text)}
						aria-current={turn.seq === current ? "true" : undefined}
						className="group/turn focus-visible:ring-ring hover:bg-accent flex max-h-2 min-h-0.5 flex-[1_1_0] items-center gap-1 rounded-sm px-1.5 text-left outline-none group-focus-within/rail:h-6 group-focus-within/rail:max-h-none group-focus-within/rail:flex-none group-hover/rail:h-6 group-hover/rail:max-h-none group-hover/rail:flex-none focus-visible:ring-1 focus-visible:ring-inset"
					>
						<span
							className={cn(
								"h-0.5 shrink-0 rounded-full transition-colors",
								turn.seq === current
									? "bg-foreground w-4"
									: "bg-muted-foreground/70 group-hover/turn:bg-foreground w-2.5",
							)}
						/>
						<span className="text-popover-foreground hidden max-w-52 truncate pr-1 text-xs group-focus-within/rail:block group-hover/rail:block">
							{turn.text.split("\n")[0]}
						</span>
						<span className="hidden group-focus-within/rail:contents group-hover/rail:contents">
							<SentAt at={turn.at} />
						</span>
					</button>
				))}
			</nav>
		</>
	);
}

function SentAt({ at }: { at: number | undefined }) {
	if (at === undefined) return null;
	return (
		<time
			dateTime={new Date(at).toISOString()}
			className="text-muted-foreground shrink-0 text-xs tabular-nums"
		>
			{sentAt(at)}
		</time>
	);
}

/**
 * When a turn was sent, compactly: the time today ("14:32"), else the day
 * ("3 Dec"), with the year when it was another year's.
 */
export function sentAt(at: number, now: Date = new Date()): string {
	const sent = new Date(at);
	if (sent.toDateString() === now.toDateString())
		return formatDate(sent, { hour: "2-digit", minute: "2-digit" });
	return formatDate(sent, {
		day: "numeric",
		month: "short",
		...(sent.getFullYear() !== now.getFullYear() && { year: "numeric" }),
	});
}
