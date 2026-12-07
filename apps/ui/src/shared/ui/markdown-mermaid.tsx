import { Maximize2 } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { useAppearance } from "@/shared/appearance";
import { useTranslation } from "@/shared/i18n";
import { ImageViewer } from "@/shared/ui/image-viewer";

type Mermaid = typeof import("mermaid").default;

let loading: Promise<Mermaid> | undefined;
// Mermaid is configured globally, so one diagram renders at a time.
let queue: Promise<unknown> = Promise.resolve();

/** Mermaid, loaded once, when a document first holds a diagram. */
function loadMermaid(): Promise<Mermaid> {
	loading ??= import("mermaid").then((module) => module.default);
	return loading;
}

/** `source` drawn as SVG in the light or dark theme; throws on a mistake in it. */
function renderDiagram(id: string, source: string, dark: boolean): Promise<string> {
	const next = queue.then(async () => {
		const mermaid = await loadMermaid();
		mermaid.initialize({
			startOnLoad: false,
			// Labels are sanitized and diagrams cannot run scripts or open links.
			securityLevel: "strict",
			suppressErrorRendering: true,
			theme: dark ? "dark" : "default",
			fontFamily: "inherit",
		});
		const { svg } = await mermaid.render(id, source);
		return svg;
	});
	queue = next.catch(() => undefined);
	return next;
}

type State = { svg: string; id: string } | { error: string } | undefined;

/**
 * Diagrams already drawn, by theme and source, most recent last. A diagram
 * React mounts again (an edit above it moves it) or a file opened again shows
 * at once instead of being drawn again.
 */
const drawn = new Map<string, Exclude<State, undefined>>();
const DRAWN_KEPT = 64;

function remember(key: string, state: Exclude<State, undefined>) {
	drawn.delete(key);
	drawn.set(key, state);
	if (drawn.size > DRAWN_KEPT) {
		const oldest = drawn.keys().next().value;
		if (oldest !== undefined) drawn.delete(oldest);
	}
}

/**
 * A ```mermaid block drawn as its diagram, in the app's light or dark theme.
 * Until it is drawn, or when the source has a mistake, `fallback` (the
 * source as code) shows; a mistake is named above it. A click, Enter or the
 * expand button opens the diagram over the whole window, to zoom and move
 * around in.
 */
export function MermaidDiagram({
	source,
	fallback,
}: {
	source: string;
	fallback: React.ReactNode;
}) {
	const { t } = useTranslation();
	const { dark } = useAppearance();
	const id = `mermaid-${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
	const key = `${dark ? "dark" : "light"}\n${source}`;
	// The last one drawn here, shown while a changed source is drawn.
	const [last, setLast] = useState<State>();
	const state = drawn.get(key) ?? last;
	const [open, setOpen] = useState(false);
	useEffect(() => {
		if (drawn.has(key)) return;
		let current = true;
		const done = (next: Exclude<State, undefined>) => {
			remember(key, next);
			if (current) setLast(next);
		};
		renderDiagram(id, source, dark).then(
			(svg) => done({ svg, id }),
			(error: unknown) => done({ error: error instanceof Error ? error.message : String(error) }),
		);
		return () => {
			current = false;
		};
	}, [id, key, source, dark]);
	if (state && "svg" in state)
		return (
			<div className="markdown-mermaid group relative">
				<div
					className="w-full cursor-zoom-in"
					role="button"
					tabIndex={0}
					aria-label={t("mermaid.open")}
					onClick={() => setOpen(true)}
					onKeyDown={(event) => {
						if (event.key !== "Enter" && event.key !== " ") return;
						event.preventDefault();
						setOpen(true);
					}}
					// Mermaid's own output, sanitized by it (`securityLevel: "strict"`).
					dangerouslySetInnerHTML={{ __html: state.svg }}
				/>
				<button
					type="button"
					aria-label={t("mermaid.expand")}
					title={t("mermaid.expand")}
					onClick={() => setOpen(true)}
					className="bg-background/90 text-muted-foreground hover:text-foreground hover:bg-accent border-border focus-visible:ring-ring absolute top-1 right-1 grid size-7 place-items-center rounded-md border opacity-0 outline-none group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 pointer-coarse:opacity-100 [&_svg]:size-3.5"
				>
					<Maximize2 />
				</button>
				{open && (
					<ImageViewer
						// Its own IDs, so its styles and arrows do not depend on the one in the page.
						svg={state.svg.replaceAll(state.id, `${state.id}-full`)}
						alt={t("mermaid.diagram")}
						open
						onOpenChange={setOpen}
					/>
				)}
			</div>
		);
	return (
		<>
			{state && "error" in state && (
				<p className="text-destructive font-mono text-xs whitespace-pre-wrap" role="alert">
					{t("mermaid.error", { message: state.error })}
				</p>
			)}
			{fallback}
		</>
	);
}
