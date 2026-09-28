import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnnotationPaneId } from "../types/pdf";
import { usePdfCreationStore } from "../store/pdfCreationStore";
import { usePdfImageAnnotationStore } from "../store/pdfImageAnnotationStore";
import { usePdfDrawingStore } from "../store/pdfDrawingStore";
import { usePdfTextBoxStore } from "../store/pdfTextBoxStore";
import { computeClippedImageDropRect } from "../pdf/clippedImageDrop";

type PdfAreaSelectionLayerProps = {
  pane: AnnotationPaneId;
  pageNumber: number;
  viewportWidth: number;
  viewportHeight: number;
  canvas: HTMLCanvasElement | null;
};

type Point = {
  x: number;
  y: number;
};

type ViewportSize = {
  width: number;
  height: number;
};

type SelectionRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type TrimHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const MIN_SELECTION_SIZE = 12;
const MIN_CAPTURE_SIZE = 4;
const VIEWPORT_CHANGE_EPSILON = 0.5;

function createSelectionId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `clip-${crypto.randomUUID()}`;
  }

  return `clip-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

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

function getSafeViewportSize(
  viewportWidth: number,
  viewportHeight: number,
): ViewportSize {
  return {
    width: Math.max(0, viewportWidth),
    height: Math.max(0, viewportHeight),
  };
}

function normalizeRect(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
): SelectionRect {
  return {
    x: Math.min(startX, currentX),
    y: Math.min(startY, currentY),
    width: Math.abs(currentX - startX),
    height: Math.abs(currentY - startY),
  };
}

function constrainRectToViewport(
  rect: SelectionRect,
  viewportWidth: number,
  viewportHeight: number,
): SelectionRect {
  const safeWidth = Math.max(0, viewportWidth);
  const safeHeight = Math.max(0, viewportHeight);
  const width = clamp(rect.width, 0, safeWidth);
  const height = clamp(rect.height, 0, safeHeight);

  return {
    x: clamp(rect.x, 0, Math.max(0, safeWidth - width)),
    y: clamp(rect.y, 0, Math.max(0, safeHeight - height)),
    width,
    height,
  };
}

function scaleRect(
  rect: SelectionRect,
  scaleX: number,
  scaleY: number,
  viewportWidth: number,
  viewportHeight: number,
): SelectionRect {
  return constrainRectToViewport(
    {
      x: rect.x * scaleX,
      y: rect.y * scaleY,
      width: rect.width * scaleX,
      height: rect.height * scaleY,
    },
    viewportWidth,
    viewportHeight,
  );
}

function cropCanvasToDataUrl(params: {
  sourceCanvas: HTMLCanvasElement;
  rect: SelectionRect;
  viewportWidth: number;
  viewportHeight: number;
}): string | null {
  const { sourceCanvas, viewportWidth, viewportHeight } = params;
  const rect = constrainRectToViewport(
    params.rect,
    viewportWidth,
    viewportHeight,
  );

  if (
    rect.width < MIN_CAPTURE_SIZE ||
    rect.height < MIN_CAPTURE_SIZE ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    sourceCanvas.width <= 0 ||
    sourceCanvas.height <= 0
  ) {
    return null;
  }

  const scaleX = sourceCanvas.width / viewportWidth;
  const scaleY = sourceCanvas.height / viewportHeight;
  const sourceX = clamp(
    Math.floor(rect.x * scaleX),
    0,
    Math.max(0, sourceCanvas.width - 1),
  );
  const sourceY = clamp(
    Math.floor(rect.y * scaleY),
    0,
    Math.max(0, sourceCanvas.height - 1),
  );
  const sourceWidth = clamp(
    Math.floor(rect.width * scaleX),
    1,
    sourceCanvas.width - sourceX,
  );
  const sourceHeight = clamp(
    Math.floor(rect.height * scaleY),
    1,
    sourceCanvas.height - sourceY,
  );
  const outputCanvas = document.createElement("canvas");
  outputCanvas.width = sourceWidth;
  outputCanvas.height = sourceHeight;
  const context = outputCanvas.getContext("2d");

  if (!context) return null;

  context.drawImage(
    sourceCanvas,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    sourceWidth,
    sourceHeight,
  );

  return outputCanvas.toDataURL("image/png");
}

function trimRectFromPointer(params: {
  handle: TrimHandle;
  startRect: SelectionRect;
  deltaX: number;
  deltaY: number;
  viewportWidth: number;
  viewportHeight: number;
}): SelectionRect {
  const { handle, startRect, deltaX, deltaY, viewportWidth, viewportHeight } =
    params;
  const minimumWidth = Math.min(MIN_SELECTION_SIZE, startRect.width);
  const minimumHeight = Math.min(MIN_SELECTION_SIZE, startRect.height);
  let left = startRect.x;
  let top = startRect.y;
  let right = startRect.x + startRect.width;
  let bottom = startRect.y + startRect.height;

  if (handle.includes("w")) {
    left = clamp(left + deltaX, 0, right - minimumWidth);
  }
  if (handle.includes("e")) {
    right = clamp(right + deltaX, left + minimumWidth, viewportWidth);
  }
  if (handle.includes("n")) {
    top = clamp(top + deltaY, 0, bottom - minimumHeight);
  }
  if (handle.includes("s")) {
    bottom = clamp(bottom + deltaY, top + minimumHeight, viewportHeight);
  }

  return constrainRectToViewport(
    {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    },
    viewportWidth,
    viewportHeight,
  );
}

function getHandleTitle(handle: TrimHandle): string {
  if (handle === "n") return "上辺をドラッグしてトリミング";
  if (handle === "s") return "下辺をドラッグしてトリミング";
  if (handle === "e") return "右辺をドラッグしてトリミング";
  if (handle === "w") return "左辺をドラッグしてトリミング";
  return "角をドラッグしてトリミング";
}

export function PdfAreaSelectionLayer({
  pane,
  pageNumber,
  viewportWidth,
  viewportHeight,
  canvas,
}: PdfAreaSelectionLayerProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const startPointRef = useRef<Point | null>(null);
  const previousViewportRef = useRef<ViewportSize | null>(null);
  const pageKeyRef = useRef(`${pane}:${pageNumber}`);
  const trimCleanupRef = useRef<(() => void) | null>(null);
  const confirmedRectRef = useRef<SelectionRect | null>(null);
  const clippedImageSelectionRef = useRef(
    usePdfImageAnnotationStore.getState().clippedImageSelection,
  );

  const areaSelectionMode = usePdfCreationStore(
    (state) => state.areaSelectionMode,
  );
  const selectionClearRequestId = usePdfCreationStore(
    (state) => state.selectionClearRequestId,
  );
  const drawingMode = usePdfDrawingStore((state) => state.drawingMode);
  const textBoxAddArmed = usePdfTextBoxStore((state) => state.textBoxAddArmed);
  const setClippedImageSelection = usePdfImageAnnotationStore(
    (state) => state.setClippedImageSelection,
  );
  const clippedImageSelection = usePdfImageAnnotationStore(
    (state) => state.clippedImageSelection,
  );
  const addImageAnnotation = usePdfImageAnnotationStore(
    (state) => state.addImageAnnotation,
  );

  const [selectionRect, setSelectionRect] = useState<SelectionRect | null>(
    null,
  );
  const [confirmedRect, setConfirmedRect] = useState<SelectionRect | null>(
    null,
  );
  const [isSelecting, setIsSelecting] = useState(false);
  const [isTrimming, setIsTrimming] = useState(false);

  const safeViewport = getSafeViewportSize(viewportWidth, viewportHeight);
  /*
   * Every pane's layer (left, right, and the popup blank-PDF window) is
   * enabled together - whichever one the user actually starts dragging on
   * becomes that gesture's source. Pointer capture keeps a single drag from
   * ever being read by more than one instance at once.
   */
  const enabled = useMemo(
    () => areaSelectionMode.enabled && !drawingMode && !textBoxAddArmed,
    [areaSelectionMode.enabled, drawingMode, textBoxAddArmed],
  );

  useEffect(() => {
    confirmedRectRef.current = confirmedRect;
  }, [confirmedRect]);

  useEffect(() => {
    clippedImageSelectionRef.current = clippedImageSelection;
  }, [clippedImageSelection]);

  const cancelTrimInteraction = useCallback(() => {
    const cleanup = trimCleanupRef.current;
    trimCleanupRef.current = null;
    cleanup?.();
    setIsTrimming(false);
  }, []);

  const clearSelectionState = useCallback(() => {
    cancelTrimInteraction();
    setSelectionRect(null);
    setConfirmedRect(null);
    setIsSelecting(false);
    startPointRef.current = null;
  }, [cancelTrimInteraction]);

  const updateClippedImage = useCallback(
    (rect: SelectionRect, selectionId?: string) => {
      if (!canvas) return;

      const imageDataUrl = cropCanvasToDataUrl({
        sourceCanvas: canvas,
        rect,
        viewportWidth: safeViewport.width,
        viewportHeight: safeViewport.height,
      });

      if (!imageDataUrl) return;

      const currentSelection = clippedImageSelectionRef.current;
      setClippedImageSelection({
        id: selectionId ?? currentSelection?.id ?? createSelectionId(),
        sourcePane: pane,
        sourcePage: pageNumber,
        imageDataUrl,
        width: rect.width,
        height: rect.height,
      });
    },
    [
      canvas,
      pageNumber,
      pane,
      safeViewport.height,
      safeViewport.width,
      setClippedImageSelection,
    ],
  );

  useEffect(() => {
    return () => cancelTrimInteraction();
  }, [cancelTrimInteraction]);

  useEffect(() => {
    clearSelectionState();
  }, [clearSelectionState, selectionClearRequestId]);

  useEffect(() => {
    if (!clippedImageSelection) {
      clearSelectionState();
    }
  }, [clearSelectionState, clippedImageSelection]);

  useEffect(() => {
    const pageKey = `${pane}:${pageNumber}`;

    if (pageKeyRef.current !== pageKey) {
      pageKeyRef.current = pageKey;
      previousViewportRef.current = null;
      clearSelectionState();
    }
  }, [clearSelectionState, pageNumber, pane]);

  /*
   * PdfPage updates these dimensions only after the new canvas is complete.
   * Keep local selection geometry and its clipped image aligned with that
   * committed viewport.
   */
  useEffect(() => {
    const nextViewport = safeViewport;
    const previousViewport = previousViewportRef.current;

    if (
      previousViewport &&
      previousViewport.width > 0 &&
      previousViewport.height > 0 &&
      nextViewport.width > 0 &&
      nextViewport.height > 0 &&
      (Math.abs(previousViewport.width - nextViewport.width) >
        VIEWPORT_CHANGE_EPSILON ||
        Math.abs(previousViewport.height - nextViewport.height) >
          VIEWPORT_CHANGE_EPSILON)
    ) {
      const scaleX = nextViewport.width / previousViewport.width;
      const scaleY = nextViewport.height / previousViewport.height;

      setSelectionRect((current) =>
        current
          ? scaleRect(
              current,
              scaleX,
              scaleY,
              nextViewport.width,
              nextViewport.height,
            )
          : null,
      );
      setConfirmedRect((current) => {
        if (!current) return null;

        const nextRect = scaleRect(
          current,
          scaleX,
          scaleY,
          nextViewport.width,
          nextViewport.height,
        );
        const selectionId = clippedImageSelectionRef.current?.id;

        window.requestAnimationFrame(() => {
          updateClippedImage(nextRect, selectionId);
        });

        return nextRect;
      });

      if (startPointRef.current) {
        startPointRef.current = {
          x: clamp(startPointRef.current.x * scaleX, 0, nextViewport.width),
          y: clamp(startPointRef.current.y * scaleY, 0, nextViewport.height),
        };
      }
    }

    previousViewportRef.current = nextViewport;
  }, [safeViewport.height, safeViewport.width, updateClippedImage]);

  const getPoint = (event: React.PointerEvent<HTMLDivElement>) => {
    const element = layerRef.current;
    if (!element) return null;

    const rect = element.getBoundingClientRect();

    return {
      x: clamp(event.clientX - rect.left, 0, safeViewport.width),
      y: clamp(event.clientY - rect.top, 0, safeViewport.height),
    };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!enabled || event.button !== 0) return;

    const target = event.target;
    if (
      target instanceof HTMLElement &&
      target.closest('[data-area-selection-preview="true"]')
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const point = getPoint(event);
    if (!point) return;

    cancelTrimInteraction();
    startPointRef.current = point;
    setIsSelecting(true);
    setSelectionRect({ x: point.x, y: point.y, width: 0, height: 0 });
    setConfirmedRect(null);
    setClippedImageSelection(null);

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Selection still works with React pointer events without capture.
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!enabled || !isSelecting || !startPointRef.current) return;

    event.preventDefault();
    event.stopPropagation();

    const point = getPoint(event);
    if (!point) return;

    setSelectionRect(
      normalizeRect(
        startPointRef.current.x,
        startPointRef.current.y,
        point.x,
        point.y,
      ),
    );
  };

  const finishSelection = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!enabled || !isSelecting) return;

    event.preventDefault();
    event.stopPropagation();
    setIsSelecting(false);
    startPointRef.current = null;

    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Capture may already be released.
    }

    const rect = selectionRect;
    if (
      !rect ||
      rect.width < MIN_CAPTURE_SIZE ||
      rect.height < MIN_CAPTURE_SIZE ||
      !canvas
    ) {
      setSelectionRect(null);
      setConfirmedRect(null);
      setClippedImageSelection(null);
      return;
    }

    const nextRect = constrainRectToViewport(
      rect,
      safeViewport.width,
      safeViewport.height,
    );
    const selectionId = createSelectionId();
    setConfirmedRect(nextRect);
    updateClippedImage(nextRect, selectionId);
  };

  const startTrim = (
    event: React.PointerEvent<HTMLDivElement>,
    handle: TrimHandle,
  ) => {
    if (!confirmedRect || !canvas || event.button !== 0) return;

    event.preventDefault();
    event.stopPropagation();
    cancelTrimInteraction();

    const pointerId = event.pointerId;
    const pointerTarget = event.currentTarget;
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const startRect = { ...confirmedRect };
    const selectionId = clippedImageSelection?.id ?? createSelectionId();
    let latestRect = startRect;
    let finished = false;
    setIsTrimming(true);

    try {
      pointerTarget.setPointerCapture(pointerId);
    } catch {
      // Window events remain available when capture is unsupported.
    }

    const setNextRect = (clientX: number, clientY: number) => {
      latestRect = trimRectFromPointer({
        handle,
        startRect,
        deltaX: clientX - startClientX,
        deltaY: clientY - startClientY,
        viewportWidth: safeViewport.width,
        viewportHeight: safeViewport.height,
      });
      setConfirmedRect(latestRect);
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      moveEvent.preventDefault();
      setNextRect(moveEvent.clientX, moveEvent.clientY);
    };

    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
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

    const handlePointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      upEvent.preventDefault();
      setNextRect(upEvent.clientX, upEvent.clientY);
      cleanup();
      trimCleanupRef.current = null;
      setIsTrimming(false);
      updateClippedImage(latestRect, selectionId);
    };

    const handlePointerCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return;
      cleanup();
      trimCleanupRef.current = null;
      setConfirmedRect(startRect);
      setIsTrimming(false);
    };

    const handleWindowBlur = () => {
      cleanup();
      trimCleanupRef.current = null;
      setConfirmedRect(startRect);
      setIsTrimming(false);
    };

    trimCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handlePointerMove, {
      passive: false,
    });
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("blur", handleWindowBlur);
  };

  const activeRect = confirmedRect ?? selectionRect;

  /*
   * While area-selection mode is on, this layer covers the whole page (to
   * catch a pointerdown starting a new selection anywhere) and sits above
   * PdfImageAnnotationLayer, which is what actually accepts a dropped clip.
   * That means it also has to accept the drop itself - otherwise, on every
   * page but the one true "source" pane the old single-source design used to
   * carve out, this layer would silently swallow the drop and nothing would
   * ever get pasted.
   */
  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!enabled || !clippedImageSelection) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (!enabled || !clippedImageSelection) return;

    const transferredId = event.dataTransfer.getData(
      "application/pdf-analyzer-clipped-image",
    );
    if (transferredId && transferredId !== clippedImageSelection.id) return;

    event.preventDefault();
    event.stopPropagation();

    if (safeViewport.width <= 0 || safeViewport.height <= 0) return;

    const containerRect = event.currentTarget.getBoundingClientRect();
    const placement = computeClippedImageDropRect({
      clip: clippedImageSelection,
      clientX: event.clientX,
      clientY: event.clientY,
      containerLeft: containerRect.left,
      containerTop: containerRect.top,
      viewportWidth: safeViewport.width,
      viewportHeight: safeViewport.height,
    });

    addImageAnnotation({
      id: createImageAnnotationId(),
      pane,
      page: pageNumber,
      ...placement,
      imageDataUrl: clippedImageSelection.imageDataUrl,
      sourcePane: clippedImageSelection.sourcePane,
      sourcePage: clippedImageSelection.sourcePage,
    });
  };

  const renderTrimHandles = () => {
    if (!confirmedRect) return null;

    const handles: TrimHandle[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

    return handles.map((handle) => (
      <div
        key={handle}
        className={`pdf-area-trim-handle trim-${handle}`}
        data-area-trim-handle="true"
        title={getHandleTitle(handle)}
        role="button"
        aria-label={getHandleTitle(handle)}
        onPointerDown={(pointerEvent) => startTrim(pointerEvent, handle)}
      />
    ));
  };

  return (
    <div
      ref={layerRef}
      className={
        enabled ? "pdf-area-selection-layer active" : "pdf-area-selection-layer"
      }
      style={{
        position: "absolute",
        inset: 0,
        width: `${safeViewport.width}px`,
        height: `${safeViewport.height}px`,
        zIndex: enabled ? 60 : 28,
        pointerEvents: enabled ? "auto" : "none",
        cursor: enabled ? "crosshair" : "default",
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishSelection}
      onPointerCancel={finishSelection}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {activeRect && (
        <div
          data-area-selection-preview="true"
          className={
            confirmedRect
              ? "pdf-area-selection-rect confirmed pdf-area-selection-preview"
              : "pdf-area-selection-rect"
          }
          draggable={Boolean(
            confirmedRect && clippedImageSelection && !isTrimming,
          )}
          onPointerDown={(pointerEvent) => {
            if (!confirmedRect || !clippedImageSelection) return;
            pointerEvent.stopPropagation();
          }}
          onDragStart={(dragEvent) => {
            if (!confirmedRect || !clippedImageSelection || isTrimming) {
              dragEvent.preventDefault();
              return;
            }

            dragEvent.stopPropagation();
            dragEvent.dataTransfer.effectAllowed = "copy";
            dragEvent.dataTransfer.setData(
              "application/pdf-analyzer-clipped-image",
              clippedImageSelection.id,
            );
            dragEvent.dataTransfer.setData(
              "text/plain",
              clippedImageSelection.id,
            );
          }}
          title={
            confirmedRect
              ? "中央をドラッグで貼り付け / 四辺をドラッグでトリミング"
              : "範囲選択中"
          }
          style={{
            position: "absolute",
            left: `${activeRect.x}px`,
            top: `${activeRect.y}px`,
            width: `${activeRect.width}px`,
            height: `${activeRect.height}px`,
            border: confirmedRect ? "2px solid #f59e0b" : "2px dashed #60a5fa",
            background: confirmedRect
              ? "rgba(245, 158, 11, 0.18)"
              : "rgba(96, 165, 250, 0.14)",
            boxSizing: "border-box",
            pointerEvents: confirmedRect ? "auto" : "none",
            cursor: confirmedRect ? "grab" : "crosshair",
          }}
        >
          {renderTrimHandles()}
        </div>
      )}
    </div>
  );
}
