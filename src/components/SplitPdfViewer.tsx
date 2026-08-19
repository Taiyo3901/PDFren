import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sidebar } from "./Sidebar";
import { PdfPane, type PdfPaneZoomPreview } from "./PdfPane";
import { useViewerStore } from "../store/viewerStore";
import { useHighlightStore } from "../store/highlightStore";
import { usePdfSourceStore } from "../store/pdfSourceStore";
import { usePdfTextBoxStore } from "../store/pdfTextBoxStore";
import { usePdfDrawingStore } from "../store/pdfDrawingStore";
import { usePdfCreationStore } from "../store/pdfCreationStore";
import { usePdfImageAnnotationStore } from "../store/pdfImageAnnotationStore";
import { loadPdfBytesFromUrl } from "../pdf/loadPdfBytesFromUrl";
import type {
  FormulaCandidate,
  OutlineItem,
  PaneId,
  PdfTextItem,
} from "../types/pdf";
import { extractFormulaCandidates } from "../pdf/formula";
import { extractOutlineItems } from "../pdf/outline";
import {
  buildUrlFileKey,
  loadPaneSession,
  savePaneSession,
} from "../pdf/sessionPersistence";

type TextItemsByPane = {
  left: PdfTextItem[];
  right: PdfTextItem[];
};

type ZoomPreviewByPane = Record<PaneId, PdfPaneZoomPreview | null>;
type TimerByPane = Record<PaneId, number | null>;
type RequestByPane = Record<PaneId, number | null>;
type ScaleByPane = Record<PaneId, number>;

const MIN_ZOOM_SCALE = 0.25;
const MAX_ZOOM_SCALE = 6;
const WHEEL_ZOOM_FACTOR = 1.05;
const KEYBOARD_ZOOM_FACTOR = 1.1;
const WHEEL_ZOOM_COMMIT_DELAY_MS = 90;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;

  const tagName = target.tagName.toLowerCase();

  return (
    tagName === "input" ||
    tagName === "textarea" ||
    tagName === "select" ||
    target.isContentEditable
  );
}

function getPdfTitleFromUrl(url: string): string {
  try {
    const decoded = decodeURI(url);
    const last = decoded.split(/[\\/]/).pop();

    if (last && last.toLowerCase().endsWith(".pdf")) {
      return last;
    }

    return "URL PDF";
  } catch {
    return "URL PDF";
  }
}

function clampScale(scale: number): number {
  return Number(
    Math.min(MAX_ZOOM_SCALE, Math.max(MIN_ZOOM_SCALE, scale)).toFixed(3),
  );
}

function createEmptyZoomPreviewState(): ZoomPreviewByPane {
  return {
    left: null,
    right: null,
  };
}

export function SplitPdfViewer() {
  const loadPdf = useViewerStore((state) => state.loadPdf);
  const panes = useViewerStore((state) => state.panes);
  const setUserScale = useViewerStore((state) => state.setUserScale);
  const jumpToPage = useViewerStore((state) => state.jumpToPage);
  const swapPanes = useViewerStore((state) => state.swapPanes);

  const setPdfBytes = usePdfSourceStore((state) => state.setPdfBytes);
  const swapPdfBytes = usePdfSourceStore((state) => state.swapPdfBytes);
  const fileKeyByPane = usePdfSourceStore((state) => state.fileKeyByPane);
  const setFileKey = usePdfSourceStore((state) => state.setFileKey);
  const swapPaneTextBoxes = usePdfTextBoxStore(
    (state) => state.swapPaneTextBoxes,
  );
  const textBoxes = usePdfTextBoxStore((state) => state.textBoxes);
  const restorePaneTextBoxes = usePdfTextBoxStore(
    (state) => state.restorePaneTextBoxes,
  );
  const swapPaneStrokes = usePdfDrawingStore((state) => state.swapPaneStrokes);
  const drawStrokes = usePdfDrawingStore((state) => state.strokes);
  const restorePaneStrokes = usePdfDrawingStore(
    (state) => state.restorePaneStrokes,
  );
  const swapBlankPane = usePdfCreationStore((state) => state.swapBlankPane);
  const swapPaneImageAnnotations = usePdfImageAnnotationStore(
    (state) => state.swapPaneImageAnnotations,
  );
  const imageAnnotations = usePdfImageAnnotationStore(
    (state) => state.imageAnnotations,
  );
  const restorePaneImageAnnotations = usePdfImageAnnotationStore(
    (state) => state.restorePaneImageAnnotations,
  );

  const clearOutlineHighlight = useHighlightStore(
    (state) => state.clearOutlineHighlight,
  );
  const clearHighlight = useHighlightStore((state) => state.clearHighlight);

  const appRootRef = useRef<HTMLDivElement | null>(null);
  const viewerAreaRef = useRef<HTMLElement | null>(null);
  const keyboardZoomFrameRef = useRef<number | null>(null);
  const zoomRequestIdRef = useRef(0);
  const zoomCommitTimerRef = useRef<TimerByPane>({
    left: null,
    right: null,
  });
  const pendingZoomRequestIdRef = useRef<RequestByPane>({
    left: null,
    right: null,
  });
  const zoomTargetRef = useRef<ScaleByPane>({
    left: panes.left.userScale,
    right: panes.right.userScale,
  });

  const [debugTextLayer, setDebugTextLayer] = useState(false);
  const [splitRatio, setSplitRatio] = useState(50);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(true);
  const [activePane, setActivePane] = useState<PaneId>("left");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoomPreviewByPane, setZoomPreviewByPane] = useState<ZoomPreviewByPane>(
    createEmptyZoomPreviewState,
  );
  const [textItemsByPane, setTextItemsByPane] = useState<TextItemsByPane>({
    left: [],
    right: [],
  });

  const hasLeftPdf = Boolean(panes.left.pdfUrl);
  const hasRightPdf = Boolean(panes.right.pdfUrl);
  const isSplitMode = hasLeftPdf && hasRightPdf;
  const canUseFullscreen = (hasLeftPdf || hasRightPdf) && !isSplitMode;

  useEffect(() => {
    if (pendingZoomRequestIdRef.current.left === null) {
      zoomTargetRef.current.left = panes.left.userScale;
    }

    if (pendingZoomRequestIdRef.current.right === null) {
      zoomTargetRef.current.right = panes.right.userScale;
    }
  }, [panes.left.userScale, panes.right.userScale]);

  const clearZoomCommitTimer = useCallback((pane: PaneId) => {
    const timer = zoomCommitTimerRef.current[pane];

    if (timer !== null) {
      window.clearTimeout(timer);
      zoomCommitTimerRef.current[pane] = null;
    }
  }, []);

  const cancelPaneZoomPreview = useCallback(
    (pane: PaneId) => {
      clearZoomCommitTimer(pane);
      pendingZoomRequestIdRef.current[pane] = null;
      zoomTargetRef.current[pane] =
        useViewerStore.getState().panes[pane].userScale;

      setZoomPreviewByPane((current) => {
        if (current[pane] === null) return current;

        return {
          ...current,
          [pane]: null,
        };
      });
    },
    [clearZoomCommitTimer],
  );

  const cancelAllZoomPreviews = useCallback(() => {
    clearZoomCommitTimer("left");
    clearZoomCommitTimer("right");

    pendingZoomRequestIdRef.current.left = null;
    pendingZoomRequestIdRef.current.right = null;

    const currentPanes = useViewerStore.getState().panes;
    zoomTargetRef.current.left = currentPanes.left.userScale;
    zoomTargetRef.current.right = currentPanes.right.userScale;

    setZoomPreviewByPane(createEmptyZoomPreviewState());
  }, [clearZoomCommitTimer]);

  useEffect(() => {
    return () => {
      clearZoomCommitTimer("left");
      clearZoomCommitTimer("right");

      if (keyboardZoomFrameRef.current !== null) {
        window.cancelAnimationFrame(keyboardZoomFrameRef.current);
      }
    };
  }, [clearZoomCommitTimer]);

  const getEffectivePane = useCallback((): PaneId | null => {
    if (panes[activePane]?.pdfUrl) return activePane;
    if (panes.left.pdfUrl) return "left";
    if (panes.right.pdfUrl) return "right";
    return null;
  }, [activePane, panes]);

  const applyScaleNextFrame = useCallback(
    (pane: PaneId, targetScale: number) => {
      cancelPaneZoomPreview(pane);

      if (keyboardZoomFrameRef.current !== null) {
        window.cancelAnimationFrame(keyboardZoomFrameRef.current);
      }

      const safeTargetScale = clampScale(targetScale);
      zoomTargetRef.current[pane] = safeTargetScale;

      keyboardZoomFrameRef.current = window.requestAnimationFrame(() => {
        setUserScale(pane, safeTargetScale);
        keyboardZoomFrameRef.current = null;
      });
    },
    [cancelPaneZoomPreview, setUserScale],
  );

  const scheduleWheelZoomCommit = useCallback(
    (pane: PaneId, requestId: number, targetScale: number) => {
      clearZoomCommitTimer(pane);

      zoomCommitTimerRef.current[pane] = window.setTimeout(() => {
        if (pendingZoomRequestIdRef.current[pane] !== requestId) {
          return;
        }

        /*
         * PdfPane keeps its internal CSS preview until it observes the real
         * target scale. We therefore update the store only once, after wheel
         * input settles, and let PdfPane remove the preview in the same layout
         * phase as the real viewport change. This avoids a blank frame while
         * preserving the pointer anchor until PdfPage completes rendering.
         */
        setUserScale(pane, targetScale);
        zoomCommitTimerRef.current[pane] = null;
      }, WHEEL_ZOOM_COMMIT_DELAY_MS);
    },
    [clearZoomCommitTimer, setUserScale],
  );

  const handleZoomPreviewCommitted = useCallback(
    (pane: PaneId, requestId: number) => {
      if (pendingZoomRequestIdRef.current[pane] !== requestId) {
        return;
      }

      clearZoomCommitTimer(pane);
      pendingZoomRequestIdRef.current[pane] = null;
      zoomTargetRef.current[pane] =
        useViewerStore.getState().panes[pane].userScale;

      setZoomPreviewByPane((current) => {
        const preview = current[pane];

        if (!preview || preview.requestId !== requestId) {
          return current;
        }

        return {
          ...current,
          [pane]: null,
        };
      });
    },
    [clearZoomCommitTimer],
  );

  const toggleFullscreen = useCallback(() => {
    const viewerArea = viewerAreaRef.current;

    if (!viewerArea) return;

    cancelAllZoomPreviews();

    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }

    if (!canUseFullscreen) return;

    void viewerArea.requestFullscreen?.().catch((error) => {
      console.warn("[SplitPdfViewer] fullscreen request failed", error);
    });
  }, [canUseFullscreen, cancelAllZoomPreviews]);

  const moveActivePanePage = useCallback(
    (delta: number) => {
      const effectivePane = getEffectivePane();

      if (!effectivePane) return;

      const current = panes[effectivePane];
      const proposedPage = current.pageNumber + delta;
      const nextPage =
        current.totalPages > 0
          ? Math.min(Math.max(1, proposedPage), current.totalPages)
          : Math.max(1, proposedPage);

      cancelPaneZoomPreview(effectivePane);
      jumpToPage(effectivePane, nextPage);
      setActivePane(effectivePane);
    },
    [cancelPaneZoomPreview, getEffectivePane, jumpToPage, panes],
  );

  useEffect(() => {
    const handleFullscreenChange = () => {
      const viewerArea = viewerAreaRef.current;
      setIsFullscreen(document.fullscreenElement === viewerArea);
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);

    return () =>
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const pdfParam = params.get("pdf");

    if (
      typeof pdfParam !== "string" ||
      pdfParam.length === 0 ||
      panes.left.pdfUrl
    ) {
      return;
    }

    const title = getPdfTitleFromUrl(pdfParam);
    loadPdf("left", pdfParam, title);
    setFileKey("left", buildUrlFileKey(pdfParam));

    void loadPdfBytesFromUrl(pdfParam)
      .then((bytes) => {
        if (!cancelled) setPdfBytes("left", bytes);
      })
      .catch((error) =>
        console.warn("[SplitPdfViewer] URL PDF bytes load failed", error),
      );

    return () => {
      cancelled = true;
    };
  }, [loadPdf, panes.left.pdfUrl, setPdfBytes, setFileKey]);

  /*
   * Once a pane's page count is known, restore the last saved page/zoom/
   * annotations for this exact file (matched by name+size, or by URL for
   * extension-redirected PDFs). Each fileKey is only ever restored once per
   * load, tracked in restoredFileKeyRef, so it does not fight further user
   * edits on every re-render.
   */
  const restoredFileKeyRef = useRef<Partial<Record<PaneId, string>>>({});

  useEffect(() => {
    (["left", "right"] as const).forEach((pane) => {
      const fileKey = fileKeyByPane[pane];
      const totalPages = panes[pane].totalPages;

      if (!fileKey || totalPages <= 0) return;
      if (restoredFileKeyRef.current[pane] === fileKey) return;

      restoredFileKeyRef.current[pane] = fileKey;
      const session = loadPaneSession(fileKey);
      if (!session) return;

      setUserScale(pane, session.userScale);
      jumpToPage(pane, session.pageNumber);
      restorePaneTextBoxes(pane, session.textBoxes);
      restorePaneStrokes(pane, session.strokes);
      restorePaneImageAnnotations(pane, session.imageAnnotations);
    });
  }, [
    fileKeyByPane,
    panes,
    setUserScale,
    jumpToPage,
    restorePaneTextBoxes,
    restorePaneStrokes,
    restorePaneImageAnnotations,
  ]);

  /*
   * Debounced auto-save: whenever page/zoom/annotations change for a pane
   * with a known fileKey, persist that pane's session shortly after things
   * settle, so closing the tab does not silently discard work.
   */
  const autoSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }

    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;

      (["left", "right"] as const).forEach((pane) => {
        const fileKey = fileKeyByPane[pane];
        if (!fileKey) return;
        if (restoredFileKeyRef.current[pane] !== fileKey) return;

        savePaneSession(fileKey, {
          pageNumber: panes[pane].pageNumber,
          userScale: panes[pane].userScale,
          textBoxes: textBoxes.filter((box) => box.pane === pane),
          strokes: drawStrokes.filter((stroke) => stroke.pane === pane),
          imageAnnotations: imageAnnotations.filter(
            (annotation) => annotation.pane === pane,
          ),
        });
      });
    }, 1000);

    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [fileKeyByPane, panes, textBoxes, drawStrokes, imageAnnotations]);

  useEffect(() => {
    const root = appRootRef.current;

    if (!root) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;

      if (!(target instanceof Element)) return;

      const paneId = target
        .closest("[data-pane-id]")
        ?.getAttribute("data-pane-id");

      if (paneId === "left" || paneId === "right") {
        setActivePane(paneId);
      }
    };

    root.addEventListener("pointerdown", handlePointerDown);

    return () => root.removeEventListener("pointerdown", handlePointerDown);
  }, []);

  useEffect(() => {
    const root = appRootRef.current;

    if (!root) return;

    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;

      event.preventDefault();
      event.stopPropagation();

      const target = event.target;

      if (!(target instanceof Element)) return;

      const paneId = target
        .closest("[data-pane-id]")
        ?.getAttribute("data-pane-id");

      if (paneId !== "left" && paneId !== "right") return;

      clearHighlight();
      clearOutlineHighlight();

      const currentTargetScale = zoomTargetRef.current[paneId];
      const zoomFactor =
        event.deltaY < 0 ? WHEEL_ZOOM_FACTOR : 1 / WHEEL_ZOOM_FACTOR;
      const nextScale = clampScale(currentTargetScale * zoomFactor);

      if (Math.abs(nextScale - currentTargetScale) < 0.0005) {
        return;
      }

      const requestId = ++zoomRequestIdRef.current;
      const preview: PdfPaneZoomPreview = {
        requestId,
        baseScale: panes[paneId].userScale,
        targetScale: nextScale,
        clientX: event.clientX,
        clientY: event.clientY,
      };

      zoomTargetRef.current[paneId] = nextScale;
      pendingZoomRequestIdRef.current[paneId] = requestId;

      setZoomPreviewByPane((current) => ({
        ...current,
        [paneId]: preview,
      }));

      scheduleWheelZoomCommit(paneId, requestId, nextScale);
      setActivePane(paneId);
    };

    root.addEventListener("wheel", handleWheel, {
      passive: false,
      capture: true,
    });

    return () => root.removeEventListener("wheel", handleWheel, true);
  }, [clearHighlight, clearOutlineHighlight, panes, scheduleWheelZoomCommit]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) {
        if (event.key === "Escape") {
          if (isFullscreen) {
            event.preventDefault();
            event.stopPropagation();
            void document.exitFullscreen();
            return;
          }

          (event.target as HTMLElement).blur();
        }

        return;
      }

      const effectivePane = getEffectivePane();
      const isCtrlOrMeta = event.ctrlKey || event.metaKey;
      const prevent = () => {
        event.preventDefault();
        event.stopPropagation();
      };

      if (isFullscreen) {
        if (event.key === "Escape") {
          prevent();
          void document.exitFullscreen();
          return;
        }

        if (event.key === "Enter" || event.key === "ArrowDown") {
          prevent();
          clearHighlight();
          clearOutlineHighlight();
          moveActivePanePage(1);
          return;
        }

        if (event.key === "Backspace" || event.key === "ArrowUp") {
          prevent();
          clearHighlight();
          clearOutlineHighlight();
          moveActivePanePage(-1);
          return;
        }
      }

      if (isCtrlOrMeta && event.key.toLowerCase() === "f") {
        prevent();
        clearOutlineHighlight();
        setIsSidebarCollapsed(false);
        window.setTimeout(
          () => window.dispatchEvent(new CustomEvent("pdf-viewer-open-search")),
          0,
        );
        return;
      }

      if (!effectivePane) return;

      const current = panes[effectivePane];

      if (
        isCtrlOrMeta &&
        (event.key === "+" || event.key === "=" || event.code === "Equal")
      ) {
        prevent();
        clearHighlight();
        clearOutlineHighlight();
        applyScaleNextFrame(
          effectivePane,
          current.userScale * KEYBOARD_ZOOM_FACTOR,
        );
        setActivePane(effectivePane);
        return;
      }

      if (isCtrlOrMeta && (event.key === "-" || event.code === "Minus")) {
        prevent();
        clearHighlight();
        clearOutlineHighlight();
        applyScaleNextFrame(
          effectivePane,
          current.userScale / KEYBOARD_ZOOM_FACTOR,
        );
        setActivePane(effectivePane);
        return;
      }

      if (isCtrlOrMeta && event.key === "0") {
        prevent();
        clearHighlight();
        clearOutlineHighlight();
        applyScaleNextFrame(effectivePane, 1);
        setActivePane(effectivePane);
        return;
      }

      if (isCtrlOrMeta && event.key === "1") {
        prevent();
        clearHighlight();
        clearOutlineHighlight();
        applyScaleNextFrame(effectivePane, 1.25);
        setActivePane(effectivePane);
        return;
      }

      if (isCtrlOrMeta && event.key === "2") {
        prevent();
        clearHighlight();
        clearOutlineHighlight();
        applyScaleNextFrame(effectivePane, 1.5);
        setActivePane(effectivePane);
        return;
      }

      if (
        event.key === "PageDown" ||
        event.key === "ArrowRight" ||
        event.key === " "
      ) {
        prevent();
        clearHighlight();
        clearOutlineHighlight();
        cancelPaneZoomPreview(effectivePane);

        const nextPage =
          current.totalPages > 0
            ? Math.min(current.totalPages, current.pageNumber + 1)
            : current.pageNumber + 1;

        jumpToPage(effectivePane, nextPage);
        setActivePane(effectivePane);
        return;
      }

      if (event.key === "PageUp" || event.key === "ArrowLeft") {
        prevent();
        clearHighlight();
        clearOutlineHighlight();
        cancelPaneZoomPreview(effectivePane);
        jumpToPage(effectivePane, Math.max(1, current.pageNumber - 1));
        setActivePane(effectivePane);
        return;
      }

      if (event.key === "Home") {
        prevent();
        clearHighlight();
        clearOutlineHighlight();
        cancelPaneZoomPreview(effectivePane);
        jumpToPage(effectivePane, 1);
        setActivePane(effectivePane);
        return;
      }

      if (event.key === "End") {
        prevent();
        clearHighlight();
        clearOutlineHighlight();
        cancelPaneZoomPreview(effectivePane);

        if (current.totalPages > 0) {
          jumpToPage(effectivePane, current.totalPages);
          setActivePane(effectivePane);
        }
        return;
      }

      if (event.key.toLowerCase() === "s") {
        prevent();
        clearHighlight();
        clearOutlineHighlight();
        cancelAllZoomPreviews();
        swapPanes();
        swapPdfBytes();
        swapPaneTextBoxes();
        swapPaneStrokes();
        swapBlankPane();
        swapPaneImageAnnotations();
        return;
      }

      if (event.key.toLowerCase() === "d") {
        prevent();
        clearHighlight();
        setDebugTextLayer((value) => !value);
        return;
      }

      if (event.key === "Escape") {
        prevent();
        cancelAllZoomPreviews();
        clearHighlight();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);

    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [
    applyScaleNextFrame,
    cancelAllZoomPreviews,
    cancelPaneZoomPreview,
    panes,
    getEffectivePane,
    jumpToPage,
    swapPanes,
    swapPdfBytes,
    swapPaneTextBoxes,
    swapPaneStrokes,
    swapBlankPane,
    swapPaneImageAnnotations,
    clearHighlight,
    clearOutlineHighlight,
    isFullscreen,
    moveActivePanePage,
  ]);

  const handleTextItems = useCallback(
    (pane: PaneId, page: number, items: PdfTextItem[]) => {
      setTextItemsByPane((previous) => {
        const filtered = previous[pane].filter((item) => item.page !== page);

        return {
          ...previous,
          [pane]: [...filtered, ...items],
        };
      });
    },
    [],
  );

  const visiblePanes: PaneId[] = useMemo(() => {
    if (hasLeftPdf && hasRightPdf) return ["left", "right"];
    if (hasLeftPdf) return ["left"];
    if (hasRightPdf) return ["right"];
    return [];
  }, [hasLeftPdf, hasRightPdf]);

  const formulas = useMemo<FormulaCandidate[]>(() => {
    const result: FormulaCandidate[] = [];

    if (hasLeftPdf) {
      result.push(
        ...extractFormulaCandidates(
          "left",
          panes.left.pageNumber,
          textItemsByPane.left,
        ),
      );
    }

    if (hasRightPdf) {
      result.push(
        ...extractFormulaCandidates(
          "right",
          panes.right.pageNumber,
          textItemsByPane.right,
        ),
      );
    }

    return result;
  }, [
    hasLeftPdf,
    hasRightPdf,
    panes.left.pageNumber,
    panes.right.pageNumber,
    textItemsByPane.left,
    textItemsByPane.right,
  ]);

  const outlineItems = useMemo<OutlineItem[]>(() => {
    return [
      ...extractOutlineItems("left", textItemsByPane.left),
      ...extractOutlineItems("right", textItemsByPane.right),
    ].sort((a, b) => {
      if (a.pane !== b.pane) return a.pane === "left" ? -1 : 1;
      if (a.page !== b.page) return a.page - b.page;
      return a.rect.y - b.rect.y;
    });
  }, [textItemsByPane.left, textItemsByPane.right]);

  const handleDividerPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    clearHighlight();
    clearOutlineHighlight();
    cancelAllZoomPreviews();

    const viewerArea = viewerAreaRef.current;

    if (!viewerArea) return;

    const rect = viewerArea.getBoundingClientRect();

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const x = moveEvent.clientX - rect.left;
      const ratio = (x / rect.width) * 100;
      const clamped = Math.min(82, Math.max(18, ratio));
      setSplitRatio(Number(clamped.toFixed(1)));
    };

    const handlePointerUp = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
  };

  const resetDivider = () => {
    clearHighlight();
    clearOutlineHighlight();
    cancelAllZoomPreviews();
    setSplitRatio(50);
  };

  const renderedPaneNodes = visiblePanes.flatMap((pane, index) => {
    const nodes: ReactNode[] = [];

    if (isSplitMode && index > 0) {
      nodes.push(
        <div
          key="split-divider"
          className="split-divider"
          onPointerDown={handleDividerPointerDown}
          onDoubleClick={resetDivider}
          title="ドラッグで左右幅調整 / ダブルクリックで50:50"
        />,
      );
    }

    nodes.push(
      <PdfPane
        key={pane}
        pane={pane}
        debugTextLayer={debugTextLayer}
        isActive={isFullscreen ? activePane === pane : false}
        fullscreenMode={isFullscreen}
        zoomPreview={zoomPreviewByPane[pane]}
        onZoomPreviewCommitted={handleZoomPreviewCommitted}
        onTextItems={handleTextItems}
      />,
    );

    return nodes;
  });

  return (
    <div
      ref={appRootRef}
      className={[
        "app-layout",
        isSidebarCollapsed ? "sidebar-collapsed" : "sidebar-expanded",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Sidebar
        formulas={formulas}
        outlineItems={outlineItems}
        textItemsByPane={textItemsByPane}
        debugTextLayer={debugTextLayer}
        isFullscreen={isFullscreen}
        canUseFullscreen={canUseFullscreen}
        collapsed={isSidebarCollapsed}
        onToggleSidebar={() => {
          clearOutlineHighlight();
          setIsSidebarCollapsed(true);
        }}
        onToggleDebugTextLayer={() => {
          clearHighlight();
          setDebugTextLayer((value) => !value);
        }}
        onToggleFullscreen={toggleFullscreen}
      />

      <main
        ref={viewerAreaRef}
        className={
          isSplitMode
            ? isFullscreen
              ? "viewer-area split-mode fullscreen-mode"
              : "viewer-area split-mode"
            : isFullscreen
              ? "viewer-area single-mode fullscreen-mode"
              : "viewer-area single-mode"
        }
        style={
          isSplitMode
            ? {
                gridTemplateColumns: `minmax(0, ${splitRatio}fr) 8px minmax(0, ${
                  100 - splitRatio
                }fr)`,
              }
            : undefined
        }
      >
        {visiblePanes.length === 0 && (
          <div className="no-pdf-message">PDFを読み込んでください</div>
        )}

        {renderedPaneNodes}
      </main>
    </div>
  );
}
