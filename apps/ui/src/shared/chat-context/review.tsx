import { createContext, type ReactNode, useContext } from "react";

import type { ChatTarget } from "@/shared/chat-context/context";

/**
 * Starting a review for a chat: choosing what to compare, shown by the
 * chat's button; its comments then go to that chat. `done` closes
 * it once the comparison opens. Provided by the workbench where Git is on.
 */
export const ReviewContext = createContext<
	((session: ChatTarget, done: () => void) => ReactNode) | null
>(null);

export function useStartReview() {
	return useContext(ReviewContext);
}
