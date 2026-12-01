import { useEffect, useState } from "react";

import { workedFor } from "@/modules/sessions/chat/model";
import { useTranslation } from "@/shared/i18n";

/**
 * Activity at the foot of the running turn (or of a message sent, until
 * the turn starts): a spinner and for how long. The running tool call is
 * not repeated here: its own card above shows it whole.
 * Not a live region: the chat announces a turn's start and end, and each
 * tool call is not read out.
 */
export function WorkingLine({ agent, since }: { agent: string; since?: number }) {
	const { t } = useTranslation("sessions");
	const [mounted] = useState(() => Date.now());
	const [now, setNow] = useState(mounted);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	return (
		<div
			data-working-line
			className="text-muted-foreground flex items-center gap-2 py-1 text-xs tabular-nums"
		>
			<span className="sr-only">{t("workingLine.working", { agent })}</span>
			<svg
				aria-hidden="true"
				viewBox="0 0 16 16"
				className="size-3.5 shrink-0 motion-safe:animate-spin"
				fill="currentColor"
			>
				{Array.from({ length: 8 }, (_, i) => (
					<circle
						key={i}
						cx="8"
						cy="2.5"
						r="1.2"
						transform={`rotate(${i * 45} 8 8)`}
						opacity={(i + 1) / 8}
					/>
				))}
			</svg>
			<span aria-hidden="true" className="whitespace-nowrap">
				{workedFor(Math.max(0, now - (since ?? mounted)))}
			</span>
		</div>
	);
}
