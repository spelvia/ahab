import { cn } from "cn";
import { Fragment, type ReactNode } from "react";

import { MIN_PANE, type PaneLeaf, resizePanes } from "@/modules/tasks/task/model";
import { useTranslation } from "@/shared/i18n";
import type { TaskPanes as Panes, TaskPaneTree } from "@/shared/preferences/store";

/**
 * A task panel split into panes, side by side or stacked, with dividers to
 * drag (or move with the arrow keys). Each pane is `renderPane(leaf)`; one that is
 * clicked or focused takes the focus of the panel.
 */
export function TaskPanes({
	panes,
	onChange,
	renderPane,
}: {
	panes: Panes;
	onChange: (panes: Panes) => void;
	renderPane: (leaf: PaneLeaf, focused: boolean) => ReactNode;
}) {
	const focus = (id: string) => {
		if (panes.focused !== id) onChange({ ...panes, focused: id });
	};
	const draw = (tree: TaskPaneTree): ReactNode => {
		if ("pane" in tree)
			return (
				<div
					key={tree.pane}
					data-pane={tree.pane}
					onPointerDownCapture={() => focus(tree.pane)}
					onFocusCapture={() => focus(tree.pane)}
					className="flex size-full min-h-0 min-w-0 flex-col"
				>
					{renderPane(tree, panes.focused === tree.pane)}
				</div>
			);
		const row = tree.direction === "row";
		return (
			<div
				key={tree.split}
				className={cn("flex size-full min-h-0 min-w-0", row ? "flex-row" : "flex-col")}
			>
				{tree.children.map((child, index) => (
					<Fragment key={"pane" in child ? child.pane : child.split}>
						{index > 0 ? (
							<Divider
								row={row}
								share={tree.sizes[index - 1] ?? 0}
								onMove={(delta) => onChange(resizePanes(panes, tree.split, index - 1, delta))}
							/>
						) : null}
						<div className="flex min-h-0 min-w-0" style={{ flex: `${tree.sizes[index] ?? 1} 1 0` }}>
							{draw(child)}
						</div>
					</Fragment>
				))}
			</div>
		);
	};
	return <div className="flex min-h-0 flex-1">{draw(panes.root)}</div>;
}

/** Between two panes: dragged, or moved with the arrow keys. */
function Divider({
	row,
	share,
	onMove,
}: {
	row: boolean;
	/** The share of the split the pane before it has. */
	share: number;
	onMove: (delta: number) => void;
}) {
	const { t } = useTranslation("tasks");
	const drag = (event: React.PointerEvent<HTMLDivElement>) => {
		const handle = event.currentTarget;
		const split = handle.parentElement;
		if (!split) return;
		event.preventDefault();
		handle.setPointerCapture(event.pointerId);
		const length = row ? split.clientWidth : split.clientHeight;
		let last = row ? event.clientX : event.clientY;
		const move = (moved: PointerEvent) => {
			const at = row ? moved.clientX : moved.clientY;
			if (length > 0) onMove((at - last) / length);
			last = at;
		};
		const up = () => {
			handle.removeEventListener("pointermove", move);
			handle.removeEventListener("pointerup", up);
		};
		handle.addEventListener("pointermove", move);
		handle.addEventListener("pointerup", up);
	};
	return (
		// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a splitter is moved from the keyboard
		<div
			role="separator"
			aria-orientation={row ? "vertical" : "horizontal"}
			aria-label={t("work.resize")}
			aria-valuenow={Math.round(share * 100)}
			aria-valuemin={Math.round(MIN_PANE * 100)}
			aria-valuemax={100}
			tabIndex={0}
			onPointerDown={drag}
			onKeyDown={(event) => {
				const back = row ? "ArrowLeft" : "ArrowUp";
				const on = row ? "ArrowRight" : "ArrowDown";
				if (event.key !== back && event.key !== on) return;
				event.preventDefault();
				onMove(event.key === on ? 0.05 : -0.05);
			}}
			className={cn(
				// Thin to see, wider to grab.
				"bg-border hover:bg-ring/60 focus-visible:bg-ring relative z-10 shrink-0 touch-none outline-none before:absolute before:content-['']",
				row
					? "w-px cursor-col-resize before:inset-y-0 before:-right-1 before:-left-1"
					: "h-px cursor-row-resize before:inset-x-0 before:-top-1 before:-bottom-1",
			)}
		/>
	);
}
