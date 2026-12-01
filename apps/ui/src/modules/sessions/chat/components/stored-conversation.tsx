import { useMemo } from "react";

import { ConversationView } from "@/modules/sessions/chat/components/conversation";
import { apply, type Conversation, empty, type StreamEvent } from "@/modules/sessions/chat/model";

/**
 * A conversation from stored chat events alone, read-only: how it shows once
 * it is a chat. Put it inside an element marked `data-chat-scroll` (the one
 * that scrolls), so rows out of sight are drawn only as they come near.
 */
export function StoredConversation({
	events,
	projectId,
	onOpenFile,
}: {
	/** The events, oldest first, with when each happened (RFC 3339). */
	events: readonly { event: unknown; createdAt: string }[];
	projectId?: string;
	onOpenFile?: (path: string, line?: number) => void;
}) {
	const conversation = useMemo(
		() =>
			events.reduce<Conversation>(
				(shown, { event, createdAt }) =>
					apply(shown, { seq: null, event: event as StreamEvent["event"], at: createdAt }),
				empty,
			),
		[events],
	);
	return (
		<ConversationView
			entries={conversation.entries}
			projectId={projectId}
			onOpenFile={onOpenFile}
		/>
	);
}
