import { useEffect, useMemo, useRef } from "react";
import type { PaneId, PdfPageViewportInfo, PdfTextBox } from "../types/pdf";
import { usePdfTextBoxStore } from "../store/pdfTextBoxStore";
import {
  getAnnotationViewport,
  setAnnotationViewport,
} from "../pdf/annotationViewportRegistry";

type ResizeDirection = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const RESIZE_HANDLES: { direction: ResizeDirection; cursor: string }[] = [
  { direction: "nw", cursor: "nwse-resize" },
  { direction: "n", cursor: "ns-resize" },
  { direction: "ne", cursor: "nesw-resize" },
  { direction: "e", cursor: "ew-resize" },
  { direction: "se", cursor: "nwse-resize" },
  { direction: "s", cursor: "ns-resize" },
  { direction: "sw", cursor: "nesw-resize" },
  { direction: "w", cursor: "ew-resize" },
];

type TextBoxLayerProps = {
  pane: PaneId;
  pageNumber: number;
  viewportWidth: number;
  viewportHeight: number;
};

type ViewportSize = {
  width: number;
  height: number;
};

const TEXTBOX_CLICK_SUPPRESS_MS = 500;
const DEFAULT_TEXTBOX_WIDTH = 220;
const DEFAULT_TEXTBOX_HEIGHT = 82;
const MIN_TEXTBOX_WIDTH = 72;
const MIN_TEXTBOX_HEIGHT = 34;
const VIEWPORT_CHANGE_EPSILON = 0.5;

function createTextBoxId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `textbox-${crypto.randomUUID()}`;
  }

  return `textbox-${Date.now()}-${Math.random().toString(36).slice(2)}`;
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

export function TextBoxLayer({
  pane,
  pageNumber,
  viewportWidth,
  viewportHeight,
}: TextBoxLayerProps) {
  const suppressBackgroundClickUntilRef = useRef(0);
  const interactionCleanupRef = useRef<(() => void) | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const pendingUpdateRef = useRef<{
    id: string;
    patch: Partial<PdfTextBox>;
  } | null>(null);

  const textBoxAddArmed = usePdfTextBoxStore((state) => state.textBoxAddArmed);
  const selectedTextBoxId = usePdfTextBoxStore(
    (state) => state.selectedTextBoxId,
  );
  const textBoxes = usePdfTextBoxStore((state) => state.textBoxes);
  const addTextBox = usePdfTextBoxStore((state) => state.addTextBox);
  const updateTextBox = usePdfTextBoxStore((state) => state.updateTextBox);
  const removeTextBox = usePdfTextBoxStore((state) => state.removeTextBox);
  const selectTextBox = usePdfTextBoxStore((state) => state.selectTextBox);
  const cancelTextBoxAdd = usePdfTextBoxStore(
    (state) => state.cancelTextBoxAdd,
  );
  const setViewportInfo = usePdfTextBoxStore((state) => state.setViewportInfo);
  const scalePageTextBoxes = usePdfTextBoxStore(
    (state) => state.scalePageTextBoxes,
  );

  const pageTextBoxes = useMemo(
    () =>
      textBoxes.filter((box) => box.pane === pane && box.page === pageNumber),
    [pageNumber, pane, textBoxes],
  );

  const safeViewport = getSafeViewportSize(viewportWidth, viewportHeight);

  const suppressBackgroundClick = () => {
    suppressBackgroundClickUntilRef.current =
      Date.now() + TEXTBOX_CLICK_SUPPRESS_MS;
  };

  const isBackgroundClickSuppressed = () =>
    Date.now() < suppressBackgroundClickUntilRef.current;

  const flushPendingUpdate = () => {
    if (animationFrameRef.current !== null) {
      window.cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }

    const pending = pendingUpdateRef.current;
    pendingUpdateRef.current = null;

    if (pending) {
      updateTextBox(pending.id, pending.patch);
    }
  };

  const scheduleUpdate = (id: string, patch: Partial<PdfTextBox>) => {
    pendingUpdateRef.current = { id, patch };

    if (animationFrameRef.current !== null) return;

    animationFrameRef.current = window.requestAnimationFrame(() => {
      animationFrameRef.current = null;
      const pending = pendingUpdateRef.current;
      pendingUpdateRef.current = null;

      if (pending) {
        updateTextBox(pending.id, pending.patch);
      }
    });
  };

  const finishInteraction = () => {
    const cleanup = interactionCleanupRef.current;
    interactionCleanupRef.current = null;
    cleanup?.();
    flushPendingUpdate();
  };

  useEffect(() => {
    return () => {
      finishInteraction();
    };
  }, []);

  /*
   * PdfPage commits its new viewport only after the back-buffer canvas has
   * completed. Scale all text boxes in one store action at that same commit.
   *
   * The baseline comes from the shared registry rather than a local ref, so it
   * follows the text boxes when the panes are swapped instead of rescaling
   * them against the viewport of the PDF that just left this pane.
   */
  useEffect(() => {
    if (safeViewport.width <= 0 || safeViewport.height <= 0) return;

    const nextViewport: PdfPageViewportInfo = {
      pane,
      page: pageNumber,
      width: safeViewport.width,
      height: safeViewport.height,
    };
    const baseline = getAnnotationViewport("textbox", pane, pageNumber);

    if (
      baseline &&
      (Math.abs(baseline.width - nextViewport.width) >
        VIEWPORT_CHANGE_EPSILON ||
        Math.abs(baseline.height - nextViewport.height) >
          VIEWPORT_CHANGE_EPSILON)
    ) {
      scalePageTextBoxes(
        pane,
        pageNumber,
        { pane, page: pageNumber, ...baseline },
        nextViewport,
      );
    } else if (!baseline) {
      setViewportInfo(nextViewport);
    }

    setAnnotationViewport("textbox", pane, pageNumber, nextViewport);
  }, [
    pageNumber,
    pane,
    safeViewport.height,
    safeViewport.width,
    scalePageTextBoxes,
    setViewportInfo,
  ]);

  useEffect(() => {
    const handleGlobalPointerDown = (event: PointerEvent) => {
      if (!selectedTextBoxId || isBackgroundClickSuppressed()) return;

      const target = event.target;
      if (!(target instanceof Element)) return;

      if (
        target.closest(".pdf-text-box") ||
        // Chrome surfaces: clicking a control that acts on the selected box
        // (its settings panel, the rail, a menu) must not deselect it first.
        target.closest(".panel") ||
        target.closest(".rail") ||
        target.closest(".app-bar") ||
        target.closest(".menu") ||
        target.closest(".pane-toolbar")
      ) {
        return;
      }

      selectTextBox(null);
    };

    window.addEventListener("pointerdown", handleGlobalPointerDown, true);

    return () => {
      window.removeEventListener("pointerdown", handleGlobalPointerDown, true);
    };
  }, [selectedTextBoxId, selectTextBox]);

  const handleLayerClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;

    if (isBackgroundClickSuppressed()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (!textBoxAddArmed) {
      selectTextBox(null);
      return;
    }

    if (safeViewport.width <= 0 || safeViewport.height <= 0) return;

    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.min(DEFAULT_TEXTBOX_WIDTH, safeViewport.width);
    const height = Math.min(DEFAULT_TEXTBOX_HEIGHT, safeViewport.height);
    const x = clamp(
      event.clientX - rect.left,
      0,
      Math.max(0, safeViewport.width - width),
    );
    const y = clamp(
      event.clientY - rect.top,
      0,
      Math.max(0, safeViewport.height - height),
    );

    addTextBox({
      id: createTextBoxId(),
      pane,
      page: pageNumber,
      x,
      y,
      width,
      height,
      text: "",
      fontSize: 15,
      color: "#000000",
      textAlign: "left",
      fontWeight: "normal",
      italic: false,
      underline: false,
      backgroundColor: "transparent",
      opacity: 1,
    });
  };

  const startMove = (
    event: React.PointerEvent<HTMLDivElement>,
    box: PdfTextBox,
  ) => {
    if (event.button !== 0) return;

    event.preventDefault();
    event.stopPropagation();
    finishInteraction();
    suppressBackgroundClick();
    selectTextBox(box.id);

    const pointerId = event.pointerId;
    const pointerTarget = event.currentTarget;
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const startX = box.x;
    const startY = box.y;
    let finished = false;

    try {
      pointerTarget.setPointerCapture(pointerId);
    } catch {
      // Continue with window pointer events when capture is unavailable.
    }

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
        // Pointer capture may already be released.
      }

      suppressBackgroundClick();
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;

      moveEvent.preventDefault();
      suppressBackgroundClick();
      scheduleUpdate(box.id, {
        x: clamp(
          startX + moveEvent.clientX - startClientX,
          0,
          Math.max(0, safeViewport.width - box.width),
        ),
        y: clamp(
          startY + moveEvent.clientY - startClientY,
          0,
          Math.max(0, safeViewport.height - box.height),
        ),
      });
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
    box: PdfTextBox,
    direction: ResizeDirection,
  ) => {
    if (event.button !== 0) return;

    event.preventDefault();
    event.stopPropagation();
    finishInteraction();
    suppressBackgroundClick();
    selectTextBox(box.id);

    const pointerId = event.pointerId;
    const pointerTarget = event.currentTarget;
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const startX = box.x;
    const startY = box.y;
    const startWidth = box.width;
    const startHeight = box.height;
    const affectsRight = direction.includes("e");
    const affectsLeft = direction.includes("w");
    const affectsBottom = direction.includes("s");
    const affectsTop = direction.includes("n");
    let finished = false;

    try {
      pointerTarget.setPointerCapture(pointerId);
    } catch {
      // Continue with window pointer events when capture is unavailable.
    }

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
        // Pointer capture may already be released.
      }

      suppressBackgroundClick();
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;

      moveEvent.preventDefault();
      suppressBackgroundClick();

      const dx = moveEvent.clientX - startClientX;
      const dy = moveEvent.clientY - startClientY;

      let nextX = startX;
      let nextY = startY;
      let nextWidth = startWidth;
      let nextHeight = startHeight;

      if (affectsRight) {
        const availableWidth = Math.max(0, safeViewport.width - startX);
        const minimumWidth = Math.min(MIN_TEXTBOX_WIDTH, availableWidth);
        nextWidth = clamp(startWidth + dx, minimumWidth, availableWidth);
      }

      if (affectsLeft) {
        const maxDx = startWidth - MIN_TEXTBOX_WIDTH;
        const minDx = -startX;
        const clampedDx = clamp(dx, minDx, Math.max(minDx, maxDx));
        nextX = startX + clampedDx;
        nextWidth = startWidth - clampedDx;
      }

      if (affectsBottom) {
        const availableHeight = Math.max(0, safeViewport.height - startY);
        const minimumHeight = Math.min(MIN_TEXTBOX_HEIGHT, availableHeight);
        nextHeight = clamp(startHeight + dy, minimumHeight, availableHeight);
      }

      if (affectsTop) {
        const maxDy = startHeight - MIN_TEXTBOX_HEIGHT;
        const minDy = -startY;
        const clampedDy = clamp(dy, minDy, Math.max(minDy, maxDy));
        nextY = startY + clampedDy;
        nextHeight = startHeight - clampedDy;
      }

      scheduleUpdate(box.id, {
        x: nextX,
        y: nextY,
        width: nextWidth,
        height: nextHeight,
      });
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

  return (
    <div
      className={textBoxAddArmed ? "text-box-layer active" : "text-box-layer"}
      style={{
        position: "absolute",
        inset: 0,
        width: `${safeViewport.width}px`,
        height: `${safeViewport.height}px`,
        zIndex: 30,
        pointerEvents: textBoxAddArmed ? "auto" : "none",
      }}
      onClick={handleLayerClick}
    >
      {pageTextBoxes.map((box) => {
        const selected = selectedTextBoxId === box.id;
        const hasText = box.text.trim().length > 0;
        const backgroundColor =
          box.backgroundColor && box.backgroundColor !== "transparent"
            ? box.backgroundColor
            : "transparent";

        return (
          <div
            key={box.id}
            className={selected ? "pdf-text-box selected" : "pdf-text-box"}
            style={{
              position: "absolute",
              pointerEvents: "auto",
              left: `${box.x}px`,
              top: `${box.y}px`,
              width: `${box.width}px`,
              height: `${box.height}px`,
              border: selected
                ? "1.5px solid var(--edge-accent, #4f8cff)"
                : !hasText
                  ? "1px dashed rgba(107, 114, 128, 0.6)"
                  : "none",
              boxShadow: selected
                ? "0 0 0 3px rgba(79, 140, 255, 0.16)"
                : "none",
              background: backgroundColor,
              opacity: box.opacity ?? 1,
              borderRadius: "2px",
              boxSizing: "border-box",
              overflow: "visible",
            }}
            onPointerDown={(pointerEvent) => {
              pointerEvent.stopPropagation();
              suppressBackgroundClick();
              selectTextBox(box.id);
            }}
            onClick={(clickEvent) => {
              clickEvent.stopPropagation();
              suppressBackgroundClick();
            }}
          >
            {selected && (
              <>
                {(["n", "s", "e", "w"] as const).map((edge) => (
                  <div
                    key={edge}
                    className={`pdf-text-box-move-frame pdf-text-box-move-frame-${edge}`}
                    onPointerDown={(pointerEvent) =>
                      startMove(pointerEvent, box)
                    }
                    title="ドラッグして移動"
                    role="button"
                    aria-label="テキストボックスを移動"
                  />
                ))}
                <button
                  type="button"
                  className="pdf-text-box-delete-button"
                  onPointerDown={(pointerEvent) => {
                    pointerEvent.stopPropagation();
                    suppressBackgroundClick();
                  }}
                  onClick={(clickEvent) => {
                    clickEvent.preventDefault();
                    clickEvent.stopPropagation();
                    suppressBackgroundClick();
                    removeTextBox(box.id);
                  }}
                  title="削除"
                  aria-label="テキストボックスを削除"
                >
                  ×
                </button>
              </>
            )}

            <textarea
              value={box.text}
              aria-label="PDFテキストボックス"
              style={{
                width: "100%",
                height: "100%",
                resize: "none",
                border: "none",
                outline: "none",
                background: "transparent",
                color: box.color || "#000000",
                opacity: 1,
                fontWeight: box.fontWeight === "bold" ? 700 : 500,
                fontStyle: box.italic ? "italic" : "normal",
                textDecorationLine: box.underline ? "underline" : "none",
                fontSize: `${box.fontSize}px`,
                lineHeight: "1.4",
                textAlign: box.textAlign ?? "left",
                padding: "4px",
                boxSizing: "border-box",
                overflow: "hidden",
                fontFamily:
                  "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
              }}
              onPointerDown={(pointerEvent) => {
                pointerEvent.stopPropagation();
                suppressBackgroundClick();
                selectTextBox(box.id);
              }}
              onClick={(clickEvent) => {
                clickEvent.stopPropagation();
                suppressBackgroundClick();
              }}
              onFocus={() => {
                suppressBackgroundClick();
                selectTextBox(box.id);
              }}
              onChange={(changeEvent) =>
                updateTextBox(box.id, { text: changeEvent.target.value })
              }
              onKeyDown={(keyEvent) => {
                if (keyEvent.key === "Escape") {
                  keyEvent.currentTarget.blur();
                  selectTextBox(null);
                  cancelTextBoxAdd();
                }

                if (
                  keyEvent.key === "Delete" &&
                  (keyEvent.ctrlKey || keyEvent.metaKey)
                ) {
                  keyEvent.preventDefault();
                  removeTextBox(box.id);
                }
              }}
            />

            {selected &&
              RESIZE_HANDLES.map(({ direction, cursor }) => (
                <div
                  key={direction}
                  className={`pdf-text-box-resize-handle pdf-text-box-resize-handle-${direction}`}
                  style={{ cursor }}
                  onPointerDown={(pointerEvent) =>
                    startResize(pointerEvent, box, direction)
                  }
                  title="ドラッグしてサイズ変更"
                  role="button"
                  aria-label={`テキストボックスのサイズを変更 (${direction})`}
                />
              ))}
          </div>
        );
      })}
    </div>
  );
}
