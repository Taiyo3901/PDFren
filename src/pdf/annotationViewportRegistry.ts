import type { AnnotationPaneId } from "../types/pdf";

export type AnnotationKind = "textbox" | "image";

export type AnnotationViewportSize = {
  width: number;
  height: number;
};

/*
 * Text boxes and image annotations are stored in rendered CSS pixels, so every
 * viewport change (zoom, fit-to-width, page swap) has to rescale them. The
 * baseline they are currently expressed in used to live in a ref inside the
 * layer component, which broke as soon as annotations moved between panes:
 * after swapping left and right, the layer still held the viewport of the PDF
 * that just left the pane and rescaled the incoming annotations by a
 * meaningless ratio, changing their size and position.
 *
 * Keeping the baselines here instead means they can be swapped together with
 * the annotations, cleared when a pane's annotations are cleared, and survive
 * a page being unmounted while it is scrolled out of view.
 */
const baselines = new Map<string, AnnotationViewportSize>();

function makeKey(kind: AnnotationKind, pane: AnnotationPaneId, page: number): string {
  return `${kind}:${pane}:${page}`;
}

export function getAnnotationViewport(
  kind: AnnotationKind,
  pane: AnnotationPaneId,
  page: number
): AnnotationViewportSize | null {
  return baselines.get(makeKey(kind, pane, page)) ?? null;
}

export function setAnnotationViewport(
  kind: AnnotationKind,
  pane: AnnotationPaneId,
  page: number,
  size: AnnotationViewportSize
): void {
  if (size.width <= 0 || size.height <= 0) return;

  baselines.set(makeKey(kind, pane, page), {
    width: size.width,
    height: size.height,
  });
}

export function clearPaneAnnotationViewports(pane: AnnotationPaneId): void {
  for (const key of [...baselines.keys()]) {
    if (key.split(":")[1] === pane) {
      baselines.delete(key);
    }
  }
}

/*
 * Only "left" and "right" ever change identity in a swap - the popup isn't a
 * side of the split view, so any key belonging to it (or to any future
 * non-side identifier) must pass through unchanged rather than collapsing
 * onto "left" by default.
 */
export function swapAnnotationViewports(): void {
  const swapped = new Map<string, AnnotationViewportSize>();

  for (const [key, size] of baselines) {
    const [kind, pane, page] = key.split(":");
    const nextPane = pane === "left" ? "right" : pane === "right" ? "left" : pane;
    swapped.set(`${kind}:${nextPane}:${page}`, size);
  }

  baselines.clear();

  for (const [key, size] of swapped) {
    baselines.set(key, size);
  }
}
