import type { PaneId } from "../types/pdf";

/*
 * The scroll container of each rendered pane, so components outside PdfPane
 * (currently the global keyboard handler in SplitPdfViewer) can scroll the
 * pane that has focus without reaching into the DOM by class name.
 */
const scrollContainers = new Map<PaneId, HTMLElement>();

export function registerPaneScrollContainer(
  pane: PaneId,
  element: HTMLElement | null
): void {
  if (element) {
    scrollContainers.set(pane, element);
  } else {
    scrollContainers.delete(pane);
  }
}

export function getPaneScrollContainer(pane: PaneId): HTMLElement | null {
  return scrollContainers.get(pane) ?? null;
}

export type PaneScrollAxis = "vertical" | "horizontal";

/*
 * Scrolls a pane and reports whether the scroll position actually moved, so
 * the caller can decide whether the key press was consumed.
 */
export function scrollPaneBy(
  pane: PaneId,
  axis: PaneScrollAxis,
  delta: number
): boolean {
  const container = getPaneScrollContainer(pane);
  if (!container) return false;

  if (axis === "vertical") {
    const max = Math.max(0, container.scrollHeight - container.clientHeight);
    if (max <= 0) return false;

    const next = Math.min(max, Math.max(0, container.scrollTop + delta));
    if (next === container.scrollTop) return false;

    container.scrollTop = next;
    return true;
  }

  const max = Math.max(0, container.scrollWidth - container.clientWidth);
  if (max <= 0) return false;

  const next = Math.min(max, Math.max(0, container.scrollLeft + delta));
  if (next === container.scrollLeft) return false;

  container.scrollLeft = next;
  return true;
}

export function canPaneScroll(pane: PaneId, axis: PaneScrollAxis): boolean {
  const container = getPaneScrollContainer(pane);
  if (!container) return false;

  return axis === "vertical"
    ? container.scrollHeight - container.clientHeight > 1
    : container.scrollWidth - container.clientWidth > 1;
}

/*
 * Step used by the arrow keys. Proportional to the visible height so a tall
 * page needs roughly the same number of presses regardless of zoom, with a
 * floor that keeps the step usable in a very short pane.
 */
export function getPaneScrollStep(pane: PaneId, axis: PaneScrollAxis): number {
  const container = getPaneScrollContainer(pane);
  if (!container) return 120;

  const extent =
    axis === "vertical" ? container.clientHeight : container.clientWidth;

  return Math.max(80, Math.round(extent * 0.22));
}
