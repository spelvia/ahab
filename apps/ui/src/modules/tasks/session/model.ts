import type { SessionTask } from "@/modules/sessions";
import type { Session, Task, TaskSessionLink } from "@/shared/api/generated/ahab.schemas";

/**
 * A linked session's state as Tasks shows it, most urgent first: it waits
 * for you; it finished (stopped working) since you last saw it; it works;
 * or nothing to do (idle, ended, archived). Sessions have no error state of
 * their own, so neither has this.
 */
export type AgentState = "needsYou" | "finished" | "working" | "idle";

/** Most urgent first. */
const AGENT_STATES: readonly AgentState[] = ["needsYou", "finished", "working", "idle"];

/** What decides a session's state, apart from the session. */
export interface AgentStateInput {
	/** Whether it waits for you, as `sessionState()` says. */
	waiting: boolean;
	/** Whether this browser saw it as it is now. */
	seen: boolean;
}

export function agentState(session: Session, { waiting, seen }: AgentStateInput): AgentState {
	if (session.archivedAt) return "idle";
	if (waiting) return "needsYou";
	if (
		session.state === "working" ||
		session.terminals.some((terminal) => terminal.state === "running")
	)
		return "working";
	// Only agents finish: a terminal that exits is simply done.
	if (!seen && session.chats.length > 0) return "finished";
	return "idle";
}

/** The more urgent of states; `undefined` (no sessions) counts least. */
export function worstOf(states: Iterable<AgentState>): AgentState | undefined {
	let worst: AgentState | undefined;
	for (const state of states)
		if (worst === undefined || AGENT_STATES.indexOf(state) < AGENT_STATES.indexOf(worst))
			worst = state;
	return worst;
}

/** A session linked to a task or one under it. */
export interface TaskAgent {
	session: Session;
	/** The task it is linked to: the one asked about, or one under it. */
	taskId: string;
	state: AgentState;
}

/** A task's agents with its sub-tasks', most urgent first, then latest first. */
export interface AgentRollup {
	agents: TaskAgent[];
	/** The most urgent of their states. */
	state: AgentState | undefined;
}

const NONE: AgentRollup = { agents: [], state: undefined };

/** Most urgent first, then most recently worked in (from older servers: changed). */
function byUrgency(a: TaskAgent, b: TaskAgent) {
	return (
		AGENT_STATES.indexOf(a.state) - AGENT_STATES.indexOf(b.state) ||
		(b.session.activeAt ?? b.session.updatedAt).localeCompare(
			a.session.activeAt ?? a.session.updatedAt,
		)
	);
}

/** An agent on a task's tree, once, with the tasks in it that it is linked to. */
export interface TreeAgent extends TaskAgent {
	/** The tasks it is linked to, in the tree's order: the task itself first. */
	taskIds: string[];
}

/**
 * A task's agents and those of the tasks under it, each session once (an
 * agent working through sub-tasks links itself to each), the most urgent
 * first, with the tasks it is linked to in the tree's order.
 */
export function treeAgents(
	taskId: string,
	under: readonly Task[],
	linked: ReadonlyMap<string, readonly Session[]>,
	stateOf: (session: Session) => AgentState,
): TreeAgent[] {
	const found = new Map<string, TreeAgent>();
	for (const id of [taskId, ...under.map((task) => task.id)])
		for (const session of linked.get(id) ?? []) {
			const known = found.get(session.id);
			if (known) known.taskIds.push(id);
			else found.set(session.id, { session, taskId: id, state: stateOf(session), taskIds: [id] });
		}
	return [...found.values()].toSorted(byUrgency);
}

/**
 * Every task's agents, its own and those of every task under it: a session
 * linked to several of them counts once, for the nearest.
 */
export function rollUpAgents(
	tasks: readonly Task[],
	links: readonly TaskSessionLink[],
	sessions: readonly Session[],
	stateOf: (session: Session) => AgentState,
): Map<string, AgentRollup> {
	const byId = new Map(sessions.map((session) => [session.id, session]));
	const states = new Map<string, AgentState>();
	const own = new Map<string, TaskAgent[]>();
	for (const link of links) {
		const session = byId.get(link.sessionId);
		if (!session) continue;
		let state = states.get(session.id);
		if (!state) {
			state = stateOf(session);
			states.set(session.id, state);
		}
		const list = own.get(link.taskId) ?? [];
		list.push({ session, taskId: link.taskId, state });
		own.set(link.taskId, list);
	}
	const children = new Map<string, Task[]>();
	for (const task of tasks)
		if (task.parentId) children.set(task.parentId, [...(children.get(task.parentId) ?? []), task]);
	const rollups = new Map<string, AgentRollup>();
	const visit = (task: Task, path: Set<string>): AgentRollup => {
		const done = rollups.get(task.id);
		if (done) return done;
		// A cycle in bad data stops here.
		if (path.has(task.id)) return NONE;
		path.add(task.id);
		const agents = [...(own.get(task.id) ?? [])];
		const ids = new Set(agents.map((agent) => agent.session.id));
		for (const child of children.get(task.id) ?? [])
			for (const agent of visit(child, path).agents)
				if (!ids.has(agent.session.id)) {
					ids.add(agent.session.id);
					agents.push(agent);
				}
		path.delete(task.id);
		agents.sort(byUrgency);
		const rollup = agents.length
			? { agents, state: worstOf(agents.map((agent) => agent.state)) }
			: NONE;
		rollups.set(task.id, rollup);
		return rollup;
	};
	for (const task of tasks) visit(task, new Set());
	return rollups;
}

/**
 * Tasks' agents together (a cycle's): the most urgent state, and how many
 * sessions are in it, each counted once.
 */
export function agentsTogether(
	taskIds: Iterable<string>,
	rollups: ReadonlyMap<string, AgentRollup>,
): { state: AgentState; count: number } | undefined {
	const sessions = new Map<string, AgentState>();
	for (const id of taskIds)
		for (const agent of rollups.get(id)?.agents ?? []) sessions.set(agent.session.id, agent.state);
	const state = worstOf(sessions.values());
	if (!state) return undefined;
	return { state, count: [...sessions.values()].filter((each) => each === state).length };
}

/** Whether rank `a` comes before `b`, compared value by value. */
function before(a: readonly number[], b: readonly number[]): boolean {
	for (const [i, value] of a.entries()) {
		const other = b[i] ?? 0;
		if (value !== other) return value < other;
	}
	return false;
}

/** How deep a task sits: 0 for a top-level task (a cycle in bad data stops). */
function depthOf(task: Task, byId: ReadonlyMap<string, Task>): number {
	const seen = new Set<string>([task.id]);
	let depth = 0;
	for (let parent = task.parentId; parent && !seen.has(parent); depth++) {
		seen.add(parent);
		parent = byId.get(parent)?.parentId ?? null;
	}
	return depth;
}

/**
 * Each session's primary task, by session ID: the one it was started from
 * (its origin). Sessions from before Ahab recorded that fall back to the
 * one linked first, if known (a link without a time predates those with
 * one), then the top-most of them (the fewest parents above it), then the
 * task made first (the lowest number). Links to tasks not listed (deleted)
 * are left out.
 */
export function primaryTasks(
	links: readonly TaskSessionLink[],
	tasks: readonly Task[],
): Map<string, Task> {
	const byId = new Map(tasks.filter((task) => !task.deletedAt).map((task) => [task.id, task]));
	const depths = new Map<string, number>();
	const depth = (task: Task) => {
		let known = depths.get(task.id);
		if (known === undefined) {
			known = depthOf(task, byId);
			depths.set(task.id, known);
		}
		return known;
	};
	const rank = (link: TaskSessionLink, task: Task) => [
		link.origin ? 0 : 1,
		link.linkedAt ? Date.parse(link.linkedAt) : -Infinity,
		depth(task),
		task.number,
	];
	const chosen = new Map<string, { task: Task; rank: number[] }>();
	for (const link of links) {
		const task = byId.get(link.taskId);
		if (!task) continue;
		const mine = rank(link, task);
		const now = chosen.get(link.sessionId);
		if (!now || before(mine, now.rank)) chosen.set(link.sessionId, { task, rank: mine });
	}
	return new Map([...chosen].map(([session, { task }]) => [session, task]));
}

/**
 * The task each session is listed under when the Sessions view groups by
 * task, by session ID: its primary task (see {@link primaryTasks}).
 */
export function sessionTasks(
	links: readonly TaskSessionLink[],
	tasks: readonly Task[],
): Map<string, SessionTask> {
	return new Map(
		[...primaryTasks(links, tasks)].map(([session, task]) => [
			session,
			{ id: task.id, number: task.number, title: task.title },
		]),
	);
}

/** A linked task in a session's tree: how far it is indented. */
export interface TreeTask {
	task: Task;
	depth: number;
}

/** A session's linked tasks as a tree, the primary one first. */
export interface SessionTaskTree {
	/** Every task linked to the session, in the tasks' order. */
	linked: Task[];
	/** The task it is about: see {@link primaryTasks}. */
	primary: Task | undefined;
	/** The linked tasks under the primary one, each under its nearest linked parent. */
	under: TreeTask[];
	/** The other linked tasks, as a tree of their own. */
	also: TreeTask[];
}

/**
 * The tasks a session is linked to (deleted ones left out) as a tree by
 * parent: its primary task, the linked tasks under it, then the others.
 * A task sits under its nearest linked parent; the tasks' order is kept
 * among those beside each other.
 */
export function sessionTaskTree(
	sessionId: string,
	links: readonly TaskSessionLink[],
	tasks: readonly Task[],
): SessionTaskTree {
	const own = links.filter((link) => link.sessionId === sessionId);
	const ids = new Set(own.map((link) => link.taskId));
	const byId = new Map(tasks.map((task) => [task.id, task]));
	const linked = tasks.filter((task) => !task.deletedAt && ids.has(task.id));
	const primary = primaryTasks(own, tasks).get(sessionId);
	const shown = new Set(linked.map((task) => task.id));
	const parentOf = (task: Task) => {
		const seen = new Set([task.id]);
		for (let id = task.parentId; id && !seen.has(id); id = byId.get(id)?.parentId ?? null) {
			if (shown.has(id)) return id;
			seen.add(id);
		}
		return undefined;
	};
	const children = new Map<string | undefined, Task[]>();
	for (const task of linked) {
		const parent = task.id === primary?.id ? undefined : parentOf(task);
		children.set(parent, [...(children.get(parent) ?? []), task]);
	}
	const walk = (id: string | undefined, depth: number, out: TreeTask[], path: Set<string>) => {
		for (const task of children.get(id) ?? []) {
			if (task.id === primary?.id || path.has(task.id)) continue;
			out.push({ task, depth });
			path.add(task.id);
			walk(task.id, depth + 1, out, path);
		}
		return out;
	};
	const under = primary ? walk(primary.id, 1, [], new Set()) : [];
	return { linked, primary, under, also: walk(undefined, 0, [], new Set()) };
}

/**
 * The chip beside a session's Tasks button, and how many other linked tasks
 * that button counts. In its window, the chip is its primary task. Inside a
 * task (`current`, the task it shows in) there is no chip at all, whichever
 * task is primary: the button alone counts the linked tasks but that one,
 * and its list shows them all, the primary one first.
 */
export function chipTask(
	tree: SessionTaskTree,
	current: string | undefined,
): { shown: Task | undefined; more: number } {
	const shown = current === undefined ? tree.primary : undefined;
	const more = tree.linked.filter((task) => task.id !== current && task !== shown).length;
	return { shown, more };
}
