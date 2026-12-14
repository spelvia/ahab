import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowLeft, ChevronDown, PanelLeft, PanelRight, Search, Settings } from "lucide-react";
import { Activity, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { BottomPanel, usePanel } from "@/app/shell/bottom-panel";
import { useHints, useWorkbenchKeys } from "@/app/shell/keys";
import { ServerSwitcher } from "@/app/shell/server-switcher";
import { PhoneSessionHeader } from "@/app/shell/session-header";
import {
	ActivityBar,
	SidePanel,
	useSidebars,
	VIEWS,
	type ViewId,
	viewLabel,
} from "@/app/shell/sidebars";
import { PhoneStatusButton, PhoneStatusSheet, StatusBar } from "@/app/shell/status-bar";
import { useIsPhone } from "@/app/shell/use-media";
import { workbenchCommands } from "@/app/shell/workbench-commands";
import {
	compareTab,
	importPreviewTab,
	newSessionTab,
	sessionTab,
	tasksTab,
	taskTab,
	type TaskWindowShown,
	TasksDrawnAhead,
	TasksView,
	Workbench,
	ProjectTiles,
} from "@/app/shell/workbench-tiles";
import { WaitingCount } from "@/modules/machines";
import { NotificationBell } from "@/modules/notifications";
import { useFeatureFlags } from "@/modules/platform";
import {
	openWindow,
	type PluginViewItem,
	PluginView,
	setHost,
	useContributions,
} from "@/modules/plugins";
import {
	clientClass,
	CommandPalette,
	BranchPicker,
	fileStatusKey,
	fileStatusOf,
	FileTree,
	GitPanel,
	QuickOpen,
	SearchView,
	projectFileDiff,
	type GitOpeners,
	type OpenTab,
	type Tab,
	inListOrder,
	OpenFolderDialog,
	ProjectSwitcher,
	type TilesHandle,
	useOpenFolder,
	useProject,
	useProjects,
	useProjectRepository,
	type Comparison,
} from "@/modules/projects";
import { ReviewPicker, ReviewsView, useWaitingReviews } from "@/modules/reviews";
import {
	ChatContextProvider,
	SessionList,
	ImportSessions,
	type PreviewedSession,
	SessionsAddMenu,
	useEditedFiles,
	useSession,
	useStartTerminal,
	useWaitingSessions,
} from "@/modules/sessions";
import { useSessionTasks } from "@/modules/tasks";
import { RepositoryPin } from "@/modules/tools";
import { problemCode } from "@/shared/api/fetch";
import type { Session, SessionFolder } from "@/shared/api/generated/ahab.schemas";
import type { ChatTarget } from "@/shared/chat-context/context";
import { ReviewContext } from "@/shared/chat-context/review";
import { app } from "@/shared/desktop/bridge";
import { useDesktopApp } from "@/shared/desktop/hooks";
import { i18n, useTranslation } from "@/shared/i18n";
import type { ActionId } from "@/shared/keymap/model";
import { rememberFileOpened, rememberProject } from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { NameDialog } from "@/shared/ui/name-dialog";
import { SidebarHeading as Heading } from "@/shared/ui/sidebar-heading";
import { toastError } from "@/shared/ui/toast";

/** What a phone's list shows. */
/** A phone's list: one of Ahab's views, or a plugin's (`plugin:<id>:<view>`). */
type PhoneView = ViewId;

/**
 * A project, laid out like VS Code: the project switcher and search bar on
 * top; the activity bar and sidebar on the left; tiles holding the
 * project's windows (sessions, files, diffs). On a phone, one screen at a time, like a mail app: a list (sessions,
 * files, Git or search) first, then the work full-screen, with a way back.
 */
/** The views a phone shows as tabs; the others are behind More. */
const PHONE_TABS: ReadonlySet<string> = new Set(["sessions", "tasks", "files"]);
type PhoneMoreView = "git" | "reviews" | "search";

export function WorkbenchPage({
	project: reference,
	session: sessionId,
	taskNumber,
}: {
	project: string;
	session?: string;
	taskNumber?: string;
}) {
	const { t } = useTranslation("shell");
	const navigate = useNavigate();
	const router = useRouter();
	const phone = useIsPhone();
	const projects = useProjects();
	const projectQuery = useProject(reference);
	const waiting = useWaitingSessions();
	// In the desktop app, the tray's dot and the window's badge.
	const desktop = useDesktopApp();
	const pathname = useRouterState({ select: (state) => state.location.pathname });
	const needYou = Object.values(waiting.data?.projects ?? {}).reduce(
		(sum, count) => sum + count,
		0,
	);
	useEffect(() => {
		if (desktop) void app.badge(needYou);
	}, [desktop, needYou]);
	const openSession = useSession(sessionId ?? "");
	// What the open session's agents edited, marked in the Git view.
	const edited = useEditedFiles(sessionId);
	const [kind] = useState(clientClass);
	// The tiles' handle, once they are ready (a callback ref, kept in state).
	const [tiles, setTiles] = useState<TilesHandle | null>(null);
	const extras = useContributions();
	// Core features switched off: their views, commands and keys go.
	const flag = useFeatureFlags();
	const tasksOn = flag("tasks");
	const tasksReady = flag("tasks", false);
	const terminalOn = flag("terminal");
	const filesOn = flag("files");
	const gitOn = flag("git");
	const searchOn = flag("search");
	const on = useMemo(
		() => ({
			tasks: tasksOn,
			terminal: terminalOn,
			files: filesOn,
			git: gitOn,
			search: searchOn,
		}),
		[tasksOn, terminalOn, filesOn, gitOn, searchOn],
	);
	const hint = useHints();
	const bars = useSidebars(
		extras.views.map((view) => view.key),
		[
			...(["tasks", "files", "git", "search"] as const).filter((view) => !on[view]),
			// Reviews are of Git's changes: they go with it.
			...(on.git ? [] : ["reviews"]),
		],
	);
	// Phones show one list at a time: sessions, files, Git or search.
	const [phoneView, setPhoneView] = useState<PhoneView>("sessions");
	// Phones: the status bar's items, in a sheet from the top bar.
	const [statusSheet, setStatusSheet] = useState(false);
	const [quickOpen, setQuickOpen] = useState(false);
	const [branches, setBranches] = useState(false);
	// "Run a command": the command asked for, in a terminal of its own.
	const [running, setRunning] = useState(false);
	// Bumped by ⌘⇧F, so the Search view takes the focus again.
	const [searchFocus, setSearchFocus] = useState(0);
	// "Find in folder" from the file tree: the folder the Search view starts in.
	const [searchFolder, setSearchFolder] = useState<string>();
	// Phones: the list, or the work (a window: a session, a file, a diff).
	const [screen, setScreen] = useState<"list" | "work">(() => (sessionId ? "work" : "list"));
	const [palette, setPalette] = useState(false);
	const [openingFolder, setOpeningFolder] = useState(false);
	const [active, setActive] = useState<Record<string, unknown> | undefined>();
	const [tabs, setTabs] = useState<OpenTab[]>([]);
	const openFolder = useOpenFolder();

	const data = projectQuery.data;
	const session = sessionId ? openSession.data : undefined;
	const project = data;
	// Each session's task, for the Sessions view to group by while Tasks is on.
	const taskOf = useSessionTasks(data?.id ?? "", tasksReady && Boolean(data));
	// Reviews asking something of you: comments to send, questions open.
	const waitingReviews = useWaitingReviews(on.git ? project?.id : undefined);
	// A task's address on a phone opens it in the Tasks tab, full screen.
	const shownTask = tasksReady ? taskNumber : undefined;
	const [taskShown, setTaskShown] = useState<string>();
	if (taskShown !== shownTask) {
		setTaskShown(shownTask);
		if (shownTask && phone) {
			setPhoneView("tasks");
			setScreen("list");
		}
	}
	// What a phone shows: an open session is always the work; a task, the
	// Tasks tab (or the work, before the tab can show it).
	const phoneScreen =
		sessionId || (taskNumber && tasksReady && phoneView !== "tasks") ? "work" : screen;
	const {
		repository,
		repositories: found,
		inside: gitInside,
		ready: gitReady,
		choose: chooseRepository,
		status: git,
	} = useProjectRepository(on.git ? project : undefined);

	useEffect(() => {
		if (data) rememberProject(data.id);
	}, [data]);

	// Showing a view opens its sidebar (or, on a phone, the list).
	const { show: showView, toggle: toggleSidebar } = bars;
	const show = useCallback(
		(next: ViewId) => {
			if (phone) {
				setPhoneView(next);
				setScreen("list");
			} else showView(next);
		},
		[phone, showView],
	);

	const goTo = useCallback(
		(next: { session?: string }) => {
			if (!data) return;
			setScreen(next.session ? "work" : "list");
			if (next.session)
				void navigate({
					to: "/p/$project/s/$session",
					params: { project: data.id, session: next.session },
				});
			else void navigate({ to: "/p/$project", params: { project: data.id } });
		},
		[data, navigate],
	);

	const showSession = useCallback(
		(next: Session, keep?: boolean) => {
			if (next.projectId === project?.id) tiles?.open({ ...sessionTab(next), keep });
			goTo({ session: next.id });
		},
		[goTo, project?.id, tiles],
	);
	// The open session was archived or deleted: its window closes.
	const leave = useCallback(() => {
		if (sessionId) tiles?.close(`session:${sessionId}`);
		goTo({});
	}, [goTo, sessionId, tiles]);
	// A new session is one more window, perhaps for a folder.
	const newSessionIn = useCallback(
		(folder?: SessionFolder) => {
			tiles?.open(newSessionTab(folder));
			if (phone) setScreen("work");
		},
		[tiles, phone],
	);
	const newSession = useCallback(() => newSessionIn(), [newSessionIn]);
	// The agents' own sessions, to import, take the Sessions panel's place
	// until you go back (per project: another project shows its sessions).
	const [importingIn, setImportingIn] = useState<string>();
	const importing = Boolean(project && importingIn === project.id);
	const importSessions = useCallback(() => {
		if (!project) return;
		setImportingIn(project.id);
		show("sessions");
	}, [project, show]);
	// A look at one of them, in the main area: a preview window.
	const previewImport = useCallback(
		(shown: PreviewedSession) => {
			tiles?.open(importPreviewTab(shown));
			if (phone) setScreen("work");
		},
		[tiles, phone],
	);
	const previewing = (() => {
		const tab = tabs.find((open) => open.active && open.component === "import-preview");
		const shown = tab?.params.session as PreviewedSession | undefined;
		return shown ? `${shown.agent}:${shown.id}` : undefined;
	})();
	// The session an import made, in its preview's place.
	const openSessionIn = useCallback(
		(shown: { id: string; title: string }, from: string) => {
			tiles?.open({ ...sessionTab(shown), keep: true }, from);
			goTo({ session: shown.id });
		},
		[tiles, goTo],
	);
	// The bottom panel (Problems, Output): open or closed per project.
	const panel = usePanel(project?.id);
	const { request: panelRequest } = panel;
	const askPanel = useCallback(
		(request: Parameters<typeof panelRequest>[0]) => {
			panelRequest(request);
			// A phone shows the panel as the work.
			if (phone && request.kind !== "close" && request.kind !== "toggle") setScreen("work");
		},
		[panelRequest, phone],
	);
	const openProblems = useCallback(() => askPanel({ kind: "show", tab: "problems" }), [askPanel]);
	const togglePanel = useCallback(() => askPanel({ kind: "toggle" }), [askPanel]);
	const showOutput = useCallback(() => askPanel({ kind: "show", tab: "output" }), [askPanel]);
	const toggleProblems = useCallback(
		() => askPanel({ kind: "toggleTab", tab: "problems" }),
		[askPanel],
	);
	// A session started in a New session window takes that window's place.
	const sessionStarted = useCallback(
		(started: Session, from?: string) => {
			tiles?.open({ ...sessionTab(started), keep: true }, from);
			showSession(started);
		},
		[tiles, showSession],
	);

	// The route's session is in front: its window opens, or comes forward.
	const routeSession = session?.id;
	const routeTitle = session?.title;
	useEffect(() => {
		if (routeSession && routeTitle && tiles)
			tiles.open(sessionTab({ id: routeSession, title: routeTitle }));
	}, [routeSession, routeTitle, tiles]);

	// A task open in the Tasks panel is in the address: replaced as it
	// changes, pushed when it opens on a phone, so Back closes it.
	const pushedTask = useRef(false);
	const dismissTaskLink = useCallback(() => {
		// A phone's Tasks tab stays where it is.
		if (tasksReady && !(phone && phoneView === "tasks")) setScreen("work");
		if (pushedTask.current) {
			pushedTask.current = false;
			router.history.back();
		} else if (data)
			void navigate({ to: "/p/$project", params: { project: data.id }, replace: true });
	}, [data, navigate, router, tasksReady, phone, phoneView]);
	const showTask = useCallback(
		(number: number, push: boolean) => {
			if (!data) return;
			if (push) pushedTask.current = true;
			void navigate({
				to: "/p/$project/t/$number",
				params: { project: data.id, number: String(number) },
				replace: !push,
			});
		},
		[data, navigate],
	);
	// A task's chip in a chat: the task, as its address shows it.
	const openTaskByNumber = useCallback((number: number) => showTask(number, true), [showTask]);
	useEffect(() => {
		// Back on a phone already left the task's address.
		if (!taskNumber) pushedTask.current = false;
	}, [taskNumber]);
	const routeProject = data?.id;
	// A task's address brings Tasks forward, and keeps it there until it
	// shows: a session window restored in front (or brought forward from
	// Tasks before) must not take the address away first.
	const linkingTask = useRef<string | undefined>(undefined);
	useEffect(() => {
		// A phone shows it in its Tasks tab: a Tasks window behind it would be drawn for nothing.
		if (taskNumber && tasksReady && routeProject && tiles && !phone) {
			linkingTask.current = taskNumber;
			tiles.open(tasksTab(routeProject));
		}
	}, [taskNumber, tasksReady, routeProject, tiles, phone]);

	// The window in front decides the route: a session's, or the project.
	const windowActive = useCallback(
		(id: string | undefined, params: Record<string, unknown> | undefined) => {
			setActive(params);
			const target = typeof params?.sessionId === "string" ? params.sessionId : undefined;
			if (!data) return;
			// A task's address stays while Tasks shows it, and until the
			// features are known (and, when Tasks is off, its banner is dismissed).
			if (taskNumber && (id === tasksTab(data.id).id || !tasksReady)) {
				if (id === tasksTab(data.id).id) linkingTask.current = undefined;
				return;
			}
			if (taskNumber && linkingTask.current === taskNumber) {
				tiles?.open(tasksTab(data.id));
				return;
			}
			if (!taskNumber && target === sessionId) return;
			if (target)
				void navigate({
					to: "/p/$project/s/$session",
					params: { project: data.id, session: target },
				});
			else void navigate({ to: "/p/$project", params: { project: data.id } });
		},
		[data, sessionId, taskNumber, tasksReady, navigate, tiles],
	);

	// A terminal is a session too: started here, shown in its own window.
	const startTerminal = useStartTerminal();
	const startTerminalNow = startTerminal.mutate;
	const newTerminalIn = useCallback(
		(folder?: SessionFolder) => {
			if (!project) return;
			startTerminalNow(
				{ id: project.id, data: { cols: 100, rows: 30, folderId: folder?.id ?? null } },
				{ onSuccess: (started) => sessionStarted(started), onError: toastError },
			);
		},
		[project, startTerminalNow, sessionStarted],
	);
	const newTerminal = useCallback(() => newTerminalIn(), [newTerminalIn]);

	const openFile = (path: string, line?: number, beside = false, keep = false) => {
		if (!project) return;
		tiles?.openFile(project.id, project.name, path, line, beside, keep);
		rememberFileOpened(project.id, path);
		// On a phone the tiles stay mounted under the list.
		if (phone) setScreen("work");
	};
	// Windows open files through the newest `openFile`.
	const opening = useRef(openFile);
	useEffect(() => {
		opening.current = openFile;
	});
	const openFromWindow = useCallback(
		(path: string, line?: number) => opening.current(path, line, false, true),
		[],
	);

	const openFileDiff = useCallback(
		async (file: string) => {
			if (!project) return;
			const diff = await projectFileDiff(project.id, file);
			if (!diff) throw new Error(t("tools.noDiff", { ns: "sessions" }));
			tiles?.openDiff(diff);
			if (phone) setScreen("work");
		},
		[phone, project, tiles, t],
	);
	// A comparison's file: `path` is relative to its repository, which may
	// hold the project's folder (then the folder's place in it is left off).
	const prefix = git.data?.prefix ?? "";
	const openCheckoutFile = useCallback(
		(checkout: string | undefined, path: string) => {
			if (checkout) opening.current(`${checkout}/${path}`, undefined, false, true);
			else if (path.startsWith(prefix))
				opening.current(path.slice(prefix.length), undefined, false, true);
		},
		[prefix],
	);
	const openCommitDiff = useCallback(
		(
			checkout: string | undefined,
			change: { path: string; oldPath?: string | null },
			commit: string,
		) => {
			if (!project) return;
			tiles?.openDiff({
				projectId: project.id,
				path: change.path,
				oldPath: change.oldPath ?? undefined,
				group: "commit",
				commit,
				prefix: checkout ? "" : prefix,
				repository: checkout,
			});
			if (phone) setScreen("work");
		},
		[phone, prefix, project, tiles],
	);
	// A chat's Review changes: what to compare, the comparison then opening
	// with its comments going to that chat.
	const reviewPicker = useCallback(
		(chat: ChatTarget, done: () => void) =>
			project ? (
				<ReviewPicker
					project={project}
					repositories={found ?? []}
					inside={gitInside}
					current={repository}
					session={chat}
					onCompare={(comparison) => {
						done();
						tiles?.open(compareTab(project.id, comparison));
						if (phone) setScreen("work");
					}}
				/>
			) : null,
		[project, found, gitInside, repository, tiles, phone],
	);
	// A branch's page in the Git panel, asked from elsewhere (a task's branch).
	const [gitReveal, setGitReveal] = useState<{ repository: string; branch: string; at: number }>();
	const openBranch = useCallback(
		(checkout: string, branch: string) => {
			setGitReveal({ repository: checkout, branch, at: Date.now() });
			show("git");
		},
		[show],
	);
	// A task's details in a window of its own, to keep beside another's: a
	// tile of its own the first time, so the window it came from stays in view.
	const openTaskWindow = useCallback(
		(projectId: string, task: TaskWindowShown) => {
			const tab = taskTab(projectId, task);
			const already = tabs.some((open) => open.id === tab.id);
			tiles?.open({ ...tab, keep: true });
			if (!already) tiles?.splitActive("right");
		},
		[tiles, tabs],
	);
	const context = useMemo(
		() => ({
			project,
			linkedTaskNumber: tasksReady ? taskNumber : undefined,
			onDismissTaskLink: dismissTaskLink,
			onShowTask: showTask,
			onOpenFile: openFromWindow,
			onOpenFileDiff: on.git ? openFileDiff : undefined,
			onBrowse: () => show("files"),
			onCommand: () => setPalette(true),
			onSessionStarted: sessionStarted,
			onNewSession: newSession,
			onNewTerminal: on.terminal ? newTerminal : undefined,
			onImportSessions: importSessions,
			onOpenCheckoutFile: openCheckoutFile,
			onOpenCommitDiff: openCommitDiff,
			onOpenSessionIn: openSessionIn,
			onOpenBranch: openBranch,
			// A phone shows one window at a time: nothing to keep beside.
			onOpenTaskWindow: phone ? undefined : openTaskWindow,
			phone,
			terminals: on.terminal,
		}),
		[
			on.git,
			tasksReady,
			taskNumber,
			dismissTaskLink,
			showTask,
			openFileDiff,
			phone,
			project,
			show,
			sessionStarted,
			newSession,
			newTerminal,
			importSessions,
			openCheckoutFile,
			openCommitDiff,
			openSessionIn,
			openBranch,
			openTaskWindow,
			openFromWindow,
			on.terminal,
		],
	);

	// Context for chats: the sessions open here, and where it goes.
	const openSessions = useMemo(
		() =>
			tabs.map((tab) => tab.params.sessionId).filter((id): id is string => typeof id === "string"),
		[tabs],
	);
	const showSessionWindow = useCallback(
		(shown: { id: string; title: string }, beside?: boolean) => {
			const tab = sessionTab(shown);
			const already = tabs.some((open) => open.id === tab.id);
			tiles?.open({ ...tab, keep: true });
			// Beside: a tile of its own, so the window it came from (Tasks) stays in front of its tile.
			if (beside && !already && !phone) tiles?.splitActive("right");
			if (phone) setScreen("work");
		},
		[tiles, phone, tabs],
	);
	const newSessionWith = useCallback(
		(draftKey: string) => {
			tiles?.open(newSessionTab(undefined, draftKey));
			if (phone) setScreen("work");
		},
		[tiles, phone],
	);

	const findInFiles = useCallback(() => {
		show("search");
		setSearchFolder(undefined);
		setSearchFocus((n) => n + 1);
	}, [show]);
	const togglePalette = useCallback(() => setPalette((open) => !open), []);
	const openQuick = useCallback(() => setQuickOpen(true), []);
	useWorkbenchKeys({
		palette: togglePalette,
		"sidebar.left": () => toggleSidebar("left"),
		"sidebar.right": () => toggleSidebar("right"),
		"session.new": newSession,
		"terminal.new": on.terminal ? newTerminal : undefined,
		"window.close": () => tiles?.closeActive(),
		"window.reopen": () => tiles?.reopenClosed(),
		"window.next": () => tiles?.cycle(1),
		"window.previous": () => tiles?.cycle(-1),
		"window.split": () => tiles?.splitActive("right"),
		"files.quickOpen": on.files ? openQuick : undefined,
		"search.find": on.search ? findInFiles : undefined,
		"panel.toggle": project ? togglePanel : undefined,
		"panel.problems": project ? openProblems : undefined,
		"panel.output": project ? showOutput : undefined,
		// Alt+1…9: the projects in the order the switcher lists them.
		...Object.fromEntries(
			inListOrder(projects.data?.items ?? [])
				.slice(0, 9)
				.map((listed, index) => [
					`project.${index + 1}`,
					() => {
						if (listed.id !== data?.id)
							void navigate({ to: "/p/$project", params: { project: listed.id } });
					},
				]),
		),
	});

	// Ahab's own icons that open a window (Tasks) instead of a sidebar view.
	const openOwnWindow = useCallback(
		(view: ViewId) => {
			if (view === "tasks" && project) tiles?.open(tasksTab(project.id));
		},
		[tiles, project],
	);
	// Tasks switched off: its window goes too.
	useEffect(() => {
		if (!tasksOn && project) tiles?.close(tasksTab(project.id).id);
	}, [tasksOn, project, tiles]);

	// What plugins act on: the project, and how to open windows here.
	const openPluginWindow = useCallback(
		(item: PluginViewItem, keep = false) => {
			if (!item.opens) return;
			if (keep) tiles?.keepActive();
			else openWindow(item.plugin, item.opens.window, item.opens.params);
		},
		[tiles],
	);
	useEffect(() => {
		setHost({
			project: project
				? {
						id: project.id,
						machineId: project.machineId,
						name: project.name,
						path: project.path,
					}
				: undefined,
			openWindow: (tab) => {
				tiles?.open(tab as Tab);
				// A phone shows the list or the work: a window opened is the work.
				if (phone) setScreen("work");
			},
			openSession: (started) => tiles?.open({ ...sessionTab(started), keep: true }),
			showView: (key) => show(key),
		});
	}, [project, tiles, show, phone]);

	const projectList = projects.data?.items;
	const commands = useMemo(
		() =>
			workbenchCommands({
				project: data,
				projects: projectList ?? [],
				tiles,
				openProject: (id) => void navigate({ to: "/p/$project", params: { project: id } }),
				show,
				newSession,
				newTerminal,
				tasks: () => {
					if (!data) return;
					// A phone's Tasks are a tab of its list.
					if (phone) {
						setPhoneView("tasks");
						setScreen("list");
					} else tiles?.open(tasksTab(data.id));
				},
				importSessions,
				quickOpen: openQuick,
				findInFiles,
				problems: openProblems,
				togglePanel,
				output: showOutput,
				goToProblem:
					active?.kind === "file" && typeof active.projectId === "string"
						? (direction) =>
								fileStatusOf(
									fileStatusKey(String(active.projectId), String(active.path)),
								)?.goToProblem?.(direction)
						: undefined,
				switchBranch: () => setBranches(true),
				runCommand: () => setRunning(true),
				toggleSidebar,
				openFolder: () => setOpeningFolder(true),
				settings: (page) => void navigate({ to: `/settings/${page}` }),
				on: (feature) => on[feature],
				hint,
			}).concat(
				extras.palette.map((item) => ({
					id: item.key,
					group: t("commands.groups.plugins"),
					label: item.title,
					hint: item.keywords?.join(" "),
					run: item.run,
				})),
			),
		[
			extras.palette,
			data,
			projectList,
			tiles,
			navigate,
			show,
			newSession,
			newTerminal,
			phone,
			setScreen,
			importSessions,
			openQuick,
			findInFiles,
			openProblems,
			togglePanel,
			showOutput,
			active,
			toggleSidebar,
			on,
			hint,
			t,
		],
	);

	if (projectQuery.isError) {
		return (
			<section className="mx-auto max-w-lg px-6 pt-24">
				<h1 className="font-heading text-heading text-2xl font-semibold">
					{problemCode(projectQuery.error) === "project_not_found"
						? t("workbench.projectNotFound")
						: t("workbench.projectUnloadable")}
				</h1>
				<Button asChild variant="outline" className="mt-4">
					<Link to="/">{t("backToProjects")}</Link>
				</Button>
			</section>
		);
	}

	const activeFile =
		active?.kind === "file" && active.projectId === project?.id ? String(active.path) : undefined;
	const waitingHere = data ? waiting.data?.projects[data.id] : undefined;
	// The focused file window, whose items the status bar shows.
	const activeFileKey =
		active?.kind === "file" && typeof active.projectId === "string"
			? fileStatusKey(active.projectId, String(active.path))
			: undefined;
	const panelShown = Boolean(project) && panel.state.open;
	const panelFull = phone || panel.state.maximised;
	// A problem opens its file there.
	const openProblemAt = (projectId: string, path: string, line?: number) => {
		if (projectId === project?.id) openFile(path, line);
		if (phone) askPanel({ kind: "close" });
	};

	const openComparison = (comparison: Comparison) => {
		if (!project) return;
		tiles?.open(compareTab(project.id, comparison));
		if (phone) setScreen("work");
	};

	const openDiff: GitOpeners["onOpenDiff"] = (change, group, commit, checkout) => {
		if (!project) return;
		// The checkout the Git view showed (`""`: the project's own), else the current one.
		const at = checkout === undefined ? repository : checkout || undefined;
		tiles?.openDiff({
			projectId: project.id,
			path: change.path,
			oldPath: change.oldPath ?? undefined,
			group,
			commit,
			// The project's folder's place in its own repository; nested ones hold it whole.
			prefix: at === repository ? (git.data?.prefix ?? "") : "",
			repository: at,
		});
		if (phone) setScreen("work");
	};

	// The open file windows of this project at `path` or inside it.
	const filesUnder = (path: string) =>
		tabs.filter((tab) => {
			const open = String(tab.params.path ?? "");
			return (
				tab.params.kind === "file" &&
				tab.params.projectId === project?.id &&
				(open === path || open.startsWith(`${path}/`))
			);
		});

	const fileTree = project ? (
		project.availability === "available" ? (
			<FileTree
				key={project.id}
				projectId={project.id}
				selected={activeFile}
				onOpen={(path, keep) => openFile(path, undefined, false, keep)}
				onOpenBeside={phone ? undefined : (path) => openFile(path, undefined, true, true)}
				root={project.path}
				readOnly={project.mode === "readOnly"}
				onRenamed={(from, to) => {
					for (const tab of filesUnder(from)) {
						tiles?.close(tab.id);
						openFile(to + String(tab.params.path).slice(from.length), undefined, false, true);
					}
				}}
				onDeleted={(path) => {
					for (const tab of filesUnder(path)) tiles?.close(tab.id);
				}}
				onFindInFolder={(path) => {
					setSearchFolder(path);
					setSearchFocus((n) => n + 1);
					show("search");
				}}
			/>
		) : (
			<p className="text-muted-foreground px-3 text-sm">
				{project.availability === "missing"
					? t("workbench.folderGone")
					: t("workbench.machineOffline", { machine: project.machineName })}
			</p>
		)
	) : null;

	// Agents and terminals in one list; the + starts either, or a folder.
	// The list fills what the heading leaves, so all of it takes drops,
	// without growing taller than the panel.
	const sessionList =
		importing && data ? (
			<ImportSessions
				project={data}
				onClose={() => setImportingIn(undefined)}
				onPreview={previewImport}
				previewing={previewing}
			/>
		) : (
			<div className="flex min-h-full flex-col">
				<Heading
					action={
						project && data ? (
							<SessionsAddMenu
								project={data.id}
								onNewAgent={newSession}
								onNewTerminal={on.terminal ? newTerminal : undefined}
								onImportSessions={importSessions}
							/>
						) : null
					}
				>
					{t("views.sessions")}
				</Heading>
				{data ? (
					<SessionList
						project={data.id}
						selected={sessionId}
						onOpen={showSession}
						onGone={(gone) => tiles?.close(`session:${gone.id}`)}
						terminals={on.terminal}
						onNewIn={(what, folder) =>
							what === "terminal" ? newTerminalIn(folder) : newSessionIn(folder)
						}
						taskOf={tasksReady ? taskOf : undefined}
						onOpenTask={(task) => showTask(task.number, phone)}
					/>
				) : null}
			</div>
		);

	/** What a view shows, in whichever sidebar holds it. */
	const viewContent = (view: string) => (
		<div
			className={cn(
				"min-h-0 flex-1",
				// Git and Tasks lay out their own panes, and scroll them.
				view === "git" || view === "tasks" ? "flex flex-col overflow-hidden" : "overflow-auto pb-4",
			)}
		>
			{view.startsWith("plugin:") ? (
				<>
					<Heading>{viewLabel(view, extras.views)}</Heading>
					<PluginView viewKey={view} />
				</>
			) : view === "sessions" ? (
				sessionList
			) : view === "tasks" ? (
				<TasksView />
			) : view === "files" ? (
				<>
					{project?.availability !== "available" && <Heading>{t("views.files")}</Heading>}
					{fileTree}
				</>
			) : !project ? null : project.availability !== "available" ? (
				<>
					<Heading>{viewLabel(view, extras.views)}</Heading>
					<p className="text-muted-foreground px-3 text-sm">
						{project.availability === "missing"
							? t("workbench.folderGone")
							: t("workbench.machineOffline", { machine: project.machineName })}
					</p>
				</>
			) : view === "reviews" ? (
				<ReviewsView
					key={project.id}
					project={project}
					repositories={found ?? []}
					inside={gitInside}
					current={repository}
					onOpen={openComparison}
				/>
			) : view === "git" ? (
				<>
					<Heading>{t("views.git")}</Heading>
					{gitReady ? (
						<GitPanel
							key={project.id}
							project={project}
							repository={repository}
							repositories={found ?? []}
							inside={gitInside}
							onChooseRepository={chooseRepository}
							edited={edited.data?.paths}
							onOpenDiff={openDiff}
							onOpenFile={(path) => openFile(path)}
							onCompare={openComparison}
							checkoutActions={RepositoryPin}
							reveal={gitReveal}
						/>
					) : (
						<p className="text-muted-foreground px-3 text-sm">{t("workbench.findingRepository")}</p>
					)}
				</>
			) : (
				<>
					<Heading>{t("views.search")}</Heading>
					<SearchView
						key={`${project.id}:${searchFocus}`}
						project={project}
						folder={searchFolder}
						autoFocus={searchFocus > 0}
						onOpen={(path, line, beside) => openFile(path, line, beside)}
					/>
				</>
			)}
		</div>
	);

	// A phone's list: sessions, tasks, files, Git or search.
	const phoneViews = (["sessions", "tasks", "files", "git", "reviews", "search"] as const).filter(
		(item) =>
			item === "sessions"
				? true
				: item === "tasks"
					? tasksReady && Boolean(project)
					: on[item === "reviews" ? "git" : item],
	);
	// Sessions, Tasks and Files are tabs, their names in full; Git, Search
	// and plugins' views and windows are behind More.
	const phoneTabs = phoneViews.filter((item) => PHONE_TABS.has(item));
	const phoneMore = phoneViews.filter((item) => !PHONE_TABS.has(item));
	const phonePlugins = extras.views;
	const phonePlugin = phonePlugins.find((item) => item.key === phoneView);
	const moreShown = phonePlugin?.title ?? phoneMore.find((item) => item === phoneView);
	const phoneShown =
		(phoneViews as readonly string[]).includes(phoneView) ||
		phonePlugins.some((item) => item.key === phoneView && item.Component)
			? phoneView
			: "sessions";
	const phoneList = (
		<>
			<div
				role="tablist"
				aria-label={t("workbench.views")}
				className="bg-muted mx-2 mb-1 grid auto-cols-fr grid-flow-col gap-1 rounded-lg p-1"
			>
				{phoneTabs.map((item) => (
					<button
						key={item}
						type="button"
						role="tab"
						aria-selected={phoneView === item}
						onClick={() => setPhoneView(item)}
						className={cn(
							"h-9 min-w-0 rounded-md px-1 text-sm font-medium whitespace-nowrap",
							phoneView === item ? "bg-background text-heading shadow-sm" : "text-muted-foreground",
						)}
					>
						{t(VIEWS[item].label)}
					</button>
				))}
				{phoneMore.length || phonePlugins.length ? (
					<DropdownMenu>
						<DropdownMenuTrigger
							role="tab"
							aria-selected={Boolean(moreShown)}
							className={cn(
								"flex h-9 min-w-0 items-center justify-center gap-1 rounded-md px-2 text-sm font-medium",
								moreShown ? "bg-background text-heading shadow-sm" : "text-muted-foreground",
							)}
						>
							<span className="truncate">
								{phonePlugin?.title ??
									(moreShown ? t(VIEWS[moreShown as PhoneMoreView].label) : t("workbench.more"))}
							</span>
							<ChevronDown className="size-3.5 shrink-0" />
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end">
							{phoneMore.map((item) => (
								<DropdownMenuItem key={item} onSelect={() => setPhoneView(item)}>
									{VIEWS[item].icon}
									{t(VIEWS[item].label)}
								</DropdownMenuItem>
							))}
							{phoneMore.length && phonePlugins.length ? <DropdownMenuSeparator /> : null}
							{phonePlugins.map((item) => (
								<DropdownMenuItem
									key={item.key}
									onSelect={() =>
										item.Component ? setPhoneView(item.key) : openPluginWindow(item)
									}
								>
									{item.icon}
									{item.title}
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>
				) : null}
			</div>
			{phoneShown === "tasks" ? null : viewContent(phoneShown)}
			{/* Tasks is a lot to draw: drawn ahead, while another tab shows, and kept, so its tab opens at once. */}
			{phoneViews.includes("tasks") ? (
				<Activity mode={phoneShown === "tasks" ? "visible" : "hidden"}>
					{viewContent("tasks")}
				</Activity>
			) : null}
		</>
	);

	const side = (which: "left" | "right") => {
		const bar = bars.layout[which];
		if (!bar.open || !bar.active) return null;
		return (
			<SidePanel
				side={which}
				width={bar.width}
				label={viewLabel(bar.active, extras.views)}
				onResize={(width) => bars.resize(which, width)}
			>
				{viewContent(bar.active)}
			</SidePanel>
		);
	};
	const badges = { sessions: waitingHere };
	const changed = git.data?.repository
		? git.data.staged.length +
			git.data.changes.length +
			git.data.untracked.length +
			git.data.conflicts.length
		: 0;
	const counts = { git: changed, reviews: waitingReviews };

	return (
		<Workbench.Provider value={context}>
			<ChatScope
				projectId={data?.id}
				openSessions={openSessions}
				onShowSession={showSessionWindow}
				onNewSessionWith={newSessionWith}
				onOpenTask={tasksReady ? openTaskByNumber : undefined}
			>
				<ReviewContext.Provider value={project && on.git ? reviewPicker : null}>
					<div className="bg-background flex h-svh flex-col overflow-hidden">
						{phone && session ? (
							<PhoneSessionHeader
								terminals={on.terminal}
								session={session}
								project={project}
								tabs={tabs}
								onBack={leave}
								onLeave={leave}
								onFocusTab={(id) => tiles?.focus(id)}
								onCloseTab={(id) => tiles?.close(id)}
								onNewSession={newSession}
								onStatus={project ? () => setStatusSheet(true) : undefined}
							/>
						) : (
							<header className="bg-muted/40 border-border grid h-12 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1 border-b px-1.5 max-md:box-content max-md:pt-[env(safe-area-inset-top)] md:h-10 md:grid-cols-[1fr_minmax(12rem,34rem)_1fr] md:gap-3 md:px-2">
								<div className="flex min-w-0 items-center gap-1">
									{phone && phoneScreen !== "list" ? (
										<button
											type="button"
											onClick={() => (session || taskNumber ? goTo({}) : setScreen("list"))}
											aria-label={
												phoneView === "files" && !session
													? t("workbench.backToFiles")
													: t("backToSessions")
											}
											className="text-foreground hover:bg-accent focus-visible:ring-ring relative grid size-11 place-items-center rounded-md outline-none focus-visible:ring-2"
										>
											<ArrowLeft className="size-5" />
											{waitingHere ? (
												<span className="bg-warning absolute top-2 right-2 size-2 rounded-full" />
											) : null}
										</button>
									) : (
										<Link to="/" aria-label="Ahab" className="px-1.5">
											<img src="/ahab-mark.svg" alt="" className="h-4 w-auto dark:hidden" />
											<img
												src="/ahab-mark-white.svg"
												alt=""
												className="hidden h-4 w-auto dark:block"
											/>
										</Link>
									)}
									{phone ? null : <ServerSwitcher path={pathname} />}
									<ProjectSwitcher
										projects={projects.data?.items ?? []}
										current={data}
										waiting={waiting.data?.projects}
										onSwitch={(next) =>
											void navigate({ to: "/p/$project", params: { project: next.id } })
										}
										onOpenFolder={() => setOpeningFolder(true)}
										onManage={() => void navigate({ to: "/settings/projects" })}
										onOpenInNewWindow={
											desktop && data ? () => void app.newWindow(`/p/${data.id}`) : undefined
										}
										shortcut={(index) =>
											index >= 0 && index < 9 ? hint(`project.${index + 1}` as ActionId) : undefined
										}
									/>
								</div>
								<button
									type="button"
									onClick={() => setPalette(true)}
									aria-label={t("workbench.search")}
									className="bg-background border-border text-muted-foreground hover:text-foreground focus-visible:ring-ring hover:max-md:bg-accent flex h-11 items-center gap-2 justify-self-end rounded-md px-2.5 text-[0.8125rem] outline-none focus-visible:ring-2 max-md:w-11 max-md:justify-center max-md:bg-transparent max-md:px-0 md:h-7 md:justify-self-stretch md:border"
								>
									<Search className="size-4 md:size-3.5" />
									<span className="truncate max-md:hidden">{t("workbench.search")}</span>
									{hint("palette") ? (
										<kbd className="ml-auto font-mono text-[0.6875rem] max-md:hidden">
											{hint("palette")}
										</kbd>
									) : null}
								</button>
								<div className="flex items-center justify-end gap-0.5 md:gap-1">
									{phone && project ? (
										<PhoneStatusButton project={project} onOpen={() => setStatusSheet(true)} />
									) : null}
									{phone ? null : (
										<>
											<SidebarToggle
												label={withKey(t("workbench.toggleLeft"), hint("sidebar.left"))}
												open={bars.layout.left.open}
												onClick={() => toggleSidebar("left")}
											>
												<PanelLeft />
											</SidebarToggle>
											<SidebarToggle
												label={withKey(t("workbench.toggleRight"), hint("sidebar.right"))}
												open={bars.layout.right.open}
												onClick={() => toggleSidebar("right")}
											>
												<PanelRight />
											</SidebarToggle>
										</>
									)}
									<NotificationBell phone={phone} />
									<Link
										to="/settings"
										className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-2 text-sm outline-none focus-visible:ring-2 md:h-7 md:min-w-7 md:px-1.5"
										aria-label={t("settings.title")}
									>
										<Settings className="size-4" />
										<WaitingCount />
									</Link>
								</div>
							</header>
						)}
						{taskNumber && !tasksOn ? (
							<div
								role="status"
								className="flex items-center justify-between border-b px-4 py-2 text-sm"
							>
								<span>{t("workbench.tasksOff")}</span>
								<button type="button" className="hover:underline" onClick={dismissTaskLink}>
									{t("workbench.dismissTaskLink")}
								</button>
							</div>
						) : null}
						<div className="relative flex min-h-0 flex-1">
							{phone ? (
								phoneScreen === "list" ? (
									<aside
										aria-label={t("workbench.phoneList")}
										className="bg-background flex min-w-0 flex-1 flex-col"
									>
										{phoneList}
									</aside>
								) : null
							) : (
								<>
									<ActivityBar
										side="left"
										bar={bars.layout.left}
										badges={badges}
										counts={counts}
										onShow={show}
										onHide={() => toggleSidebar("left")}
										onMove={bars.move}
										plugins={extras.views}
										onOpenWindow={openPluginWindow}
										onOpenOwnWindow={openOwnWindow}
									/>
									{side("left")}
								</>
							)}
							<main
								className={cn(
									"flex min-w-0 flex-1 flex-col",
									phone && phoneScreen !== "work" && "hidden",
								)}
							>
								<div className={cn("min-h-0 flex-1", panelShown && panelFull && "hidden")}>
									{project ? (
										// A phone draws its Tasks tab ahead itself.
										<TasksDrawnAhead
											key={project.id}
											projectId={!phone && tasksReady ? project.id : undefined}
										>
											<ProjectTiles
												ref={setTiles}
												project={project}
												kind={kind}
												onActive={windowActive}
												onTabs={setTabs}
												hideTabs={phone}
												onProblemsRetired={openProblems}
											/>
										</TasksDrawnAhead>
									) : null}
								</div>
								{panelShown && project ? (
									<BottomPanel
										key={project.id}
										state={panel.state}
										onRequest={askPanel}
										project={project}
										output={panel.output}
										onOutput={panel.setOutput}
										onOpenFile={openProblemAt}
										phone={phone}
										hints={{
											toggle: hint("panel.toggle"),
											problems: hint("panel.problems"),
											output: hint("panel.output"),
										}}
									/>
								) : null}
							</main>
							{phone ? null : (
								<>
									{side("right")}
									<ActivityBar
										side="right"
										bar={bars.layout.right}
										badges={badges}
										counts={counts}
										onShow={show}
										onHide={() => toggleSidebar("right")}
										onMove={bars.move}
										plugins={extras.views}
										onOpenWindow={openPluginWindow}
										onOpenOwnWindow={openOwnWindow}
									/>
								</>
							)}
						</div>
						{project ? (
							phone ? (
								<PhoneStatusSheet
									open={statusSheet}
									onOpenChange={setStatusSheet}
									project={project}
									repository={repository}
									git={on.git}
									onBranch={() => setBranches(true)}
									onProblems={toggleProblems}
									fileKey={activeFileKey}
								/>
							) : (
								<StatusBar
									project={project}
									repository={repository}
									git={on.git}
									onBranch={() => setBranches(true)}
									onProblems={toggleProblems}
									fileKey={activeFileKey}
								/>
							)
						) : null}
						<CommandPalette open={palette} onOpenChange={setPalette} commands={commands} />
						{project ? (
							<>
								<QuickOpen
									projectId={project.id}
									open={on.files && quickOpen}
									onOpenChange={setQuickOpen}
									onOpen={(path, beside) => openFile(path, undefined, beside)}
								/>
								<NameDialog
									open={running}
									onOpenChange={setRunning}
									title={t("workbench.runCommand.title")}
									label={t("workbench.runCommand.label")}
									action={t("workbench.runCommand.action")}
									pending={startTerminal.isPending}
									error={startTerminal.error?.message}
									onSubmit={(command) =>
										startTerminal.mutate(
											{ id: project.id, data: { command, cols: 100, rows: 30 } },
											{
												onSuccess: (started) => {
													setRunning(false);
													sessionStarted(started);
												},
											},
										)
									}
								/>
								<BranchPicker
									project={project}
									repository={repository}
									open={on.git && branches}
									onOpenChange={setBranches}
								/>
							</>
						) : null}
						<OpenFolderDialog
							open={openingFolder}
							onOpenChange={(open) => {
								setOpeningFolder(open);
								openFolder.reset();
							}}
							title={t("workbench.openFolder.title")}
							description={t("workbench.openFolder.description")}
							action={t("workbench.openFolder.action")}
							pending={openFolder.isPending}
							error={openFolder.error?.message}
							onPick={(machine, path) =>
								openFolder.mutate(
									{ data: { machine, path } },
									{
										onSuccess: (opened) => {
											setOpeningFolder(false);
											void navigate({ to: "/p/$project", params: { project: opened.project.id } });
										},
									},
								)
							}
						/>
					</div>
				</ReviewContext.Provider>
			</ChatScope>
		</Workbench.Provider>
	);
}

/** Adding context to chats, once there is a project to add it in. */
function ChatScope({
	projectId,
	children,
	...rest
}: {
	projectId?: string;
	openSessions: string[];
	onShowSession: (session: { id: string; title: string }, beside?: boolean) => void;
	onNewSessionWith: (draftKey: string) => void;
	onOpenTask?: (number: number) => void;
	children: React.ReactNode;
}) {
	if (!projectId) return children;
	return (
		<ChatContextProvider projectId={projectId} {...rest}>
			{children}
		</ChatContextProvider>
	);
}

/** A label with its key, if it has one: "Toggle the left sidebar (⌘B)". */
function withKey(label: string, key: string | undefined) {
	return key ? i18n.t("withKey", { label, key }) : label;
}

/** A title-bar button that opens or closes a sidebar. */
function SidebarToggle({
	label,
	open,
	onClick,
	children,
}: {
	label: string;
	open: boolean;
	onClick: () => void;
	children: React.ReactNode;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			aria-label={label}
			aria-pressed={open}
			title={label}
			className={cn(
				"hover:bg-accent focus-visible:ring-ring grid size-7 place-items-center rounded-md outline-none focus-visible:ring-2 [&_svg]:size-4",
				open ? "text-foreground" : "text-muted-foreground",
			)}
		>
			{children}
		</button>
	);
}
