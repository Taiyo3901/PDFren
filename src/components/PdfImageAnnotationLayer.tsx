import { useEffect, useMemo, useRef, useState } from "react";
import type {
  PaneId,
  PdfImageAnnotation,
  PdfPageViewportInfo,
} from "../types/pdf";
import { usePdfCreationStore } from "../store/pdfCreationStore";
import { usePdfImageAnnotationStore } from "../store/pdfImageAnnotationStore";
import {
  getAnnotationViewport,
  setAnnotationViewport,
} from "../pdf/annotationViewportRegistry";

export type PdfImageAnnotationLayerProps = {
  pane: PaneId;
  pageNumber: number;
  viewportWidth: number;
  viewportHeight: number;
};

type TrimHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
type ResizeHandle = TrimHandle;

const RESIZE_HANDLES: { handle: ResizeHandle; cursor: string }[] = [
  { handle: "nw", cursor: "nwse-resize" },
  { handle: "n", cursor: "ns-resize" },
  { handle: "ne", cursor: "nesw-resize" },
  { handle: "e", cursor: "ew-resize" },
  { handle: "se", cursor: "nwse-resize" },
  { handle: "s", cursor: "ns-resize" },
  { handle: "sw", cursor: "nesw-resize" },
  { handle: "w", cursor: "ew-resize" },
];

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type TrimAmounts = {
  trimLeft: number;
  trimTop: number;
  trimRight: number;
  trimBottom: number;
  rect: Rect;
};

type TrimPreview = {
  annotationId: string;
  rect: Rect;
  imageDataUrl: string;
  originalWidth: number;
  originalHeight: number;
  offsetX: number;
  offsetY: number;
};

type PendingUpdate = {
  id: string;
  patch: Partial<PdfImageAnnotation>;
};

const MIN_IMAGE_SIZE = 24;
const VIEWPORT_CHANGE_EPSILON = 0.5;

function createImageAnnotationId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `image-annotation-${crypto.randomUUID()}`;
  }

  return `image-annotation-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2)}`;
}

function clamp(value: number, min: number, max: number): number {
  const safeMax = Math.max(min, max);
  return Math.min(safeMax, Math.max(min, value));
}

function normalizeMimeType(dataUrl: string): "image/png" | "image/jpeg" {
  return dataUrl.startsWith("data:image/jpeg") ||
    dataUrl.startsWith("data:image/jpg")
    ? "image/jpeg"
    : "image/png";
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("画像の読み込みに失敗しました。"));
    image.src = dataUrl;
  });
}

async function cropImageDataUrl(params: {
  imageDataUrl: string;
  displayWidth: number;
  displayHeight: number;
  trimLeft: number;
  trimTop: number;
  trimRight: number;
  trimBottom: number;
}): Promise<string> {
  const { imageDataUrl, displayWidth, displayHeight } = params;
  const image = await loadImage(imageDataUrl);
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;

  if (
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    displayWidth <= 0 ||
    displayHeight <= 0
  ) {
    return imageDataUrl;
  }

  const scaleX = naturalWidth / displayWidth;
  const scaleY = naturalHeight / displayHeight;
  const sourceX = clamp(
    Math.round(params.trimLeft * scaleX),
    0,
    naturalWidth - 1,
  );
  const sourceY = clamp(
    Math.round(params.trimTop * scaleY),
    0,
    naturalHeight - 1,
  );
  const sourceRight = clamp(
    Math.round(naturalWidth - params.trimRight * scaleX),
    sourceX + 1,
    naturalWidth,
  );
  const sourceBottom = clamp(
    Math.round(naturalHeight - params.trimBottom * scaleY),
    sourceY + 1,
    naturalHeight,
  );
  const sourceWidth = Math.max(1, sourceRight - sourceX);
  const sourceHeight = Math.max(1, sourceBottom - sourceY);
  const canvas = document.createElement("canvas");
  canvas.width = sourceWidth;
  canvas.height = sourceHeight;
  const context = canvas.getContext("2d");

  if (!context) return imageDataUrl;

  context.drawImage(
    image,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    sourceWidth,
    sourceHeight,
  );

  return canvas.toDataURL(normalizeMimeType(imageDataUrl));
}

function getTrimAmounts(params: {
  handle: TrimHandle;
  deltaX: number;
  deltaY: number;
  width: number;
  height: number;
}): TrimAmounts {
  const { handle, deltaX, deltaY, width, height } = params;
  const minimumWidth = Math.min(MIN_IMAGE_SIZE, Math.max(1, width));
  const minimumHeight = Math.min(MIN_IMAGE_SIZE, Math.max(1, height));
  let trimLeft = 0;
  let trimTop = 0;
  let trimRight = 0;
  let trimBottom = 0;

  if (handle.includes("w")) {
    trimLeft = clamp(deltaX, 0, Math.max(0, width - minimumWidth));
  }
  if (handle.includes("e")) {
    trimRight = clamp(-deltaX, 0, Math.max(0, width - minimumWidth));
  }
  if (handle.includes("n")) {
    trimTop = clamp(deltaY, 0, Math.max(0, height - minimumHeight));
  }
  if (handle.includes("s")) {
    trimBottom = clamp(-deltaY, 0, Math.max(0, height - minimumHeight));
  }

  return {
    trimLeft,
    trimTop,
    trimRight,
    trimBottom,
    rect: {
      x: trimLeft,
      y: trimTop,
      width: Math.max(minimumWidth, width - trimLeft - trimRight),
      height: Math.max(minimumHeight, height - trimTop - trimBottom),
    },
  };
}

function getNextTrimRect(params: {
  annotation: PdfImageAnnotation;
  handle: TrimHandle;
  deltaX: number;
  deltaY: number;
  viewportWidth: number;
  viewportHeight: number;
}): Rect {
  const trim = getTrimAmounts({
    handle: params.handle,
    deltaX: params.deltaX,
    deltaY: params.deltaY,
    width: params.annotation.width,
    height: params.annotation.height,
  });

  return {
    x: clamp(
      params.annotation.x + trim.trimLeft,
      0,
      Math.max(0, params.viewportWidth - trim.rect.width),
    ),
    y: clamp(
      params.annotation.y + trim.trimTop,
      0,
      Math.max(0, params.viewportHeight - trim.rect.height),
    ),
    width: trim.rect.width,
    height: trim.rect.height,
  };
}

function getTrimPreview(params: {
  annotation: PdfImageAnnotation;
  handle: TrimHandle;
  deltaX: number;
  deltaY: number;
  viewportWidth: number;
  viewportHeight: number;
}): TrimPreview {
  const trim = getTrimAmounts({
    handle: params.handle,
    deltaX: params.deltaX,
    deltaY: params.deltaY,
    width: params.annotation.width,
    height: params.annotation.height,
  });

  return {
    annotationId: params.annotation.id,
    rect: getNextTrimRect(params),
    imageDataUrl: params.annotation.imageDataUrl,
    originalWidth: params.annotation.width,
    originalHeight: params.annotation.height,
    offsetX: trim.trimLeft,
    offsetY: trim.trimTop,
  };
}

function getTrimHandleTitle(handle: TrimHandle): string {
  if (handle === "n") return "上辺をドラッグして画像を削る";
  if (handle === "s") return "下辺をドラッグして画像を削る";
  if (handle === "e") return "右辺をドラッグして画像を削る";
  if (handle === "w") return "左辺をドラッグして画像を削る";
  return "角をドラッグして画像を削る";
}

export function PdfImageAnnotationLayer({
  pane,
  pageNumber,
  viewportWidth,
  viewportHeight,
}: PdfImageAnnotationLayerProps) {
  const pageKeyRef = useRef(`${pane}:${pageNumber}`);
  const interactionCleanupRef = useRef<(() => void) | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const pendingUpdateRef = useRef<PendingUpdate | null>(null);
  const [trimPreview, setTrimPreview] = useState<TrimPreview | null>(null);
  const [croppingId, setCroppingId] = useState<string | null>(null);

  const blankPane = usePdfCreationStore((state) => state.blankPane);
  const clippedImageSelection = usePdfImageAnnotationStore(
    (state) => state.clippedImageSelection,
  );
  const imageAnnotations = usePdfImageAnnotationStore(
    (state) => state.imageAnnotations,
  );
  const selectedImageAnnotationId = usePdfImageAnnotationStore(
    (state) => state.selectedImageAnnotationId,
  );
  const addImageAnnotation = usePdfImageAnnotationStore(
    (state) => state.addImageAnnotation,
  );
  const updateImageAnnotation = usePdfImageAnnotationStore(
    (state) => state.updateImageAnnotation,
  );
  const removeImageAnnotation = usePdfImageAnnotationStore(
    (state) => state.removeImageAnnotation,
  );
  const selectImageAnnotation = usePdfImageAnnotationStore(
    (state) => state.selectImageAnnotation,
  );
  const scalePageImageAnnotations = usePdfImageAnnotationStore(
    (state) => state.scalePageImageAnnotations,
  );

  const safeViewportWidth = Math.max(0, viewportWidth);
  const safeViewportHeight = Math.max(0, viewportHeight);
  const canDropHere = blankPane === pane;
  const pageAnnotations = useMemo(
    () =>
      imageAnnotations.filter(
        (annotation) =>
          annotation.pane === pane && annotation.page === pageNumber,
      ),
    [imageAnnotations, pageNumber, pane],
  );

  const flushPendingUpdate = () => {
    if (animationFrameRef.current !== null) {
      window.cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }

    const pending = pendingUpdateRef.current;
    pendingUpdateRef.current = null;
    if (pending) updateImageAnnotation(pending.id, pending.patch);
  };

  const scheduleUpdate = (id: string, patch: Partial<PdfImageAnnotation>) => {
    pendingUpdateRef.current = { id, patch };
    if (animationFrameRef.current !== null) return;

    animationFrameRef.current = window.requestAnimationFrame(() => {
      animationFrameRef.current = null;
      const pending = pendingUpdateRef.current;
      pendingUpdateRef.current = null;
      if (pending) updateImageAnnotation(pending.id, pending.patch);
    });
  };

  const finishInteraction = () => {
    const cleanup = interactionCleanupRef.current;
    interactionCleanupRef.current = null;
    cleanup?.();
    flushPendingUpdate();
  };

  useEffect(() => {
    return () => finishInteraction();
  }, []);

  useEffect(() => {
    if (croppingId && croppingId !== selectedImageAnnotationId) {
      setCroppingId(null);
      setTrimPreview(null);
    }
  }, [croppingId, selectedImageAnnotationId]);

  /*
   * Same baseline handling as TextBoxLayer: the viewport the annotations are
   * currently expressed in lives in the shared registry, so a pane swap moves
   * it along with the annotations instead of triggering a bogus rescale.
   */
  useEffect(() => {
    const pageKey = `${pane}:${pageNumber}`;
    if (pageKeyRef.current !== pageKey) {
      pageKeyRef.current = pageKey;
      setTrimPreview(null);
      setCroppingId(null);
    }

    if (safeViewportWidth <= 0 || safeViewportHeight <= 0) return;

    const nextViewport: PdfPageViewportInfo = {
      pane,
      page: pageNumber,
      width: safeViewportWidth,
      height: safeViewportHeight,
    };
    const baseline = getAnnotationViewport("image", pane, pageNumber);

    if (
      baseline &&
      (Math.abs(baseline.width - nextViewport.width) >
        VIEWPORT_CHANGE_EPSILON ||
        Math.abs(baseline.height - nextViewport.height) >
          VIEWPORT_CHANGE_EPSILON)
    ) {
      scalePageImageAnnotations(
        pane,
        pageNumber,
        { pane, page: pageNumber, ...baseline },
        nextViewport,
      );
      setTrimPreview(null);
    }

    setAnnotationViewport("image", pane, pageNumber, nextViewport);
  }, [
    pageNumber,
    pane,
    safeViewportHeight,
    safeViewportWidth,
    scalePageImageAnnotations,
  ]);

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (!canDropHere || !clippedImageSelection) return;

    const transferredId = event.dataTransfer.getData(
      "application/pdf-analyzer-clipped-image",
    );
    if (transferredId && transferredId !== clippedImageSelection.id) return;

    event.preventDefault();
    event.stopPropagation();

    if (safeViewportWidth <= 0 || safeViewportHeight <= 0) return;

    const rect = event.currentTarget.getBoundingClientRect();
    /*
     * Scale uniformly (never independently per axis) so a tall/narrow crop
     * keeps its aspect ratio instead of being squashed when only its height
     * would have exceeded the viewport cap.
     */
    const widthScale =
      (safeViewportWidth * 0.85) / Math.max(1, clippedImageSelection.width);
    const heightScale =
      (safeViewportHeight * 0.85) / Math.max(1, clippedImageSelection.height);
    const scale = Math.min(1, widthScale, heightScale);
    const desiredWidth = clippedImageSelection.width * scale;
    const desiredHeight = clippedImageSelection.height * scale;

    addImageAnnotation({
      id: createImageAnnotationId(),
      pane,
      page: pageNumber,
      x: clamp(
        event.clientX - rect.left - desiredWidth / 2,
        0,
        Math.max(0, safeViewportWidth - desiredWidth),
      ),
      y: clamp(
        event.clientY - rect.top - desiredHeight / 2,
        0,
        Math.max(0, safeViewportHeight - desiredHeight),
      ),
      width: desiredWidth,
      height: desiredHeight,
      imageDataUrl: clippedImageSelection.imageDataUrl,
      sourcePane: clippedImageSelection.sourcePane,
      sourcePage: clippedImageSelection.sourcePage,
    });
  };

  const startMove = (
    event: React.PointerEvent<HTMLDivElement>,
    annotation: PdfImageAnnotation,
  ) => {
    const target = event.target;
    if (
      event.button !== 0 ||
      (target instanceof HTMLElement &&
        (target.closest("[data-image-trim-handle='true']") ||
          target.closest("[data-image-resize-handle='true']") ||
          target.closest("button")))
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    finishInteraction();
    setTrimPreview(null);
    selectImageAnnotation(annotation.id);

    const pointerId = event.pointerId;
    const pointerTarget = event.currentTarget;
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const startX = annotation.x;
    const startY = annotation.y;
    let finished = false;

    try {
      pointerTarget.setPointerCapture(pointerId);
    } catch {
      // Window events remain available when capture is unsupported.
    }

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      moveEvent.preventDefault();
      scheduleUpdate(annotation.id, {
        x: clamp(
          startX + moveEvent.clientX - startClientX,
          0,
          Math.max(0, safeViewportWidth - annotation.width),
        ),
        y: clamp(
          startY + moveEvent.clientY - startClientY,
          0,
          Math.max(0, safeViewportHeight - annotation.height),
        ),
      });
    };

    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
      window.removeEventListener("blur", handleWindowBlur);
      try {
        if (pointerTarget.hasPointerCapture(pointerId)) {
          pointerTarget.releasePointerCapture(pointerId);
        }
      } catch {
        // Capture may already be released.
      }
    };

    const handlePointerEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      flushPendingUpdate();
      cleanup();
      interactionCleanupRef.current = null;
    };
    const handleWindowBlur = () => {
      flushPendingUpdate();
      cleanup();
      interactionCleanupRef.current = null;
    };

    interactionCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handlePointerMove, {
      passive: false,
    });
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    window.addEventListener("blur", handleWindowBlur);
  };

  const startResize = (
    event: React.PointerEvent<HTMLDivElement>,
    annotation: PdfImageAnnotation,
    handle: ResizeHandle,
  ) => {
    if (event.button !== 0) return;

    event.preventDefault();
    event.stopPropagation();
    finishInteraction();
    setTrimPreview(null);
    selectImageAnnotation(annotation.id);

    const pointerId = event.pointerId;
    const pointerTarget = event.currentTarget;
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const startX = annotation.x;
    const startY = annotation.y;
    const startWidth = annotation.width;
    const startHeight = annotation.height;
    const aspectRatio = startWidth / Math.max(1, startHeight);
    /*
     * Corner handles scale both dimensions together (matching PowerPoint's
     * default picture-resize behaviour, which preserves aspect ratio from
     * the corners); edge handles stretch only that one dimension, for
     * deliberate non-uniform resizing - same distinction PowerPoint makes.
     */
    const dirX = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
    const dirY = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;
    const isCorner = dirX !== 0 && dirY !== 0;
    let finished = false;

    try {
      pointerTarget.setPointerCapture(pointerId);
    } catch {
      // Window events remain available when capture is unsupported.
    }

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      moveEvent.preventDefault();

      const deltaX = moveEvent.clientX - startClientX;
      const deltaY = moveEvent.clientY - startClientY;

      let nextX = startX;
      let nextY = startY;
      let nextWidth = startWidth;
      let nextHeight = startHeight;

      if (isCorner) {
        const anchorX = dirX === 1 ? startX : startX + startWidth;
        const anchorY = dirY === 1 ? startY : startY + startHeight;
        const maxWidth =
          dirX === 1 ? Math.max(0, safeViewportWidth - anchorX) : anchorX;
        const maxHeight =
          dirY === 1 ? Math.max(0, safeViewportHeight - anchorY) : anchorY;
        const minimumWidth = Math.min(MIN_IMAGE_SIZE, maxWidth);
        const minimumHeight = Math.min(MIN_IMAGE_SIZE, maxHeight);

        const widthGrowth = deltaX * dirX;
        const heightGrowth = deltaY * dirY;
        const dominantGrowth =
          Math.abs(widthGrowth) >= Math.abs(heightGrowth)
            ? widthGrowth
            : heightGrowth * aspectRatio;

        nextWidth = clamp(startWidth + dominantGrowth, minimumWidth, maxWidth);
        nextHeight = nextWidth / Math.max(0.0001, aspectRatio);

        if (nextHeight > maxHeight) {
          nextHeight = maxHeight;
          nextWidth = nextHeight * aspectRatio;
        }

        nextHeight = Math.max(minimumHeight, nextHeight);
        nextX = dirX === 1 ? anchorX : anchorX - nextWidth;
        nextY = dirY === 1 ? anchorY : anchorY - nextHeight;
      } else if (dirX !== 0) {
        const anchorX = dirX === 1 ? startX : startX + startWidth;
        const maxWidth =
          dirX === 1 ? Math.max(0, safeViewportWidth - anchorX) : anchorX;
        const minimumWidth = Math.min(MIN_IMAGE_SIZE, maxWidth);

        nextWidth = clamp(startWidth + deltaX * dirX, minimumWidth, maxWidth);
        nextX = dirX === 1 ? anchorX : anchorX - nextWidth;
      } else {
        const anchorY = dirY === 1 ? startY : startY + startHeight;
        const maxHeight =
          dirY === 1 ? Math.max(0, safeViewportHeight - anchorY) : anchorY;
        const minimumHeight = Math.min(MIN_IMAGE_SIZE, maxHeight);

        nextHeight = clamp(startHeight + deltaY * dirY, minimumHeight, maxHeight);
        nextY = dirY === 1 ? anchorY : anchorY - nextHeight;
      }

      scheduleUpdate(annotation.id, {
        x: nextX,
        y: nextY,
        width: nextWidth,
        height: nextHeight,
      });
    };

    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
      window.removeEventListener("blur", handleWindowBlur);
      try {
        if (pointerTarget.hasPointerCapture(pointerId)) {
          pointerTarget.releasePointerCapture(pointerId);
        }
      } catch {
        // Capture may already be released.
      }
    };

    const handlePointerEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      flushPendingUpdate();
      cleanup();
      interactionCleanupRef.current = null;
    };
    const handleWindowBlur = () => {
      flushPendingUpdate();
      cleanup();
      interactionCleanupRef.current = null;
    };

    interactionCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handlePointerMove, {
      passive: false,
    });
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    window.addEventListener("blur", handleWindowBlur);
  };

  const startTrim = (
    event: React.PointerEvent<HTMLDivElement>,
    annotation: PdfImageAnnotation,
    handle: TrimHandle,
  ) => {
    if (event.button !== 0) return;

    event.preventDefault();
    event.stopPropagation();
    finishInteraction();
    selectImageAnnotation(annotation.id);

    const pointerId = event.pointerId;
    const pointerTarget = event.currentTarget;
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const startAnnotation = { ...annotation };
    let finished = false;

    try {
      pointerTarget.setPointerCapture(pointerId);
    } catch {
      // Window events remain available when capture is unsupported.
    }

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      moveEvent.preventDefault();
      setTrimPreview(
        getTrimPreview({
          annotation: startAnnotation,
          handle,
          deltaX: moveEvent.clientX - startClientX,
          deltaY: moveEvent.clientY - startClientY,
          viewportWidth: safeViewportWidth,
          viewportHeight: safeViewportHeight,
        }),
      );
    };

    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("blur", handleWindowBlur);
      try {
        if (pointerTarget.hasPointerCapture(pointerId)) {
          pointerTarget.releasePointerCapture(pointerId);
        }
      } catch {
        // Capture may already be released.
      }
    };

    const commitTrim = async (clientX: number, clientY: number) => {
      const deltaX = clientX - startClientX;
      const deltaY = clientY - startClientY;
      const trim = getTrimAmounts({
        handle,
        deltaX,
        deltaY,
        width: startAnnotation.width,
        height: startAnnotation.height,
      });
      const rect = getNextTrimRect({
        annotation: startAnnotation,
        handle,
        deltaX,
        deltaY,
        viewportWidth: safeViewportWidth,
        viewportHeight: safeViewportHeight,
      });
      const didTrim =
        trim.trimLeft > 0 ||
        trim.trimTop > 0 ||
        trim.trimRight > 0 ||
        trim.trimBottom > 0;

      if (!didTrim) {
        setTrimPreview(null);
        return;
      }

      try {
        const nextImageDataUrl = await cropImageDataUrl({
          imageDataUrl: startAnnotation.imageDataUrl,
          displayWidth: startAnnotation.width,
          displayHeight: startAnnotation.height,
          trimLeft: trim.trimLeft,
          trimTop: trim.trimTop,
          trimRight: trim.trimRight,
          trimBottom: trim.trimBottom,
        });
        updateImageAnnotation(annotation.id, {
          ...rect,
          imageDataUrl: nextImageDataUrl,
        });
      } catch (error) {
        console.error("[PdfImageAnnotationLayer] image trim failed", error);
        updateImageAnnotation(annotation.id, rect);
      } finally {
        setTrimPreview(null);
      }
    };

    const handlePointerEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      cleanup();
      interactionCleanupRef.current = null;
      void commitTrim(endEvent.clientX, endEvent.clientY);
    };
    const handlePointerCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return;
      cleanup();
      interactionCleanupRef.current = null;
      setTrimPreview(null);
    };
    const handleWindowBlur = () => {
      cleanup();
      interactionCleanupRef.current = null;
      setTrimPreview(null);
    };

    interactionCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handlePointerMove, {
      passive: false,
    });
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("blur", handleWindowBlur);
  };

  const renderImageTrimHandles = (annotation: PdfImageAnnotation) => {
    const handles: TrimHandle[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

    return handles.map((handle) => (
      <div
        key={handle}
        className={`pdf-image-trim-handle trim-${handle}`}
        data-image-trim-handle="true"
        title={getTrimHandleTitle(handle)}
        role="button"
        aria-label={getTrimHandleTitle(handle)}
        onPointerDown={(pointerEvent) =>
          startTrim(pointerEvent, annotation, handle)
        }
      />
    ));
  };

  const renderImageResizeHandles = (annotation: PdfImageAnnotation) =>
    RESIZE_HANDLES.map(({ handle, cursor }) => (
      <div
        key={handle}
        className={`pdf-image-annotation-resize-handle handle-${handle}`}
        data-image-resize-handle="true"
        style={{ cursor }}
        onPointerDown={(pointerEvent) =>
          startResize(pointerEvent, annotation, handle)
        }
        title="ドラッグして画像サイズ変更"
        role="button"
        aria-label={`貼り付け画像のサイズを変更 (${handle})`}
      />
    ));

  return (
    <div
      className="pdf-image-annotation-layer"
      style={{
        position: "absolute",
        inset: 0,
        width: `${safeViewportWidth}px`,
        height: `${safeViewportHeight}px`,
        zIndex: 26,
        pointerEvents:
          canDropHere || pageAnnotations.length > 0 ? "auto" : "none",
      }}
      onDragOver={(dragEvent) => {
        if (!canDropHere || !clippedImageSelection) return;
        dragEvent.preventDefault();
        dragEvent.dataTransfer.dropEffect = "copy";
      }}
      onDrop={handleDrop}
      onPointerDown={(pointerEvent) => {
        if (pointerEvent.target === pointerEvent.currentTarget) {
          setTrimPreview(null);
          selectImageAnnotation(null);
        }
      }}
    >
      {pageAnnotations.map((annotation) => {
        const selected = selectedImageAnnotationId === annotation.id;
        const isCropping = croppingId === annotation.id;
        const preview =
          trimPreview?.annotationId === annotation.id ? trimPreview : null;
        const rect = preview?.rect ?? annotation;

        return (
          <div
            key={annotation.id}
            className={
              selected
                ? "pdf-image-annotation selected"
                : "pdf-image-annotation"
            }
            style={{
              position: "absolute",
              zIndex: selected ? 200 : 40,
              left: `${rect.x}px`,
              top: `${rect.y}px`,
              width: `${rect.width}px`,
              height: `${rect.height}px`,
              border: isCropping
                ? "1.5px solid #111827"
                : selected
                  ? "1.5px solid var(--edge-accent, #4f8cff)"
                  : "none",
              boxShadow:
                selected && !isCropping
                  ? "0 0 0 3px rgba(79, 140, 255, 0.16)"
                  : "none",
              boxSizing: "border-box",
              background: "rgba(255,255,255,0.01)",
              overflow: "visible",
              cursor: isCropping ? "default" : "move",
            }}
            onPointerDown={(pointerEvent) => {
              if (isCropping) return;
              startMove(pointerEvent, annotation);
            }}
          >
            <div
              className="pdf-image-annotation-crop-view"
              style={{
                position: "absolute",
                inset: 0,
                overflow: "hidden",
                pointerEvents: "none",
              }}
            >
              {preview ? (
                <img
                  src={preview.imageDataUrl}
                  draggable={false}
                  alt="貼り付け画像"
                  style={{
                    width: `${preview.originalWidth}px`,
                    height: `${preview.originalHeight}px`,
                    display: "block",
                    objectFit: "fill",
                    transform: `translate(${-preview.offsetX}px, ${-preview.offsetY}px)`,
                    transformOrigin: "top left",
                    pointerEvents: "none",
                    userSelect: "none",
                  }}
                />
              ) : (
                <img
                  src={annotation.imageDataUrl}
                  draggable={false}
                  alt="貼り付け画像"
                  style={{
                    width: "100%",
                    height: "100%",
                    display: "block",
                    objectFit: "fill",
                    pointerEvents: "none",
                    userSelect: "none",
                  }}
                />
              )}
            </div>

            {selected && isCropping && (
              <>
                {renderImageTrimHandles(annotation)}
                <div className="pdf-image-annotation-toolbar cropping">
                  <button
                    type="button"
                    className="pdf-image-annotation-toolbar-button primary"
                    onPointerDown={(pointerEvent) =>
                      pointerEvent.stopPropagation()
                    }
                    onClick={(clickEvent) => {
                      clickEvent.preventDefault();
                      clickEvent.stopPropagation();
                      setTrimPreview(null);
                      setCroppingId(null);
                    }}
                    title="トリミングを終了"
                  >
                    ✓ トリミング完了
                  </button>
                </div>
              </>
            )}

            {selected && !isCropping && (
              <>
                {renderImageResizeHandles(annotation)}
                <div className="pdf-image-annotation-toolbar">
                  <button
                    type="button"
                    className="pdf-image-annotation-toolbar-button"
                    onPointerDown={(pointerEvent) =>
                      pointerEvent.stopPropagation()
                    }
                    onClick={(clickEvent) => {
                      clickEvent.preventDefault();
                      clickEvent.stopPropagation();
                      setCroppingId(annotation.id);
                    }}
                    title="画像をトリミング(不要な部分を切り取り)"
                  >
                    ✂ トリミング
                  </button>
                  <button
                    type="button"
                    className="pdf-image-annotation-delete-button"
                    onPointerDown={(pointerEvent) =>
                      pointerEvent.stopPropagation()
                    }
                    onClick={(clickEvent) => {
                      clickEvent.preventDefault();
                      clickEvent.stopPropagation();
                      setTrimPreview(null);
                      removeImageAnnotation(annotation.id);
                    }}
                    title="貼り付け画像を削除"
                    aria-label="貼り付け画像を削除"
                  >
                    ×
                  </button>
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
