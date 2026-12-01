import type { ImportSelection } from "@/shared/api/generated/ahab.schemas";

/**
 * What is chosen of one agent's sessions. Pages show a few at a time, so
 * choosing all of them is a rule ("all but these"), not a list of the ones
 * seen: it also takes the pages nobody opened.
 */
export interface AgentPick {
	all: boolean;
	/** With `all`: the ones left out. */
	except: ReadonlySet<string>;
	/** Without `all`: the ones chosen. */
	ids: ReadonlySet<string>;
}

/** Each agent's pick, by agent. */
export type Picks = Readonly<Record<string, AgentPick>>;

export const NOTHING: AgentPick = { all: false, except: new Set(), ids: new Set() };

export function pickOf(picks: Picks, agent: string): AgentPick {
	return picks[agent] ?? NOTHING;
}

export function isPicked(pick: AgentPick, id: string): boolean {
	return pick.all ? !pick.except.has(id) : pick.ids.has(id);
}

/** How many sessions a pick imports, of the agent's `importable` ones. */
export function pickedCount(pick: AgentPick, importable: number): number {
	return pick.all ? Math.max(0, importable - pick.except.size) : pick.ids.size;
}

/** An agent's checkbox: all of its importable sessions, some, or none. */
export function agentMark(pick: AgentPick, importable: number): "all" | "some" | "none" {
	const count = pickedCount(pick, importable);
	if (importable > 0 && count >= importable) return "all";
	return count > 0 ? "some" : "none";
}

function without(set: ReadonlySet<string>, id: string): Set<string> {
	const next = new Set(set);
	next.delete(id);
	return next;
}

function adding(set: ReadonlySet<string>, id: string): Set<string> {
	return new Set(set).add(id);
}

/** Flips one session. */
export function flipSession(pick: AgentPick, id: string): AgentPick {
	if (pick.all) {
		const except = pick.except.has(id) ? without(pick.except, id) : adding(pick.except, id);
		return { ...pick, except };
	}
	const ids = pick.ids.has(id) ? without(pick.ids, id) : adding(pick.ids, id);
	return { ...pick, ids };
}

/** Flips an agent: everything when not all of it was chosen, else nothing. */
export function flipAgent(pick: AgentPick, importable: number): AgentPick {
	return agentMark(pick, importable) === "all"
		? NOTHING
		: { all: true, except: new Set(), ids: new Set() };
}

/** The top checkbox, over every agent that can be imported from. */
export function everythingMark(
	picks: Picks,
	agents: readonly { agent: string; importable: number }[],
): "all" | "some" | "none" {
	const marks = agents
		.filter((agent) => agent.importable > 0)
		.map((agent) => agentMark(pickOf(picks, agent.agent), agent.importable));
	if (marks.length > 0 && marks.every((mark) => mark === "all")) return "all";
	return marks.some((mark) => mark !== "none") ? "some" : "none";
}

/** Flips every agent: all of everything, unless it was all chosen already. */
export function flipEverything(
	picks: Picks,
	agents: readonly { agent: string; importable: number }[],
): Picks {
	if (everythingMark(picks, agents) === "all") return {};
	const next: Record<string, AgentPick> = {};
	for (const agent of agents) {
		if (agent.importable > 0) next[agent.agent] = { all: true, except: new Set(), ids: new Set() };
	}
	return next;
}

/** How many sessions every pick imports together. */
export function totalPicked(
	picks: Picks,
	agents: readonly { agent: string; importable: number }[],
): number {
	return agents.reduce(
		(sum, agent) => sum + pickedCount(pickOf(picks, agent.agent), agent.importable),
		0,
	);
}

/** The picks as the server takes them, leaving out agents with none. */
export function toSelections(
	picks: Picks,
	agents: readonly { agent: string; importable: number }[],
): ImportSelection[] {
	return agents
		.filter((agent) => pickedCount(pickOf(picks, agent.agent), agent.importable) > 0)
		.map((agent) => {
			const pick = pickOf(picks, agent.agent);
			return pick.all
				? { agent: agent.agent, all: true, except: [...pick.except] }
				: { agent: agent.agent, all: false, ids: [...pick.ids] };
		});
}
