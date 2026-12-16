/**
 * Markdown, edited in place: the text stays markdown (what agents read and
 * write), shown as it reads. Marks (`#`, `**`, `[…](…)`, `>`) hide off the
 * line being edited, as in Obsidian's live preview; lists become bullets and
 * `- [ ]` a box to tick. `/` at a line's start (or after a space) offers
 * blocks, as Notion does. Given `onFiles`, pasted and dropped files (and
 * `/` "Image or file") are uploaded and their markdown put in; images show in
 * place off the line being edited.
 */

import {
	autocompletion,
	type Completion,
	type CompletionContext,
	closeCompletion,
	completionKeymap,
	completionStatus,
} from "@codemirror/autocomplete";
import {
	defaultKeymap,
	history,
	historyKeymap,
	indentLess,
	indentMore,
} from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import {
	Compartment,
	EditorSelection,
	EditorState,
	type Extension,
	Facet,
	Prec,
	type Range,
	type StateCommand,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	drawSelection,
	EditorView,
	keymap,
	placeholder as placeholderText,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import { useEffect, useLayoutEffect, useRef } from "react";

const theme = EditorView.theme({
	"&": { fontSize: "inherit", backgroundColor: "transparent" },
	"&.cm-focused": { outline: "none" },
	".cm-scroller": { fontFamily: "inherit", lineHeight: "1.5rem", overflow: "visible" },
	".cm-content": { padding: "0", caretColor: "var(--ring)" },
	".cm-line": { padding: "0" },
	".cm-placeholder": { color: "var(--muted-foreground)" },
	"&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
		background: "color-mix(in oklab, var(--ring) 28%, transparent) !important",
	},
	".cm-md-h1, .cm-md-h2, .cm-md-h3, .cm-md-h4": {
		fontFamily: "var(--font-heading)",
		color: "var(--heading)",
		letterSpacing: "-0.011em",
	},
	".cm-md-h1": {
		fontSize: "1.25rem",
		lineHeight: "1.75rem",
		fontWeight: "700",
		paddingTop: "0.5rem !important",
	},
	".cm-md-h2": {
		fontSize: "1.0625rem",
		lineHeight: "1.625rem",
		fontWeight: "650",
		paddingTop: "0.375rem !important",
	},
	".cm-md-h3, .cm-md-h4": {
		fontSize: "0.9375rem",
		fontWeight: "650",
		paddingTop: "0.25rem !important",
	},
	".cm-md-strong": { fontWeight: "650", color: "var(--heading)" },
	".cm-md-em": { fontStyle: "italic" },
	".cm-md-strike": { textDecoration: "line-through", color: "var(--muted-foreground)" },
	".cm-md-code": {
		fontFamily: "var(--font-mono)",
		fontSize: "0.85em",
		background: "color-mix(in oklab, var(--muted) 70%, transparent)",
		borderRadius: "0.25rem",
		padding: "0.125rem 0.25rem",
	},
	".cm-md-link": {
		color: "var(--heading)",
		textDecoration: "underline",
		textDecorationColor: "var(--muted-foreground)",
		textUnderlineOffset: "2px",
	},
	".cm-md-mark": { color: "var(--muted-foreground)" },
	".cm-md-image": {
		display: "block",
		maxWidth: "100%",
		maxHeight: "20rem",
		margin: "0.25rem 0",
		borderRadius: "0.375rem",
		border: "1px solid var(--border)",
		cursor: "text",
	},
	".cm-md-quote": {
		borderLeft: "2px solid var(--border)",
		paddingLeft: "0.75rem !important",
		color: "var(--muted-foreground)",
	},
	".cm-md-codeblock": {
		fontFamily: "var(--font-mono)",
		fontSize: "0.8125rem",
		background: "color-mix(in oklab, var(--muted) 70%, transparent)",
		paddingLeft: "0.75rem !important",
		paddingRight: "0.75rem !important",
	},
	".cm-md-codeblock-first": { borderTopLeftRadius: "0.375rem", borderTopRightRadius: "0.375rem" },
	".cm-md-codeblock-last": {
		borderBottomLeftRadius: "0.375rem",
		borderBottomRightRadius: "0.375rem",
	},
	".cm-md-done": { color: "var(--muted-foreground)", textDecoration: "line-through" },
	".cm-md-bullet": {
		display: "inline-block",
		width: "1ch",
		color: "var(--muted-foreground)",
		textAlign: "center",
	},
	".cm-md-check": {
		verticalAlign: "-0.125rem",
		margin: "0 0.375rem 0 0",
		width: "0.875rem",
		height: "0.875rem",
		accentColor: "var(--ring)",
		cursor: "pointer",
	},
	".cm-md-hr": {
		display: "inline-block",
		width: "100%",
		verticalAlign: "middle",
		borderTop: "1px solid var(--border)",
	},
	".cm-tooltip.cm-tooltip-autocomplete": {
		background: "var(--popover)",
		color: "var(--popover-foreground)",
		border: "1px solid var(--border)",
		borderRadius: "0.5rem",
		padding: "0.25rem",
		boxShadow: "0 8px 24px -8px rgb(0 0 0 / 0.35)",
	},
	".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "inherit", maxHeight: "16rem" },
	".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
		padding: "0.25rem 0.5rem !important",
		borderRadius: "0.25rem",
		lineHeight: "1.25rem",
	},
	".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
		background: "var(--accent)",
		color: "var(--accent-foreground)",
	},
	".cm-completionDetail": {
		marginLeft: "1rem",
		color: "var(--muted-foreground)",
		fontStyle: "normal",
	},
	".cm-completionIcon": { display: "none" },
});

class Bullet extends WidgetType {
	eq() {
		return true;
	}
	toDOM() {
		const span = document.createElement("span");
		span.className = "cm-md-bullet";
		span.textContent = "•";
		return span;
	}
}

class Check extends WidgetType {
	constructor(
		readonly checked: boolean,
		readonly at: number,
	) {
		super();
	}
	eq(other: Check) {
		return other.checked === this.checked && other.at === this.at;
	}
	toDOM(view: EditorView) {
		const box = document.createElement("input");
		box.type = "checkbox";
		box.className = "cm-md-check";
		box.checked = this.checked;
		box.disabled = !view.state.facet(EditorView.editable);
		box.setAttribute("aria-label", this.checked ? "Done" : "To do");
		box.addEventListener("mousedown", (event) => event.preventDefault());
		box.addEventListener("click", (event) => {
			event.preventDefault();
			// `[ ]` or `[x]`: the middle character flips.
			view.dispatch({
				changes: { from: this.at + 1, to: this.at + 2, insert: this.checked ? " " : "x" },
			});
		});
		return box;
	}
	ignoreEvent() {
		return true;
	}
}

/** An image's address that may show in place: the server's own, or the web's. */
function showableImage(url: string) {
	return /^\/api\/v1\/|^https:\/\//i.test(url);
}

class Picture extends WidgetType {
	constructor(
		readonly src: string,
		readonly alt: string,
	) {
		super();
	}
	eq(other: Picture) {
		return other.src === this.src && other.alt === this.alt;
	}
	toDOM() {
		const image = document.createElement("img");
		image.className = "cm-md-image";
		image.src = this.src;
		image.alt = this.alt;
		image.loading = "lazy";
		image.draggable = false;
		return image;
	}
	get estimatedHeight() {
		return 160;
	}
}

class Rule extends WidgetType {
	eq() {
		return true;
	}
	toDOM() {
		const span = document.createElement("span");
		span.className = "cm-md-hr";
		return span;
	}
}

const hide = Decoration.replace({});
const marks: Record<string, Decoration> = {
	Emphasis: Decoration.mark({ class: "cm-md-em" }),
	StrongEmphasis: Decoration.mark({ class: "cm-md-strong" }),
	Strikethrough: Decoration.mark({ class: "cm-md-strike" }),
	InlineCode: Decoration.mark({ class: "cm-md-code" }),
	Link: Decoration.mark({ class: "cm-md-link" }),
};
/** Marks hidden off the line being edited. */
const syntaxMarks = new Set(["EmphasisMark", "CodeMark", "StrikethroughMark", "LinkMark", "URL"]);

/** Lines holding the cursor or the selection, while the editor has focus. */
function activeLines(view: EditorView) {
	const lines = new Set<number>();
	if (!view.hasFocus) return lines;
	for (const range of view.state.selection.ranges) {
		const first = view.state.doc.lineAt(range.from).number;
		const last = view.state.doc.lineAt(range.to).number;
		for (let line = first; line <= last; line++) lines.add(line);
	}
	return lines;
}

function decorate(view: EditorView): DecorationSet {
	const { doc } = view.state;
	const active = activeLines(view);
	const head = view.hasFocus ? view.state.selection.main.head : -1;
	const lineActive = (pos: number) => active.has(doc.lineAt(pos).number);
	const found: Range<Decoration>[] = [];
	const lineClass = (from: number, to: number, className: string) => {
		const first = doc.lineAt(from).number;
		const last = doc.lineAt(to).number;
		for (let line = first; line <= last; line++) {
			const classes = [className];
			if (className === "cm-md-codeblock") {
				if (line === first) classes.push("cm-md-codeblock-first");
				if (line === last) classes.push("cm-md-codeblock-last");
			}
			found.push(Decoration.line({ class: classes.join(" ") }).range(doc.line(line).from));
		}
	};

	for (const { from, to } of view.visibleRanges) {
		syntaxTree(view.state).iterate({
			from,
			to,
			enter: (node) => {
				const name = node.name;
				const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
				if (heading) {
					lineClass(node.from, node.from, `cm-md-h${Math.min(Number(heading[1]), 4)}`);
					return;
				}
				if (name === "HeaderMark") {
					if (lineActive(node.from)) {
						found.push(Decoration.mark({ class: "cm-md-mark" }).range(node.from, node.to));
						return;
					}
					// The space after `#` goes with it.
					const end = doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
					if (end > node.from) found.push(hide.range(node.from, end));
					return;
				}
				if (name === "Image") {
					// `![alt](url)` shows as the image off the lines being edited.
					if (lineActive(node.from)) return;
					const url = node.node.getChild("URL");
					const src = url ? doc.sliceString(url.from, url.to) : "";
					if (!showableImage(src)) return;
					const alt = /^!\[([^\]]*)\]/.exec(doc.sliceString(node.from, node.to))?.[1] ?? "";
					found.push(
						Decoration.replace({ widget: new Picture(src, alt) }).range(node.from, node.to),
					);
					return false;
				}
				if (marks[name] && node.to > node.from) {
					found.push(marks[name].range(node.from, node.to));
					return;
				}
				if (syntaxMarks.has(name)) {
					if (name === "URL" && node.node.parent?.name !== "Link") return;
					if (node.to <= node.from) return;
					if (lineActive(node.from))
						found.push(Decoration.mark({ class: "cm-md-mark" }).range(node.from, node.to));
					else found.push(hide.range(node.from, node.to));
					return;
				}
				if (name === "Blockquote") {
					lineClass(node.from, node.to, "cm-md-quote");
					return;
				}
				if (name === "QuoteMark") {
					if (lineActive(node.from)) return;
					const end = doc.sliceString(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
					found.push(hide.range(node.from, end));
					return;
				}
				if (name === "FencedCode" || name === "CodeBlock") {
					lineClass(node.from, node.to, "cm-md-codeblock");
					if (name === "FencedCode") {
						// The fences hide off the lines being edited.
						const open = doc.lineAt(node.from);
						const close = doc.lineAt(node.to);
						for (const line of open.number === close.number ? [open] : [open, close])
							if (
								!active.has(line.number) &&
								line.to > line.from &&
								/^\s*(?:```|~~~)/.test(line.text)
							)
								found.push(hide.range(line.from, line.to));
					}
					return false;
				}
				if (name === "HorizontalRule") {
					if (!lineActive(node.from))
						found.push(Decoration.replace({ widget: new Rule() }).range(node.from, node.to));
					return;
				}
				if (name === "ListMark") {
					const item = node.node.parent;
					const task = item?.getChild("Task");
					const marker = task?.getChild("TaskMarker");
					if (marker) {
						// `- [ ] ` becomes a box, unless the cursor is in it.
						const end =
							doc.sliceString(marker.to, marker.to + 1) === " " ? marker.to + 1 : marker.to;
						if (head >= node.from && head <= marker.to) return;
						const checked = /x/i.test(doc.sliceString(marker.from, marker.to));
						found.push(
							Decoration.replace({ widget: new Check(checked, marker.from) }).range(node.from, end),
						);
						if (checked && task && end < task.to)
							found.push(Decoration.mark({ class: "cm-md-done" }).range(end, task.to));
						return;
					}
					const text = doc.sliceString(node.from, node.to);
					if (item?.parent?.name === "BulletList" && /^[-*+]$/.test(text)) {
						if (head >= node.from && head <= node.to) return;
						found.push(Decoration.replace({ widget: new Bullet() }).range(node.from, node.to));
					} else found.push(Decoration.mark({ class: "cm-md-mark" }).range(node.from, node.to));
					return;
				}
				return;
			},
		});
	}
	return Decoration.set(found, true);
}

const livePreview = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;
		constructor(view: EditorView) {
			this.decorations = decorate(view);
		}
		update(update: ViewUpdate) {
			if (update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged)
				this.decorations = decorate(update.view);
			else if (syntaxTree(update.startState) !== syntaxTree(update.state))
				this.decorations = decorate(update.view);
		}
	},
	{ decorations: (plugin) => plugin.decorations },
);

/** The link's address under a position, if any. */
function linkAt(state: EditorState, pos: number) {
	let node = syntaxTree(state).resolveInner(pos, 1) as
		| ReturnType<typeof syntaxTree>["topNode"]
		| null;
	while (node && node.name !== "Link" && node.name !== "URL" && node.name !== "Autolink")
		node = node.parent;
	if (!node) return null;
	const url = node.name === "URL" ? node : node.getChild("URL");
	return url ? state.sliceDoc(url.from, url.to) : null;
}

const linkClicks = EditorView.domEventHandlers({
	mousedown(event, view) {
		const readOnly = !view.state.facet(EditorView.editable);
		if (!(event.metaKey || event.ctrlKey || readOnly) || event.button !== 0) return false;
		const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
		if (pos == null) return false;
		const url = linkAt(view.state, pos);
		if (!url || !/^(https?:|mailto:|\/api\/v1\/)/i.test(url)) return false;
		event.preventDefault();
		window.open(url, "_blank", "noopener,noreferrer");
		return true;
	},
});

/** Wraps the selection in a mark, or takes it off when it is there. */
function wrap(mark: string): StateCommand {
	return ({ state, dispatch }) => {
		dispatch(
			state.update(
				state.changeByRange((range) => {
					const before = state.sliceDoc(range.from - mark.length, range.from);
					const after = state.sliceDoc(range.to, range.to + mark.length);
					if (before === mark && after === mark)
						return {
							changes: [
								{ from: range.from - mark.length, to: range.from },
								{ from: range.to, to: range.to + mark.length },
							],
							range: EditorSelection.range(range.from - mark.length, range.to - mark.length),
						};
					return {
						changes: [
							{ from: range.from, insert: mark },
							{ from: range.to, insert: mark },
						],
						range: EditorSelection.range(range.from + mark.length, range.to + mark.length),
					};
				}),
				{ userEvent: "input" },
			),
		);
		return true;
	};
}

const link: StateCommand = ({ state, dispatch }) => {
	dispatch(
		state.update(
			state.changeByRange((range) => {
				const text = state.sliceDoc(range.from, range.to);
				const insert = `[${text}](url)`;
				const start = range.from + text.length + 3;
				return {
					changes: { from: range.from, to: range.to, insert },
					range: EditorSelection.range(start, start + 3),
				};
			}),
			{ userEvent: "input" },
		),
	);
	return true;
};

/** Tab indents a list item; elsewhere it moves the focus on, as usual. */
const inList =
	(command: StateCommand): StateCommand =>
	(target) => {
		const line = target.state.doc.lineAt(target.state.selection.main.head);
		if (!/^\s*(?:[-*+]|\d+[.)])\s/.test(line.text)) return false;
		return command(target);
	};

interface Block {
	label: string;
	detail: string;
	keys: string;
	insert: string;
	/** Where the cursor lands, from the start of `insert` (default: the end). */
	cursor?: number;
}

const blocks: Block[] = [
	{ label: "Heading 1", detail: "#", keys: "h1 title", insert: "# " },
	{ label: "Heading 2", detail: "##", keys: "h2 subtitle", insert: "## " },
	{ label: "Heading 3", detail: "###", keys: "h3", insert: "### " },
	{ label: "Bulleted list", detail: "-", keys: "ul bullet unordered", insert: "- " },
	{ label: "Numbered list", detail: "1.", keys: "ol number ordered", insert: "1. " },
	{ label: "To-do", detail: "[ ]", keys: "todo task checkbox check", insert: "- [ ] " },
	{ label: "Quote", detail: ">", keys: "blockquote", insert: "> " },
	{ label: "Code block", detail: "```", keys: "pre fence", insert: "```\n\n```", cursor: 4 },
	{ label: "Divider", detail: "---", keys: "hr rule line separator", insert: "---\n" },
];

/** Opens the file picker, when the editor takes files. */
const filePicker = Facet.define<() => void, (() => void) | undefined>({
	combine: (values) => values[0],
});

function slashMenu(context: CompletionContext) {
	const word = context.matchBefore(/\/[\w-]*$/);
	if (!word) return null;
	const before = context.state.sliceDoc(word.from - 1, word.from);
	if (word.from > 0 && before !== "" && !/\s/.test(before)) return null;
	const query = word.text.slice(1).toLowerCase();
	const pick = context.state.facet(filePicker);
	const attach: Completion[] =
		pick &&
		(!query ||
			"image file attach upload picture photo".split(" ").some((key) => key.startsWith(query)))
			? [
					{
						label: "Image or file",
						detail: "↑",
						apply: (view, _completion, from, to) => {
							view.dispatch({ changes: { from, to, insert: "" }, userEvent: "input.complete" });
							pick();
						},
					},
				]
			: [];
	const options: Completion[] = blocks
		.filter(
			(block) =>
				!query ||
				block.label.toLowerCase().includes(query) ||
				block.keys.split(" ").some((key) => key.startsWith(query)),
		)
		.map((block) => ({
			label: block.label,
			detail: block.detail,
			apply: (view, _completion, from, to) => {
				const line = view.state.doc.lineAt(from);
				const rest = view.state.sliceDoc(line.from, from) + view.state.sliceDoc(to, line.to);
				// On an empty line the block takes the line; elsewhere it starts the next.
				const alone = !rest.trim();
				const start = alone ? line.from : to;
				const insert = alone ? block.insert : `\n${block.insert}`;
				const cursor = start + (alone ? 0 : 1) + (block.cursor ?? block.insert.length);
				view.dispatch({
					changes: alone
						? { from: line.from, to: line.to, insert }
						: [
								{ from, to, insert: "" },
								{ from: to, insert },
							],
					selection: { anchor: alone ? cursor : cursor - (to - from) },
					userEvent: "input.complete",
				});
			},
		}));
	return { from: word.from, options: [...options, ...attach], filter: false };
}

const pasteLinks = EditorView.domEventHandlers({
	paste(event, view) {
		const text = event.clipboardData?.getData("text/plain")?.trim();
		const range = view.state.selection.main;
		if (!text || range.empty || !/^https?:\/\/\S+$/.test(text)) return false;
		event.preventDefault();
		const label = view.state.sliceDoc(range.from, range.to);
		view.dispatch({
			changes: { from: range.from, to: range.to, insert: `[${label}](${text})` },
			selection: { anchor: range.from + label.length + text.length + 4 },
			userEvent: "input.paste",
		});
		return true;
	},
});

export function MarkdownEditor({
	value,
	onChange,
	onBlur,
	placeholder,
	label,
	id,
	readOnly = false,
	className,
	onFiles,
}: {
	value: string;
	onChange?: (value: string) => void;
	onBlur?: () => void;
	/**
	 * Uploads files put in the text (pasted, dropped, or chosen from `/`):
	 * answers the markdown that shows each. Without it, files are not taken.
	 */
	onFiles?: (files: File[]) => Promise<string[]>;
	placeholder?: string;
	label: string;
	/** On the editable text, for labels and focus. */
	id?: string;
	readOnly?: boolean;
	className?: string;
}) {
	const host = useRef<HTMLDivElement>(null);
	const view = useRef<EditorView | null>(null);
	// The callbacks of the last render, for the editor made once below.
	const latest = useRef({ onChange, onBlur, onFiles });
	useLayoutEffect(() => {
		latest.current = { onChange, onBlur, onFiles };
	});
	const config = useRef({
		placeholder: new Compartment(),
		editable: new Compartment(),
		files: new Compartment(),
	});
	const picker = useRef<HTMLInputElement>(null);
	const takesFiles = Boolean(onFiles) && !readOnly;

	useEffect(() => {
		const parent = host.current;
		if (!parent) return;
		const editable = (on: boolean): Extension => [
			EditorView.editable.of(on),
			EditorState.readOnly.of(!on),
		];
		const created = new EditorView({
			parent,
			state: EditorState.create({
				doc: value,
				extensions: [
					history(),
					drawSelection(),
					EditorView.lineWrapping,
					EditorView.contentAttributes.of({
						"aria-label": label,
						"aria-multiline": "true",
						...(id ? { id } : {}),
					}),
					markdown({ base: markdownLanguage, addKeymap: true }),
					config.current.placeholder.of(placeholder ? placeholderText(placeholder) : []),
					config.current.editable.of(editable(!readOnly)),
					autocompletion({
						override: [slashMenu],
						icons: false,
						activateOnTyping: true,
						defaultKeymap: false,
					}),
					Prec.highest(
						keymap.of([
							// Escape closes the menu only when it shows; otherwise it is the panel's.
							{
								key: "Escape",
								run: (target) =>
									completionStatus(target.state) === "active" && closeCompletion(target),
							},
							...completionKeymap.filter((binding) => binding.key !== "Escape"),
						]),
					),
					Prec.high(
						keymap.of([
							{ key: "Mod-b", run: wrap("**") },
							{ key: "Mod-i", run: wrap("_") },
							{ key: "Mod-k", run: link },
							{ key: "Tab", run: inList(indentMore) },
							{ key: "Shift-Tab", run: inList(indentLess) },
						]),
					),
					// Escape is left to what holds the editor (closing a panel).
					keymap.of([
						...defaultKeymap.filter((binding) => binding.key !== "Escape"),
						...historyKeymap,
					]),
					config.current.files.of(takesFiles ? filePicker.of(() => picker.current?.click()) : []),
					livePreview,
					linkClicks,
					EditorView.domEventHandlers({
						paste(event, target) {
							const files = [...(event.clipboardData?.files ?? [])];
							if (!files.length || !target.state.facet(filePicker)) return false;
							event.preventDefault();
							void attachFiles(target, files);
							return true;
						},
						drop(event, target) {
							const files = [...(event.dataTransfer?.files ?? [])];
							if (!files.length || !target.state.facet(filePicker)) return false;
							event.preventDefault();
							const at = target.posAtCoords({ x: event.clientX, y: event.clientY });
							void attachFiles(target, files, at ?? undefined);
							return true;
						},
					}),
					pasteLinks,
					EditorView.updateListener.of((update) => {
						if (update.docChanged) {
							latest.current.onChange?.(update.state.doc.toString());
							// A box ticked without focus: nothing will blur, so it saves now.
							if (!update.view.hasFocus) setTimeout(() => latest.current.onBlur?.());
						}
						if (update.focusChanged && !update.view.hasFocus) latest.current.onBlur?.();
					}),
					theme,
				],
			}),
		});
		view.current = created;
		return () => {
			created.destroy();
			view.current = null;
		};
		// Made once; what changes later is applied below.
		// oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
	}, []);

	// A value changed from outside (an agent's edit, another task) replaces the text.
	useEffect(() => {
		const current = view.current;
		if (!current || current.state.doc.toString() === value) return;
		current.dispatch({ changes: { from: 0, to: current.state.doc.length, insert: value } });
	}, [value]);

	useEffect(() => {
		view.current?.dispatch({
			effects: [
				config.current.files.reconfigure(
					takesFiles ? filePicker.of(() => picker.current?.click()) : [],
				),
				config.current.placeholder.reconfigure(placeholder ? placeholderText(placeholder) : []),
				config.current.editable.reconfigure([
					EditorView.editable.of(!readOnly),
					EditorState.readOnly.of(readOnly),
				]),
			],
		});
	}, [placeholder, readOnly, takesFiles]);

	/** Uploads files and puts their markdown in at `at` (default: the cursor), a line each. */
	async function attachFiles(target: EditorView, files: File[], at?: number) {
		const upload = latest.current.onFiles;
		if (!upload) return;
		const snippets = await upload(files);
		if (!snippets.length || view.current !== target) return;
		const { doc } = target.state;
		const pos = Math.min(at ?? target.state.selection.main.head, doc.length);
		const line = doc.lineAt(pos);
		const insert = `${pos > line.from ? "\n" : ""}${snippets.join("\n")}${pos < line.to ? "\n" : ""}`;
		target.dispatch({
			changes: { from: pos, insert },
			selection: { anchor: pos + insert.length },
			userEvent: "input.paste",
		});
	}

	return (
		<>
			<div ref={host} data-markdown-editor className={className} />
			{takesFiles ? (
				<input
					ref={picker}
					type="file"
					multiple
					hidden
					tabIndex={-1}
					aria-hidden
					onChange={(event) => {
						const files = [...(event.target.files ?? [])];
						event.target.value = "";
						const target = view.current;
						if (files.length && target) {
							target.focus();
							void attachFiles(target, files);
						}
					}}
				/>
			) : null}
		</>
	);
}
