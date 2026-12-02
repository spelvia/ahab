import { createContext, useContext } from "react";

import { DEFAULT_PROPERTIES, type Grouping, type TaskProperties } from "@/modules/tasks/task/model";

/** How rows and cards show tasks: one object, which the Display menu drives. */
export interface TaskDisplay {
	/** Which properties rows and cards show. */
	properties: TaskProperties;
	/** List groups with no tasks show (the board's columns always do). */
	showEmpty: boolean;
	/** What the List groups by: rows do not repeat it (the status chip stays). */
	grouping: Grouping | null;
	/** On a Module's page, its tasks do not repeat the Module. */
	hideModule: boolean;
	/** Digits in the project's largest task number, for the `#n` column. */
	digits: number;
	/**
	 * The window's width class: under 560px rows fold every chip but the
	 * status into "+N"; under 360px the `#n` column goes.
	 */
	size: "narrow" | "tiny" | "regular";
}

export const TaskDisplayContext = createContext<TaskDisplay>({
	properties: DEFAULT_PROPERTIES,
	showEmpty: false,
	grouping: null,
	hideModule: false,
	digits: 2,
	size: "regular",
});

export function useTaskDisplay() {
	return useContext(TaskDisplayContext);
}
