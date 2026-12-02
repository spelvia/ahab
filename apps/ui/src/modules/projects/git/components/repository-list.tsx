import { cn } from "cn";
import {
	ArrowDown,
	ArrowUp,
	ChevronRight,
	ChevronsDownUp,
	ChevronsUpDown,
	Folder,
	FolderGit2,
	FolderOpen,
	FolderTree,
	List,
	GitBranch,
	Layers,
	Pin,
	Search,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useSummary } from "@/modules/projects/git/api";
import { RefreshButton } from "@/modules/projects/git/components/repository-detail";
import {
	type RepositoryCard,
	type RepositoryNode,
	type RepositorySort,
	cardOrder,
	matchingCards,
	repositoryCards,
	repositoryFolders,
	repositoryTree,
} from "@/modules/projects/git/model";
import type { GitRepository, Project } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import {
	gitOpenFolders,
	gitPinned,
	gitRepositoryView,
	gitSort,
	rememberGitOpenFolders,
	rememberGitPinned,
	rememberGitRepositoryView,
	rememberGitSort,
} from "@/shared/preferences/store";
import { ViewOptions } from "@/shared/ui/view-options";

/** Whether `element` is on screen (or near it): only those cards ask Git. */
function useVisible<E extends Element>() {
	const ref = useRef<E>(null);
	const [visible, setVisible] = useState(false);
	useEffect(() => {
		const element = ref.current;
		if (!element || typeof IntersectionObserver === "undefined") {
			setVisible(true);
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => setVisible(entries.some((entry) => entry.isIntersecting)),
			{ rootMargin: "200px" },
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	return { ref, visible };
}

/**
 * The project's repositories, one card each: searched, pinned first, by
 * name or most changes; as a tree of their folders (each opens and closes)
 * or one list. A card opens its repository's page.
 */
export function RepositoryList({
	project,
	repositories,
	onOpen,
}: {
	project: Project;
	repositories: GitRepository[];
	onOpen: (repository: string) => void;
}) {
	const { t } = useTranslation("projects");
	const [query, setQuery] = useState("");
	const [sort, setSort] = useState<RepositorySort>(gitSort);
	const [pinned, setPinned] = useState(() => gitPinned(project.id));
	const [changes, setChanges] = useState<ReadonlyMap<string, number>>(new Map());
	const cards = useMemo(() => repositoryCards(repositories), [repositories]);
	const nested = cards.some((card) => card.repository.includes("/"));
	const [view, setView] = useState(() => gitRepositoryView() ?? (nested ? "tree" : "list"));
	const order = cardOrder({ sort, pinned, changes });
	const matching = matchingCards(cards, query);
	const togglePin = (repository: string) => {
		const next = pinned.includes(repository)
			? pinned.filter((path) => path !== repository)
			: [...pinned, repository];
		rememberGitPinned(project.id, next);
		setPinned(next);
	};
	// Each card tells its count, for sorting by changes.
	const counted = useCallback(
		(repository: string, count: number) =>
			setChanges((current) =>
				current.get(repository) === count ? current : new Map(current).set(repository, count),
			),
		[],
	);
	const card = (item: RepositoryCard, inTree = false) => (
		<li key={item.repository}>
			<Card
				projectId={project.id}
				projectName={project.name}
				card={item}
				inTree={inTree}
				pinned={pinned.includes(item.repository)}
				onPin={() => togglePin(item.repository)}
				onOpen={() => onOpen(item.repository)}
				onCount={counted}
			/>
		</li>
	);
	const asTree = view === "tree";
	// In the tree, the pinned ones stay on top; the others in their folders.
	const top = asTree ? matching.filter((item) => pinned.includes(item.repository)) : [];
	const nodes = asTree
		? repositoryTree(
				matching.filter((item) => !pinned.includes(item.repository)),
				order,
			)
		: [];
	const searching = query.trim() !== "";
	// The folders open: the top level's at first, then as left.
	const [open, setOpen] = useState<ReadonlySet<string>>(
		() =>
			new Set(
				gitOpenFolders(project.id) ??
					repositoryTree(cards, order).flatMap((node) =>
						node.kind === "folder" ? [node.path] : [],
					),
			),
	);
	const rememberOpen = (next: ReadonlySet<string>) => {
		rememberGitOpenFolders(project.id, [...next]);
		setOpen(next);
	};
	const folders = repositoryFolders(nodes);
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<div className="flex items-center gap-1 px-3 pb-2">
				<label className="border-input bg-background focus-within:ring-ring flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border px-2 focus-within:ring-2">
					<Search aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
					<input
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						placeholder={t("gitPanel.search", { count: cards.length })}
						aria-label={t("gitPanel.searchLabel")}
						className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
					/>
				</label>
				<RefreshButton projectId={project.id} />
				<ViewOptions
					label={t("gitPanel.viewOptions")}
					choices={[
						{
							title: t("gitPanel.showAs"),
							value: view,
							initial: nested ? "tree" : "list",
							options: [
								{ value: "tree", label: t("gitPanel.asTree"), icon: <FolderTree /> },
								{ value: "list", label: t("gitPanel.asList"), icon: <List /> },
							],
							onChange: (next: "tree" | "list") => {
								rememberGitRepositoryView(next);
								setView(next);
							},
						},
						{
							title: t("gitPanel.sortBy"),
							value: sort,
							initial: "name",
							options: [
								{ value: "name", label: t("gitPanel.byName") },
								{ value: "changes", label: t("gitPanel.byChanges") },
							],
							onChange: (next: RepositorySort) => {
								rememberGitSort(next);
								setSort(next);
							},
						},
					]}
					actions={
						asTree && folders.length
							? [
									{
										label: t("gitPanel.expandAll"),
										icon: <ChevronsUpDown />,
										onSelect: () => rememberOpen(new Set(folders)),
									},
									{
										label: t("gitPanel.collapseAll"),
										icon: <ChevronsDownUp />,
										onSelect: () => rememberOpen(new Set()),
									},
								]
							: []
					}
				/>
			</div>
			{asTree ? (
				<RepositoryTree
					projectId={project.id}
					nodes={nodes}
					top={top}
					open={open}
					onToggle={(path) => {
						const next = new Set(open);
						if (next.has(path)) next.delete(path);
						else next.add(path);
						rememberOpen(next);
					}}
					searching={searching}
					changes={changes}
					onCount={counted}
					card={card}
				/>
			) : (
				<ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-auto px-2 pb-3">
					{matching.toSorted(order).map((item) => card(item))}
					{matching.length === 0 ? <NoMatch /> : null}
				</ul>
			)}
		</div>
	);
}

function NoMatch() {
	const { t } = useTranslation("projects");
	return (
		<li className="text-muted-foreground px-1 py-6 text-center text-sm">{t("gitPanel.noMatch")}</li>
	);
}

/**
 * The repositories in their folders: the top level's folders open at
 * first, then as left; all open while searching. Pinned ones above.
 */
function RepositoryTree({
	projectId,
	nodes,
	top,
	open,
	onToggle,
	searching,
	changes,
	onCount,
	card,
}: {
	projectId: string;
	nodes: RepositoryNode[];
	top: RepositoryCard[];
	open: ReadonlySet<string>;
	onToggle: (path: string) => void;
	searching: boolean;
	changes: ReadonlyMap<string, number>;
	onCount: (repository: string, count: number) => void;
	card: (item: RepositoryCard, inTree?: boolean) => ReactNode;
}) {
	const { t } = useTranslation("projects");
	const render = (list: RepositoryNode[]): ReactNode =>
		list.map((node) =>
			node.kind === "card" ? (
				card(node.card, true)
			) : (
				<li key={`folder:${node.path}`}>
					<FolderRow
						projectId={projectId}
						node={node}
						open={searching || open.has(node.path)}
						changes={changes}
						onCount={onCount}
						onToggle={() => onToggle(node.path)}
					/>
					{searching || open.has(node.path) ? (
						<ul className="border-border/70 mt-0.5 ml-3.5 flex flex-col gap-0.5 border-l pl-1.5">
							{render(node.children)}
						</ul>
					) : null}
				</li>
			),
		);
	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-auto px-2 pb-3">
			{top.length ? (
				<section aria-label={t("gitPanel.pinned")} className="border-border mb-2 border-b pb-2">
					<ul className="flex flex-col gap-0.5">{top.map((item) => card(item))}</ul>
				</section>
			) : null}
			<ul className="flex flex-col gap-0.5">
				{render(nodes)}
				{nodes.length + top.length === 0 ? <NoMatch /> : null}
			</ul>
		</div>
	);
}

/**
 * A folder of repositories: how many it holds and, once Git has told,
 * how many have changes. Closed, it still asks for them (only while on
 * screen), so the count and ordering by changes hold.
 */
function FolderRow({
	projectId,
	node,
	open,
	changes,
	onCount,
	onToggle,
}: {
	projectId: string;
	node: Extract<RepositoryNode, { kind: "folder" }>;
	open: boolean;
	changes: ReadonlyMap<string, number>;
	onCount: (repository: string, count: number) => void;
	onToggle: () => void;
}) {
	const { t } = useTranslation("projects");
	const { ref, visible } = useVisible<HTMLButtonElement>();
	const changed = node.cards.filter((card) => (changes.get(card.repository) ?? 0) > 0).length;
	return (
		<>
			<button
				ref={ref}
				type="button"
				onClick={onToggle}
				aria-expanded={open}
				className="hover:bg-accent/60 focus-visible:ring-ring flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left outline-none focus-visible:ring-2"
			>
				<ChevronRight
					aria-hidden
					className={cn(
						"text-muted-foreground size-3.5 shrink-0 transition-transform",
						open && "rotate-90",
					)}
				/>
				{open ? (
					<FolderOpen aria-hidden className="text-muted-foreground size-4 shrink-0" />
				) : (
					<Folder aria-hidden className="text-muted-foreground size-4 shrink-0" />
				)}
				<span className="text-heading min-w-0 truncate text-sm font-medium" title={node.name}>
					{node.name}
				</span>
				<span className="text-muted-foreground ml-auto flex shrink-0 items-center gap-2 text-xs tabular-nums">
					{changed ? (
						<span
							className="rounded-full bg-amber-500/15 px-1.5 font-medium text-amber-700 dark:text-amber-300"
							title={t("gitPanel.changedIn", { count: changed })}
						>
							{changed}
						</span>
					) : null}
					<span
						className="min-w-5 text-center"
						title={t("gitPanel.inFolder", { count: node.cards.length })}
					>
						{node.cards.length}
					</span>
				</span>
			</button>
			{!open && visible
				? node.cards.map((card) => (
						<Probe
							key={card.repository}
							projectId={projectId}
							repository={card.repository}
							onCount={onCount}
						/>
					))
				: null}
		</>
	);
}

/** Asks Git how many files a repository has changed, for its folder's row. */
function Probe({
	projectId,
	repository,
	onCount,
}: {
	projectId: string;
	repository: string;
	onCount: (repository: string, count: number) => void;
}) {
	const changes = useSummary(projectId, repository || undefined).data?.changes;
	useEffect(() => {
		if (changes !== undefined) onCount(repository, changes);
	}, [changes, onCount, repository]);
	return null;
}

function Card({
	projectId,
	projectName,
	card,
	inTree,
	pinned,
	onPin,
	onOpen,
	onCount,
}: {
	projectId: string;
	/** The name of the card for the project's own repository. */
	projectName: string;
	card: RepositoryCard;
	/** In the tree of folders, which already says where it is. */
	inTree: boolean;
	pinned: boolean;
	onPin: () => void;
	onOpen: () => void;
	onCount: (repository: string, count: number) => void;
}) {
	const { t } = useTranslation("projects");
	const { ref, visible } = useVisible<HTMLDivElement>();
	const summary = useSummary(projectId, card.repository, visible);
	const data = summary.data;
	useEffect(() => {
		if (data) onCount(card.repository, data.changes);
	}, [data, onCount, card.repository]);
	const folder = !inTree && card.repository.includes("/") ? card.repository : undefined;
	const worktrees = card.checkouts.length - 1;
	const name = card.name || projectName;
	const shownBranch = data?.branch ?? card.branch ?? data?.head;
	return (
		<div ref={ref} className="group hover:bg-accent/60 flex min-w-0 items-center rounded-md">
			<button
				type="button"
				onClick={onOpen}
				title={card.repository || name}
				className="focus-visible:ring-ring flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md pl-2 text-left outline-none focus-visible:ring-2"
			>
				{/* In the tree, level with the folders' icons, after their arrows. */}
				{inTree ? <span aria-hidden className="w-3.5 shrink-0" /> : null}
				<FolderGit2 aria-hidden className="text-muted-foreground size-4 shrink-0" />
				{/* The branch or folder wraps out of sight when too little of it would fit. */}
				<span className="flex h-5 min-w-0 flex-1 flex-wrap items-center gap-x-2 overflow-hidden">
					<span className="text-heading max-w-full truncate text-sm leading-5 font-medium">
						{name}
					</span>
					{folder ? (
						<span className="text-muted-foreground max-w-full min-w-16 flex-1 basis-0 truncate text-xs leading-5">
							{folder}
						</span>
					) : shownBranch ? (
						<span className="text-muted-foreground flex max-w-full min-w-16 flex-1 basis-0 items-center gap-1 text-xs leading-5">
							<GitBranch aria-hidden className="size-3 shrink-0" />
							<span className="truncate font-mono">{shownBranch}</span>
						</span>
					) : null}
				</span>
				<span className="text-muted-foreground flex shrink-0 items-center gap-2 pl-1 text-xs tabular-nums">
					{data?.ahead ? (
						<span className="flex items-center" title={t("gitPanel.ahead", { count: data.ahead })}>
							<ArrowUp aria-hidden className="size-3" />
							{data.ahead}
						</span>
					) : null}
					{data?.behind ? (
						<span
							className="flex items-center"
							title={t("gitPanel.behind", { count: data.behind })}
						>
							<ArrowDown aria-hidden className="size-3" />
							{data.behind}
						</span>
					) : null}
					{worktrees > 0 ? (
						<span
							className="flex items-center gap-0.5"
							title={t("gitPanel.worktrees", { count: worktrees })}
						>
							<Layers aria-hidden className="size-3" />
							{worktrees}
						</span>
					) : null}
					{data?.changes ? (
						<span
							className="rounded-full bg-amber-500/15 px-1.5 font-medium text-amber-700 dark:text-amber-300"
							title={t("gitPanel.changed", { count: data.changes })}
						>
							{data.changes}
						</span>
					) : null}
				</span>
			</button>
			<button
				type="button"
				onClick={onPin}
				aria-label={pinned ? t("gitPanel.unpin") : t("gitPanel.pin")}
				title={pinned ? t("gitPanel.unpin") : t("gitPanel.pin")}
				aria-pressed={pinned}
				className={cn(
					"hover:bg-accent focus-visible:ring-ring mx-0.5 size-6 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2",
					pinned
						? "text-foreground grid"
						: "text-muted-foreground hidden group-hover:grid focus-visible:grid max-md:grid max-md:opacity-60",
				)}
			>
				<Pin className={cn("size-3.5", pinned && "fill-current")} />
			</button>
		</div>
	);
}
