import { createContext, useContext } from "react";

import { DEFAULT_PROPERTIES, type TaskProperties } from "@/modules/tasks/task/model";

/** How rows and cards show tasks: one object, which the Display menu drives. */
export interface TaskDisplay {
	/** Which properties rows and cards show. */
	properties: TaskProperties;
	/** List sections with no tasks show (the board's columns always do). */
	showEmpty: boolean;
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
	digits: 2,
	size: "regular",
});

export function useTaskDisplay() {
	return useContext(TaskDisplayContext);
}
