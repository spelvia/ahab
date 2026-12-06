import { useEffect, useId, useState } from "react";

import { useAppearance } from "@/shared/appearance";
import { useTranslation } from "@/shared/i18n";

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

type State = { svg: string } | { error: string } | undefined;

/**
 * A ```mermaid block drawn as its diagram, in the app's light or dark theme.
 * Until it is drawn, or when the source has a mistake, `fallback` (the
 * source as code) shows; a mistake is named above it.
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
	const [state, setState] = useState<State>();
	useEffect(() => {
		let current = true;
		renderDiagram(id, source, dark).then(
			(svg) => current && setState({ svg }),
			(error: unknown) =>
				current && setState({ error: error instanceof Error ? error.message : String(error) }),
		);
		return () => {
			current = false;
		};
	}, [id, source, dark]);
	if (state && "svg" in state)
		return (
			<div
				className="markdown-mermaid"
				role="img"
				aria-label={t("mermaid.diagram")}
				// Mermaid's own output, sanitized by it (`securityLevel: "strict"`).
				dangerouslySetInnerHTML={{ __html: state.svg }}
			/>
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
