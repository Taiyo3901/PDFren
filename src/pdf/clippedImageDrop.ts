import type { PdfClippedImageSelection } from "../store/pdfImageAnnotationStore";

function clamp(value: number, min: number, max: number): number {
  const safeMax = Math.max(min, max);
  return Math.min(safeMax, Math.max(min, value));
}

export type ClippedImageDropRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/*
 * Where a cut region lands, and at what size, when it is dropped at a given
 * point on a page. Shared by PdfImageAnnotationLayer (the usual drop target)
 * and PdfAreaSelectionLayer (which also has to accept a drop - see the "why"
 * note on PdfAreaSelectionLayer's own onDrop for why two layers need this).
 */
export function computeClippedImageDropRect(params: {
  clip: Pick<PdfClippedImageSelection, "width" | "height">;
  clientX: number;
  clientY: number;
  containerLeft: number;
  containerTop: number;
  viewportWidth: number;
  viewportHeight: number;
}): ClippedImageDropRect {
  const {
    clip,
    clientX,
    clientY,
    containerLeft,
    containerTop,
    viewportWidth,
    viewportHeight,
  } = params;

  /*
   * Scale uniformly (never independently per axis) so a tall/narrow crop
   * keeps its aspect ratio instead of being squashed when only its height
   * would have exceeded the viewport cap.
   */
  const widthScale = (viewportWidth * 0.85) / Math.max(1, clip.width);
  const heightScale = (viewportHeight * 0.85) / Math.max(1, clip.height);
  const scale = Math.min(1, widthScale, heightScale);
  const width = clip.width * scale;
  const height = clip.height * scale;

  return {
    x: clamp(
      clientX - containerLeft - width / 2,
      0,
      Math.max(0, viewportWidth - width),
    ),
    y: clamp(
      clientY - containerTop - height / 2,
      0,
      Math.max(0, viewportHeight - height),
    ),
    width,
    height,
  };
}
