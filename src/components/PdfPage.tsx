import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { TextLayer } from "./TextLayer";
import { HighlightOverlay } from "./HighlightOverlay";
import { TextBoxLayer } from "./TextBoxLayer";
import { FreehandDrawLayer } from "./FreehandDrawLayer";
import { PdfAreaSelectionLayer } from "./PdfAreaSelectionLayer";
import { PdfImageAnnotationLayer } from "./PdfImageAnnotationLayer";
import type { PaneId, PdfTextItem } from "../types/pdf";
import { recordFontsForPage } from "../pdf/fontRegistry";

export type PdfPageRenderCompleteEvent = {
  pane: PaneId;
  pageNumber: number;
  scale: number;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
};

type PdfPageProps = {
  pane: PaneId;
  pdf: any;
  pageNumber: number;
  scale: number;
  debugTextLayer?: boolean;
  shouldRender?: boolean;
  renderTextLayer?: boolean;
  onTextItems?: (page: number, items: PdfTextItem[]) => void;
  onRenderComplete?: (event: PdfPageRenderCompleteEvent) => void;
};

type CanvasSlot = 0 | 1;

type CommittedRender = {
  slot: CanvasSlot;
  viewport: any;
  scale: number;
  generation: number;
  canvas: HTMLCanvasElement;
};

function isRenderingCancelledError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "RenderingCancelledException"
  );
}

function PdfPageComponent({
  pane,
  pdf,
  pageNumber,
  scale,
  debugTextLayer = false,
  shouldRender = true,
  renderTextLayer = true,
  onTextItems,
  onRenderComplete,
}: PdfPageProps) {
  const canvasARef = useRef<HTMLCanvasElement | null>(null);
  const canvasBRef = useRef<HTMLCanvasElement | null>(null);

  const renderTaskRef = useRef<any>(null);
  const renderGenerationRef = useRef(0);
  const activeCanvasSlotRef = useRef<CanvasSlot>(0);
  const onRenderCompleteRef = useRef(onRenderComplete);

  const [committedRender, setCommittedRender] =
    useState<CommittedRender | null>(null);
  const [textContent, setTextContent] = useState<any>(null);
  const [isRendering, setIsRendering] = useState(false);

  useEffect(() => {
    onRenderCompleteRef.current = onRenderComplete;
  }, [onRenderComplete]);

  /*
   * Notify the parent only after React has committed the viewport geometry and
   * the active back buffer as one state update. The callback is intentionally
   * read from a ref so a parent callback identity change does not retrigger it.
   */
  useLayoutEffect(() => {
    if (!committedRender) {
      return;
    }

    onRenderCompleteRef.current?.({
      pane,
      pageNumber,
      scale: committedRender.scale,
      width: committedRender.viewport.width,
      height: committedRender.viewport.height,
      canvas: committedRender.canvas,
    });
  }, [committedRender, pane, pageNumber]);

  /*
   * Text content is independent from zoom. It is loaded only for pages whose
   * text layer is currently required, avoiding extraction for every page at
   * initial document load.
   */
  useEffect(() => {
    let disposed = false;

    if (!shouldRender || !renderTextLayer) {
      setTextContent(null);
      return () => {
        disposed = true;
      };
    }

    async function loadTextContent() {
      try {
        const page = await pdf.getPage(pageNumber);
        const nextTextContent = await page.getTextContent({
          disableCombineTextItems: false,
          includeMarkedContent: false,
        } as any);

        if (!disposed) {
          setTextContent(nextTextContent);
        }
      } catch (error) {
        if (!disposed) {
          console.error(
            `[PdfPage ${pageNumber}] text extraction failed`,
            error
          );
        }
      }
    }

    setTextContent(null);
    void loadTextContent();

    return () => {
      disposed = true;
    };
  }, [pdf, pageNumber, renderTextLayer, shouldRender]);

  /*
   * Double-buffered PDF rendering:
   * - the visible canvas remains untouched while rendering;
   * - the requested scale is rendered into the hidden canvas;
   * - canvas slot and viewport geometry are committed together;
   * - only the task created by this effect may be cancelled by its cleanup.
   */
  useEffect(() => {
    let disposed = false;
    let localRenderTask: any = null;
    const generation = ++renderGenerationRef.current;

    if (!shouldRender) {
      setIsRendering(false);
      return () => {
        disposed = true;
      };
    }

    async function renderPage() {
      try {
        setIsRendering(true);

        const page = await pdf.getPage(pageNumber);

        if (disposed || generation !== renderGenerationRef.current) {
          return;
        }

        const nextViewport = page.getViewport({ scale });
        const nextSlot: CanvasSlot =
          activeCanvasSlotRef.current === 0 ? 1 : 0;
        const targetCanvas =
          nextSlot === 0 ? canvasARef.current : canvasBRef.current;

        if (!targetCanvas) {
          return;
        }

        const outputScale = Math.max(1, window.devicePixelRatio || 1);
        const pixelWidth = Math.max(
          1,
          Math.floor(nextViewport.width * outputScale)
        );
        const pixelHeight = Math.max(
          1,
          Math.floor(nextViewport.height * outputScale)
        );

        if (targetCanvas.width !== pixelWidth) {
          targetCanvas.width = pixelWidth;
        }
        if (targetCanvas.height !== pixelHeight) {
          targetCanvas.height = pixelHeight;
        }

        targetCanvas.style.width = `${nextViewport.width}px`;
        targetCanvas.style.height = `${nextViewport.height}px`;

        const context = targetCanvas.getContext("2d", { alpha: false });

        if (!context) {
          return;
        }

        context.setTransform(1, 0, 0, 1, 0, 0);
        context.clearRect(0, 0, targetCanvas.width, targetCanvas.height);

        const transform =
          outputScale !== 1
            ? [outputScale, 0, 0, outputScale, 0, 0]
            : undefined;

        localRenderTask = page.render({
          canvasContext: context,
          viewport: nextViewport,
          transform,
        });
        renderTaskRef.current = localRenderTask;

        try {
          await localRenderTask.promise;
        } catch (error) {
          if (!isRenderingCancelledError(error)) {
            console.error(`[PdfPage ${pageNumber}] render error`, error);
          }
          return;
        } finally {
          if (renderTaskRef.current === localRenderTask) {
            renderTaskRef.current = null;
          }
        }

        if (disposed || generation !== renderGenerationRef.current) {
          return;
        }

        activeCanvasSlotRef.current = nextSlot;
        setCommittedRender({
          slot: nextSlot,
          viewport: nextViewport,
          scale,
          generation,
          canvas: targetCanvas,
        });
      } catch (error) {
        if (!disposed) {
          console.error(`[PdfPage ${pageNumber}] failed`, error);
        }
      } finally {
        if (!disposed && generation === renderGenerationRef.current) {
          setIsRendering(false);
        }
      }
    }

    void renderPage();

    return () => {
      disposed = true;

      if (localRenderTask && renderTaskRef.current === localRenderTask) {
        try {
          localRenderTask.cancel();
        } catch {
          // The task may already be complete.
        }
        renderTaskRef.current = null;
      }
    };
  }, [pdf, pageNumber, scale, shouldRender]);

  /*
   * Real font metadata only reaches the main thread once the page's operator
   * list has been built, which rendering does. Harvest it as soon as both the
   * render and the text content are in, so heading and formula detection can
   * tell body text, bold headings and mathematics apart.
   */
  useEffect(() => {
    if (!committedRender || !textContent) return;

    let cancelled = false;

    void pdf
      .getPage(pageNumber)
      .then((page: any) => {
        if (!cancelled) recordFontsForPage(pane, page, textContent);
      })
      .catch(() => {
        // A page that went away mid-flight simply contributes no font data.
      });

    return () => {
      cancelled = true;
    };
  }, [committedRender, pane, pageNumber, pdf, textContent]);

  const activeCanvas = committedRender?.slot ?? activeCanvasSlotRef.current;
  const viewport = committedRender?.viewport ?? null;
  const visibleCanvas = committedRender?.canvas ?? null;

  const canvasStyle = (slot: CanvasSlot): CSSProperties => {
    const isActive = slot === activeCanvas && committedRender !== null;

    return {
      position: "absolute",
      inset: 0,
      zIndex: isActive ? 2 : 1,
      display: "block",
      opacity: isActive ? 1 : 0,
      pointerEvents: "none",
      userSelect: "none",
      WebkitUserSelect: "none",
      transition: "none",
    };
  };

  return (
    <div
      className={isRendering ? "pdf-page is-rendering" : "pdf-page"}
      data-page={pageNumber}
      data-render-generation={committedRender?.generation ?? 0}
      style={{
        position: "relative",
        width: viewport ? `${viewport.width}px` : "0px",
        height: viewport ? `${viewport.height}px` : "0px",
        margin: "16px auto",
        background: "white",
        boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
        userSelect: "none",
        WebkitUserSelect: "none",
        overflow: "visible",
      }}
    >
      <canvas
        ref={canvasARef}
        className="pdf-canvas pdf-canvas-a"
        style={canvasStyle(0)}
      />
      <canvas
        ref={canvasBRef}
        className="pdf-canvas pdf-canvas-b"
        style={canvasStyle(1)}
      />

      {viewport &&
        renderTextLayer &&
        textContent &&
        textContent.items.length > 0 && (
          <TextLayer
            textContent={textContent}
            viewport={viewport}
            pageNumber={pageNumber}
            debug={debugTextLayer}
            onItems={onTextItems}
          />
        )}

      <HighlightOverlay pane={pane} pageNumber={pageNumber} />

      {viewport && (
        <FreehandDrawLayer
          pane={pane}
          pageNumber={pageNumber}
          width={viewport.width}
          height={viewport.height}
        />
      )}

      {viewport && (
        <TextBoxLayer
          pane={pane}
          pageNumber={pageNumber}
          viewportWidth={viewport.width}
          viewportHeight={viewport.height}
        />
      )}

      {viewport && (
        <PdfAreaSelectionLayer
          pane={pane}
          pageNumber={pageNumber}
          viewportWidth={viewport.width}
          viewportHeight={viewport.height}
          canvas={visibleCanvas}
        />
      )}

      {viewport && (
        <PdfImageAnnotationLayer
          pane={pane}
          pageNumber={pageNumber}
          viewportWidth={viewport.width}
          viewportHeight={viewport.height}
        />
      )}
    </div>
  );
}

export const PdfPage = memo(PdfPageComponent);
