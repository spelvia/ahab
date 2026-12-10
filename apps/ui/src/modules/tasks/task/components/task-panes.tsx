import { cn } from "cn";
import { Fragment, type ReactNode, useState } from "react";

import { DRAGGED_TAB } from "@/modules/tasks/session";
import { MIN_PANE, type PaneLeaf, type PaneSide, resizePanes } from "@/modules/tasks/task/model";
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

/** Where a dragged tab would go: a side of the pane, or the pane itself. */
export type PaneDrop = PaneSide | "center";

/** The edges, as a share of the pane, that split it rather than show the tab there. */
const EDGE = 0.25;

function dropAt(event: React.DragEvent<HTMLElement>): PaneDrop {
	const box = event.currentTarget.getBoundingClientRect();
	const x = (event.clientX - box.left) / Math.max(box.width, 1);
	const y = (event.clientY - box.top) / Math.max(box.height, 1);
	if (x < EDGE) return "left";
	if (x > 1 - EDGE) return "right";
	if (y < EDGE) return "up";
	if (y > 1 - EDGE) return "down";
	return "center";
}

/** Whether a drag carries one of the panel's tabs. */
function ours(event: React.DragEvent) {
	return event.dataTransfer.types.includes(DRAGGED_TAB);
}

const SHADE: Record<PaneDrop, string> = {
	left: "inset-y-0 left-0 w-1/2",
	right: "inset-y-0 right-0 w-1/2",
	up: "inset-x-0 top-0 h-1/2",
	down: "inset-x-0 bottom-0 h-1/2",
	center: "inset-0",
};

/**
 * A pane's content, where a tab is dropped: on an edge it splits the pane
 * that way, in the middle the pane shows it. Shaded where it would go.
 */
export function PaneDropZone({
	onDrop,
	children,
}: {
	onDrop: (view: string, where: PaneDrop) => void;
	children: ReactNode;
}) {
	const [over, setOver] = useState<PaneDrop>();
	return (
		<div
			data-pane-drop
			className="relative flex min-h-0 min-w-0 flex-1 flex-col"
			// Before what is inside (a chat takes dropped files): a tab is the panel's.
			onDragOverCapture={(event) => {
				if (!ours(event)) return;
				event.preventDefault();
				event.stopPropagation();
				event.dataTransfer.dropEffect = "move";
				setOver(dropAt(event));
			}}
			onDragLeave={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(undefined);
			}}
			onDropCapture={(event) => {
				if (!ours(event)) return;
				event.preventDefault();
				event.stopPropagation();
				setOver(undefined);
				const view = event.dataTransfer.getData(DRAGGED_TAB);
				if (view) onDrop(view, dropAt(event));
			}}
		>
			{children}
			{over ? (
				<div
					aria-hidden
					className={cn(
						"bg-primary/10 border-primary/60 pointer-events-none absolute z-20 rounded-md border-2 border-dashed",
						SHADE[over],
					)}
				/>
			) : null}
		</div>
	);
}
