import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getPortalTarget } from "../pdf/portalTarget";
import { pdfjsLib } from "../lib/pdfjs";
import { Icon } from "./icons";
import { PdfAreaSelectionLayer } from "./PdfAreaSelectionLayer";
import { PdfImageAnnotationLayer } from "./PdfImageAnnotationLayer";
import { usePopupBlankPdfStore } from "../store/popupBlankPdfStore";
import { usePdfTextBoxStore } from "../store/pdfTextBoxStore";
import { usePopupBlankPdfActions } from "../hooks/usePopupBlankPdfActions";

const WINDOW_WIDTH = 420;
const PAGE_PADDING = 20;
const MAX_BODY_HEIGHT_RATIO = 0.6;

type DragOffset = { x: number; y: number };

type DragState = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
};

/*
 * The floating "popup" blank PDF window (see popupBlankPdfStore for why this
 * is not a third split-view pane). It renders one page at a time with its own
 * small pdf.js instance, and reuses PdfAreaSelectionLayer /
 * PdfImageAnnotationLayer with pane="popup" so cutting a region from - or
 * pasting one onto - this window works through the exact same drag-and-drop
 * mechanism as cutting between the left and right panes.
 */
export function BlankPdfPopup() {
  const isOpen = usePopupBlankPdfStore((state) => state.isOpen);
  const pdfBytes = usePopupBlankPdfStore((state) => state.pdfBytes);
  const pageNumber = usePopupBlankPdfStore((state) => state.pageNumber);
  const totalPages = usePopupBlankPdfStore((state) => state.totalPages);
  const setPageNumber = usePopupBlankPdfStore((state) => state.setPageNumber);

  const { addPage, rotatePage, removePage, save, close } =
    usePopupBlankPdfActions();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStateRef = useRef<DragState | null>(null);

  const [pdf, setPdf] = useState<any>(null);
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [dragOffset, setDragOffset] = useState<DragOffset>({ x: 0, y: 0 });

  // Load the popup's own pdf.js document whenever its bytes change.
  useEffect(() => {
    if (!pdfBytes) {
      setPdf(null);
      return;
    }

    let cancelled = false;
    let loadedDocument: any = null;
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(pdfBytes.slice(0)),
    } as any);

    void loadingTask.promise
      .then((document: any) => {
        if (cancelled) {
          void document.destroy?.();
          return;
        }
        loadedDocument = document;
        setPdf(document);
      })
      .catch(() => {
        if (!cancelled) setPdf(null);
      });

    return () => {
      cancelled = true;
      if (loadedDocument) {
        void loadedDocument.destroy?.();
      } else {
        void loadingTask.destroy?.();
      }
    };
  }, [pdfBytes]);

  // Render the current page, fit to the window's fixed content width.
  useEffect(() => {
    if (!pdf) return;

    let cancelled = false;

    void (async () => {
      const safePage = Math.min(Math.max(1, pageNumber), pdf.numPages);
      const page = await pdf.getPage(safePage);
      if (cancelled) return;

      const baseViewport = page.getViewport({ scale: 1 });
      const availableWidth = WINDOW_WIDTH - PAGE_PADDING * 2;
      const availableHeight =
        window.innerHeight * MAX_BODY_HEIGHT_RATIO - PAGE_PADDING * 2;
      const scale = Math.max(
        0.1,
        Math.min(
          availableWidth / baseViewport.width,
          availableHeight / baseViewport.height,
        ),
      );
      const viewport = page.getViewport({ scale });

      const canvas = canvasRef.current;
      if (!canvas) return;
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) return;

      const outputScale = Math.max(1, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
      canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      const transform =
        outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;

      await page.render({ canvasContext: context, viewport, transform } as any)
        .promise;
      if (cancelled) return;

      setViewportSize({ width: viewport.width, height: viewport.height });
      /*
       * exportAnnotatedPdf looks up this registry (keyed by pane+page) to
       * learn the CSS-pixel-to-PDF-point scale at save time. Nothing else
       * populates a "popup" entry, since the popup has no TextBoxLayer.
       */
      usePdfTextBoxStore.getState().setViewportInfo({
        pane: "popup",
        page: safePage,
        width: viewport.width,
        height: viewport.height,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [pdf, pageNumber]);

  useEffect(() => {
    setDragOffset({ x: 0, y: 0 });
  }, [isOpen]);

  const handleHeaderPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    const target = event.target;
    if (target instanceof HTMLElement && target.closest("button")) return;

    event.preventDefault();
    dragStateRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: dragOffset.x,
      originY: dragOffset.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleHeaderPointerMove = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    setDragOffset({
      x: drag.originX + (event.clientX - drag.startClientX),
      y: drag.originY + (event.clientY - drag.startClientY),
    });
  };

  const endHeaderDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragStateRef.current?.pointerId !== event.pointerId) return;
    dragStateRef.current = null;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div
      className="popup-blank-pdf"
      role="dialog"
      aria-label="白紙PDF"
      style={{
        width: `${WINDOW_WIDTH}px`,
        transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
      }}
    >
      <div
        className="popup-blank-pdf-header"
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={endHeaderDrag}
        onPointerCancel={endHeaderDrag}
      >
        <div className="popup-blank-pdf-title">
          <Icon name="page-plus" size={15} />
          <span>白紙PDF</span>
          <span className="badge">ポップアップ</span>
        </div>
        <button
          type="button"
          className="btn btn-icon btn-sm"
          onClick={close}
          title="閉じる"
        >
          <Icon name="close" size={15} />
        </button>
      </div>

      <div className="popup-blank-pdf-toolbar">
        <div className="control-group" role="group" aria-label="ページ移動">
          <button
            type="button"
            className="btn btn-icon btn-sm"
            disabled={pageNumber <= 1}
            onClick={() => setPageNumber(pageNumber - 1)}
            title="前のページ"
          >
            <Icon name="chevron-left" size={16} />
          </button>
          <span className="page-total">
            {pageNumber} / {totalPages || "-"}
          </span>
          <button
            type="button"
            className="btn btn-icon btn-sm"
            disabled={totalPages > 0 && pageNumber >= totalPages}
            onClick={() => setPageNumber(pageNumber + 1)}
            title="次のページ"
          >
            <Icon name="chevron-right" size={16} />
          </button>
        </div>

        <div className="popup-blank-pdf-toolbar-spacer" />

        <button
          type="button"
          className="btn btn-icon btn-sm"
          onClick={() => void addPage()}
          title="ページ追加"
        >
          <Icon name="page-plus" size={15} />
        </button>
        <button
          type="button"
          className="btn btn-icon btn-sm"
          onClick={() => void rotatePage()}
          title="現在ページを90度回転"
        >
          <Icon name="rotate" size={15} />
        </button>
        <button
          type="button"
          className="btn btn-icon btn-sm is-danger"
          disabled={totalPages <= 1}
          onClick={() => void removePage()}
          title={
            totalPages <= 1
              ? "最後の1ページは削除できません"
              : "表示中のページを削除"
          }
        >
          <Icon name="trash" size={15} />
        </button>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => void save()}
          title="この内容をPDFとして保存"
        >
          <Icon name="save" size={15} />
          <span>保存</span>
        </button>
      </div>

      <div className="popup-blank-pdf-body">
        {!pdf ? (
          <p className="pane-placeholder">
            <span className="spinner" aria-hidden="true" />
            読み込み中…
          </p>
        ) : (
          <div
            className="popup-blank-pdf-page"
            style={{
              width: `${viewportSize.width}px`,
              height: `${viewportSize.height}px`,
            }}
          >
            <canvas ref={(element) => {
              canvasRef.current = element;
              setCanvasEl(element);
            }} className="pdf-canvas" />

            {viewportSize.width > 0 && viewportSize.height > 0 && (
              <>
                <PdfImageAnnotationLayer
                  pane="popup"
                  pageNumber={pageNumber}
                  viewportWidth={viewportSize.width}
                  viewportHeight={viewportSize.height}
                />
                <PdfAreaSelectionLayer
                  pane="popup"
                  pageNumber={pageNumber}
                  viewportWidth={viewportSize.width}
                  viewportHeight={viewportSize.height}
                  canvas={canvasEl}
                />
              </>
            )}
          </div>
        )}
      </div>
    </div>,
    getPortalTarget(),
  );
}
