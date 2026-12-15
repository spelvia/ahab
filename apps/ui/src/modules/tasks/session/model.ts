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

/**
 * The task each session is listed under when the Sessions view groups by
 * task, by session ID. A session linked to several goes under one: a task it
 * works on before one it refines, then the task made first (the lowest
 * number), so it stays put as links come and go. A sub-task's sessions go
 * under the sub-task itself, not its parent. Links to tasks not listed
 * (deleted) are left out.
 */
export function sessionTasks(
	links: readonly TaskSessionLink[],
	tasks: readonly Task[],
): Map<string, SessionTask> {
	const byId = new Map(tasks.map((task) => [task.id, task]));
	const chosen = new Map<string, { task: Task; work: boolean }>();
	for (const link of links) {
		const task = byId.get(link.taskId);
		if (!task) continue;
		const work = link.purpose !== "refine";
		const now = chosen.get(link.sessionId);
		if (!now || (work && !now.work) || (work === now.work && task.number < now.task.number))
			chosen.set(link.sessionId, { task, work });
	}
	return new Map(
		[...chosen].map(([session, { task }]) => [
			session,
			{ id: task.id, number: task.number, title: task.title },
		]),
	);
}

/** A session's tasks: those linked to it, and those near them. */
export interface RelatedTasks {
	/** Linked to the session, in the tasks' order. */
	linked: Task[];
	/** The parents of linked sub-tasks, then their other sub-tasks: not linked. */
	sameParent: { task: Task; parent: boolean }[];
}

/**
 * The tasks a session is linked to (deleted ones left out), and those
 * beside them: each linked sub-task's parent and its other sub-tasks.
 */
export function relatedTasks(
	sessionId: string,
	links: readonly TaskSessionLink[],
	tasks: readonly Task[],
): RelatedTasks {
	const ids = new Set(
		links.filter((link) => link.sessionId === sessionId).map((link) => link.taskId),
	);
	const live = tasks.filter((task) => !task.deletedAt);
	const linked = live.filter((task) => ids.has(task.id));
	const parents = new Set(
		linked.map((task) => task.parentId).filter((id): id is string => Boolean(id)),
	);
	const sameParent = [
		...live
			.filter((task) => parents.has(task.id) && !ids.has(task.id))
			.map((task) => ({ task, parent: true })),
		...live
			.filter((task) => task.parentId && parents.has(task.parentId) && !ids.has(task.id))
			.map((task) => ({ task, parent: false })),
	];
	return { linked, sameParent };
}

/**
 * The linked tasks shown as chips, at most `max`: those other than
 * `current` (the task the session shows in); `more` counts the rest.
 */
export function chipTasks(
	linked: readonly Task[],
	current: string | undefined,
	max: number,
): { shown: Task[]; more: number } {
	const others = linked.filter((task) => task.id !== current);
	const shown = others.slice(0, max);
	return { shown, more: others.length - shown.length };
}
