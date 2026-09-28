import type { ChangeEvent } from "react";
import { useCallback } from "react";
import type { HighlightSource, PaneId, PdfRect } from "../types/pdf";
import { exportAnnotatedPdf } from "../pdf/exportAnnotatedPdf";
import { loadPdfBytesFromUrl } from "../pdf/loadPdfBytesFromUrl";
import { printPdfBytes } from "../pdf/printPdf";
import { buildFileKey } from "../pdf/sessionPersistence";
import {
  addBlankPdfPage,
  createBlankPdf,
  getPdfPageSize,
  removeBlankPdfPage,
  rotatePdfPage,
} from "../pdf/createBlankPdf";
import {
  clearPaneAnnotationViewports,
  swapAnnotationViewports,
} from "../pdf/annotationViewportRegistry";
import { useFontRegistry } from "../pdf/fontRegistry";
import { useViewerStore } from "../store/viewerStore";
import { useHighlightStore } from "../store/highlightStore";
import { usePdfTextBoxStore } from "../store/pdfTextBoxStore";
import { usePdfSourceStore } from "../store/pdfSourceStore";
import { usePdfDrawingStore } from "../store/pdfDrawingStore";
import { usePdfCreationStore } from "../store/pdfCreationStore";
import { usePdfImageAnnotationStore } from "../store/pdfImageAnnotationStore";
import { usePopupBlankPdfStore } from "../store/popupBlankPdfStore";
import { useUiStore } from "../store/uiStore";

export type JumpHighlightTarget = {
  id: string;
  pane: PaneId;
  page: number;
  rect: PdfRect;
  label?: string;
  source?: HighlightSource;
};

type PdfBytesLike = Uint8Array | ArrayBuffer;

function pdfBytesToArrayBuffer(bytes: PdfBytesLike): ArrayBuffer {
  if (bytes instanceof Uint8Array) {
    return bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
  }

  return bytes.slice(0);
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function getOppositePane(pane: PaneId): PaneId {
  return pane === "left" ? "right" : "left";
}

export function getFitScale(paneState: {
  userScale: number;
  fitScale?: number;
}): number {
  return typeof paneState.fitScale === "number" &&
    Number.isFinite(paneState.fitScale)
    ? paneState.fitScale
    : paneState.userScale;
}

function paneTitle(pane: PaneId): string {
  return useViewerStore.getState().panes[pane].title || "blank.pdf";
}

/*
 * Every workspace command in one place. The app bar, the per-pane toolbars and
 * the side panels all trigger the same operations, and each of those has to
 * keep several stores consistent (viewer geometry, raw bytes, annotations,
 * blank-PDF mode). Keeping them here means a command behaves identically no
 * matter which surface invoked it.
 *
 * Store actions are read lazily through getState() so this hook returns stable
 * callbacks and does not re-render its callers whenever any store changes.
 */
export function useWorkspaceActions() {
  const clearTransientUi = useCallback(() => {
    useHighlightStore.getState().clearHighlight();
    useHighlightStore.getState().clearOutlineHighlight();
    usePdfTextBoxStore.getState().cancelTextBoxAdd();
  }, []);

  const clearSelectionStates = useCallback(() => {
    const creation = usePdfCreationStore.getState() as any;
    if (typeof creation.clearAreaSelection === "function") {
      creation.clearAreaSelection();
    }
    usePdfImageAnnotationStore.getState().setClippedImageSelection(null);
  }, []);

  const blurActiveElement = useCallback(() => {
    window.setTimeout(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.blur();
    }, 0);
  }, []);

  const openFile = useCallback(
    async (pane: PaneId, event: ChangeEvent<HTMLInputElement>) => {
      clearTransientUi();
      const file = event.target.files?.[0];
      if (!file) return;

      try {
        const bytes = await file.arrayBuffer();
        const source = usePdfSourceStore.getState();
        const creation = usePdfCreationStore.getState();

        source.setPdfBytes(pane, bytes.slice(0));
        source.setFileKey(pane, buildFileKey(file));
        useViewerStore
          .getState()
          .loadPdf(pane, URL.createObjectURL(file), file.name);

        if (creation.blankPane === pane) creation.clearBlankPane(pane);
        usePdfImageAnnotationStore.getState().clearPaneImageAnnotations(pane);
        clearPaneAnnotationViewports(pane);
        useFontRegistry.getState().clearPane(pane);
      } catch (error) {
        alert(`PDFの読み込み準備に失敗しました: ${getErrorMessage(error)}`);
      } finally {
        event.target.value = "";
      }
    },
    [clearTransientUi],
  );

  /*
   * Closing the left pane cannot simply drop it: the viewer always renders
   * "left first", so the surviving document is swapped into the left pane and
   * the right one is emptied.
   */
  const closePane = useCallback(
    (pane: PaneId) => {
      const viewer = useViewerStore.getState();
      if (!viewer.panes.left.pdfUrl || !viewer.panes.right.pdfUrl) return;

      clearTransientUi();
      usePdfTextBoxStore.getState().selectTextBox(null);
      usePdfDrawingStore.getState().setDrawingMode(false);
      clearSelectionStates();

      const source = usePdfSourceStore.getState();
      const textBoxes = usePdfTextBoxStore.getState();
      const drawing = usePdfDrawingStore.getState();
      const images = usePdfImageAnnotationStore.getState();
      const creation = usePdfCreationStore.getState();

      if (pane === "left") {
        const rightPageBeforeMove = viewer.panes.right.pageNumber;

        viewer.swapPanes();
        source.swapPdfBytes();
        source.swapFileKeys();
        textBoxes.swapPaneTextBoxes();
        drawing.swapPaneStrokes();
        images.swapPaneImageAnnotations();
        swapAnnotationViewports();
        creation.swapBlankPane();

        textBoxes.clearPaneTextBoxes("right");
        drawing.clearPaneStrokes("right");
        images.clearPaneImageAnnotations("right");
        clearPaneAnnotationViewports("right");
        creation.clearBlankPane("right");
        source.clearPdfBytes("right");
        source.setFileKey("right", null);
        viewer.clearPdf("right");

        const restorePage = () =>
          useViewerStore.getState().jumpToPage("left", rightPageBeforeMove);
        window.requestAnimationFrame(() =>
          window.requestAnimationFrame(restorePage),
        );
        window.setTimeout(restorePage, 250);
        blurActiveElement();
        return;
      }

      textBoxes.clearPaneTextBoxes("right");
      drawing.clearPaneStrokes("right");
      images.clearPaneImageAnnotations("right");
      clearPaneAnnotationViewports("right");
      creation.clearBlankPane("right");
      source.clearPdfBytes("right");
      source.setFileKey("right", null);
      viewer.clearPdf("right");
      blurActiveElement();
    },
    [blurActiveElement, clearSelectionStates, clearTransientUi],
  );

  const jumpPage = useCallback(
    (pane: PaneId, pageNumber: number) => {
      clearTransientUi();
      usePdfDrawingStore.getState().setDrawingMode(false);
      useViewerStore.getState().jumpToPage(pane, pageNumber);
    },
    [clearTransientUi],
  );

  const setScale = useCallback(
    (pane: PaneId, scale: number) => {
      clearTransientUi();
      useViewerStore.getState().setUserScale(pane, scale);
    },
    [clearTransientUi],
  );

  const zoomIn = useCallback(
    (pane: PaneId) => {
      clearTransientUi();
      useViewerStore.getState().zoomIn(pane);
    },
    [clearTransientUi],
  );

  const zoomOut = useCallback(
    (pane: PaneId) => {
      clearTransientUi();
      useViewerStore.getState().zoomOut(pane);
    },
    [clearTransientUi],
  );

  const fitWidth = useCallback(
    (pane: PaneId) => {
      clearTransientUi();
      const paneState = useViewerStore.getState().panes[pane];
      useViewerStore.getState().setUserScale(pane, getFitScale(paneState));
    },
    [clearTransientUi],
  );

  const splitSamePdf = useCallback(() => {
    clearTransientUi();
    usePdfTextBoxStore.getState().selectTextBox(null);
    usePdfDrawingStore.getState().setDrawingMode(false);
    clearSelectionStates();

    const leftCurrentPage = useViewerStore.getState().panes.left.pageNumber;

    useViewerStore.getState().openLeftPdfOnRightDifferentPage();
    usePdfSourceStore.getState().copyPdfBytes("left", "right");
    usePdfSourceStore.getState().copyFileKey("left", "right");
    clearPaneAnnotationViewports("right");

    const restorePage = () =>
      useViewerStore.getState().jumpToPage("right", leftCurrentPage);
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(restorePage),
    );
    window.setTimeout(restorePage, 250);
    blurActiveElement();
  }, [blurActiveElement, clearSelectionStates, clearTransientUi]);

  const swapPanes = useCallback(() => {
    clearTransientUi();
    usePdfTextBoxStore.getState().selectTextBox(null);
    usePdfDrawingStore.getState().setDrawingMode(false);
    clearSelectionStates();

    const viewer = useViewerStore.getState();
    const leftPageBeforeSwap = viewer.panes.left.pageNumber;
    const rightPageBeforeSwap = viewer.panes.right.pageNumber;

    viewer.swapPanes();
    usePdfSourceStore.getState().swapPdfBytes();
    usePdfSourceStore.getState().swapFileKeys();
    usePdfTextBoxStore.getState().swapPaneTextBoxes();
    usePdfDrawingStore.getState().swapPaneStrokes();
    usePdfImageAnnotationStore.getState().swapPaneImageAnnotations();
    swapAnnotationViewports();
    usePdfCreationStore.getState().swapBlankPane();

    const restorePages = () => {
      const store = useViewerStore.getState();
      store.jumpToPage("left", rightPageBeforeSwap);
      store.jumpToPage("right", leftPageBeforeSwap);
    };

    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(restorePages),
    );
    window.setTimeout(restorePages, 250);
    blurActiveElement();
  }, [blurActiveElement, clearSelectionStates, clearTransientUi]);

  const printPane = useCallback(async (pane: PaneId) => {
    const ui = useUiStore.getState();
    const paneState = useViewerStore.getState().panes[pane];
    if (!paneState.pdfUrl || ui.printingPane) return;

    try {
      ui.setPrintingPane(pane);
      const source = usePdfSourceStore.getState();
      let sourceBytes = source.pdfBytesByPane[pane];

      if (!sourceBytes) {
        sourceBytes = await loadPdfBytesFromUrl(paneState.pdfUrl);
        source.setPdfBytes(pane, sourceBytes);
      }

      await printPdfBytes(sourceBytes);
    } catch (error) {
      alert(`印刷の準備に失敗しました: ${getErrorMessage(error)}`);
    } finally {
      useUiStore.getState().setPrintingPane(null);
    }
  }, []);

  const savePane = useCallback(async (pane: PaneId) => {
    const ui = useUiStore.getState();
    const paneState = useViewerStore.getState().panes[pane];
    if (!paneState.pdfUrl || ui.savingPane) return;

    try {
      ui.setSavingPane(pane);
      const outputFileName = `${paneState.title || pane}-annotated.pdf`;
      const source = usePdfSourceStore.getState();
      let sourceBytes = source.pdfBytesByPane[pane];

      if (!sourceBytes) {
        sourceBytes = await loadPdfBytesFromUrl(paneState.pdfUrl);
        source.setPdfBytes(pane, sourceBytes);
      }

      const savedBytes = await (exportAnnotatedPdf as any)({
        pdfBytes: sourceBytes,
        pane,
        textBoxes: usePdfTextBoxStore.getState().textBoxes,
        viewportInfos: usePdfTextBoxStore.getState().viewportInfos,
        drawStrokes: usePdfDrawingStore.getState().strokes,
        imageAnnotations: usePdfImageAnnotationStore.getState().imageAnnotations,
        fileName: outputFileName,
        download: true,
      });

      const savedArrayBuffer = pdfBytesToArrayBuffer(savedBytes);
      usePdfSourceStore.getState().setPdfBytes(pane, savedArrayBuffer);
      const nextUrl = URL.createObjectURL(
        new Blob([savedArrayBuffer], { type: "application/pdf" }),
      );

      usePdfTextBoxStore.getState().clearPaneTextBoxes(pane);
      usePdfDrawingStore.getState().clearPaneStrokes(pane);
      usePdfImageAnnotationStore.getState().clearPaneImageAnnotations(pane);
      clearPaneAnnotationViewports(pane);
      usePdfTextBoxStore.getState().selectTextBox(null);
      usePdfTextBoxStore.getState().cancelTextBoxAdd();
      useHighlightStore.getState().clearHighlight();
      usePdfDrawingStore.getState().setDrawingMode(false);
      useViewerStore.getState().loadPdf(pane, nextUrl, outputFileName);
    } catch (error) {
      if (getErrorMessage(error) === "SAVE_CANCELLED") return;
      alert(`PDF保存に失敗しました: ${getErrorMessage(error)}`);
    } finally {
      useUiStore.getState().setSavingPane(null);
    }
  }, []);

  const armTextBoxAdd = useCallback(() => {
    clearTransientUi();
    useHighlightStore.getState().clearOutlineHighlight();
    usePdfCreationStore.getState().disableAreaSelection();
    clearSelectionStates();
    usePdfDrawingStore.getState().setDrawingMode(false);
    usePdfTextBoxStore.getState().selectTextBox(null);
    usePdfTextBoxStore.getState().armTextBoxAdd();
  }, [clearSelectionStates, clearTransientUi]);

  /*
   * The toolbar button both starts and stops "click the PDF to add a text
   * box" mode, mirroring how the freehand pen button works: pressing it again
   * while armed turns the mode off instead of re-arming it.
   */
  const toggleTextBoxAdd = useCallback(() => {
    if (usePdfTextBoxStore.getState().textBoxAddArmed) {
      usePdfTextBoxStore.getState().cancelTextBoxAdd();
      return;
    }

    armTextBoxAdd();
  }, [armTextBoxAdd]);

  const toggleDrawing = useCallback(() => {
    clearTransientUi();
    usePdfTextBoxStore.getState().selectTextBox(null);
    usePdfCreationStore.getState().disableAreaSelection();
    clearSelectionStates();
    usePdfDrawingStore.getState().toggleDrawingMode();
  }, [clearSelectionStates, clearTransientUi]);

  /*
   * With both panes already occupied there is no empty pane left to load a
   * blank PDF into, so it opens as a floating popup window instead (see
   * BlankPdfPopup) - a scratch page that sits above both real documents and
   * can receive (or itself be the source of) a cut region from either one.
   */
  const createBlankPane = useCallback(async () => {
    const viewer = useViewerStore.getState();
    const isDual = Boolean(
      viewer.panes.left.pdfUrl && viewer.panes.right.pdfUrl,
    );

    if (isDual) {
      // A popup is already open; creating another would silently discard it
      // (and any images pasted onto it) without the user ever choosing to.
      if (usePopupBlankPdfStore.getState().isOpen) return;

      try {
        clearTransientUi();
        usePdfTextBoxStore.getState().selectTextBox(null);
        usePdfDrawingStore.getState().setDrawingMode(false);
        usePdfCreationStore.getState().disableAreaSelection();
        clearSelectionStates();

        const sizeSourcePane = useUiStore.getState().activePane;
        const sourceBytes =
          usePdfSourceStore.getState().pdfBytesByPane[sizeSourcePane];
        const sourceSize = sourceBytes
          ? await getPdfPageSize(
              sourceBytes,
              viewer.panes[sizeSourcePane].pageNumber,
            )
          : null;

        const bytes = await createBlankPdf(
          sourceSize
            ? { width: sourceSize.width, height: sourceSize.height }
            : undefined,
        );

        /*
         * Belt and suspenders alongside the isOpen guard above: make sure no
         * stale "popup"-tagged annotations from a previous popup (closed
         * without going through usePopupBlankPdfActions().close, which clears
         * them) survive to be shown, at the wrong positions, on this new one.
         */
        usePdfImageAnnotationStore.getState().clearPaneImageAnnotations("popup");
        clearPaneAnnotationViewports("popup");

        usePopupBlankPdfStore
          .getState()
          .open({ bytes: pdfBytesToArrayBuffer(bytes), totalPages: 1 });
      } catch (error) {
        alert(`白紙PDFの作成に失敗しました: ${getErrorMessage(error)}`);
      }

      return;
    }

    const sourcePane: PaneId | null = viewer.panes.left.pdfUrl
      ? "left"
      : viewer.panes.right.pdfUrl
        ? "right"
        : null;
    if (!sourcePane) return;

    const targetPane = getOppositePane(sourcePane);

    try {
      clearTransientUi();
      usePdfTextBoxStore.getState().selectTextBox(null);
      usePdfDrawingStore.getState().setDrawingMode(false);
      usePdfCreationStore.getState().disableAreaSelection();
      clearSelectionStates();

      const sourceBytes =
        usePdfSourceStore.getState().pdfBytesByPane[sourcePane];
      const sourceSize = sourceBytes
        ? await getPdfPageSize(sourceBytes, viewer.panes[sourcePane].pageNumber)
        : null;

      const bytes = await createBlankPdf(
        sourceSize
          ? { width: sourceSize.width, height: sourceSize.height }
          : undefined,
      );
      const arrayBuffer = pdfBytesToArrayBuffer(bytes);
      const url = URL.createObjectURL(
        new Blob([arrayBuffer], { type: "application/pdf" }),
      );

      usePdfSourceStore.getState().setPdfBytes(targetPane, arrayBuffer);
      useViewerStore.getState().loadPdf(targetPane, url, "blank.pdf");
      clearPaneAnnotationViewports(targetPane);
      usePdfCreationStore.getState().setBlankPane(targetPane);

      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() =>
          useViewerStore.getState().jumpToPage(targetPane, 1),
        ),
      );
    } catch (error) {
      alert(`白紙PDFの作成に失敗しました: ${getErrorMessage(error)}`);
    }
  }, [clearSelectionStates, clearTransientUi]);

  const addBlankPage = useCallback(async () => {
    const blankPane = usePdfCreationStore.getState().blankPane;
    if (!blankPane) return;

    const sourceBytes = usePdfSourceStore.getState().pdfBytesByPane[blankPane];
    if (!sourceBytes) return;

    try {
      const bytes = await addBlankPdfPage(sourceBytes);
      const arrayBuffer = pdfBytesToArrayBuffer(bytes);
      const url = URL.createObjectURL(
        new Blob([arrayBuffer], { type: "application/pdf" }),
      );
      const totalPages = useViewerStore.getState().panes[blankPane].totalPages;

      usePdfSourceStore.getState().setPdfBytes(blankPane, arrayBuffer);
      useViewerStore
        .getState()
        .updatePdfUrl(blankPane, url, paneTitle(blankPane));

      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() =>
          useViewerStore.getState().jumpToPage(blankPane, totalPages + 1),
        ),
      );
    } catch (error) {
      alert(`ページ追加に失敗しました: ${getErrorMessage(error)}`);
    }
  }, []);

  const rotateBlankPage = useCallback(async () => {
    const blankPane = usePdfCreationStore.getState().blankPane;
    if (!blankPane) return;

    const sourceBytes = usePdfSourceStore.getState().pdfBytesByPane[blankPane];
    if (!sourceBytes) return;

    try {
      const pageNumber = useViewerStore.getState().panes[blankPane].pageNumber;
      const viewportInfo = usePdfTextBoxStore
        .getState()
        .viewportInfos.find(
          (info) => info.pane === blankPane && info.page === pageNumber,
        );

      const bytes = await rotatePdfPage(sourceBytes, pageNumber);
      const arrayBuffer = pdfBytesToArrayBuffer(bytes);
      const url = URL.createObjectURL(
        new Blob([arrayBuffer], { type: "application/pdf" }),
      );

      if (viewportInfo && viewportInfo.height > 0) {
        usePdfTextBoxStore
          .getState()
          .rotatePageTextBoxes90(blankPane, pageNumber, viewportInfo.height);
        usePdfDrawingStore
          .getState()
          .rotatePageStrokes90(blankPane, pageNumber, viewportInfo.height);
        usePdfImageAnnotationStore
          .getState()
          .rotatePageImageAnnotations90(
            blankPane,
            pageNumber,
            viewportInfo.height,
          );
      }

      /*
       * The annotations were just rotated into the new page geometry, so the
       * recorded viewport baseline no longer describes them. Dropping it stops
       * the layers from rescaling them a second time.
       */
      clearPaneAnnotationViewports(blankPane);

      usePdfSourceStore.getState().setPdfBytes(blankPane, arrayBuffer);
      useViewerStore
        .getState()
        .updatePdfUrl(blankPane, url, paneTitle(blankPane));

      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() =>
          useViewerStore.getState().jumpToPage(blankPane, pageNumber),
        ),
      );
    } catch (error) {
      alert(`ページ回転に失敗しました: ${getErrorMessage(error)}`);
    }
  }, []);

  const removeBlankPage = useCallback(async () => {
    const blankPane = usePdfCreationStore.getState().blankPane;
    if (!blankPane) return;

    const sourceBytes = usePdfSourceStore.getState().pdfBytesByPane[blankPane];
    if (!sourceBytes) return;

    const totalPages = useViewerStore.getState().panes[blankPane].totalPages;
    if (totalPages <= 1) return;

    try {
      const pageNumber = useViewerStore.getState().panes[blankPane].pageNumber;
      const bytes = await removeBlankPdfPage(sourceBytes, pageNumber);
      const arrayBuffer = pdfBytesToArrayBuffer(bytes);
      const url = URL.createObjectURL(
        new Blob([arrayBuffer], { type: "application/pdf" }),
      );

      usePdfTextBoxStore
        .getState()
        .removePageAndShiftTextBoxes(blankPane, pageNumber);
      usePdfDrawingStore
        .getState()
        .removePageAndShiftStrokes(blankPane, pageNumber);
      usePdfImageAnnotationStore
        .getState()
        .removePageAndShiftImageAnnotations(blankPane, pageNumber);
      // Page numbers shift, so the per-page viewport baselines no longer match.
      clearPaneAnnotationViewports(blankPane);

      usePdfSourceStore.getState().setPdfBytes(blankPane, arrayBuffer);
      useViewerStore
        .getState()
        .updatePdfUrl(blankPane, url, paneTitle(blankPane));

      const nextPage = Math.min(pageNumber, totalPages - 1);
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() =>
          useViewerStore.getState().jumpToPage(blankPane, nextPage),
        ),
      );
    } catch (error) {
      alert(`ページ削除に失敗しました: ${getErrorMessage(error)}`);
    }
  }, []);

  const toggleAreaSelection = useCallback(() => {
    const creation = usePdfCreationStore.getState();

    if (creation.areaSelectionMode.enabled) {
      creation.disableAreaSelection();
      clearSelectionStates();
      return;
    }

    creation.enableAreaSelection();
  }, [clearSelectionStates]);

  const jumpAndHighlight = useCallback((target: JumpHighlightTarget) => {
    usePdfTextBoxStore.getState().cancelTextBoxAdd();
    usePdfDrawingStore.getState().setDrawingMode(false);
    useViewerStore.getState().jumpToPage(target.pane, target.page);

    /*
     * Entries that only address a page (PDF bookmarks) carry a zero-sized
     * rect. Highlighting it would put a marker at the page's top-left corner,
     * which is worse than no highlight at all.
     */
    if (target.rect.width <= 0 || target.rect.height <= 0) {
      useHighlightStore.getState().clearHighlight();
      return;
    }

    useHighlightStore.getState().setHighlight({
      id: target.id,
      pane: target.pane,
      page: target.page,
      rect: target.rect,
      label: target.label,
      source: target.source,
    });
  }, []);

  return {
    addBlankPage,
    armTextBoxAdd,
    clearSelectionStates,
    clearTransientUi,
    closePane,
    createBlankPane,
    fitWidth,
    jumpAndHighlight,
    jumpPage,
    openFile,
    printPane,
    removeBlankPage,
    rotateBlankPage,
    savePane,
    setScale,
    splitSamePdf,
    swapPanes,
    toggleAreaSelection,
    toggleDrawing,
    toggleTextBoxAdd,
    zoomIn,
    zoomOut,
  };
}
