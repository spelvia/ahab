import { cn } from "cn";
import {
	ArrowDown,
	ArrowLeft,
	ArrowUp,
	ChevronDown,
	ChevronRight,
	Cloud,
	ExternalLink,
	FolderGit2,
	FolderOpen,
	GitBranch,
	GitCommitHorizontal,
	GitCompareArrows,
	Info,
	Layers,
	MessageSquare,
	RefreshCw,
	Search,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import {
	useBranches,
	useGitActions,
	useGraphLog,
	useInfo,
	useRefreshGit,
	useSummary,
	useWorktrees,
} from "@/modules/projects/git/api";
import { useReviews } from "@/modules/projects/git/hooks";
import {
	type BranchGrouping,
	type BranchSort,
	type Comparison,
	type RefRowItem,
	refGroups,
	sortRefRows,
} from "@/modules/projects/git/model";
import type {
	GitBranch as Branch,
	GitWorktree,
	Project,
} from "@/shared/api/generated/ahab.schemas";
import { ago, agoInWords } from "@/shared/format";
import { formatDate, formatNumber, useTranslation } from "@/shared/i18n";
import {
	gitBranchView,
	gitFoldedRefGroups,
	rememberGitBranchView,
	rememberGitFoldedRefGroups,
} from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Picker } from "@/shared/ui/picker";
import { toast, toastError } from "@/shared/ui/toast";
import { ViewOptions } from "@/shared/ui/view-options";

/** What a row of Branches & worktrees opens: a checkout's page, or a branch's. */
export type RefTarget =
	| { kind: "checkout"; path: string; branch?: string | null }
	| { kind: "branch"; name: string; remote: boolean };

/** A checkout as the API takes it: absent for the project's own folder. */
export function apiPath(path: string | undefined): string | undefined {
	return path ? path : undefined;
}

/**
 * The branch comparisons start from: the repository's default (what
 * `origin/HEAD` names), else `main` or `master` (local, else remote), else
 * the current.
 */
export function defaultBase(branches: {
	local: Branch[];
	remote: Branch[];
	current?: string | null;
	default?: string | null;
}) {
	const names = [...branches.local, ...branches.remote].map((branch) => branch.name);
	return (
		branches.default ??
		["main", "master", "origin/main", "origin/master"].find((name) => names.includes(name)) ??
		branches.current ??
		names[0]
	);
}

/**
 * A repository's page in the Git panel: which checkout (its own folder or
 * a worktree), comparing, its branches and worktrees; then, through
 * `children`, the checkout's changes, graph and stashes.
 */
export function RepositoryHeaderBar({
	name,
	onBack,
	compareOpen,
	onToggleCompare,
	extra,
}: {
	name: string;
	onBack?: () => void;
	compareOpen: boolean;
	onToggleCompare: () => void;
	/** Buttons for the checkout (Pin, from language tooling). */
	extra?: ReactNode;
}) {
	const { t } = useTranslation("projects");
	return (
		<div className="flex h-9 min-w-0 shrink-0 items-center gap-1 px-2">
			{onBack ? (
				<button
					type="button"
					onClick={onBack}
					aria-label={t("gitPanel.back")}
					title={t("gitPanel.back")}
					className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid size-7 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2"
				>
					<ArrowLeft className="size-4" />
				</button>
			) : null}
			<FolderGit2 aria-hidden className="text-muted-foreground ml-1 size-4 shrink-0" />
			<h2 className="text-heading min-w-0 flex-1 truncate text-sm font-semibold" title={name}>
				{name}
			</h2>
			{extra}
			<Button
				size="xs"
				variant={compareOpen ? "secondary" : "ghost"}
				onClick={onToggleCompare}
				aria-expanded={compareOpen}
			>
				<GitCompareArrows />
				{t("gitPanel.compare")}
			</Button>
		</div>
	);
}

/** Choosing two sides and how to compare them, then opening the comparison. */
/**
 * What either side of a comparison can be, as a picker's options: a
 * checkout's branches, local then remote; and, for the compared side, its
 * files as they are.
 */
export function useRefOptions(
	projectId: string,
	checkout: string | undefined,
	checkoutName: string,
) {
	const { t } = useTranslation("projects");
	const branches = useBranches(projectId, checkout);
	const data = branches.data;
	const log = useGraphLog(projectId, checkout, false);
	const option = (branch: Branch, remote: boolean) => ({
		value: branch.name,
		label: branch.name,
		// Where it is checked out: compared there, its uncommitted files too.
		note:
			branch.name === data?.current
				? t("gitPanel.currentLive")
				: branch.worktree !== undefined && branch.worktree !== null
					? t("gitPanel.inWorktree", { path: branch.worktree || t("gitPanel.projectFolder") })
					: undefined,
		icon: remote ? <Cloud className="size-3.5" /> : <GitBranch className="size-3.5" />,
	});
	const refs = data
		? [...data.local.map((b) => option(b, false)), ...data.remote.map((b) => option(b, true))]
		: [];
	// The checkout's latest commits, so either side can be a commit: a range.
	const commits = (log.data?.pages[0]?.commits ?? []).slice(0, RECENT_COMMITS).map((commit) => ({
		value: commit.short,
		label: `${commit.short} ${commit.subject}`,
		note: ago(commit.time * 1000),
		icon: <GitCommitHorizontal className="size-3.5" />,
	}));
	const files = {
		value: "",
		label: t("gitPanel.filesAsTheyAre", { name: checkoutName }),
		description: t("gitPanel.filesAsTheyAreHint"),
		icon: <FolderOpen className="size-3.5" />,
	};
	/** The checkout a local branch is checked out in, if any (`""`: the project's folder). */
	const worktreeOf = (name: string): string | undefined => {
		if (name === data?.current) return checkout ?? "";
		const found = data?.local.find((branch) => branch.name === name)?.worktree;
		return found ?? undefined;
	};
	return { data, refs, commits, files, worktreeOf };
}

/** How many of a checkout's latest commits the sides offer. */
const RECENT_COMMITS = 30;

export function CompareForm({
	project,
	checkout,
	checkoutName,
	initialHead,
	onCompare,
	bare = false,
}: {
	project: Project;
	/** Without its own frame, inside a popover. */
	bare?: boolean;
	/** The checkout to compare in. */
	checkout?: string;
	checkoutName: string;
	/** The side to compare, when a row asked. */
	initialHead?: string;
	onCompare: (comparison: Comparison) => void;
}) {
	const { t } = useTranslation("projects");
	const { data, refs, commits, worktreeOf } = useRefOptions(project.id, checkout, checkoutName);
	const [base, setBase] = useState<string>();
	const [head, setHead] = useState<string | undefined>(initialHead || undefined);
	const shownBase = base ?? (data ? defaultBase(data) : undefined);
	// The branch checked out here, by default: with its uncommitted files.
	const shownHead = head ?? data?.current ?? undefined;
	const options = [...refs, ...commits];
	return (
		<div
			className={cn(
				"flex flex-col gap-2 text-xs",
				!bare && "border-border bg-muted/30 mx-2 mb-2 rounded-lg border p-2.5",
			)}
		>
			<div className="grid grid-cols-[4.5rem_1fr] items-center gap-x-2 gap-y-1.5">
				<span className="text-muted-foreground">{t("gitPanel.base")}</span>
				<Picker
					label={t("gitPanel.base")}
					value={shownBase}
					options={options}
					onChange={setBase}
					className="border-input bg-background w-full max-w-none border [&>span]:flex-1 [&>span]:text-left"
				/>
				<span className="text-muted-foreground">{t("gitPanel.compareSide")}</span>
				<Picker
					label={t("gitPanel.compareSide")}
					value={shownHead}
					options={options}
					onChange={setHead}
					className="border-input bg-background w-full max-w-none border [&>span]:flex-1 [&>span]:text-left"
				/>
			</div>
			<p className="text-muted-foreground">{t("gitPanel.compareHint")}</p>
			<div className="flex justify-end">
				<Button
					size="xs"
					disabled={!shownBase || !shownHead || shownBase === shownHead}
					onClick={() => {
						if (!shownBase || !shownHead) return;
						// Compared where it is checked out, so its uncommitted files count.
						const at = worktreeOf(shownHead);
						onCompare({
							repository: at === undefined ? checkout : at || undefined,
							name: at === undefined ? checkoutName : at || project.name,
							base: shownBase,
							head: shownHead,
							mode: "pullRequest",
						});
					}}
				>
					{t("gitPanel.compareGo")}
				</Button>
			</div>
		</div>
	);
}

/** A part of the repository's page that folds: Branches, Worktrees. */
function Section({
	title,
	count,
	icon,
	children,
	defaultOpen = true,
	actions,
}: {
	title: string;
	count?: number;
	icon: ReactNode;
	children: ReactNode;
	defaultOpen?: boolean;
	actions?: ReactNode;
}) {
	const [open, setOpen] = useState(defaultOpen);
	return (
		<section aria-label={title} className="flex flex-col">
			<div className="flex h-8 items-center gap-1 pr-2 pl-1">
				<button
					type="button"
					onClick={() => setOpen((value) => !value)}
					aria-expanded={open}
					className="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 text-left text-[0.6875rem] font-semibold tracking-wide uppercase outline-none focus-visible:ring-2"
				>
					{open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
					<span className="[&_svg]:size-3.5">{icon}</span>
					{title}
					{count !== undefined ? (
						<span className="text-muted-foreground/80 font-normal tracking-normal normal-case">
							{count}
						</span>
					) : null}
				</button>
				{actions}
			</div>
			{open ? children : null}
		</section>
	);
}

/**
 * The repository's branches and worktrees in one list: the branches
 * checked out in a worktree first (the page's own checkout at the top),
 * marked as worktrees with their folder and changes; then the other
 * branches; remote ones folded. A worktree opens as the page's checkout,
 * switches its branch or compares its files; a branch switches or compares.
 */
export function BranchesSection({
	project,
	repository,
	checkout,
	onOpen,
	onCompare,
	onCompareFiles,
}: {
	project: Project;
	/** The repository's folder (its worktrees' list); absent for the project's own. */
	repository?: string;
	checkout?: string;
	/** Opens a row's page: a checkout's, or a branch's. */
	onOpen: (target: RefTarget) => void;
	/** Compares a branch against the default base. */
	onCompare: (head: string) => void;
	/** Compares a worktree's files as they are against the default base. */
	onCompareFiles: (worktree: string) => void;
}) {
	const { t } = useTranslation("projects");
	const branches = useBranches(project.id, checkout);
	const worktrees = useWorktrees(project.id, repository);
	const actions = useGitActions(project.id);
	const [query, setQuery] = useState("");
	const [remote, setRemote] = useState(false);
	const [view, setView] = useState(gitBranchView);
	const data = branches.data;
	const trees = worktrees.data?.items ?? [];
	const hidden = worktrees.data?.hidden ?? 0;
	const readOnly = project.mode === "readOnly";
	const words = query.toLowerCase();
	const matches = (...texts: (string | null | undefined)[]) =>
		texts.some((text) => text?.toLowerCase().includes(words));
	const local = data?.local ?? [];
	type Row = RefRowItem<Branch, GitWorktree>;
	const isHere = (tree: GitWorktree) => (tree.path || undefined) === checkout;
	// Each worktree with the branch it is on, then the branches checked out nowhere.
	const inTrees: Row[] = trees.map((tree) => ({
		tree,
		branch: local.find((branch) => branch.name === tree.branch),
		here: isHere(tree),
	}));
	const elsewhere: Row[] = local
		.filter((branch) => !trees.some((tree) => tree.branch === branch.name))
		.map((branch) => ({ branch }));
	const rows = sortRefRows(
		[...inTrees, ...elsewhere].filter((row) =>
			matches(row.branch?.name, row.tree?.branch, row.tree?.path),
		),
		view.sort,
	);
	// The default branch heads the list, above every group and the current one.
	const defaultRow = rows.find((row) => row.branch && row.branch.name === data?.default);
	const groups = refGroups(
		rows.filter((row) => row !== defaultRow),
		view.group,
	);
	const [folded, setFolded] = useState(gitFoldedRefGroups);
	const isFolded = (key: string) => folded[`${view.group}:${key}`] ?? FOLDED_AT_FIRST.has(key);
	const toggleGroup = (key: string) => {
		const next = { ...folded, [`${view.group}:${key}`]: !isFolded(key) };
		rememberGitFoldedRefGroups(next);
		setFolded(next);
	};
	const remotes = sortRefRows(
		(data?.remote ?? []).filter((branch) => matches(branch.name)).map((branch) => ({ branch })),
		view.sort,
	).flatMap((row) => (row.branch ? [row.branch] : []));
	// Branches a worktree can switch to: checked out nowhere.
	const free = local.filter((branch) => !trees.some((tree) => tree.branch === branch.name));
	const switchIn = (path: string | undefined, branch: string, isRemote: boolean) =>
		actions.switchBranch.mutate(
			{
				id: project.id,
				params: path ? { repository: path } : undefined,
				data: { branch, remote: isRemote, stash: false },
			},
			{
				onSuccess: () => toast(t("branchPicker.switched", { branch })),
				onError: toastError,
			},
		);
	const renderRow = ({ branch, tree }: Row) => (
		<RefRow
			key={tree ? `tree:${tree.path}` : `branch:${branch?.name}`}
			project={project}
			branch={branch}
			tree={tree}
			here={tree ? isHere(tree) : false}
			isDefault={branch?.name === data?.default}
			free={free}
			readOnly={readOnly}
			busy={actions.switchBranch.isPending}
			onOpen={() =>
				tree
					? onOpen({ kind: "checkout", path: tree.path, branch: tree.branch })
					: branch && onOpen({ kind: "branch", name: branch.name, remote: false })
			}
			onSwitch={(name) => switchIn(tree ? tree.path || undefined : checkout, name, false)}
			onCompare={() => branch && onCompare(branch.name)}
			onCompareFiles={() => tree && onCompareFiles(tree.path)}
		/>
	);
	return (
		<Section
			title={t("gitPanel.branchesAndWorktrees")}
			count={local.length}
			icon={<GitBranch />}
			actions={
				<span className="flex items-center">
					<RefreshButton projectId={project.id} size="sm" />
					<BranchViewMenu
						view={view}
						onChange={(next) => {
							rememberGitBranchView(next);
							setView(next);
						}}
					/>
				</span>
			}
		>
			<div className="flex flex-col gap-0.5 px-2 pb-2">
				{local.length + (data?.remote.length ?? 0) > 8 ? (
					<label className="border-input bg-background focus-within:ring-ring mb-1 flex h-7 items-center gap-1.5 rounded-md border px-2 focus-within:ring-2">
						<Search aria-hidden className="text-muted-foreground size-3 shrink-0" />
						<input
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							placeholder={t("gitPanel.findBranch")}
							aria-label={t("gitPanel.findBranch")}
							className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-xs outline-none"
						/>
					</label>
				) : null}
				{branches.isPending ? (
					<p className="text-muted-foreground px-1 text-xs">
						{t("state.loading", { ns: "common" })}
					</p>
				) : null}
				{defaultRow ? renderRow(defaultRow) : null}
				{groups.map((group) => {
					const shut = view.group !== "none" && isFolded(group.key);
					return (
						<div key={group.key} className="flex flex-col gap-0.5">
							{view.group !== "none" ? (
								<button
									type="button"
									onClick={() => toggleGroup(group.key)}
									aria-expanded={!shut}
									className="text-muted-foreground hover:text-foreground hover:bg-accent/50 focus-visible:ring-ring mt-1 flex items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs font-medium outline-none focus-visible:ring-2"
								>
									<ChevronRight
										aria-hidden
										className={cn("size-3.5 shrink-0 transition-transform", !shut && "rotate-90")}
									/>
									<span className="min-w-0 truncate">
										{t(`gitPanel.refGroup.${group.key as "active"}`, { base: data?.default ?? "" })}
									</span>
									<span className="text-muted-foreground/70 font-normal tabular-nums">
										{group.rows.length}
									</span>
								</button>
							) : null}
							{shut ? null : group.rows.map(renderRow)}
						</div>
					);
				})}
				{hidden ? (
					<p className="text-muted-foreground px-1 text-[0.6875rem] text-pretty">
						{t("gitPanel.hiddenWorktrees", { count: hidden })}
					</p>
				) : null}
				{remotes.length ? (
					<>
						<button
							type="button"
							onClick={() => setRemote((value) => !value)}
							aria-expanded={remote}
							className="text-muted-foreground hover:text-foreground mt-1 flex items-center gap-1 px-1 text-xs"
						>
							{remote ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
							{t("gitPanel.remoteBranches", { count: remotes.length })}
						</button>
						{remote
							? remotes.map((branch) => (
									<RefRow
										key={`remote:${branch.name}`}
										project={project}
										branch={branch}
										remote
										here={false}
										free={[]}
										readOnly={readOnly}
										busy={actions.switchBranch.isPending}
										onOpen={() => onOpen({ kind: "branch", name: branch.name, remote: true })}
										onSwitch={() => switchIn(checkout, branch.name, true)}
										onCompare={() => onCompare(branch.name)}
										onCompareFiles={() => undefined}
									/>
								))
							: null}
					</>
				) : null}
			</div>
		</Section>
	);
}

/**
 * A branch, a worktree, or a branch checked out in a worktree: a branch's
 * icon or a worktree's (with its folder and changes), and what can be done
 * with it.
 */
function RefRow({
	project,
	branch,
	tree,
	remote = false,
	here,
	isDefault = false,
	free,
	readOnly,
	busy,
	onOpen,
	onSwitch,
	onCompare,
	onCompareFiles,
}: {
	project: Project;
	branch?: Branch;
	tree?: GitWorktree;
	remote?: boolean;
	/** The page's checkout. */
	here: boolean;
	/** The repository's default branch. */
	isDefault?: boolean;
	/** Branches a worktree can switch to. */
	free: Branch[];
	readOnly: boolean;
	busy: boolean;
	/** Opens its page. */
	onOpen: () => void;
	onSwitch: (branch: string) => void;
	onCompare: () => void;
	onCompareFiles: () => void;
}) {
	const { t } = useTranslation("projects");
	const summary = useSummary(
		project.id,
		tree ? tree.path || undefined : undefined,
		Boolean(tree) && !tree?.prunable,
	);
	const changes = summary.data?.changes;
	const name = branch?.name ?? tree?.branch ?? tree?.head ?? "—";
	const folder = tree ? tree.path || t("gitPanel.projectFolder") : undefined;
	const Icon = remote ? Cloud : tree && !tree.main ? Layers : GitBranch;
	return (
		<div
			className={cn(
				"group hover:bg-accent/60 flex min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-2",
				here && "bg-accent/50",
			)}
		>
			<Icon
				aria-hidden
				className={cn(
					"size-4 shrink-0 self-start",
					"mt-0.5",
					here ? "text-primary" : tree && !tree.main ? "text-violet-500" : "text-muted-foreground",
				)}
			/>
			<button
				type="button"
				onClick={onOpen}
				className="focus-visible:ring-ring flex min-w-0 flex-1 flex-col gap-0.5 rounded text-left outline-none focus-visible:ring-2"
			>
				<span className="flex min-w-0 items-center gap-1.5">
					<span
						className={cn(
							"text-foreground truncate font-mono text-[0.8125rem]",
							here && "text-heading font-semibold",
						)}
						title={name}
					>
						{name}
					</span>
					{here ? <Tag tone="primary">{t("gitPanel.current")}</Tag> : null}
					{isDefault ? <Tag>{t("gitPanel.default")}</Tag> : null}
					{branch?.merged ? <Tag tone="success">{t("gitPanel.merged")}</Tag> : null}
				</span>
				<span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
					{tree ? (
						<>
							<span className="truncate font-mono" title={folder}>
								{folder}
							</span>
							{!tree.inside ? <span className="shrink-0">· {t("gitPanel.outside")}</span> : null}
							{tree.prunable ? (
								<span className="shrink-0">· {t("gitPanel.missing")}</span>
							) : changes ? (
								<span className="shrink-0 text-amber-600 dark:text-amber-400">
									· {t("gitPanel.changed", { count: changes })}
								</span>
							) : null}
						</>
					) : branch ? (
						<>
							<span className="truncate">{branch.subject}</span>
							<span className="shrink-0">· {ago(branch.time * 1000)}</span>
						</>
					) : null}
					{branch?.ahead || branch?.behind ? (
						<span className="ml-auto flex shrink-0 items-center gap-1.5 pl-1 tabular-nums">
							{branch.ahead ? (
								<span
									className="flex items-center"
									title={t("gitPanel.ahead", { count: branch.ahead })}
								>
									<ArrowUp aria-hidden className="size-3" />
									{branch.ahead}
								</span>
							) : null}
							{branch.behind ? (
								<span
									className="flex items-center"
									title={t("gitPanel.behind", { count: branch.behind })}
								>
									<ArrowDown aria-hidden className="size-3" />
									{branch.behind}
								</span>
							) : null}
						</span>
					) : null}
				</span>
			</button>
			<span className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100">
				{!tree && !here && !readOnly ? (
					<Button
						size="xs"
						variant="ghost"
						disabled={busy}
						onClick={() => branch && onSwitch(branch.name)}
					>
						{t("gitPanel.switch")}
					</Button>
				) : null}
				{tree && !tree.prunable && !readOnly && free.length ? (
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button
								size="icon-xs"
								variant="ghost"
								aria-label={t("gitPanel.switchIn", { path: folder })}
								title={t("gitPanel.switchIn", { path: folder })}
							>
								<GitBranch />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" className="max-h-72 w-60 overflow-auto">
							{free.map((other) => (
								<DropdownMenuItem
									key={other.name}
									onSelect={() => onSwitch(other.name)}
									className="font-mono text-xs"
								>
									{other.name}
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>
				) : null}
				{tree && !tree.prunable && !branch ? (
					<Button
						size="icon-xs"
						variant="ghost"
						onClick={onCompareFiles}
						aria-label={t("gitPanel.compareWorktree", { path: folder })}
						title={t("gitPanel.compareWorktree", { path: folder })}
					>
						<FolderOpen />
					</Button>
				) : null}
				{branch ? (
					<Button
						size="icon-xs"
						variant="ghost"
						onClick={onCompare}
						aria-label={t("gitPanel.compareBranch", { branch: branch.name })}
						title={t("gitPanel.compareBranch", { branch: branch.name })}
					>
						<GitCompareArrows />
					</Button>
				) : null}
			</span>
		</div>
	);
}

/** Sorting and grouping the branches: the same options button as everywhere. */
function BranchViewMenu({
	view,
	onChange,
}: {
	view: { sort: BranchSort; group: BranchGrouping };
	onChange: (view: { sort: BranchSort; group: BranchGrouping }) => void;
}) {
	const { t } = useTranslation("projects");
	return (
		<ViewOptions
			size="sm"
			label={t("gitPanel.branchView")}
			choices={[
				{
					title: t("gitPanel.sortBy"),
					value: view.sort,
					initial: "recent",
					options: (["recent", "name"] as const).map((sort) => ({
						value: sort,
						label: t(`gitPanel.branchSort.${sort}`),
					})),
					onChange: (sort: BranchSort) => onChange({ ...view, sort }),
				},
				{
					title: t("gitPanel.groupBy"),
					value: view.group,
					initial: "status",
					options: (["status", "activity", "none"] as const).map((group) => ({
						value: group,
						label: t(`gitPanel.branchGroup.${group}`),
					})),
					onChange: (group: BranchGrouping) => onChange({ ...view, group }),
				},
			]}
		/>
	);
}

/**
 * The repository at a glance: its remotes (each opens in the browser),
 * its last commit, and its history in numbers.
 */
export function AboutSection({ project, checkout }: { project: Project; checkout?: string }) {
	const { t } = useTranslation("projects");
	const info = useInfo(project.id, checkout).data;
	const branches = useBranches(project.id, checkout).data;
	if (!info) return null;
	const stats = [
		{ label: t("gitPanel.stat.commits"), value: formatNumber(info.commits) },
		{
			label: t("gitPanel.stat.branches"),
			value: branches ? formatNumber(branches.local.length) : "–",
		},
		{ label: t("gitPanel.stat.contributors"), value: formatNumber(info.contributors) },
		{ label: t("gitPanel.stat.tags"), value: formatNumber(info.tags) },
		{ label: t("gitPanel.stat.stashes"), value: formatNumber(info.stashes) },
		{
			label: t("gitPanel.stat.since"),
			value: info.firstCommit
				? formatDate(info.firstCommit * 1000, { year: "numeric", month: "short" })
				: "–",
		},
	];
	return (
		<Section title={t("gitPanel.about")} icon={<Info />}>
			<div className="flex flex-col gap-3 px-3 pb-3">
				<dl className="bg-border grid grid-cols-3 gap-px overflow-hidden rounded-md border">
					{stats.map((stat) => (
						<div key={stat.label} className="bg-background flex min-w-0 flex-col px-2 py-1.5">
							<dd className="text-heading truncate text-sm font-semibold tabular-nums">
								{stat.value}
							</dd>
							<dt className="text-muted-foreground order-first truncate text-xs">{stat.label}</dt>
						</div>
					))}
				</dl>
				<AboutPart title={t("gitPanel.remotes", { count: info.remotes.length })}>
					{info.remotes.length === 0 ? (
						<p className="text-muted-foreground text-xs">{t("gitPanel.noRemote")}</p>
					) : (
						<ul className="flex flex-col gap-1">
							{info.remotes.map((remote) => {
								const shown = remote.web ? remote.web.replace(/^https?:\/\//u, "") : remote.url;
								return (
									<li key={remote.name} className="flex min-w-0 items-center gap-2 text-sm">
										<Cloud aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
										<span className="text-foreground shrink-0 font-medium">{remote.name}</span>
										{remote.web ? (
											<a
												href={remote.web}
												target="_blank"
												rel="noreferrer"
												title={t("gitPanel.openRemote", { name: remote.name })}
												className="text-muted-foreground hover:text-foreground flex min-w-0 items-center gap-1 text-xs hover:underline"
											>
												<span className="truncate">{shown}</span>
												<ExternalLink aria-hidden className="size-3 shrink-0" />
											</a>
										) : (
											<span className="text-muted-foreground truncate text-xs" title={remote.url}>
												{shown}
											</span>
										)}
									</li>
								);
							})}
						</ul>
					)}
					{info.remotes.length ? (
						<p className="text-muted-foreground mt-1 text-xs">
							{info.fetched
								? t("gitPanel.fetched", { when: agoInWords(info.fetched * 1000) })
								: t("gitPanel.neverFetched")}
						</p>
					) : null}
				</AboutPart>
			</div>
		</Section>
	);
}

/** A part of About under its small heading. */
function AboutPart({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div className="flex min-w-0 flex-col">
			<h3 className="text-muted-foreground mb-1 text-xs font-medium">{title}</h3>
			{children}
		</div>
	);
}

/** Asks Git again for everything in the panel, turning while it does. */
export function RefreshButton({
	projectId,
	size = "md",
}: {
	projectId: string;
	size?: "sm" | "md";
}) {
	const { t } = useTranslation("projects");
	const { refresh, refreshing } = useRefreshGit(projectId);
	return (
		<button
			type="button"
			onClick={refresh}
			disabled={refreshing}
			aria-label={t("gitPanel.refresh")}
			title={t("gitPanel.refresh")}
			className={cn(
				"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2 disabled:opacity-100",
				size === "md" ? "size-8 [&_svg]:size-4" : "size-6 [&_svg]:size-3.5",
			)}
		>
			<RefreshCw className={cn(refreshing && "animate-spin")} />
		</button>
	);
}

/** Groups of branches folded until opened: the ones seldom looked at. */
const FOLDED_AT_FIRST = new Set(["merged", "stale", "older"]);

/** A row's small label: current, default, merged. */
function Tag({ tone, children }: { tone?: "primary" | "success"; children: ReactNode }) {
	return (
		<span
			className={cn(
				"shrink-0 rounded-full px-1.5 text-[0.6875rem] leading-4 font-medium",
				tone === "primary"
					? "bg-primary/15 text-primary"
					: tone === "success"
						? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
						: "bg-muted text-foreground/70",
			)}
		>
			{children}
		</span>
	);
}

/**
 * Reviews in progress in this project: each comparison with comments,
 * kept on the server; one opens again where it was.
 */
export function ReviewsSection({
	project,
	onOpen,
}: {
	project: Project;
	onOpen: (comparison: Comparison) => void;
}) {
	const { t } = useTranslation("projects");
	const reviews = useReviews(project.id);
	if (!reviews.length) return null;
	return (
		<Section title={t("gitPanel.reviews")} count={reviews.length} icon={<MessageSquare />}>
			<div className="flex flex-col gap-1 px-2 pb-2">
				{reviews.map((review) => {
					const { unsent } = review;
					const { base, head, name } = review.comparison;
					return (
						<button
							key={review.key}
							type="button"
							onClick={() => onOpen(review.comparison)}
							className="border-border hover:bg-accent/40 flex min-w-0 flex-col gap-0.5 rounded-md border px-2 py-1.5 text-left"
						>
							<span className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
								<GitCompareArrows aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
								<span className="truncate">
									{base} ← {head ?? t("compareView.filesAsTheyAre", { name })}
								</span>
							</span>
							<span className="text-muted-foreground flex items-center gap-2 pl-5 text-[0.6875rem]">
								<span>{t("reviewBar.comments", { count: review.comments })}</span>
								{unsent ? (
									<span className="font-medium text-amber-600 dark:text-amber-400">
										{t("reviewBar.notSent", { count: unsent })}
									</span>
								) : (
									<span>{t("reviewBar.allSent")}</span>
								)}
								<span className="ml-auto">{ago(review.updatedAt)}</span>
							</span>
						</button>
					);
				})}
			</div>
		</Section>
	);
}
