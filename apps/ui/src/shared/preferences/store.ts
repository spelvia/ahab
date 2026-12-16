/**
 * What this browser remembers between visits: the last project, and each
 * project's sidebar view. The only place that touches localStorage.
 */

import type { SendMessage } from "@/shared/api/generated/ahab.schemas";

const KEY = "ahab.preferences.v1";

interface Preferences {
	/** The last project's ID. */
	lastProject?: string;
	lastAgent?: string;
	/** Session folders shown closed, by ID. */
	closedFolders?: string[];
	/** How the Sessions view orders and groups sessions. */
	sessionListView?: SessionListView;
	/** How the Reviews view orders and groups the reviews. */
	reviewListView?: ReviewListView;
	/** Files changed shows one file at a time, not all of them below each other. */
	reviewOneFile?: boolean;
	reviewSummaryFolded?: boolean;
	/** How the file tree orders each folder's entries. */
	fileTreeSort?: FileTreeSort;
	/** A sound as notifications arrive, on this device. */
	notificationSound?: NotificationSound;
	/** Which views each sidebar holds, which shows, whether it is open, its width. */
	sidebars?: Sidebars;
	/** How markdown files show: their source, rendered, or both. */
	markdownView?: MarkdownView;
	/** Files opened lately, per project, newest first (quick open). */
	recentFiles?: Record<string, string[]>;
	/** The Git repository chosen inside each project's folder. */
	gitRepositories?: Record<string, string>;
	/** How each project's Tasks window shows its tasks. */
	taskViews?: Record<string, TaskView>;
	/** The projects whose task details are widened over their Tasks window. */
	taskWide?: Record<string, boolean>;
	/** Each project's Tasks Display choices: empty sections, properties hidden. */
	taskDisplays?: Record<string, TaskDisplayPreference>;
	/** The task panel's chat dock: its height and whether it is folded. */
	taskDock?: TaskDock;
	/** The Tasks window's width as it last showed, to draw it ahead at. */
	tasksWidth?: number;
	/** The task panel's width, as last dragged; unset: it fits the window. */
	taskPanelWidth?: number;
	/** A comparison's changed-files list, in pixels. */
	compareFilesWidth?: number;
	/** Each project's Tasks filters. */
	taskFilters?: Record<string, Record<string, string[]>>;
	/** Each project's collapsed Tasks sections, by key (`cycle:<id>`, `backlog`). */
	taskSections?: Record<string, string[]>;
	/** The cycle (or `backlog`) each project's Tasks board shows. */
	taskBoardCycles?: Record<string, string>;
	/** The task open in each project's Tasks window, to come back to. */
	openTasks?: Record<string, string>;
	/** Each task panel's tabs: the one shown, sub-tasks' agents opened, agents closed. */
	taskWork?: Record<string, TaskWorkPreference>;
	/** Whether the Git view shows changes as a tree of folders, not a list. */
	gitTree?: boolean;
	/** The Git panel's pinned repositories, by project. */
	gitPinned?: Record<string, string[]>;
	/** How the Git panel's repositories are ordered. */
	gitSort?: "name" | "changes";
	/** The Git panel's repositories as a tree of their folders, or one list; unset: a tree when they are nested. */
	gitRepositoryView?: "tree" | "list";
	/** How a repository's page orders and groups its branches. */
	gitBranchView?: { sort: "recent" | "name"; group: "none" | "status" | "activity" };
	/** Groups of a repository's branches folded or not (`status:merged`), as last left. */
	gitFoldedRefGroups?: Record<string, boolean>;
	/** The folders open in the Git panel's tree of repositories, by project. */
	gitOpenFolders?: Record<string, string[]>;
	/** The files ticked Viewed in each comparison, the most recent comparisons only. */
	gitViewed?: Record<string, string[]>;
	/** Whether the Git view's graph shows every branch, not only the current one. */
	gitGraphAll?: boolean;
	/** The Git view's graph pane's height, in pixels. */
	gitGraphHeight?: number;
	/** File icons: the bundled icon theme, or Ahab's plain ones. */
	fileIcons?: FileIcons;
	/** The Search view's last query and options, per project. */
	searches?: Record<string, SavedSearch>;
	/** Shortcuts changed from Ahab's: each action's keys, in place of its own. */
	shortcuts?: Record<string, string[]>;
	/**
	 * Clients whose "not used for 3 months" notice was dismissed, by ID. Kept
	 * under their former name, devices, so what was stored still reads.
	 */
	dismissedUnusedDevices?: string[];
	/** A file window's language chosen by hand, by `project:path`. */
	fileLanguages?: Record<string, string>;
	/** A language chosen for every file of a pattern (`*.h`), over the one found. */
	patternLanguages?: Record<string, string>;
	/** Whether file windows show their outline. */
	outline?: boolean;
	/** The bottom panel (Problems, Output): open per project, its height, tab and choices. */
	bottomPanel?: BottomPanel;
	/** This browser's Web Push endpoint, while it gets pushes. */
	pushEndpoint?: string;
	/** Whether the phone app asked once to tell about agents. */
	askedPhoneNotifications?: boolean;
	/** Whether a browser was asked once to show notifications outside the page. */
	askedBrowserNotifications?: boolean;
	/** Each session's window: the tab in front, the one beside it, tabs closed. */
	sessionViews?: Record<string, SessionView>;
	/** Sessions opened in the Sessions view's tree, by ID. */
	openSessions?: string[];
	/** Settings → Appearance: theme, text size, motion and language, on this device. */
	appearance?: StoredAppearance;
	/** Vim key mappings of this device (Settings → Keyboard), in order. */
	vimMappings?: VimMapping[];
	/** Folders open in each project's file tree, by project ID. */
	openFileFolders?: Record<string, string[]>;
}

/** A Vim key mapping, as `:map` makes one: `jk` → `<Esc>` in insert mode. */
export interface VimMapping {
	/** `all` is `:map` (normal, visual and operator-pending). */
	mode: "normal" | "visual" | "insert" | "all";
	/** The keys typed, in Vim's notation: `jk`, `<C-s>`. */
	lhs: string;
	/** The keys they stand for: `<Esc>`, `:w<CR>`. */
	rhs: string;
	/** `:map` rather than `:noremap`: the keys stood for may be mappings themselves. */
	recursive?: boolean;
}

/** How a session's window shows its chats and terminals, on this device. */
export interface SessionView {
	/** The tab in front (`chat:<id>`, `terminal:<id>`, or `new` for a New chat form). */
	active?: string;
	/** The tab shown beside it, when split. */
	beside?: string;
	/** Tabs closed: still in the session, shown again when opened. */
	hidden?: string[];
}

/** What Settings → Appearance keeps; `index.html` reads `theme` before the first paint. */
export interface StoredAppearance {
	theme?: "system" | "light" | "dark";
	textPercent?: number;
	/** Earlier versions stored one of four named sizes. */
	textSize?: "small" | "default" | "large" | "larger";
	motion?: "system" | "reduce";
	language?: string;
	/** Agents' thinking shown open in conversations. */
	expandThinking?: boolean;
	/** Earlier versions: every tool call shown open, or none. */
	expandTools?: boolean;
	expandCommands?: boolean;
	expandCommandText?: boolean;
	expandCommandOutput?: boolean;
	expandFileChanges?: boolean;
	expandMcp?: boolean;
	expandSkills?: boolean;
	expandOtherTools?: boolean;
	/** A chat's session cost shown in its Session usage. */
	showCost?: boolean;
	/** The tokens a chat's session spent shown in its Session usage. */
	showTokens?: boolean;
	/** A built-in colour theme's ID; none for Ahab's own. */
	colorTheme?: string;
	/** The interface's and code's fonts: a choice's ID or a font's name; empty for Ahab's. */
	uiFont?: string;
	codeFont?: string;
}

/** What the bottom panel keeps between visits. */
export interface BottomPanel {
	/** Open or closed, by project ID. */
	open?: Record<string, boolean>;
	/** The view as last arranged in each project. */
	views?: Record<string, { height: number; maximised: boolean; tab: string }>;
	/** Defaults from versions that stored the view across projects. */
	height?: number;
	maximised?: boolean;
	tab?: string;
	/** The Output tab's source, by project ID. */
	output?: Record<string, string>;
}

export interface SavedSearch {
	query: string;
	matchCase: boolean;
	wholeWord: boolean;
	regex: boolean;
	include: string;
	exclude: string;
	includeIgnored: boolean;
}

export type FileIcons = "material" | "minimal";

export type MarkdownView = "source" | "preview" | "split";

/** One sidebar: its views in order, the one shown, open or not, its width. */
export interface Sidebar {
	views: string[];
	active?: string;
	open: boolean;
	width: number;
}

export interface Sidebars {
	left: Sidebar;
	right: Sidebar;
}

function read(): Preferences {
	try {
		const raw = window.localStorage.getItem(KEY);
		return raw ? (JSON.parse(raw) as Preferences) : {};
	} catch {
		return {};
	}
}

function write(change: (current: Preferences) => Preferences) {
	try {
		window.localStorage.setItem(KEY, JSON.stringify(change(read())));
	} catch {
		// Private windows may refuse storage; remembering is a convenience.
	}
}

export function lastProject(): string | undefined {
	return read().lastProject;
}

export function rememberProject(project: string) {
	write((current) => ({ ...current, lastProject: project }));
}

export function lastAgent(): string | undefined {
	return read().lastAgent;
}

export function rememberAgent(agent: string) {
	write((current) => ({ ...current, lastAgent: agent }));
}

/** Whether this device plays a sound as a notification arrives, and which. */
export interface NotificationSound {
	on: boolean;
	tone: "chime" | "ping" | "soft";
	/** 0 to 1. */
	volume: number;
}

export function notificationSound(): NotificationSound {
	return { on: true, tone: "chime", volume: 0.6, ...read().notificationSound };
}

export function rememberNotificationSound(sound: NotificationSound) {
	write((current) => ({ ...current, notificationSound: sound }));
}

/** How the file tree orders a folder, on this device. */
export interface FileTreeSort {
	by: "name" | "type" | "modified" | "size";
	/** Folders before files, whatever the order. */
	foldersFirst: boolean;
}

export function fileTreeSort(): FileTreeSort {
	return { by: "name", foldersFirst: true, ...read().fileTreeSort };
}

export function rememberFileTreeSort(sort: FileTreeSort) {
	write((current) => ({ ...current, fileTreeSort: sort }));
}

/** How the Sessions view lists sessions, on this device. */
export interface SessionListView {
	sort: "activity" | "created" | "name" | "manual";
	group: "folders" | "none" | "status" | "agent" | "day" | "task";
}

export function sessionListView(): SessionListView {
	return { sort: "activity", group: "folders", ...read().sessionListView };
}

export function rememberSessionListView(view: SessionListView) {
	write((current) => ({ ...current, sessionListView: view }));
}

export interface ReviewListView {
	sort: "activity" | "created" | "name";
	group: "repository" | "none";
}

export function reviewListView(): ReviewListView {
	return { sort: "activity", group: "repository", ...read().reviewListView };
}

export function reviewOneFile(): boolean {
	return read().reviewOneFile === true;
}

export function rememberReviewOneFile(one: boolean) {
	write((current) => ({ ...current, reviewOneFile: one }));
}

/** Whether a review's summary is folded away on its Overview. */
export function reviewSummaryFolded(): boolean {
	return read().reviewSummaryFolded === true;
}

export function rememberReviewSummaryFolded(folded: boolean) {
	write((current) => ({ ...current, reviewSummaryFolded: folded }));
}

export function rememberReviewListView(view: ReviewListView) {
	write((current) => ({ ...current, reviewListView: view }));
}

export function closedFolders(): string[] {
	return read().closedFolders ?? [];
}

export function rememberFolderClosed(folder: string, closed: boolean) {
	write((current) => {
		const rest = (current.closedFolders ?? []).filter((id) => id !== folder);
		return { ...current, closedFolders: closed ? [...rest, folder] : rest };
	});
}

export function sidebars(): Sidebars | undefined {
	return read().sidebars;
}

export function rememberSidebars(layout: Sidebars) {
	write((current) => ({ ...current, sidebars: layout }));
}

export function bottomPanel(): BottomPanel {
	return read().bottomPanel ?? {};
}

export function rememberBottomPanel(change: (current: BottomPanel) => BottomPanel) {
	write((current) => ({ ...current, bottomPanel: change(current.bottomPanel ?? {}) }));
}

/** An arrangement that has yet to reach the server. */
export type PendingLayout = { layout: Record<string, unknown>; revision: number };

/**
 * A project's windows as this client (browser or device) left them. Each
 * client keeps its own; nothing another client does changes it.
 */
export function clientProjectLayout(key: string): PendingLayout | undefined {
	try {
		const raw = localStorage.getItem(`ahab.layout:${key}`);
		if (!raw) return undefined;
		const value = JSON.parse(raw) as PendingLayout;
		if (Number.isSafeInteger(value.revision) && value.layout && typeof value.layout === "object")
			return value;
	} catch {
		// Storage can be unavailable or contain an unreadable layout.
	}
	return undefined;
}

export function rememberClientLayout(key: string, layout: PendingLayout) {
	try {
		localStorage.setItem(`ahab.layout:${key}`, JSON.stringify(layout));
	} catch {
		// The layout store keeps it in memory for this visit.
	}
}

export function pendingProjectLayout(key: string): PendingLayout | undefined {
	try {
		const name = `ahab.layout.pending:${key}`;
		const raw = sessionStorage.getItem(name) ?? localStorage.getItem(name);
		if (!raw) return undefined;
		const value = JSON.parse(raw) as PendingLayout;
		if (Number.isSafeInteger(value.revision) && value.layout && typeof value.layout === "object")
			return value;
	} catch {
		// Storage can be unavailable or contain an unreadable snapshot.
	}
	return undefined;
}

export function rememberPendingLayout(key: string, snapshot: PendingLayout | undefined) {
	try {
		const name = `ahab.layout.pending:${key}`;
		if (snapshot) {
			const text = JSON.stringify(snapshot);
			sessionStorage.setItem(name, text);
			localStorage.setItem(name, text);
		} else {
			const staged = sessionStorage.getItem(name);
			if (!staged || localStorage.getItem(name) === staged) localStorage.removeItem(name);
			sessionStorage.removeItem(name);
		}
	} catch {
		// The layout store keeps the snapshot in memory for this visit.
	}
}

export type PendingMessage = SendMessage & { submissionId: string };

export function pendingChatMessage(chat: string): PendingMessage | undefined {
	try {
		const name = `ahab.chat.submission:${chat}`;
		const raw = sessionStorage.getItem(name) ?? localStorage.getItem(name);
		if (raw) {
			const value = JSON.parse(raw) as PendingMessage;
			if (typeof value?.submissionId === "string") return value;
		}
	} catch {
		// Storage may be unavailable. The composer still holds the active draft.
	}
	return undefined;
}

export function rememberPendingChatMessage(chat: string, message: PendingMessage | undefined) {
	try {
		const key = `ahab.chat.submission:${chat}`;
		if (message) {
			const text = JSON.stringify(message);
			sessionStorage.setItem(key, text);
			localStorage.setItem(key, text);
		} else {
			const staged = sessionStorage.getItem(key);
			if (!staged || localStorage.getItem(key) === staged) localStorage.removeItem(key);
			sessionStorage.removeItem(key);
		}
	} catch {
		// The chat retains its submission for the active visit.
	}
}

export function markdownView(): MarkdownView {
	return read().markdownView ?? "preview";
}

export function rememberMarkdownView(view: MarkdownView) {
	write((current) => ({ ...current, markdownView: view }));
}

export function recentFiles(project: string): string[] {
	return read().recentFiles?.[project] ?? [];
}

export function rememberFileOpened(project: string, path: string) {
	write((current) => {
		const list = [path, ...(current.recentFiles?.[project] ?? []).filter((p) => p !== path)];
		return { ...current, recentFiles: { ...current.recentFiles, [project]: list.slice(0, 30) } };
	});
}

/** The Tasks window's two ways of showing tasks. */
export type TaskView = "board" | "list";

export function taskView(project: string): TaskView {
	return read().taskViews?.[project] === "board" ? "board" : "list";
}

/** Whether a project's task details are widened over its Tasks window. */
export function taskWide(project: string): boolean {
	return read().taskWide?.[project] === true;
}

export function rememberTaskWide(project: string, wide: boolean) {
	write((current) => {
		const widened = { ...current.taskWide };
		if (wide) widened[project] = true;
		else delete widened[project];
		return { ...current, taskWide: widened };
	});
}

export function rememberTaskView(project: string, view: TaskView) {
	write((current) => ({ ...current, taskViews: { ...current.taskViews, [project]: view } }));
}

/** A Tasks window's Display choices as stored; the Tasks module reads them back. */
export interface TaskDisplayPreference {
	showEmpty?: boolean;
	/** The Board shows sub-tasks (default yes). */
	boardSubtasks?: boolean;
	hidden?: string[];
}

export function taskDisplay(project: string): TaskDisplayPreference | undefined {
	return read().taskDisplays?.[project];
}

export function rememberTaskDisplay(project: string, display: TaskDisplayPreference) {
	write((current) => ({
		...current,
		taskDisplays: { ...current.taskDisplays, [project]: display },
	}));
}

/** A Tasks window's filters as stored: each property's values. */
export interface TaskDock {
	height?: number;
	collapsed?: boolean;
}

export function taskDock(): TaskDock {
	return read().taskDock ?? {};
}

export function rememberTaskDock(dock: TaskDock) {
	write((current) => ({ ...current, taskDock: { ...current.taskDock, ...dock } }));
}

export function tasksWidth(): number | undefined {
	const width = read().tasksWidth;
	return typeof width === "number" && Number.isFinite(width) && width > 0 ? width : undefined;
}

export function rememberTasksWidth(width: number) {
	write((current) => ({ ...current, tasksWidth: width }));
}

export function taskPanelWidth(): number | undefined {
	const width = read().taskPanelWidth;
	return typeof width === "number" && Number.isFinite(width) ? width : undefined;
}

export function rememberTaskPanelWidth(width: number | undefined) {
	write((current) => ({ ...current, taskPanelWidth: width }));
}

export function compareFilesWidth(): number | undefined {
	const width = read().compareFilesWidth;
	return typeof width === "number" && Number.isFinite(width) && width > 0 ? width : undefined;
}

export function rememberCompareFilesWidth(width: number) {
	write((current) => ({ ...current, compareFilesWidth: width }));
}

export function taskFilters(scope: string): unknown {
	return read().taskFilters?.[scope];
}

export function rememberTaskFilters(
	scope: string,
	filters: Readonly<Record<string, readonly string[]>>,
) {
	write((current) => ({
		...current,
		taskFilters: {
			...current.taskFilters,
			[scope]: Object.fromEntries(
				Object.entries(filters).map(([key, values]) => [key, [...values]]),
			),
		},
	}));
}

/** The Tasks sections collapsed in a project's List. */
/** The sections of a project's Tasks list folded; `undefined` while never chosen. */
export function collapsedTaskSections(project: string): string[] | undefined {
	return read().taskSections?.[project];
}

export function rememberCollapsedTaskSections(project: string, keys: readonly string[]) {
	write((current) => ({
		...current,
		taskSections: { ...current.taskSections, [project]: [...keys] },
	}));
}

/** The cycle (or `backlog`) a project's Tasks board showed last. */
export interface TaskWorkPreference {
	view?: string;
	opened?: string[];
	closed?: string[];
	/** Commits and reviews opened in the task's panel, in their order. */
	git?: TaskGitTab[];
	/** The panel split into panes, each showing one of its tabs; absent: one pane (`view`). */
	panes?: TaskPanes;
}

/** A task panel's panes: split side by side (`row`) or stacked (`column`). */
export type TaskPaneTree =
	| { pane: string; view: string }
	| { split: string; direction: "row" | "column"; children: TaskPaneTree[]; sizes: number[] };

export interface TaskPanes {
	root: TaskPaneTree;
	/** The pane the tabs opened from elsewhere go to. */
	focused: string;
}

/** A commit's diff or a review, in a tab of a task's panel. */
export type TaskGitTab =
	| {
			id: string;
			kind: "commit";
			title: string;
			sha: string;
			/** A repository inside the project's folder; absent for the one it is in. */
			repository?: string;
			/** The file whose changes it shows, relative to the repository. */
			path: string;
			oldPath?: string;
	  }
	| {
			id: string;
			kind: "review";
			title: string;
			comparison: {
				repository?: string;
				name: string;
				base: string;
				head?: string;
				mode: "pullRequest" | "direct";
			};
	  };

export function openTask(project: string): string | undefined {
	return read().openTasks?.[project];
}

export function rememberOpenTask(project: string, task: string | null) {
	write((current) => {
		const openTasks = { ...current.openTasks };
		if (task) openTasks[project] = task;
		else delete openTasks[project];
		return { ...current, openTasks };
	});
}

export function taskWork(task: string): TaskWorkPreference {
	return read().taskWork?.[task] ?? {};
}

/** Kept for the 50 tasks last changed. */
export function rememberTaskWork(task: string, work: TaskWorkPreference) {
	write((current) => {
		const rest = Object.entries(current.taskWork ?? {}).filter(([id]) => id !== task);
		return { ...current, taskWork: Object.fromEntries([...rest.slice(-49), [task, work]]) };
	});
}

export function taskBoardCycle(project: string): string | undefined {
	return read().taskBoardCycles?.[project];
}

export function rememberTaskBoardCycle(project: string, cycle: string) {
	write((current) => ({
		...current,
		taskBoardCycles: { ...current.taskBoardCycles, [project]: cycle },
	}));
}

export function gitRepository(project: string): string | undefined {
	return read().gitRepositories?.[project];
}

export function rememberGitRepository(project: string, path: string) {
	write((current) => ({
		...current,
		gitRepositories: { ...current.gitRepositories, [project]: path },
	}));
}

export function gitPinned(project: string): string[] {
	return read().gitPinned?.[project] ?? [];
}

export function rememberGitPinned(project: string, pinned: string[]) {
	write((current) => ({ ...current, gitPinned: { ...current.gitPinned, [project]: pinned } }));
}

export function gitSort(): "name" | "changes" {
	return read().gitSort ?? "name";
}

export function rememberGitSort(sort: "name" | "changes") {
	write((current) => ({ ...current, gitSort: sort }));
}

export function gitRepositoryView(): "tree" | "list" | undefined {
	return read().gitRepositoryView;
}

export function rememberGitRepositoryView(view: "tree" | "list") {
	write((current) => ({ ...current, gitRepositoryView: view }));
}

export function gitBranchView(): {
	sort: "recent" | "name";
	group: "none" | "status" | "activity";
} {
	return { sort: "recent", group: "status", ...read().gitBranchView };
}

export function rememberGitBranchView(view: {
	sort: "recent" | "name";
	group: "none" | "status" | "activity";
}) {
	write((current) => ({ ...current, gitBranchView: view }));
}

export function gitFoldedRefGroups(): Record<string, boolean> {
	return read().gitFoldedRefGroups ?? {};
}

export function rememberGitFoldedRefGroups(folded: Record<string, boolean>) {
	write((current) => ({ ...current, gitFoldedRefGroups: folded }));
}

/** The folders open in a project's tree of repositories; unset until one is opened or closed. */
export function gitOpenFolders(project: string): string[] | undefined {
	return read().gitOpenFolders?.[project];
}

export function rememberGitOpenFolders(project: string, open: string[]) {
	write((current) => ({
		...current,
		gitOpenFolders: { ...current.gitOpenFolders, [project]: open },
	}));
}

/** At most this many comparisons keep their Viewed files. */
const VIEWED_KEPT = 40;

export function gitViewed(comparison: string): string[] {
	return read().gitViewed?.[comparison] ?? [];
}

export function rememberGitViewed(comparison: string, files: string[]) {
	write((current) => {
		const { [comparison]: _, ...others } = current.gitViewed ?? {};
		// The newest last; the oldest comparisons forget theirs.
		const kept = Object.entries(others).slice(-(VIEWED_KEPT - 1));
		return {
			...current,
			gitViewed: Object.fromEntries(files.length ? [...kept, [comparison, files]] : kept),
		};
	});
}

export function gitTree(): boolean {
	return read().gitTree ?? false;
}

export function rememberGitTree(on: boolean) {
	write((current) => ({ ...current, gitTree: on }));
}

export function gitGraphAll(): boolean {
	return read().gitGraphAll ?? true;
}

export function rememberGitGraphAll(on: boolean) {
	write((current) => ({ ...current, gitGraphAll: on }));
}

export function gitGraphHeight(): number {
	return read().gitGraphHeight ?? 280;
}

export function rememberGitGraphHeight(height: number) {
	write((current) => ({ ...current, gitGraphHeight: height }));
}

export function fileIcons(): FileIcons {
	return read().fileIcons ?? "material";
}

export function rememberFileIcons(icons: FileIcons) {
	write((current) => ({ ...current, fileIcons: icons }));
}

export function savedSearch(project: string): SavedSearch | undefined {
	return read().searches?.[project];
}

export function rememberSearch(project: string, search: SavedSearch) {
	write((current) => ({ ...current, searches: { ...current.searches, [project]: search } }));
}

export function shortcuts(): Record<string, string[]> {
	return read().shortcuts ?? {};
}

export function rememberShortcuts(changed: Record<string, string[]>) {
	write((current) => ({ ...current, shortcuts: changed }));
}

export function vimMappings(): VimMapping[] {
	const stored = read().vimMappings;
	return Array.isArray(stored) ? stored : [];
}

export function rememberVimMappings(mappings: VimMapping[]) {
	write((current) => ({ ...current, vimMappings: mappings }));
}

export function dismissedUnusedClients(): string[] {
	return read().dismissedUnusedDevices ?? [];
}

export function rememberUnusedClientsDismissed(clients: string[]) {
	write((current) => ({ ...current, dismissedUnusedDevices: clients }));
}

/** The language chosen for a file's window, if one was. */
export function fileLanguage(project: string, path: string): string | undefined {
	return read().fileLanguages?.[`${project}:${path}`];
}

/** Remembers a file window's language, or forgets it (`undefined`: found by itself). */
export function rememberFileLanguage(project: string, path: string, language: string | undefined) {
	write((current) => {
		const languages = { ...current.fileLanguages };
		if (language) languages[`${project}:${path}`] = language;
		else delete languages[`${project}:${path}`];
		return { ...current, fileLanguages: languages };
	});
}

/** Languages chosen for patterns of file names (`*.h` → `cpp`). */
export function patternLanguages(): Record<string, string> {
	return read().patternLanguages ?? {};
}

export function rememberPatternLanguage(pattern: string, language: string | undefined) {
	write((current) => {
		const languages = { ...current.patternLanguages };
		if (language) languages[pattern] = language;
		else delete languages[pattern];
		return { ...current, patternLanguages: languages };
	});
}

export function sessionView(session: string): SessionView {
	return read().sessionViews?.[session] ?? {};
}

export function rememberSessionView(session: string, view: SessionView) {
	write((current) => ({ ...current, sessionViews: { ...current.sessionViews, [session]: view } }));
}

export function openSessions(): string[] {
	return read().openSessions ?? [];
}

export function rememberSessionOpen(session: string, open: boolean) {
	write((current) => {
		const others = (current.openSessions ?? []).filter((id) => id !== session);
		return { ...current, openSessions: open ? [...others, session] : others };
	});
}

export function storedAppearance(): StoredAppearance {
	return read().appearance ?? {};
}

export function rememberAppearance(appearance: StoredAppearance) {
	write((current) => ({ ...current, appearance }));
}

export function outlineShown(): boolean {
	return read().outline ?? false;
}

export function rememberOutlineShown(shown: boolean) {
	write((current) => ({ ...current, outline: shown }));
}

/** The folders open in a project's file tree. */
export function openFileFolders(project: string): string[] {
	return read().openFileFolders?.[project] ?? [];
}

export function rememberOpenFileFolders(project: string, folders: string[]) {
	write((current) => ({
		...current,
		openFileFolders: { ...current.openFileFolders, [project]: folders },
	}));
}

// ---------------------------------------------------------------------------
// The editor: each project's chat target, composers' context
// drafts, and unsaved changes. Kept apart from the preferences above, as
// they can be large.

const TARGETS = "ahab.chatTargets.v1";
const DRAFTS = "ahab.chatDrafts.v1";
const UNSAVED = "ahab.unsaved.v1:";

function readJson<T>(key: string): T | undefined {
	try {
		const raw = window.localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : undefined;
	} catch {
		return undefined;
	}
}

function writeJson(key: string, value: unknown) {
	try {
		if (value === undefined) window.localStorage.removeItem(key);
		else window.localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Full or refused: keeping it is a convenience.
	}
}

/** The session context goes to in a project: the one used last. */
export function chatTarget(project: string): string | undefined {
	return readJson<Record<string, string>>(TARGETS)?.[project];
}

export function rememberChatTarget(project: string, session: string) {
	writeJson(TARGETS, { ...readJson<Record<string, string>>(TARGETS), [project]: session });
}

/** Each composer's context not sent yet, by session (or New session window). */
export function chatDrafts<T>(): Record<string, T[]> {
	return readJson<Record<string, T[]>>(DRAFTS) ?? {};
}

export function rememberChatDrafts<T>(drafts: Record<string, T[]>) {
	const kept = Object.fromEntries(Object.entries(drafts).filter(([, list]) => list.length > 0));
	writeJson(DRAFTS, Object.keys(kept).length ? kept : undefined);
}

const COMPOSER = "ahab.composer.v1:";

export function composerDraft<T>(
	key: string,
	part: "text" | "attachments" | "command" | "arguments",
): T | undefined {
	return readJson<T>(`${COMPOSER}${part}:${key}`);
}

export function rememberComposerDraft(
	key: string,
	part: "text" | "attachments" | "command" | "arguments",
	value: unknown,
) {
	writeJson(`${COMPOSER}${part}:${key}`, value);
}

/** A file's changes not saved yet, and the version they started from. */
export interface UnsavedFile {
	text: string;
	version: string | null;
	/** When they were kept, in milliseconds. */
	at: number;
}

function unsavedKey(project: string, path: string): string {
	return `${UNSAVED}${project}:${path}`;
}

export function unsavedFile(project: string, path: string): UnsavedFile | undefined {
	return readJson<UnsavedFile>(unsavedKey(project, path));
}

/** Keeps a file's unsaved changes, or forgets them (`undefined`). */
export function rememberUnsavedFile(project: string, path: string, file: UnsavedFile | undefined) {
	writeJson(unsavedKey(project, path), file);
}

/** The files with unsaved changes, as `project:path`. */
export function unsavedFiles(): string[] {
	try {
		const found: string[] = [];
		for (let index = 0; index < window.localStorage.length; index++) {
			const key = window.localStorage.key(index);
			if (key?.startsWith(UNSAVED)) found.push(key.slice(UNSAVED.length));
		}
		return found;
	} catch {
		return [];
	}
}

/** This browser's Web Push endpoint, while it gets pushes. */
export function pushEndpoint(): string | undefined {
	return read().pushEndpoint;
}

export function rememberPushEndpoint(endpoint: string | undefined) {
	write((current) => ({ ...current, pushEndpoint: endpoint }));
}

/** Whether the phone app already asked to show notifications. */
export function askedPhoneNotifications(): boolean {
	return read().askedPhoneNotifications ?? false;
}

export function rememberAskedPhoneNotifications() {
	write((current) => ({ ...current, askedPhoneNotifications: true }));
}

export function askedBrowserNotifications(): boolean {
	return read().askedBrowserNotifications ?? false;
}

export function rememberAskedBrowserNotifications() {
	write((current) => ({ ...current, askedBrowserNotifications: true }));
}

/** Reviews in progress: each comparison and its comments, kept apart from the preferences. */
const REVIEWS_KEY = "ahab.reviews";

export function gitReviews<Review>(): Record<string, Review> {
	try {
		const raw = window.localStorage.getItem(REVIEWS_KEY);
		return raw ? (JSON.parse(raw) as Record<string, Review>) : {};
	} catch {
		return {};
	}
}

export function rememberGitReviews<Review>(reviews: Record<string, Review>) {
	try {
		window.localStorage.setItem(REVIEWS_KEY, JSON.stringify(reviews));
	} catch {
		// Private windows may refuse storage: the review lasts while the page does.
	}
}

// ---------------------------------------------------------------------------
// Sessions seen in this browser: when each was last looked at (its own
// `updatedAt` then), and since when any are counted at all, so sessions
// that finished before this browser kept count do not all show unseen.

const SEEN = "ahab.sessionsSeen.v1";
/** How many sessions are remembered; the ones seen longest ago go first. */
const SEEN_KEPT = 500;

export interface SessionsSeen {
	/** When this browser started counting (an ISO time). */
	since: string;
	/** Each session's `updatedAt` when it was last seen. */
	seen: Record<string, string>;
}

export function sessionsSeen(): SessionsSeen {
	const stored = readJson<SessionsSeen>(SEEN);
	if (stored && typeof stored.since === "string" && stored.seen && typeof stored.seen === "object")
		return stored;
	const fresh = { since: new Date().toISOString(), seen: {} };
	writeJson(SEEN, fresh);
	return fresh;
}

export function rememberSessionsSeen(seen: SessionsSeen) {
	const entries = Object.entries(seen.seen);
	const kept =
		entries.length > SEEN_KEPT
			? Object.fromEntries(
					entries.toSorted(([, a], [, b]) => b.localeCompare(a)).slice(0, SEEN_KEPT),
				)
			: seen.seen;
	writeJson(SEEN, { since: seen.since, seen: kept });
}

/** The storage key, for listening to other tabs. */
export const SESSIONS_SEEN_KEY = SEEN;
