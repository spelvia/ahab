/**
 * A PDF document in a file window, drawn by PDF.js (through react-pdf):
 * its pages one below the other, as wide as the window and zoomed from
 * there, their text selectable and their links followed. Loaded the first
 * time a PDF opens, so PDF.js stays out of the app's first load.
 */

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import { cn } from "cn";
import { Minus, MoveHorizontal, Plus, RefreshCw } from "lucide-react";
// oxlint-disable-next-line import/default -- Vite gives a `?url` import its address as the default
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";

import { usePdf } from "@/modules/projects/files/api";
import { explain } from "@/shared/api/problems";
import { useTranslation } from "@/shared/i18n";
import { IconButton } from "@/shared/ui/icon-button";
import { Note } from "@/shared/ui/note";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** The zooms stepped through, as parts of the window's width. */
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const SMALLEST = ZOOMS[0] ?? 0.5;
const LARGEST = ZOOMS.at(-1) ?? 3;
/** Pages this far (in pixels) above or below the window are drawn ahead. */
const AHEAD = 1500;
/** The space around the pages, in pixels. */
const GUTTER = 32;

export function PdfView({ projectId, path }: { projectId: string; path: string }) {
	const { t } = useTranslation("projects");
	const pdf = usePdf(projectId, path);
	// PDF.js takes the bytes it is given to its worker: a copy, so the ones
	// kept can be drawn again.
	const file = useMemo(
		() => (pdf.data ? { data: new Uint8Array(pdf.data.slice(0)) } : undefined),
		[pdf.data],
	);
	const [pages, setPages] = useState(0);
	// A page's height for its width, from the first page drawn: room kept for pages not drawn yet.
	const [ratio, setRatio] = useState(1.294);
	const [zoom, setZoom] = useState(1);
	const [width, setWidth] = useState(0);
	const [at, setAt] = useState(1);
	const [near, setNear] = useState<ReadonlySet<number>>(new Set([1, 2]));
	const scroller = useRef<HTMLDivElement | null>(null);
	// Where the window was scrolled when the PDF was read again: kept across it.
	const kept = useRef<number | null>(null);
	// The pages' box, once the document is read: measured from then on.
	const [box, setBox] = useState<HTMLDivElement | null>(null);
	const keepBox = useCallback((element: HTMLDivElement | null) => {
		scroller.current = element;
		setBox(element);
	}, []);

	// As wide as the window, less its gutter.
	useEffect(() => {
		if (!box) return;
		const measure = () => setWidth(Math.max(box.clientWidth - GUTTER, 200));
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(box);
		return () => observer.disconnect();
	}, [box]);

	// Which pages are near enough to draw, and which one the window is on.
	useEffect(() => {
		const element = scroller.current;
		if (!element || !pages) return;
		const ahead = new IntersectionObserver(
			(entries) =>
				setNear((set) => {
					const next = new Set(set);
					for (const entry of entries) {
						const page = Number((entry.target as HTMLElement).dataset.page);
						if (entry.isIntersecting) next.add(page);
						else next.delete(page);
					}
					return next;
				}),
			{ root: element, rootMargin: `${AHEAD}px 0px` },
		);
		const current = new IntersectionObserver(
			(entries) => {
				for (const entry of entries)
					if (entry.isIntersecting) setAt(Number((entry.target as HTMLElement).dataset.page));
			},
			// A page is the current one while it crosses the window's upper third.
			{ root: element, rootMargin: "-33% 0px -66% 0px" },
		);
		for (const page of element.querySelectorAll<HTMLElement>("[data-page]")) {
			ahead.observe(page);
			current.observe(page);
		}
		return () => {
			ahead.disconnect();
			current.disconnect();
		};
	}, [pages]);

	const pageWidth = Math.round(width * zoom);
	const goTo = (page: number) =>
		scroller.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: "start" });
	const refresh = () => {
		kept.current = scroller.current?.scrollTop ?? null;
		void pdf.refetch();
	};
	const step = (by: 1 | -1) => {
		const index = ZOOMS.findIndex((value) => value >= zoom - 0.001);
		const next =
			ZOOMS[Math.min(Math.max((index < 0 ? ZOOMS.length - 1 : index) + by, 0), ZOOMS.length - 1)];
		if (next !== undefined) setZoom(next);
	};

	if (pdf.isPending) return <Note>{t("state.loading", { ns: "common" })}</Note>;
	if (pdf.isError)
		return (
			<Note>
				{explain(pdf.error, t("pdfView.failed"), {
					file_too_large: t("pdfView.tooLarge"),
					not_found: t("fileView.problems.not_found"),
					machine_offline: t("fileView.problems.machine_offline"),
				})}
			</Note>
		);
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<div
				role="toolbar"
				aria-label={t("pdfView.toolbar")}
				className="border-border flex h-8 shrink-0 items-center gap-1 border-b px-2 text-xs"
			>
				<span className="text-muted-foreground mr-auto tabular-nums" aria-live="polite">
					{pages ? t("pdfView.page", { at, count: pages }) : null}
				</span>
				<IconButton label={t("pdfView.refresh")} disabled={pdf.isFetching} onClick={refresh}>
					<RefreshCw className={cn(pdf.isFetching && "animate-spin")} />
				</IconButton>
				<span className="bg-border mx-1 h-4 w-px" aria-hidden />
				<IconButton
					label={t("pdfView.zoomOut")}
					disabled={zoom <= SMALLEST}
					onClick={() => step(-1)}
				>
					<Minus />
				</IconButton>
				<span className="text-muted-foreground w-10 text-center tabular-nums">
					{Math.round(zoom * 100)}%
				</span>
				<IconButton label={t("pdfView.zoomIn")} disabled={zoom >= LARGEST} onClick={() => step(1)}>
					<Plus />
				</IconButton>
				<IconButton label={t("pdfView.fitWidth")} pressed={zoom === 1} onClick={() => setZoom(1)}>
					<MoveHorizontal />
				</IconButton>
			</div>
			<div ref={keepBox} className="bg-muted/40 min-h-0 flex-1 overflow-auto">
				<Document
					// Shows its own loading, not a Suspense boundary's: suspending
					// above it would start the document over each time.
					suspense={false}
					file={file}
					onLoadSuccess={(document) => {
						setPages(document.numPages);
						const top = kept.current;
						kept.current = null;
						if (top !== null) requestAnimationFrame(() => scroller.current?.scrollTo({ top }));
					}}
					onItemClick={({ pageNumber }) => goTo(pageNumber)}
					externalLinkTarget="_blank"
					loading={<Note>{t("state.loading", { ns: "common" })}</Note>}
					error={<Note>{t("pdfView.failed")}</Note>}
					className="flex w-max min-w-full flex-col items-center gap-4 py-4"
				>
					{Array.from({ length: pages }, (_, index) => index + 1).map((page) => (
						<div
							key={page}
							data-page={page}
							aria-label={t("pdfView.pageLabel", { page })}
							role="region"
							className="bg-white shadow-sm"
							style={{ width: pageWidth, minHeight: Math.round(pageWidth * ratio) }}
						>
							{near.has(page) && pageWidth > 0 ? (
								<Page
									suspense={false}
									pageNumber={page}
									width={pageWidth}
									loading={null}
									onLoadSuccess={(loaded) => {
										if (page === 1) setRatio(loaded.originalHeight / loaded.originalWidth);
									}}
								/>
							) : null}
						</div>
					))}
				</Document>
			</div>
		</div>
	);
}
