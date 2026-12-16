import { cn } from "cn";
import {
	ChevronDown,
	ChevronRight,
	ChevronsDownUp,
	ChevronsUpDown,
	Folder,
	FolderOpen,
	ListFilter,
	MessageSquare,
	MessageSquarePlus,
	Search,
	Send,
	X,
} from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";

import { Counts, statusLetter, type TreeNode, tree } from "@/modules/projects";
import { type FileFilters, filterCount, NO_FILTERS } from "@/modules/reviews/review/model";
import type { GitChange } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { compareFilesWidth, rememberCompareFilesWidth } from "@/shared/preferences/store";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { FileIcon } from "@/shared/ui/file-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";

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

/**
 * Commenting on a folder (by its path in the list): how to write one, or
 * none where it cannot be (a checkout's own folder).
 */
export type FolderCommenting = (
	folder: string,
) => ((body: string, now: boolean) => Promise<boolean>) | undefined;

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
	onCommentFolder,
	onPick,
	tools,
}: {
	files: GitChange[];
	viewed: ReadonlySet<string>;
	/** Comments on each file (and folder), by its path. */
	comments: ReadonlyMap<string, number>;
	/** Commenting on a folder, in a review. */
	onCommentFolder?: FolderCommenting;
	onPick: (path: string) => void;
	/** More beside the name filter: the review's filters. */
	tools?: ReactNode;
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
					"hover:bg-accent/60 flex w-full min-w-0 items-center gap-1.5 py-1 pr-3 text-left text-[0.8125rem]",
					viewed.has(change.path) && "text-muted-foreground",
				)}
			>
				<FileIcon path={change.path} className="size-4 shrink-0" />
				<span className="min-w-0 flex-1 truncate">{change.path.split("/").at(-1)}</span>
				<Counts change={change} />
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
			const write = onCommentFolder?.(node.path);
			const said = comments.get(node.path);
			return (
				<li key={`folder:${node.path}`} className="group/folder relative">
					{write ? <FolderComment folder={node.name} write={write} /> : null}
					<button
						type="button"
						onClick={() => toggle(node.path)}
						aria-expanded={open}
						style={{ paddingLeft: `${0.5 + depth * 0.875}rem` }}
						className={cn(
							"text-muted-foreground hover:text-foreground hover:bg-accent/60 flex w-full min-w-0 items-center gap-1 py-1 pr-3 text-left text-[0.8125rem]",
							write && "pr-9",
						)}
					>
						{open ? (
							<ChevronDown aria-hidden className="size-3 shrink-0" />
						) : (
							<ChevronRight aria-hidden className="size-3 shrink-0" />
						)}
						{open ? (
							<FolderOpen aria-hidden className="size-4 shrink-0" />
						) : (
							<Folder aria-hidden className="size-4 shrink-0" />
						)}
						<span className="min-w-0 truncate">{node.name}</span>
						{said ? (
							<span className="text-primary ml-auto flex shrink-0 items-center gap-0.5 text-[0.625rem]">
								<MessageSquare aria-hidden className="size-3" />
								{said}
							</span>
						) : null}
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
				{tools}
			</div>
			<ul className="min-h-0 flex-1 overflow-auto py-1">{nodes(shown, 0)}</ul>
		</>
	);
}

/** A comment on a folder as a whole, written from its row: pending, or sent at once. */
function FolderComment({
	folder,
	write,
}: {
	folder: string;
	write: (body: string, now: boolean) => Promise<boolean>;
}) {
	const { t } = useTranslation("reviews");
	const [open, setOpen] = useState(false);
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const submit = (now: boolean) => {
		if (!text.trim() || sending) return;
		setSending(true);
		void write(text.trim(), now)
			.then((done) => {
				if (!done) return;
				setText("");
				setOpen(false);
			})
			.finally(() => setSending(false));
	};
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				aria-label={t("files.commentFolder", { folder })}
				title={t("files.commentFolder", { folder })}
				className="text-muted-foreground hover:text-foreground hover:bg-accent absolute top-0.5 right-1 z-10 grid size-6 place-items-center rounded opacity-0 group-hover/folder:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 max-md:opacity-100"
			>
				<MessageSquarePlus className="size-3.5" />
			</PopoverTrigger>
			<PopoverContent align="start" className="flex w-80 flex-col gap-2 p-2">
				<span className="text-muted-foreground text-xs">
					{t("files.commentOnFolder", { folder })}
				</span>
				<textarea
					// oxlint-disable-next-line jsx-a11y/no-autofocus -- it opens for writing
					autoFocus
					value={text}
					rows={3}
					onChange={(event) => setText(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
							event.preventDefault();
							submit(false);
						}
					}}
					aria-label={t("files.commentOnFolder", { folder })}
					className="border-input bg-background focus-visible:ring-ring w-full resize-y rounded-md border px-2 py-1.5 text-xs outline-none focus-visible:ring-2"
				/>
				<span className="flex justify-end gap-1.5">
					<button
						type="button"
						disabled={!text.trim() || sending}
						onClick={() => submit(true)}
						title={t("reviewBar.commentNowHint")}
						className="border-border hover:bg-accent flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50"
					>
						<Send aria-hidden className="size-3.5" />
						{t("reviewBar.commentNow")}
					</button>
					<button
						type="button"
						disabled={!text.trim() || sending}
						onClick={() => submit(false)}
						className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-50"
					>
						{t("reviewBar.addToReview")}
					</button>
				</span>
			</PopoverContent>
		</Popover>
	);
}

/** Ticking a filter keeps the menu open, to tick several. */
function keepOpen(event: Event) {
	event.preventDefault();
}

/** What the filter menu offers: the repositories, extensions and statuses of the review's files. */
export interface FilterFacets {
	repositories: readonly { key: string; name: string }[];
	extensions: readonly { extension: string; count: number }[];
	statuses: readonly { status: string; count: number }[];
}

/**
 * Filters the changed files, the list and the diffs both: by repository
 * (a review across several), extension, status, those with comments and
 * those not viewed yet. A badge counts the filters on.
 */
export function FileFilterMenu({
	filters,
	facets,
	onChange,
}: {
	filters: FileFilters;
	facets: FilterFacets;
	onChange: (filters: FileFilters) => void;
}) {
	const { t } = useTranslation("reviews");
	const on = filterCount(filters);
	const toggle = (
		field: "repositories" | "extensions" | "statuses",
		value: string,
		checked: boolean,
	) =>
		onChange({
			...filters,
			[field]: checked
				? [...filters[field], value]
				: filters[field].filter((item) => item !== value),
		});
	const statusNames: Record<string, string> = {
		added: t("filters.statusName.added"),
		modified: t("filters.statusName.modified"),
		deleted: t("filters.statusName.deleted"),
		renamed: t("filters.statusName.renamed"),
		copied: t("filters.statusName.copied"),
		untracked: t("filters.statusName.untracked"),
		typeChanged: t("filters.statusName.typeChanged"),
		conflicted: t("filters.statusName.conflicted"),
	};
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={t("filters.title")}
				title={t("filters.title")}
				className={cn(
					"hover:text-foreground hover:bg-accent relative grid size-7 place-items-center rounded-md",
					on ? "text-primary" : "text-muted-foreground",
				)}
			>
				<ListFilter className="size-4" />
				{on ? (
					<span className="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 grid size-3.5 place-items-center rounded-full text-[0.5625rem] font-semibold tabular-nums">
						{on}
					</span>
				) : null}
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="max-h-[70vh] w-64 overflow-auto">
				<DropdownMenuLabel>{t("filters.show")}</DropdownMenuLabel>
				<DropdownMenuCheckboxItem
					checked={filters.unviewed}
					onSelect={keepOpen}
					onCheckedChange={(checked) => onChange({ ...filters, unviewed: checked === true })}
				>
					{t("filters.unviewed")}
				</DropdownMenuCheckboxItem>
				<DropdownMenuCheckboxItem
					checked={filters.commented}
					onSelect={keepOpen}
					onCheckedChange={(checked) => onChange({ ...filters, commented: checked === true })}
				>
					{t("filters.commented")}
				</DropdownMenuCheckboxItem>
				{facets.repositories.length > 1 ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuLabel>{t("filters.repository")}</DropdownMenuLabel>
						{facets.repositories.map((repository) => (
							<DropdownMenuCheckboxItem
								key={repository.key}
								checked={filters.repositories.includes(repository.key)}
								onSelect={keepOpen}
								onCheckedChange={(checked) =>
									toggle("repositories", repository.key, checked === true)
								}
							>
								<span className="truncate">{repository.name}</span>
							</DropdownMenuCheckboxItem>
						))}
					</>
				) : null}
				{facets.extensions.length > 1 ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuLabel>{t("filters.extension")}</DropdownMenuLabel>
						{facets.extensions.map(({ extension, count }) => (
							<DropdownMenuCheckboxItem
								key={extension || "none"}
								checked={filters.extensions.includes(extension)}
								onSelect={keepOpen}
								onCheckedChange={(checked) => toggle("extensions", extension, checked === true)}
							>
								<span className="min-w-0 flex-1 truncate font-mono text-xs">
									{extension || t("filters.noExtension")}
								</span>
								<span className="text-muted-foreground text-xs tabular-nums">{count}</span>
							</DropdownMenuCheckboxItem>
						))}
					</>
				) : null}
				{facets.statuses.length > 1 ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuLabel>{t("filters.status")}</DropdownMenuLabel>
						{facets.statuses.map(({ status, count }) => (
							<DropdownMenuCheckboxItem
								key={status}
								checked={filters.statuses.includes(status)}
								onSelect={keepOpen}
								onCheckedChange={(checked) => toggle("statuses", status, checked === true)}
							>
								<span
									className={cn(
										"w-3 shrink-0 text-center font-mono text-[0.625rem] font-bold",
										STATUS_TONE[status] ?? "text-amber-500",
									)}
								>
									{statusLetter(status)}
								</span>
								<span className="min-w-0 flex-1">{statusNames[status] ?? status}</span>
								<span className="text-muted-foreground text-xs tabular-nums">{count}</span>
							</DropdownMenuCheckboxItem>
						))}
					</>
				) : null}
				{on ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem onSelect={() => onChange(NO_FILTERS)}>
							<X aria-hidden className="size-3.5" />
							{t("filters.clear")}
						</DropdownMenuItem>
					</>
				) : null}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
