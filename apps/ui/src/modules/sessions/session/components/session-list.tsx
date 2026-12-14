import { cn } from "cn";
import {
	Archive,
	Bot,
	ChevronRight,
	Folder as FolderIcon,
	GripVertical,
	MoreHorizontal,
	Pencil,
	Pin,
	SquareTerminal,
	Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AgentIcon, agentLabel } from "@/modules/machines";
import {
	useCreateFolder,
	useDeleteFolder,
	useFolders,
	useOrderSessions,
	useRenameFolder,
	useSessions,
	useUpdateSession,
} from "@/modules/sessions/session/api";
import { PartDialogs, PartMenuItems } from "@/modules/sessions/session/components/part-tabs";
import {
	ListOptions,
	SelectionBar,
} from "@/modules/sessions/session/components/session-list-tools";
import { SessionMenu } from "@/modules/sessions/session/components/session-menu";
import {
	SessionSearchField,
	SessionSearchResults,
} from "@/modules/sessions/session/components/session-search";
import { TitleField } from "@/modules/sessions/session/components/title-field";
import { showPart, useArchive } from "@/modules/sessions/session/hooks";
import {
	type FolderNode,
	moveInOrder,
	selectRange,
	sessionGroups,
	sessionTree,
	folderWithin,
	isBusy,
	lastActive,
	type Part,
	partsOf,
	type SessionGrouping,
	type SessionTask,
	partState,
	partTitle,
} from "@/modules/sessions/session/model";
import { shownTitle } from "@/modules/sessions/terminal";
import type { Session, SessionFolder } from "@/shared/api/generated/ahab.schemas";
import { ago } from "@/shared/format";
import { i18n, useTranslation } from "@/shared/i18n";
import {
	closedFolders,
	openSessions,
	rememberFolderClosed,
	rememberSessionListView,
	rememberSessionOpen,
	sessionListView,
} from "@/shared/preferences/store";
import {
	ContextMenu,
	ContextMenuTrigger,
	ContextMenuItem,
	ContextMenuContent,
	ContextMenuSeparator,
} from "@/shared/ui/context-menu";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { NameDialog } from "@/shared/ui/name-dialog";
import { toastError } from "@/shared/ui/toast";

/** A group's heading, when grouped by something other than folders; a task's keeps its case. */
const heading = "text-muted-foreground px-3 pt-2 pb-0.5 text-[0.6875rem] font-medium";

/** The drag payload's type: a session's ID. */
const DRAGGED = "application/x-ahab-session";

/** A session's state in a dot and a word: a summary of its chats and terminals. */
export function sessionState(session: Session): { dot: string; label: string; waiting: boolean } {
	if (session.archivedAt)
		return {
			dot: "border border-muted-foreground/40",
			label: session.autoArchived
				? i18n.t("sessions:state.autoArchived")
				: i18n.t("sessions:state.archived"),
			waiting: false,
		};
	// A session that is one terminal says what the terminal does.
	const parts = partsOf(session);
	if (parts.length === 1 && parts[0]?.kind === "terminal") return partState(parts[0]);
	// Only terminals run: "running", as a terminal says.
	if (
		session.state === "idle" &&
		!session.chats.some((chat) => chat.state === "live") &&
		session.terminals.some((terminal) => terminal.state === "running")
	)
		return {
			dot: "border border-success",
			label: i18n.t("sessions:state.running"),
			waiting: false,
		};
	switch (session.state) {
		case "needsYou":
			return { dot: "bg-warning", label: i18n.t("sessions:state.needsYou"), waiting: true };
		case "working":
			return {
				dot: "bg-success animate-pulse",
				label: i18n.t("sessions:state.working"),
				waiting: false,
			};
		case "idle":
			return { dot: "border border-success", label: i18n.t("sessions:state.idle"), waiting: false };
		case "ended":
			return {
				dot: "border border-muted-foreground/60",
				label: i18n.t("sessions:state.ended"),
				waiting: false,
			};
	}
}

/**
 * A project's sessions, agents and terminals together: pinned first, then
 * its folders, then the rest by recent activity; archived ones collapsed at the end. Sessions are
 * dragged onto a folder to file them, or onto the list to take them out.
 */
export function SessionList({
	project,
	selected,
	onOpen,
	onGone,
	onNewIn,
	terminals = true,
	taskOf,
	onOpenTask,
}: {
	project: string;
	selected?: string;
	onOpen: (session: Session, keep?: boolean) => void;
	/** A session was archived or deleted: its window closes. */
	onGone?: (session: Session) => void;
	/** Start an agent or a terminal filed in a folder. */
	onNewIn?: (kind: "agent" | "terminal", folder?: SessionFolder) => void;
	/** Whether terminals may be started (the Terminal feature is on). */
	terminals?: boolean;
	/**
	 * Each session's task, to group by task; without it (Tasks is off) the
	 * list cannot be grouped so.
	 */
	taskOf?: (session: Session) => SessionTask | undefined;
	/** Opens a task, from its heading when grouped by task. */
	onOpenTask?: (task: SessionTask) => void;
}) {
	const { t } = useTranslation(["sessions", "common"]);
	const sessions = useSessions(project);
	const folders = useFolders(project);
	const update = useUpdateSession();
	const [closed, setClosed] = useState(() => new Set(closedFolders()));
	const [showArchived, setShowArchived] = useState(false);
	const [over, setOver] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	// Sorted and grouped as chosen on this device.
	const [view, setView] = useState(sessionListView);
	// Grouped by task while Tasks is off: by folders, until it is back on.
	const grouping: SessionGrouping = view.group === "task" && !taskOf ? "folders" : view.group;
	// Sessions selected with ⌘/Ctrl or Shift, for what is done to them all.
	const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
	const [anchor, setAnchor] = useState<string>();
	// Ordering by hand: the session dragged, the list it moves in, and where it would go.
	const order = useOrderSessions(project);
	const manual = view.sort === "manual";
	const [drag, setDragState] = useState<Drag | null>(null);
	const dragNow = useRef<Drag | null>(null);
	const setDrag = (next: Drag | null) => {
		dragNow.current = next;
		setDragState(next);
	};
	// Escape puts it back where it was.
	useEffect(() => {
		if (!drag) return;
		const key = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			dragNow.current = null;
			setDragState(null);
		};
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, [drag, dragNow]);
	const reorder: Reorder = {
		start: (id, list) => setDrag({ id, list }),
		hover: (id, after) => {
			const now = dragNow.current;
			if (!now || !now.list.includes(id)) return;
			if (id === now.id) {
				if (now.over) setDrag({ id: now.id, list: now.list });
				return;
			}
			if (now.over !== id || now.after !== after) setDrag({ ...now, over: id, after });
		},
		drop: () => {
			const now = dragNow.current;
			setDrag(null);
			if (!now?.over) return;
			const ids = moveInOrder(now.list, now.id, now.over, Boolean(now.after));
			order.mutate({ project, data: { ids } }, { onError: toastError });
		},
		cancel: () => setDrag(null),
	};

	const mine = sessions.data?.items ?? [];
	const current = mine.filter((session) => !session.archivedAt);
	const archived = mine.filter((session) => session.archivedAt);
	const tree = sessionTree(current, folders.data?.items ?? [], view.sort);
	const pinned = tree.sessions.filter((item) => item.pinnedAt);
	const loose = tree.sessions.filter((item) => !item.pinnedAt);
	const create = useCreateFolder();
	const updateFolder = useRenameFolder();
	const [parent, setParent] = useState<string | null | undefined>();
	const toggle = (id: string) => {
		const shut = !closed.has(id);
		rememberFolderClosed(id, shut);
		setClosed((set) => {
			const next = new Set(set);
			if (shut) next.add(id);
			else next.delete(id);
			return next;
		});
	};
	const drop = (event: React.DragEvent, folderId: string | null) => {
		const from = event.dataTransfer.getData("application/x-ahab-folder");
		event.stopPropagation();
		if (from) {
			event.preventDefault();
			setOver(null);
			if (!folderId || !folderWithin(folders.data?.items ?? [], folderId, from))
				updateFolder.mutate({ id: from, data: { parentId: folderId } }, { onError: toastError });
			return;
		}
		const id = event.dataTransfer.getData(DRAGGED);
		setOver(null);
		const session = mine.find((item) => item.id === id);
		if (!session || (session.folderId ?? null) === folderId) return;
		event.preventDefault();
		event.stopPropagation();
		update.mutate({ id, data: { folderId } }, { onError: toastError });
	};
	const target = (key: string, folderId: string | null) => ({
		onDragOver: (event: React.DragEvent) => {
			if (
				!event.dataTransfer.types.some(
					(type) => type === DRAGGED || type === "application/x-ahab-folder",
				)
			)
				return;
			event.preventDefault();
			event.stopPropagation();
			setOver(key);
		},
		onDragLeave: () => setOver((now) => (now === key ? null : now)),
		onDrop: (event: React.DragEvent) => drop(event, folderId),
	});

	if (sessions.isPending)
		return <p className="text-muted-foreground px-3 text-sm">{t("common:state.loading")}</p>;
	const all = sessions.data?.items ?? [];
	// Searching needs something to search; the field shows once there is.
	const field = all.length > 0 ? <SessionSearchField query={query} onQuery={setQuery} /> : null;
	// The sessions as listed, top to bottom, for Shift's ranges and the arrow keys.
	const listed: string[] = [];
	const pick = (id: string, event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => {
		if (event.shiftKey) {
			const range = selectRange(listed, anchor ?? selected ?? id, id);
			setPicked((now) => new Set([...(event.metaKey || event.ctrlKey ? now : []), ...range]));
			return true;
		}
		if (event.metaKey || event.ctrlKey) {
			setPicked((now) => {
				const next = new Set(now);
				// The open one joins the first time, as in a file manager.
				if (next.size === 0 && selected && selected !== id) next.add(selected);
				if (next.has(id)) next.delete(id);
				else next.add(id);
				return next;
			});
			setAnchor(id);
			return true;
		}
		setPicked(new Set());
		setAnchor(id);
		return false;
	};
	const row = (session: Session, siblings?: readonly Session[]) => {
		listed.push(session.id);
		return (
			<SessionRow
				key={session.id}
				session={session}
				order={
					manual && siblings && !query.trim()
						? {
								list: siblings.map((item) => item.id),
								drag,
								...reorder,
							}
						: undefined
				}
				selected={selected === session.id}
				picked={picked.has(session.id)}
				onPick={(event) => pick(session.id, event)}
				onOpen={onOpen}
				onGone={onGone}
				terminals={terminals}
			/>
		);
	};
	// Rows that are ordered among themselves (by hand, when chosen).
	const rows = (items: readonly Session[]) => items.map((item) => row(item, items));
	const pickedSessions = mine.filter((session) => picked.has(session.id));
	// Up and down move between rows; with Shift they select as they go.
	const onKeyDown = (event: React.KeyboardEvent) => {
		if (event.key === "Escape" && picked.size) {
			event.stopPropagation();
			setPicked(new Set());
			return;
		}
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		const from = (event.target as HTMLElement).closest<HTMLElement>("[data-session-row]")?.dataset
			.sessionRow;
		if (!from) return;
		const at = listed.indexOf(from);
		const to = listed[at + (event.key === "ArrowDown" ? 1 : -1)];
		if (!to) return;
		event.preventDefault();
		event.currentTarget
			.querySelector<HTMLElement>(`[data-session-row="${CSS.escape(to)}"]`)
			?.focus();
		if (event.shiftKey) {
			setPicked((now) => new Set([...(now.size ? now : [from]), to]));
			setAnchor((now) => now ?? from);
		}
	};
	const grouped =
		grouping === "folders"
			? undefined
			: sessionGroups(
					current.filter((session) => !session.pinnedAt),
					grouping,
					view.sort,
					(by, key, task) => {
						if (by === "status") return t(`state.${key as "idle"}`);
						if (by === "day") return t(`sessionList.view.days.${key as "today"}`);
						if (by === "task")
							return task
								? t("sessionList.view.taskHeading", { number: task.number, title: task.title })
								: t("sessionList.view.noTask");
						if (key === "terminal") return t("sessionList.terminal");
						if (key === "none") return t("sessionList.view.noAgent");
						return agentLabel(key);
					},
					undefined,
					taskOf,
				);

	const group = ({
		folder,
		count,
		folders: inner,
		sessions: items,
		waiting,
	}: FolderNode): React.ReactNode => (
		<FolderGroup
			key={folder.id}
			folder={folder}
			open={!closed.has(folder.id)}
			onToggle={() => toggle(folder.id)}
			highlighted={over === folder.id}
			dropTarget={target(folder.id, folder.id)}
			count={count}
			waiting={waiting}
			empty={inner.length + items.length === 0}
			onFolder={() => setParent(folder.id)}
			onNewIn={onNewIn}
			terminals={terminals}
		>
			<ul>{rows(items.filter((item) => item.pinnedAt))}</ul>
			{inner.map(group)}
			<ul>{rows(items.filter((item) => !item.pinnedAt))}</ul>
		</FolderGroup>
	);

	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<div
					{...target("root", null)}
					onKeyDown={onKeyDown}
					className={cn("flex-1", over === "root" && "bg-accent/30")}
				>
					{field ? (
						<div className="flex items-start pr-2 [&>:first-child]:min-w-0 [&>:first-child]:flex-1 [&>:first-child]:pr-1">
							{field}
							<ListOptions
								sort={view.sort}
								group={grouping}
								byTask={Boolean(taskOf)}
								onChange={(next) => {
									// Only the sort changed: the saved grouping stays (Task, while
									// Tasks is off and folders show instead).
									const kept = next.group === grouping ? { ...next, group: view.group } : next;
									setView(kept);
									rememberSessionListView(kept);
								}}
							/>
						</div>
					) : null}
					{pickedSessions.length ? (
						<SelectionBar
							sessions={pickedSessions}
							folders={folders.data?.items ?? []}
							onClear={() => setPicked(new Set())}
							onGone={onGone}
						/>
					) : null}
					{query.trim() ? (
						<SessionSearchResults
							project={project}
							query={query}
							sessions={all}
							selected={selected}
							onOpen={onOpen}
						/>
					) : (
						<>
							{" "}
							{!mine.length && !tree.folders.length && (
								<p className="text-muted-foreground px-3 py-1 text-sm">{t("sessionList.empty")}</p>
							)}
							{pinned.length > 0 ? (
								<ul
									aria-label={t("sessionList.pinned")}
									className="border-border mb-1 border-b pb-1"
								>
									{rows(pinned)}
								</ul>
							) : null}
							{grouped ? (
								grouped.map((item) => (
									<section key={item.key} aria-label={item.label || t("sessionList.sessions")}>
										{item.task && onOpenTask ? (
											<button
												type="button"
												title={t("sessionList.view.openTask")}
												onClick={() => item.task && onOpenTask(item.task)}
												className={cn(
													heading,
													"hover:text-foreground focus-visible:ring-ring block w-full truncate text-left outline-none focus-visible:ring-1 focus-visible:ring-inset",
												)}
											>
												{item.label}
											</button>
										) : item.label ? (
											<p
												className={cn(heading, item.task ? "truncate" : "tracking-wide uppercase")}
											>
												{item.label}
											</p>
										) : null}
										<ul>{rows(item.sessions)}</ul>
									</section>
								))
							) : (
								<>
									{tree.folders.map(group)}
									<ul aria-label={t("sessionList.sessions")}>{rows(loose)}</ul>
								</>
							)}
							{archived.length > 0 ? (
								<div className="mt-2">
									<button
										type="button"
										aria-expanded={showArchived}
										onClick={() => setShowArchived((open) => !open)}
										className="text-muted-foreground hover:text-foreground flex w-full items-center gap-1.5 px-3 py-1.5 text-xs"
									>
										<ChevronRight
											className={cn("size-3.5 transition-transform", showArchived && "rotate-90")}
										/>
										<Archive className="size-3.5" />
										{t("sessionList.showArchived", { count: archived.length })}
									</button>
									{showArchived ? (
										<ul aria-label={t("sessionList.archived")}>
											{archived.map((item) => row(item))}
										</ul>
									) : null}
								</div>
							) : null}
						</>
					)}
				</div>
			</ContextMenuTrigger>
			<ContextMenuContent>
				{onNewIn && (
					<ContextMenuItem onSelect={() => onNewIn("agent")}>
						<Bot />
						{t("addMenu.newAgent")}
					</ContextMenuItem>
				)}
				{onNewIn && terminals && (
					<ContextMenuItem onSelect={() => onNewIn("terminal")}>
						<SquareTerminal />
						{t("addMenu.newTerminal")}
					</ContextMenuItem>
				)}
				<ContextMenuItem onSelect={() => setParent(null)}>
					<FolderIcon />
					{t("addMenu.newFolder")}
				</ContextMenuItem>
			</ContextMenuContent>
			<NameDialog
				open={parent !== undefined}
				onOpenChange={(open) => {
					if (!open) setParent(undefined);
				}}
				title={t("folderDialog.newTitle")}
				label={t("folderDialog.name")}
				action={t("folderDialog.create")}
				pending={create.isPending}
				error={create.error?.message}
				onSubmit={(name) =>
					create.mutate(
						{ project, data: { name, parentId: parent } },
						{
							onSuccess: () => {
								if (parent && closed.has(parent)) toggle(parent);
								setParent(undefined);
							},
						},
					)
				}
			/>
		</ContextMenu>
	);
}

/** How many of a session's chats and terminals show as icons in its row. */
const STACKED = 3;

/**
 * A session holding several chats and terminals: their icons overlapping,
 * oldest first, so the row shows at a glance that more than one agent
 * works in it.
 */
function PartIcons({ parts }: { parts: Part[] }) {
	return (
		<span aria-hidden className="flex shrink-0 items-center">
			{parts.slice(0, STACKED).map((part, at) => (
				<span
					key={part.key}
					className={cn(
						// Each on a disc of its own, so overlapping icons stay apart on any row.
						"bg-muted ring-border grid size-4 place-items-center rounded-full ring-1",
						at > 0 && "-ml-1",
					)}
					style={{ zIndex: STACKED - at }}
				>
					{part.kind === "chat" ? (
						<AgentIcon agent={part.chat.agent} className="size-3" />
					) : (
						<SquareTerminal className="size-2.5" />
					)}
				</span>
			))}
		</span>
	);
}

/** One of a session's chats or terminals, under it in the tree. */
function PartRow({ session, part, onOpen }: { session: Session; part: Part; onOpen: () => void }) {
	const { t } = useTranslation("sessions");
	const [dialog, setDialog] = useState<"rename" | "remove" | "move" | null>(null);
	const state = partState(part);
	const title = partTitle(part);
	return (
		<li className="group/part relative">
			<button
				type="button"
				onClick={onOpen}
				className="hover:bg-accent/60 focus-visible:ring-ring flex min-h-9 w-full items-center gap-2 py-1 pr-10 pl-9 text-left text-[0.8125rem] outline-none focus-visible:ring-1 focus-visible:ring-inset md:min-h-7"
			>
				{part.kind === "chat" ? (
					<AgentIcon agent={part.chat.agent} className="size-3.5 shrink-0" />
				) : (
					<SquareTerminal className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
				)}
				<span className="min-w-0 flex-1 truncate">{title}</span>
				<span className={cn("size-1.5 shrink-0 rounded-full", state.dot)} aria-hidden />
				<span
					className={cn(
						"text-muted-foreground shrink-0 text-[0.6875rem]",
						state.waiting && "text-warning",
					)}
				>
					{state.label}
				</span>
			</button>
			<DropdownMenu>
				<DropdownMenuTrigger
					aria-label={t("sessionList.actions", { title })}
					className="text-muted-foreground hover:text-foreground hover:bg-accent absolute inset-y-0 right-1.5 my-auto grid size-7 place-items-center rounded-md outline-none md:size-6 md:opacity-0 md:group-hover/part:opacity-100 md:focus-visible:opacity-100"
				>
					<MoreHorizontal className="size-4" />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					<PartMenuItems
						session={session}
						part={part}
						onDialog={setDialog}
						Item={DropdownMenuItem}
						Separator={DropdownMenuSeparator}
					/>
				</DropdownMenuContent>
			</DropdownMenu>
			<PartDialogs session={session} part={part} dialog={dialog} onDone={() => setDialog(null)} />
		</li>
	);
}

function FolderGroup({
	folder,
	open,
	onToggle,
	onFolder,
	highlighted,
	dropTarget,
	count,
	waiting,
	empty,
	onNewIn,
	terminals,
	children,
}: {
	folder: SessionFolder;
	onNewIn?: (kind: "agent" | "terminal", folder?: SessionFolder) => void;
	terminals: boolean;
	onFolder: () => void;
	open: boolean;
	onToggle: () => void;
	highlighted: boolean;
	dropTarget: React.HTMLAttributes<HTMLElement>;
	count: number;
	waiting: number;
	empty: boolean;
	children: React.ReactNode;
}) {
	const { t } = useTranslation("sessions");
	const rename = useRenameFolder();
	const remove = useDeleteFolder();
	const [renaming, setRenaming] = useState(false);
	const items = (
		Item: typeof DropdownMenuItem | typeof ContextMenuItem,
		Separator: typeof ContextMenuSeparator,
	) => (
		<>
			{" "}
			{onNewIn ? (
				<>
					<Item onSelect={() => onNewIn("agent", folder)}>
						<Bot />
						{t("sessionList.newAgentHere")}
					</Item>
					{terminals ? (
						<Item onSelect={() => onNewIn("terminal", folder)}>
							<SquareTerminal />
							{t("sessionList.newTerminalHere")}
						</Item>
					) : null}
					<Separator />
				</>
			) : null}
			<Item onSelect={onFolder}>
				<FolderIcon />
				{t("addMenu.newFolder")}
			</Item>
			<Item
				onSelect={() =>
					rename.mutate(
						{ id: folder.id, data: { pinned: !folder.pinnedAt } },
						{ onError: toastError },
					)
				}
			>
				<Pin />
				{t(folder.pinnedAt ? "sessionMenu.unpin" : "sessionMenu.pin")}
			</Item>
			<Item onSelect={() => setRenaming(true)}>
				<Pencil />
				{t("sessionList.renameFolder")}
			</Item>
			<Item
				variant="destructive"
				onSelect={() => remove.mutate({ id: folder.id }, { onError: toastError })}
			>
				<Trash2 />
				{t("sessionList.deleteFolder")}
			</Item>
		</>
	);
	return (
		<section
			aria-label={t("sessionList.folder", { name: folder.name })}
			{...dropTarget}
			className={cn("rounded-md", highlighted && "bg-accent/50 ring-ring/40 ring-1 ring-inset")}
		>
			<ContextMenu>
				<ContextMenuTrigger asChild>
					<div
						draggable
						onDragStart={(e) => {
							e.stopPropagation();
							e.dataTransfer.setData("application/x-ahab-folder", folder.id);
						}}
						className="group flex items-center pr-1.5"
					>
						<button
							type="button"
							aria-expanded={open}
							onClick={onToggle}
							className="text-foreground hover:bg-accent/60 flex min-h-9 min-w-0 flex-1 items-center gap-1.5 px-3 text-left text-[0.8125rem] font-medium md:min-h-8"
						>
							<ChevronRight
								className={cn(
									"text-muted-foreground size-3.5 shrink-0 transition-transform",
									open && "rotate-90",
								)}
							/>
							<FolderIcon className="text-muted-foreground size-3.5 shrink-0" />
							<span className="truncate">{folder.name}</span>
							{!open && count > 0 && (
								<span aria-hidden className="text-muted-foreground ml-auto text-xs tabular-nums">
									{count}
								</span>
							)}
							{folder.pinnedAt && <Pin className="text-muted-foreground size-3" aria-hidden />}
							{!open && waiting > 0 ? (
								<span className="bg-warning ml-1 size-1.5 shrink-0 rounded-full" />
							) : null}
						</button>
						<DropdownMenu>
							<DropdownMenuTrigger
								aria-label={t("sessionList.folderActions", { name: folder.name })}
								className="text-muted-foreground hover:text-foreground hover:bg-accent grid size-7 place-items-center rounded-md outline-none group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 md:opacity-0"
							>
								<MoreHorizontal className="size-4" />
							</DropdownMenuTrigger>
							<DropdownMenuContent align="end">
								{items(DropdownMenuItem, DropdownMenuSeparator)}
							</DropdownMenuContent>
						</DropdownMenu>
					</div>
				</ContextMenuTrigger>
				<ContextMenuContent>{items(ContextMenuItem, ContextMenuSeparator)}</ContextMenuContent>
			</ContextMenu>
			{open && empty ? (
				<p className="text-muted-foreground py-1 pr-3 pl-10 text-xs">
					{t("sessionList.emptyFolder")}
				</p>
			) : null}
			{open && !empty ? (
				<div className="border-border/70 ml-3 border-l pl-1">{children}</div>
			) : null}
			<NameDialog
				open={renaming}
				onOpenChange={setRenaming}
				title={t("sessionList.renameFolderTitle")}
				label={t("folderDialog.name")}
				initial={folder.name}
				action={t("sessionList.rename")}
				pending={rename.isPending}
				error={rename.error?.message}
				onSubmit={(name) =>
					rename.mutate({ id: folder.id, data: { name } }, { onSuccess: () => setRenaming(false) })
				}
			/>
		</section>
	);
}

/** A session being dragged into a new place among `list` (its siblings' IDs, as listed). */
interface Drag {
	id: string;
	list: readonly string[];
	/** The row it is over, and whether it would go after it. */
	over?: string;
	after?: boolean;
}

/** Moving sessions among their siblings, by dragging the row or its handle. */
interface Reorder {
	start: (id: string, list: readonly string[]) => void;
	hover: (id: string, after: boolean) => void;
	drop: () => void;
	cancel: () => void;
}

/** The closest element around `element` that scrolls up and down. */
function scrollParent(element: Element): Element | null {
	for (let at = element.parentElement; at; at = at.parentElement) {
		const { overflowY } = getComputedStyle(at);
		if ((overflowY === "auto" || overflowY === "scroll") && at.scrollHeight > at.clientHeight)
			return at;
	}
	return null;
}

/** Whether the pointer at `y` is on the lower half of `element`. */
function lowerHalf(element: Element, y: number) {
	const box = element.getBoundingClientRect();
	return y > box.top + box.height / 2;
}

function SessionRow({
	session,
	order,
	selected,
	picked,
	onPick,
	onOpen,
	onGone,
	terminals,
}: {
	session: Session;
	/** Ordering by hand: its siblings, and what is being dragged. */
	order?: Reorder & { list: readonly string[]; drag: Drag | null };
	selected: boolean;
	/** Chosen, with others, for what is done to them all. */
	picked?: boolean;
	/** A click with ⌘/Ctrl or Shift selects instead of opening: true when it did. */
	onPick?: (event: React.MouseEvent) => boolean;
	onOpen: (session: Session, keep?: boolean) => void;
	onGone?: (session: Session) => void;
	terminals: boolean;
}) {
	const { t } = useTranslation("sessions");
	const gone = () => onGone?.(session);
	const [renaming, setRenaming] = useState(false);
	const [menu, setMenu] = useState(false);
	const archive = useArchive();
	const state = sessionState(session);
	const archived = Boolean(session.archivedAt);
	// A session holding several chats and terminals opens in the tree.
	const parts = partsOf(session);
	const several = parts.length > 1;
	const [open, setOpen] = useState(() => openSessions().includes(session.id));
	const toggle = () => {
		rememberSessionOpen(session.id, !open);
		setOpen(!open);
	};
	// Its oldest chat's agent stands for it in the row.
	const agent = session.chats.at(-1)?.agent;
	const drag = order?.drag;
	const indicator =
		drag?.over === session.id && drag.id !== session.id
			? drag.after
				? "after"
				: "before"
			: undefined;

	const body = (
		<>
			<span className={cn("size-2 shrink-0 rounded-full", state.dot)} aria-hidden />
			<span className="min-w-0 flex-1">
				{renaming ? (
					<TitleField session={session} onDone={() => setRenaming(false)} className="w-full" />
				) : (
					<span className="flex items-center gap-1 text-[0.8125rem]">
						<span className="truncate">{shownTitle(session)}</span>
						{session.pinnedAt ? (
							<Pin
								className="text-muted-foreground size-3 shrink-0"
								aria-label={t("sessionList.pinnedIcon")}
							/>
						) : null}
					</span>
				)}
				<span className="text-muted-foreground flex items-center gap-1.5 text-[0.6875rem]">
					{session.kind === "terminal" ? (
						<>
							<SquareTerminal className="size-3.5" aria-hidden />
							<span className="truncate">{t("sessionList.terminal")}</span>·
						</>
					) : null}
					{several ? (
						<PartIcons parts={parts} />
					) : agent ? (
						<AgentIcon agent={agent} className="size-3.5" />
					) : null}
					{agent ? <span className="truncate">{agentLabel(agent)}</span> : null}
					{several ? (
						<span className="shrink-0">{t("sessionList.more", { count: parts.length - 1 })}</span>
					) : null}
					{agent || several ? "·" : null}
					<span className={cn("shrink-0", state.waiting && "text-warning font-medium")}>
						{state.label}
					</span>
				</span>
			</span>
			<span
				className={cn(
					// The row's actions show on hover and on focus: the time makes way
					// for them in both, and keeps their room so the title stops short.
					"min-w-6 shrink-0 text-right text-[0.6875rem] md:group-focus-within:invisible md:group-hover:invisible",
					menu && "md:invisible",
					"text-muted-foreground",
				)}
			>
				{ago(lastActive(session))}
			</span>
		</>
	);
	const rowClass = cn(
		"flex min-h-11 w-full items-center gap-2.5 py-1.5 pr-10 pl-6 text-left outline-none md:min-h-9",
		order && "max-md:pr-[4.5rem]",
		picked
			? "bg-primary/10 text-heading ring-primary/40 ring-1 ring-inset"
			: selected
				? "bg-accent text-heading"
				: "hover:bg-accent/60",
		(session.state === "ended" || archived) && !selected && "text-muted-foreground",
	);

	return (
		<li
			data-session-item={session.id}
			className={cn(
				"group relative",
				drag?.id === session.id && "opacity-50",
				indicator &&
					"before:bg-primary before:pointer-events-none before:absolute before:inset-x-2 before:z-10 before:h-0.5 before:rounded-full",
				indicator === "before" && "before:top-0",
				indicator === "after" && "before:bottom-0",
			)}
			draggable={!renaming && !archived}
			onDragStart={(event) => {
				// The handle drags by itself (touch too).
				if ((event.target as Element).closest("[data-reorder-handle]")) {
					event.preventDefault();
					return;
				}
				event.dataTransfer.setData(DRAGGED, session.id);
				event.dataTransfer.effectAllowed = "move";
				order?.start(session.id, order.list);
			}}
			onDragOver={(event) => {
				if (!order || !drag?.list.includes(session.id)) return;
				event.preventDefault();
				event.stopPropagation();
				order.hover(session.id, lowerHalf(event.currentTarget, event.clientY));
			}}
			onDrop={(event) => {
				if (!order || !drag?.list.includes(session.id)) return;
				event.preventDefault();
				event.stopPropagation();
				order.drop();
			}}
			onDragEnd={() => order?.cancel()}
			onContextMenu={(event) => {
				event.preventDefault();
				event.stopPropagation();
				setMenu(true);
			}}
		>
			{renaming ? (
				<div className={rowClass}>{body}</div>
			) : (
				<button
					type="button"
					data-session-row={session.id}
					onClick={(event) => {
						if (onPick?.(event)) return;
						onOpen(session);
					}}
					onDoubleClick={() => onOpen(session, true)}
					title={session.autoArchived ? t("sessionList.autoArchivedTitle") : undefined}
					aria-current={selected ? "true" : undefined}
					aria-selected={picked || undefined}
					className={cn(
						rowClass,
						"focus-visible:ring-ring focus-visible:ring-1 focus-visible:ring-inset",
					)}
				>
					{body}
				</button>
			)}
			{renaming ? null : (
				<div
					className={cn(
						"absolute inset-y-0 right-1.5 flex items-center gap-0.5",
						"md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100",
						menu && "md:opacity-100",
					)}
				>
					{order ? (
						<button
							type="button"
							data-reorder-handle
							aria-label={t("sessionList.reorder", { title: session.title })}
							title={t("sessionList.reorder", { title: session.title })}
							onMouseDown={(event) => event.preventDefault()}
							onPointerDown={(event) => {
								if (event.button !== 0) return;
								event.preventDefault();
								event.currentTarget.setPointerCapture(event.pointerId);
								order.start(session.id, order.list);
							}}
							onPointerMove={(event) => {
								if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
								const under = document
									.elementFromPoint(event.clientX, event.clientY)
									?.closest<HTMLElement>("[data-session-item]");
								const id = under?.dataset.sessionItem;
								if (under && id) order.hover(id, lowerHalf(under, event.clientY));
								// Near the list's edge, it scrolls.
								const list = scrollParent(event.currentTarget);
								if (list) {
									const box = list.getBoundingClientRect();
									if (event.clientY < box.top + 32) list.scrollBy(0, -12);
									else if (event.clientY > box.bottom - 32) list.scrollBy(0, 12);
								}
							}}
							onPointerUp={(event) => {
								if (event.currentTarget.hasPointerCapture(event.pointerId)) order.drop();
							}}
							onPointerCancel={() => order.cancel()}
							onClick={(event) => event.stopPropagation()}
							className="text-muted-foreground hover:text-foreground hover:bg-accent grid size-8 cursor-grab touch-none place-items-center rounded-md outline-none active:cursor-grabbing md:size-7"
						>
							<GripVertical className="size-3.5" />
						</button>
					) : null}
					{/* Busy sessions are archived from the menu, which asks first. */}
					{!archived && !isBusy(session) ? (
						<button
							type="button"
							aria-label={t("sessionList.archive", { title: session.title })}
							title={t("sessionList.archiveTitle")}
							onClick={() => archive.run(session, gone)}
							className="text-muted-foreground hover:text-foreground hover:bg-accent grid size-7 place-items-center rounded-md outline-none max-md:hidden"
						>
							<Archive className="size-3.5" />
						</button>
					) : null}
					<SessionMenu
						session={session}
						open={menu}
						onOpenChange={setMenu}
						onRename={() => setRenaming(true)}
						onArchived={gone}
						onDeleted={gone}
						onOpen={() => onOpen(session, true)}
						terminals={terminals}
						trigger={
							<button
								type="button"
								aria-label={t("sessionList.actions", { title: session.title })}
								className="text-muted-foreground hover:text-foreground hover:bg-accent grid size-8 place-items-center rounded-md outline-none md:size-7"
							>
								<MoreHorizontal className="size-4" />
							</button>
						}
					/>
				</div>
			)}
			{several ? (
				<button
					type="button"
					aria-expanded={open}
					aria-label={
						open
							? t("sessionView.collapse", { title: session.title })
							: t("sessionView.expand", { title: session.title })
					}
					onClick={toggle}
					className="text-muted-foreground hover:text-foreground absolute top-2.5 left-1 grid size-5 place-items-center rounded md:top-2"
				>
					<ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
				</button>
			) : null}
			{several && open ? (
				<ul aria-label={t("sessionView.tabs")} className="pb-1">
					{parts.map((part) => (
						<PartRow
							key={part.key}
							session={session}
							part={part}
							onOpen={() => {
								showPart(session.id, part.key);
								onOpen(session, true);
							}}
						/>
					))}
				</ul>
			) : null}
		</li>
	);
}
