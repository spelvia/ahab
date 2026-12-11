import { cn } from "cn";
import {
	ChevronDown,
	ChevronRight,
	ChevronsDownUp,
	ChevronsUpDown,
	Folder,
	FolderOpen,
	MessageSquare,
	Search,
} from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";

import { statusLetter, type TreeNode, tree } from "@/modules/projects";
import type { GitChange } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { compareFilesWidth, rememberCompareFilesWidth } from "@/shared/preferences/store";
import { FileIcon } from "@/shared/ui/file-icon";

const STATUS_TONE: Record<string, string> = {
	added: "text-success",
	deleted: "text-destructive",
	renamed: "text-primary",
	copied: "text-primary",
};

const MIN_WIDTH = 160;
const MAX_WIDTH = 640;
const clamp = (width: number) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)));

/**
 * The changed files' column beside the diffs, as wide as it was left:
 * its edge drags (or moves with the arrow keys) to resize it. On a narrow
 * window it covers the diffs instead, without the edge.
 */
export function CompareFilesPane({ children }: { children: ReactNode }) {
	const { t } = useTranslation("reviews");
	const [width, setWidth] = useState(() => clamp(compareFilesWidth() ?? 256));
	const [dragging, setDragging] = useState<number | null>(null);
	const start = useRef<{ x: number; width: number } | null>(null);
	const shown = dragging ?? width;
	const keep = (next: number) => {
		setWidth(clamp(next));
		rememberCompareFilesWidth(clamp(next));
	};
	return (
		<nav
			aria-label={t("compareView.fileList")}
			style={{ "--files-width": `${shown}px` } as React.CSSProperties}
			className="border-border max-md:bg-background relative flex w-(--files-width) shrink-0 flex-col border-r max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-10 max-md:w-[80%] max-md:shadow-lg"
		>
			{children}
			{/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a splitter is moved from the keyboard */}
			<div
				role="separator"
				aria-orientation="vertical"
				aria-label={t("compareView.resizeList")}
				aria-valuenow={shown}
				aria-valuemin={MIN_WIDTH}
				aria-valuemax={MAX_WIDTH}
				tabIndex={0}
				onPointerDown={(event) => {
					event.currentTarget.setPointerCapture(event.pointerId);
					start.current = { x: event.clientX, width: shown };
				}}
				onPointerMove={(event) => {
					if (!start.current) return;
					setDragging(clamp(start.current.width + event.clientX - start.current.x));
				}}
				onPointerUp={() => {
					start.current = null;
					if (dragging !== null) keep(dragging);
					setDragging(null);
				}}
				onKeyDown={(event) => {
					if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
					event.preventDefault();
					keep(width + (event.key === "ArrowRight" ? 16 : -16));
				}}
				className={cn(
					"hover:bg-ring/50 focus-visible:bg-ring absolute inset-y-0 -right-0.5 z-10 w-1 cursor-col-resize touch-none outline-none transition-colors max-md:hidden",
					dragging !== null && "bg-ring/60",
				)}
			/>
		</nav>
	);
}

/** Every folder's path in a tree, to open or close them all. */
function folders(nodes: TreeNode<GitChange>[]): string[] {
	return nodes.flatMap((node) =>
		node.kind === "folder" ? [node.path, ...folders(node.children)] : [],
	);
}

/**
 * A comparison's changed files as a tree, as GitLab shows them beside a
 * merge request's changes: folders that fold, each file's status and its
 * comments; filtered by name, every folder opened or closed at once.
 */
export function CompareFiles({
	files,
	viewed,
	comments,
	onPick,
}: {
	files: GitChange[];
	viewed: ReadonlySet<string>;
	/** Comments on each file, by its path. */
	comments: ReadonlyMap<string, number>;
	onPick: (path: string) => void;
}) {
	const { t } = useTranslation("reviews");
	const [filter, setFilter] = useState("");
	const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
	const shown = useMemo(() => {
		const words = filter.toLowerCase();
		return tree(files.filter((file) => file.path.toLowerCase().includes(words)));
	}, [files, filter]);
	const every = useMemo(() => folders(shown), [shown]);
	const allOpen = every.every((path) => !closed.has(path));
	const toggle = (path: string) =>
		setClosed((set) => {
			const next = new Set(set);
			if (next.has(path)) next.delete(path);
			else next.add(path);
			return next;
		});
	const file = (change: GitChange, depth: number) => (
		<li key={change.path}>
			<button
				type="button"
				onClick={() => onPick(change.path)}
				title={change.path}
				style={{ paddingLeft: `${0.75 + depth * 0.875}rem` }}
				className={cn(
					"hover:bg-accent/60 flex w-full min-w-0 items-center gap-1.5 py-1 pr-3 text-left text-xs",
					viewed.has(change.path) && "text-muted-foreground",
				)}
			>
				<FileIcon path={change.path} className="size-3.5 shrink-0" />
				<span className="min-w-0 flex-1 truncate">{change.path.split("/").at(-1)}</span>
				{comments.get(change.path) ? (
					<span className="text-primary flex shrink-0 items-center gap-0.5 text-[0.625rem]">
						<MessageSquare aria-hidden className="size-3" />
						{comments.get(change.path)}
					</span>
				) : null}
				<span
					className={cn(
						"w-3 shrink-0 text-center font-mono text-[0.625rem] font-bold",
						STATUS_TONE[change.status] ?? "text-amber-500",
					)}
				>
					{statusLetter(change.status)}
				</span>
			</button>
		</li>
	);
	const nodes = (list: TreeNode<GitChange>[], depth: number): React.ReactNode[] =>
		list.map((node) => {
			if (node.kind === "file") return file(node.entry, depth);
			const open = !closed.has(node.path);
			return (
				<li key={`folder:${node.path}`}>
					<button
						type="button"
						onClick={() => toggle(node.path)}
						aria-expanded={open}
						style={{ paddingLeft: `${0.5 + depth * 0.875}rem` }}
						className="text-muted-foreground hover:text-foreground hover:bg-accent/60 flex w-full min-w-0 items-center gap-1 py-1 pr-3 text-left text-xs"
					>
						{open ? (
							<ChevronDown aria-hidden className="size-3 shrink-0" />
						) : (
							<ChevronRight aria-hidden className="size-3 shrink-0" />
						)}
						{open ? (
							<FolderOpen aria-hidden className="size-3.5 shrink-0" />
						) : (
							<Folder aria-hidden className="size-3.5 shrink-0" />
						)}
						<span className="min-w-0 truncate">{node.name}</span>
					</button>
					{open ? <ul>{nodes(node.children, depth + 1)}</ul> : null}
				</li>
			);
		});
	return (
		<>
			<div className="border-border flex h-9 shrink-0 items-center gap-1 border-b pr-1 pl-3">
				<Search aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
				<input
					value={filter}
					onChange={(event) => setFilter(event.target.value)}
					placeholder={t("compareView.filter")}
					aria-label={t("compareView.filter")}
					className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-xs outline-none"
				/>
				{every.length ? (
					<button
						type="button"
						onClick={() => setClosed(allOpen ? new Set(every) : new Set())}
						aria-label={allOpen ? t("compareView.collapseAll") : t("compareView.expandAll")}
						title={allOpen ? t("compareView.collapseAll") : t("compareView.expandAll")}
						className="text-muted-foreground hover:text-foreground hover:bg-accent grid size-7 shrink-0 place-items-center rounded-md"
					>
						{allOpen ? (
							<ChevronsDownUp className="size-3.5" />
						) : (
							<ChevronsUpDown className="size-3.5" />
						)}
					</button>
				) : null}
			</div>
			<ul className="min-h-0 flex-1 overflow-auto py-1">{nodes(shown, 0)}</ul>
		</>
	);
}
