import type { ChangeEvent, PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  FormulaCandidate,
  HighlightSource,
  OutlineItem,
  PaneId,
  PdfRect,
  PdfTextBox,
  PdfTextItem,
  SearchResult,
} from "../types/pdf";
import { copyLatexToClipboard } from "../pdf/formula";
import { searchTextItems } from "../pdf/search";
import { exportAnnotatedPdf } from "../pdf/exportAnnotatedPdf";
import { loadPdfBytesFromUrl } from "../pdf/loadPdfBytesFromUrl";
import { createBlankPdf, addBlankPdfPage, rotatePdfPage, removeBlankPdfPage, getPdfPageSize } from "../pdf/createBlankPdf";
import { buildFileKey } from "../pdf/sessionPersistence";
import { printPdfBytes } from "../pdf/printPdf";
import { useViewerStore } from "../store/viewerStore";
import { useHighlightStore } from "../store/highlightStore";
import { usePdfTextBoxStore } from "../store/pdfTextBoxStore";
import { usePdfSourceStore } from "../store/pdfSourceStore";
import { usePdfDrawingStore } from "../store/pdfDrawingStore";
import { usePdfCreationStore } from "../store/pdfCreationStore";
import { usePdfImageAnnotationStore } from "../store/pdfImageAnnotationStore";

type TextItemsByPane = { left: PdfTextItem[]; right: PdfTextItem[] };

type SidebarProps = {
  formulas: FormulaCandidate[];
  outlineItems: OutlineItem[];
  textItemsByPane: TextItemsByPane;
  debugTextLayer: boolean;
  isFullscreen: boolean;
  canUseFullscreen?: boolean;
  collapsed: boolean;
  onToggleSidebar: () => void;
  onToggleDebugTextLayer: () => void;
  onToggleFullscreen: () => void;
};

type SidebarTab = "controls" | "search" | "outline" | "latex" | "textbox" | "pdfCreate";
type PanelSide = "left" | "right" | "top";

type JumpHighlightTarget = {
  id: string;
  pane: PaneId;
  page: number;
  rect: PdfRect;
  label?: string;
  source?: HighlightSource;
};

type PaneScaleInfo = { userScale: number; fitScale?: number };
type ExtendedTextBox = PdfTextBox & { italic?: boolean; underline?: boolean };
type PdfBytesLike = Uint8Array | ArrayBuffer;

function pdfBytesToArrayBuffer(bytes: PdfBytesLike): ArrayBuffer {
  if (bytes instanceof Uint8Array) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  return bytes.slice(0);
}

function getFitScale(paneState: PaneScaleInfo): number {
  return typeof paneState.fitScale === "number" && Number.isFinite(paneState.fitScale)
    ? paneState.fitScale
    : paneState.userScale;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function getPanelSideClass(panelSide: PanelSide): string {
  if (panelSide === "left") return "panel-left";
  if (panelSide === "right") return "panel-right";
  return "panel-top";
}

function getNextPanelSide(panelSide: PanelSide): PanelSide {
  if (panelSide === "left") return "right";
  if (panelSide === "right") return "left";
  return "left";
}

function getPanelMoveTitle(panelSide: PanelSide): string {
  if (panelSide === "left") return "操作パネルを右端へ移動";
  if (panelSide === "right") return "操作パネルを左端へ移動";
  return "操作パネルを右端へ移動";
}

function getPanelMoveIcon(panelSide: PanelSide): string {
  if (panelSide === "left") return "▶";
  if (panelSide === "right") return "◀";
  return "▶";
}

function getOppositePane(pane: PaneId): PaneId {
  return pane === "left" ? "right" : "left";
}

export function Sidebar({
  formulas,
  outlineItems,
  textItemsByPane,
  debugTextLayer,
  isFullscreen,
  canUseFullscreen = true,
  collapsed,
  onToggleDebugTextLayer,
  onToggleFullscreen,
}: SidebarProps) {
  const [tab, setTab] = useState<SidebarTab>("controls");
  const previousTabRef = useRef<SidebarTab>("controls");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [panelSide, setPanelSide] = useState<PanelSide>("left");
  const [panelLocked, setPanelLocked] = useState(false);
  const [panelSearchOpen, setPanelSearchOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [printingPane, setPrintingPane] = useState<PaneId | null>(null);
  const [savingPane, setSavingPane] = useState<PaneId | null>(null);

  const panes = useViewerStore((state) => state.panes);
  const loadPdf = useViewerStore((state) => state.loadPdf);
  const updatePdfUrl = useViewerStore((state) => state.updatePdfUrl);
  const clearPdf = useViewerStore((state) => state.clearPdf);
  const jumpToPage = useViewerStore((state) => state.jumpToPage);
  const zoomIn = useViewerStore((state) => state.zoomIn);
  const zoomOut = useViewerStore((state) => state.zoomOut);
  const setUserScale = useViewerStore((state) => state.setUserScale);
  const openLeftPdfOnRightDifferentPage = useViewerStore((state) => state.openLeftPdfOnRightDifferentPage);
  const swapPanes = useViewerStore((state) => state.swapPanes);

  const drawingMode = usePdfDrawingStore((state) => state.drawingMode);
  const toggleDrawingMode = usePdfDrawingStore((state) => state.toggleDrawingMode);
  const setDrawingMode = usePdfDrawingStore((state) => state.setDrawingMode);
  const penColor = usePdfDrawingStore((state) => state.penColor);
  const penWidth = usePdfDrawingStore((state) => state.penWidth);
  const setPenColor = usePdfDrawingStore((state) => state.setPenColor);
  const setPenWidth = usePdfDrawingStore((state) => state.setPenWidth);
  const undoStroke = usePdfDrawingStore((state) => state.undoStroke);
  const clearStrokes = usePdfDrawingStore((state) => state.clearStrokes);
  const clearPaneStrokes = usePdfDrawingStore((state) => state.clearPaneStrokes);
  const swapPaneStrokes = usePdfDrawingStore((state) => state.swapPaneStrokes);
  const rotatePageStrokes90 = usePdfDrawingStore((state) => state.rotatePageStrokes90);
  const removePageAndShiftStrokes = usePdfDrawingStore((state) => state.removePageAndShiftStrokes);
  const drawStrokes = usePdfDrawingStore((state) => state.strokes);

  const setHighlight = useHighlightStore((state) => state.setHighlight);
  const clearHighlight = useHighlightStore((state) => state.clearHighlight);
  const clearOutlineHighlight = useHighlightStore((state) => state.clearOutlineHighlight);

  const textBoxAddArmed = usePdfTextBoxStore((state) => state.textBoxAddArmed);
  const armTextBoxAdd = usePdfTextBoxStore((state) => state.armTextBoxAdd);
  const cancelTextBoxAdd = usePdfTextBoxStore((state) => state.cancelTextBoxAdd);
  const selectedTextBoxId = usePdfTextBoxStore((state) => state.selectedTextBoxId);
  const textBoxes = usePdfTextBoxStore((state) => state.textBoxes);
  const updateTextBox = usePdfTextBoxStore((state) => state.updateTextBox);
  const removeTextBox = usePdfTextBoxStore((state) => state.removeTextBox);
  const selectTextBox = usePdfTextBoxStore((state) => state.selectTextBox);
  const viewportInfos = usePdfTextBoxStore((state) => state.viewportInfos);
  const clearPaneTextBoxes = usePdfTextBoxStore((state) => state.clearPaneTextBoxes);
  const swapPaneTextBoxes = usePdfTextBoxStore((state) => state.swapPaneTextBoxes);
  const rotatePageTextBoxes90 = usePdfTextBoxStore((state) => state.rotatePageTextBoxes90);
  const removePageAndShiftTextBoxes = usePdfTextBoxStore((state) => state.removePageAndShiftTextBoxes);

  const pdfBytesByPane = usePdfSourceStore((state) => state.pdfBytesByPane);
  const setPdfBytes = usePdfSourceStore((state) => state.setPdfBytes);
  const clearPdfBytes = usePdfSourceStore((state) => state.clearPdfBytes);
  const copyPdfBytes = usePdfSourceStore((state) => state.copyPdfBytes);
  const swapPdfBytes = usePdfSourceStore((state) => state.swapPdfBytes);
  const setFileKey = usePdfSourceStore((state) => state.setFileKey);
  const copyFileKey = usePdfSourceStore((state) => state.copyFileKey);
  const swapFileKeys = usePdfSourceStore((state) => state.swapFileKeys);

  const blankPane = usePdfCreationStore((state) => state.blankPane);
  const setBlankPane = usePdfCreationStore((state) => state.setBlankPane);
  const clearBlankPane = usePdfCreationStore((state) => state.clearBlankPane);
  const swapBlankPane = usePdfCreationStore((state) => state.swapBlankPane);
  const areaSelectionMode = usePdfCreationStore((state) => state.areaSelectionMode);
  const enableAreaSelection = usePdfCreationStore((state) => state.enableAreaSelection);
  const disableAreaSelection = usePdfCreationStore((state) => state.disableAreaSelection);
  const clearAreaSelection = usePdfCreationStore((state: any) => state.clearAreaSelection);

  const imageAnnotations = usePdfImageAnnotationStore((state) => state.imageAnnotations);
  const clearPaneImageAnnotations = usePdfImageAnnotationStore((state) => state.clearPaneImageAnnotations);
  const swapPaneImageAnnotations = usePdfImageAnnotationStore((state) => state.swapPaneImageAnnotations);
  const rotatePageImageAnnotations90 = usePdfImageAnnotationStore((state) => state.rotatePageImageAnnotations90);
  const removePageAndShiftImageAnnotations = usePdfImageAnnotationStore((state) => state.removePageAndShiftImageAnnotations);
  const setClippedImageSelection = usePdfImageAnnotationStore((state) => state.setClippedImageSelection);
  const clippedImageSelection = usePdfImageAnnotationStore((state) => state.clippedImageSelection);

  const selectedTextBox = useMemo(() => {
    if (!selectedTextBoxId) return null;
    return textBoxes.find((box) => box.id === selectedTextBoxId) ?? null;
  }, [selectedTextBoxId, textBoxes]);

  const isDualPdfMode = Boolean(panes.left.pdfUrl && panes.right.pdfUrl);
  const isTextBoxPanelActive = Boolean(selectedTextBoxId) || textBoxAddArmed || tab === "textbox";
  const shouldKeepPanelOpen =
    Boolean(selectedTextBox) || textBoxAddArmed || panelLocked || panelSearchOpen || tab === "pdfCreate" || isTextBoxPanelActive;

  const areaSelectionSourcePane: PaneId | null = blankPane === "right" ? "left" : blankPane === "left" ? "right" : null;
  const canUseAreaSelection = Boolean(blankPane) && Boolean(areaSelectionSourcePane) && Boolean(areaSelectionSourcePane && panes[areaSelectionSourcePane].pdfUrl);

  useEffect(() => {
    const previousTab = previousTabRef.current;

    if (previousTab === "pdfCreate" && tab !== "pdfCreate") {
      disableAreaSelection();
      if (typeof clearAreaSelection === "function") clearAreaSelection();
      setClippedImageSelection(null);
    }

    previousTabRef.current = tab;
  }, [tab, disableAreaSelection, clearAreaSelection, setClippedImageSelection]);

  useEffect(() => {
    document.documentElement.dataset.sidebarSide = panelSide;
    document.documentElement.dataset.sidebarLocked = panelLocked ? "true" : "false";
    document.documentElement.dataset.sidebarPdfCreate = tab === "pdfCreate" ? "true" : "false";
    document.documentElement.setAttribute("data-sidebar-textbox", isTextBoxPanelActive ? "true" : "false");

    return () => {
      delete document.documentElement.dataset.sidebarSide;
      delete document.documentElement.dataset.sidebarLocked;
      delete document.documentElement.dataset.sidebarPdfCreate;
      document.documentElement.removeAttribute("data-sidebar-textbox");
    };
  }, [panelSide, panelLocked, tab, isTextBoxPanelActive]);

  useEffect(() => {
    if (selectedTextBox) {
      setPanelSearchOpen(false);
      setDrawingMode(false);
      setTab("textbox");
      return;
    }

    if (tab === "textbox") {
      setTab("controls");
    }
  }, [selectedTextBox, tab, setDrawingMode]);

  useEffect(() => {
    const handleOpenSearch = () => {
      clearOutlineHighlight();
      cancelTextBoxAdd();
      setDrawingMode(false);
      setPanelSearchOpen(true);
      setTab("search");
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const input = document.querySelector<HTMLInputElement>(".search-input");
          input?.focus();
          input?.select();
        });
      });
    };
    window.addEventListener("pdf-viewer-open-search", handleOpenSearch);
    return () => window.removeEventListener("pdf-viewer-open-search", handleOpenSearch);
  }, [clearOutlineHighlight, cancelTextBoxAdd, setDrawingMode]);

  const searchResults = useMemo<SearchResult[]>(() => {
    if (!searchQuery.trim()) return [];
    return [
      ...searchTextItems("left", searchQuery, textItemsByPane.left),
      ...searchTextItems("right", searchQuery, textItemsByPane.right),
    ];
  }, [searchQuery, textItemsByPane.left, textItemsByPane.right]);

  const formulasByPane = useMemo(
    () => ({
      left: formulas.filter((formula) => formula.pane === "left"),
      right: formulas.filter((formula) => formula.pane === "right"),
    }),
    [formulas]
  );

  const outlineByPane = useMemo(
    () => ({
      left: outlineItems.filter((item) => item.pane === "left"),
      right: outlineItems.filter((item) => item.pane === "right"),
    }),
    [outlineItems]
  );

  const clearSelectionStates = () => {
    if (typeof clearAreaSelection === "function") clearAreaSelection();
    setClippedImageSelection(null);
  };

  const clearTransientUi = () => {
    clearHighlight();
    clearOutlineHighlight();
    cancelTextBoxAdd();
  };

  const blurActiveElement = () => {
    window.setTimeout(() => {
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement) activeElement.blur();
    }, 0);
  };

  const jumpAndHighlight = (target: JumpHighlightTarget) => {
    cancelTextBoxAdd();
    setDrawingMode(false);
    jumpToPage(target.pane, target.page);
    setHighlight({
      id: target.id,
      pane: target.pane,
      page: target.page,
      rect: target.rect,
      label: target.label,
      source: target.source,
    });
  };

  const handleFileChange = async (pane: PaneId, event: ChangeEvent<HTMLInputElement>) => {
    clearTransientUi();
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const bytes = await file.arrayBuffer();
      setPdfBytes(pane, bytes.slice(0));
      setFileKey(pane, buildFileKey(file));
      loadPdf(pane, URL.createObjectURL(file), file.name);
      if (blankPane === pane) clearBlankPane(pane);
      clearPaneImageAnnotations(pane);
    } catch (error) {
      alert(`PDFの読み込み準備に失敗しました: ${getErrorMessage(error)}`);
    } finally {
      event.target.value = "";
    }
  };

  const handleClearPane = (pane: PaneId) => {
    if (!isDualPdfMode) return;

    clearTransientUi();
    selectTextBox(null);
    setDrawingMode(false);
    clearSelectionStates();

    if (pane === "left") {
      const rightPageBeforeMove = panes.right.pageNumber;
      swapPanes();
      swapPdfBytes();
      swapFileKeys();
      swapPaneTextBoxes();
      swapPaneStrokes();
      swapPaneImageAnnotations();
      swapBlankPane();
      clearPaneTextBoxes("right");
      clearPaneStrokes("right");
      clearPaneImageAnnotations("right");
      clearBlankPane("right");
      clearPdfBytes("right");
      setFileKey("right", null);
      clearPdf("right");
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => jumpToPage("left", rightPageBeforeMove)));
      window.setTimeout(() => jumpToPage("left", rightPageBeforeMove), 250);
      blurActiveElement();
      return;
    }

    clearPaneTextBoxes("right");
    clearPaneStrokes("right");
    clearPaneImageAnnotations("right");
    clearBlankPane("right");
    clearPdfBytes("right");
    setFileKey("right", null);
    clearPdf("right");
    blurActiveElement();
  };

  const handleJumpPage = (pane: PaneId, pageNumber: number) => {
    clearTransientUi();
    setDrawingMode(false);
    jumpToPage(pane, pageNumber);
  };

  const handleSetScale = (pane: PaneId, scale: number) => {
    clearTransientUi();
    setUserScale(pane, scale);
  };

  const handleZoomIn = (pane: PaneId) => {
    clearTransientUi();
    zoomIn(pane);
  };

  const handleZoomOut = (pane: PaneId) => {
    clearTransientUi();
    zoomOut(pane);
  };

  const handleOpenLeftPdfOnRightDifferentPage = () => {
    clearTransientUi();
    selectTextBox(null);
    setDrawingMode(false);
    clearSelectionStates();
    const leftCurrentPage = panes.left.pageNumber;
    openLeftPdfOnRightDifferentPage();
    copyPdfBytes("left", "right");
    copyFileKey("left", "right");
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => jumpToPage("right", leftCurrentPage)));
    window.setTimeout(() => jumpToPage("right", leftCurrentPage), 250);
    blurActiveElement();
  };

  const handleSwapPanes = () => {
    clearTransientUi();
    selectTextBox(null);
    setDrawingMode(false);
    clearSelectionStates();
    const leftPageBeforeSwap = panes.left.pageNumber;
    const rightPageBeforeSwap = panes.right.pageNumber;
    swapPanes();
    swapPdfBytes();
    swapFileKeys();
    swapPaneTextBoxes();
    swapPaneStrokes();
    swapPaneImageAnnotations();
    swapBlankPane();
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        jumpToPage("left", rightPageBeforeSwap);
        jumpToPage("right", leftPageBeforeSwap);
      });
    });
    window.setTimeout(() => {
      jumpToPage("left", rightPageBeforeSwap);
      jumpToPage("right", leftPageBeforeSwap);
    }, 250);
    blurActiveElement();
  };

  const handleToggleDebugTextLayer = () => {
    clearHighlight();
    cancelTextBoxAdd();
    setDrawingMode(false);
    onToggleDebugTextLayer();
  };

  const handleToggleFullscreen = () => {
    if (!canUseFullscreen) return;
    clearHighlight();
    clearOutlineHighlight();
    cancelTextBoxAdd();
    setDrawingMode(false);
    onToggleFullscreen();
  };

  const handleArmTextBoxAdd = () => {
    clearHighlight();
    clearOutlineHighlight();
    setPanelSearchOpen(false);
    disableAreaSelection();
    clearSelectionStates();
    setDrawingMode(false);
    selectTextBox(null);
    armTextBoxAdd();
  };

  const handleToggleDrawing = () => {
    clearHighlight();
    clearOutlineHighlight();
    cancelTextBoxAdd();
    selectTextBox(null);
    setPanelSearchOpen(false);
    disableAreaSelection();
    clearSelectionStates();
    toggleDrawingMode();
  };

  const handleCyclePanelSide = () => {
    setPanelSide((current) => (current === "top" ? "right" : getNextPanelSide(current)));
  };

  const handleMovePanelTop = () => {
    setPanelSide((current) => (current === "top" ? "left" : "top"));
    setPanelLocked(false);
  };

  const handleExportAnnotatedPdf = async (pane: PaneId) => {
    const paneState = panes[pane];
    if (!paneState.pdfUrl || savingPane) return;

    try {
      setSavingPane(pane);
      const outputFileName = `${paneState.title || pane}-annotated.pdf`;
      let sourceBytes = pdfBytesByPane[pane];
      if (!sourceBytes) {
        sourceBytes = await loadPdfBytesFromUrl(paneState.pdfUrl);
        setPdfBytes(pane, sourceBytes);
      }

      const savedBytes = await (exportAnnotatedPdf as any)({
        pdfBytes: sourceBytes,
        pane,
        textBoxes,
        viewportInfos,
        drawStrokes,
        imageAnnotations,
        fileName: outputFileName,
        download: true,
      });

      const savedArrayBuffer = pdfBytesToArrayBuffer(savedBytes);
      setPdfBytes(pane, savedArrayBuffer);
      const nextUrl = URL.createObjectURL(new Blob([savedArrayBuffer], { type: "application/pdf" }));

      clearPaneTextBoxes(pane);
      clearPaneStrokes(pane);
      clearPaneImageAnnotations(pane);
      selectTextBox(null);
      cancelTextBoxAdd();
      clearHighlight();
      setDrawingMode(false);
      loadPdf(pane, nextUrl, outputFileName);
    } catch (error) {
      if (getErrorMessage(error) === "SAVE_CANCELLED") return;
      alert(`PDF保存に失敗しました: ${getErrorMessage(error)}`);
    } finally {
      setSavingPane(null);
    }
  };

  const handlePrint = async (pane: PaneId) => {
    const paneState = panes[pane];
    if (!paneState.pdfUrl || printingPane) return;

    try {
      setPrintingPane(pane);
      let sourceBytes = pdfBytesByPane[pane];
      if (!sourceBytes) {
        sourceBytes = await loadPdfBytesFromUrl(paneState.pdfUrl);
        setPdfBytes(pane, sourceBytes);
      }
      await printPdfBytes(sourceBytes);
    } catch (error) {
      alert(`印刷の準備に失敗しました: ${getErrorMessage(error)}`);
    } finally {
      setPrintingPane(null);
    }
  };

  const handleCreateBlankPdf = async () => {
    if (isDualPdfMode) return;
    const sourcePane: PaneId | null = panes.left.pdfUrl ? "left" : panes.right.pdfUrl ? "right" : null;
    if (!sourcePane) return;
    const targetPane = getOppositePane(sourcePane);

    try {
      clearTransientUi();
      selectTextBox(null);
      setDrawingMode(false);
      disableAreaSelection();
      clearSelectionStates();

      const sourceBytes = pdfBytesByPane[sourcePane];
      const sourceSize = sourceBytes
        ? await getPdfPageSize(sourceBytes, panes[sourcePane].pageNumber)
        : null;

      const bytes = await createBlankPdf(
        sourceSize
          ? { width: sourceSize.width, height: sourceSize.height }
          : undefined,
      );
      const arrayBuffer = pdfBytesToArrayBuffer(bytes);
      const url = URL.createObjectURL(new Blob([arrayBuffer], { type: "application/pdf" }));

      setPdfBytes(targetPane, arrayBuffer);
      loadPdf(targetPane, url, "blank.pdf");
      setBlankPane(targetPane);

      window.requestAnimationFrame(() => window.requestAnimationFrame(() => jumpToPage(targetPane, 1)));
    } catch (error) {
      alert(`白紙PDFの作成に失敗しました: ${getErrorMessage(error)}`);
    }
  };

  const handleAddBlankPage = async () => {
    if (!blankPane) return;
    const sourceBytes = pdfBytesByPane[blankPane];
    if (!sourceBytes) return;

    try {
      const bytes = await addBlankPdfPage(sourceBytes);
      const arrayBuffer = pdfBytesToArrayBuffer(bytes);
      const url = URL.createObjectURL(new Blob([arrayBuffer], { type: "application/pdf" }));

      setPdfBytes(blankPane, arrayBuffer);
      updatePdfUrl(blankPane, url, panes[blankPane].title || "blank.pdf");
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => jumpToPage(blankPane, panes[blankPane].totalPages + 1)));
    } catch (error) {
      alert(`ページ追加に失敗しました: ${getErrorMessage(error)}`);
    }
  };

  const handleRotateBlankPage = async () => {
    if (!blankPane) return;
    const sourceBytes = pdfBytesByPane[blankPane];
    if (!sourceBytes) return;

    try {
      const pageNumber = panes[blankPane].pageNumber;
      const viewportInfo = viewportInfos.find(
        (info) => info.pane === blankPane && info.page === pageNumber,
      );
      const bytes = await rotatePdfPage(sourceBytes, pageNumber);
      const arrayBuffer = pdfBytesToArrayBuffer(bytes);
      const url = URL.createObjectURL(new Blob([arrayBuffer], { type: "application/pdf" }));

      if (viewportInfo && viewportInfo.height > 0) {
        rotatePageTextBoxes90(blankPane, pageNumber, viewportInfo.height);
        rotatePageStrokes90(blankPane, pageNumber, viewportInfo.height);
        rotatePageImageAnnotations90(blankPane, pageNumber, viewportInfo.height);
      }

      setPdfBytes(blankPane, arrayBuffer);
      updatePdfUrl(blankPane, url, panes[blankPane].title || "blank.pdf");
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => jumpToPage(blankPane, pageNumber)));
    } catch (error) {
      alert(`ページ回転に失敗しました: ${getErrorMessage(error)}`);
    }
  };

  const handleRemoveBlankPage = async () => {
    if (!blankPane) return;
    const sourceBytes = pdfBytesByPane[blankPane];
    if (!sourceBytes) return;
    const totalPages = panes[blankPane].totalPages;
    if (totalPages <= 1) return;

    try {
      const pageNumber = panes[blankPane].pageNumber;
      const bytes = await removeBlankPdfPage(sourceBytes, pageNumber);
      const arrayBuffer = pdfBytesToArrayBuffer(bytes);
      const url = URL.createObjectURL(new Blob([arrayBuffer], { type: "application/pdf" }));

      removePageAndShiftTextBoxes(blankPane, pageNumber);
      removePageAndShiftStrokes(blankPane, pageNumber);
      removePageAndShiftImageAnnotations(blankPane, pageNumber);

      setPdfBytes(blankPane, arrayBuffer);
      updatePdfUrl(blankPane, url, panes[blankPane].title || "blank.pdf");
      const nextPage = Math.min(pageNumber, totalPages - 1);
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => jumpToPage(blankPane, nextPage)));
    } catch (error) {
      alert(`ページ削除に失敗しました: ${getErrorMessage(error)}`);
    }
  };

  const handleToggleAreaSelection = () => {
    clearHighlight();
    clearOutlineHighlight();
    cancelTextBoxAdd();
    setDrawingMode(false);
    selectTextBox(null);

    if (!areaSelectionSourcePane) return;

    if (areaSelectionMode.enabled && areaSelectionMode.sourcePane === areaSelectionSourcePane) {
      disableAreaSelection();
      clearSelectionStates();
      return;
    }

    enableAreaSelection(areaSelectionSourcePane);
  };

  const handleClearAreaSelection = () => clearSelectionStates();

  const copyOne = async (formula: FormulaCandidate) => {
    cancelTextBoxAdd();
    setDrawingMode(false);
    jumpToPage(formula.pane, formula.page);
    setHighlight({ id: formula.id, pane: formula.pane, page: formula.page, rect: formula.rect, label: formula.latex, source: "formula" });
    await copyLatexToClipboard(formula.latex);
    setCopiedId(formula.id);
    window.setTimeout(() => setCopiedId(null), 1200);
  };

  const copyAllCurrentPage = async () => {
    cancelTextBoxAdd();
    const lineBreak = String.fromCharCode(10);
    const text = formulas.map((formula) => [`% ${formula.pane} p.${formula.page}`, formula.latex].join(lineBreak)).join(lineBreak + lineBreak);
    await copyLatexToClipboard(text);
    setCopiedId("all");
    window.setTimeout(() => setCopiedId(null), 1200);
  };

  return (
    <aside
      className={[
        "sidebar",
        "floating-sidebar",
        getPanelSideClass(panelSide),
        collapsed ? "is-collapsed" : "",
        shouldKeepPanelOpen ? "keep-open" : "",
        tab === "pdfCreate" ? "pdf-create-active" : "",
        isTextBoxPanelActive ? "textbox-active" : "",
      ].filter(Boolean).join(" ")}
    >
      <div className="sidebar-hover-rail"><span>操作</span></div>

      <div className="sidebar-title-row">
        <div className="sidebar-title-actions">
          <button className={panelLocked ? "sidebar-lock-toggle active" : "sidebar-lock-toggle"} onClick={() => setPanelLocked((current) => !current)} title={panelLocked ? "操作パネルの固定を解除" : "操作パネルを固定"}>{panelLocked ? "🔒" : "🔓"}</button>
          <button className="sidebar-help-button" onClick={() => { setHelpOpen(true); setPanelSearchOpen(false); cancelTextBoxAdd(); setDrawingMode(false); blurActiveElement(); }} title="ヘルプを開く" aria-label="ヘルプを開く">?</button>
          <button className="sidebar-top-toggle" onClick={handleMovePanelTop} title={panelSide === "top" ? "操作パネルを左端へ移動" : "操作パネルを上部へ直接移動"}>{panelSide === "top" ? "◀" : "▲"}</button>
          <button className="sidebar-position-toggle" onClick={handleCyclePanelSide} title={getPanelMoveTitle(panelSide)}>{getPanelMoveIcon(panelSide)}</button>
        </div>
      </div>

      <div className="sidebar-tabs">
        <button className={tab === "controls" ? "active" : ""} onClick={() => { setPanelSearchOpen(false); clearHighlight(); clearOutlineHighlight(); setTab("controls"); }}>操作</button>
        <button className={tab === "search" ? "active" : ""} onClick={() => { setPanelSearchOpen(true); clearTransientUi(); setDrawingMode(false); setTab("search"); }}>検索</button>
        <button className={tab === "outline" ? "active" : ""} onClick={() => { setPanelSearchOpen(false); clearHighlight(); cancelTextBoxAdd(); setDrawingMode(false); setTab("outline"); }}>目次</button>
        <button className={tab === "latex" ? "active" : ""} onClick={() => { setPanelSearchOpen(false); clearOutlineHighlight(); cancelTextBoxAdd(); setDrawingMode(false); setTab("latex"); }}>LaTeX</button>
        <button className={tab === "pdfCreate" ? "active pdf-create-tab" : "pdf-create-tab"} onClick={() => { setPanelSearchOpen(false); clearTransientUi(); setDrawingMode(false); setTab("pdfCreate"); }}>PDF作成</button>
        {selectedTextBox && <button className={tab === "textbox" ? "active text-setting-tab" : "text-setting-tab"} onClick={() => { setPanelSearchOpen(false); clearHighlight(); clearOutlineHighlight(); cancelTextBoxAdd(); setDrawingMode(false); setTab("textbox"); }}>テキスト設定</button>}
      </div>

      {tab === "controls" && (
        <div className="sidebar-content">
          <div className="icon-action-grid">
            <button className="icon-action-button" onClick={handleOpenLeftPdfOnRightDifferentPage} title="左右表示"><span className="icon-action-icon">□|□</span><span className="icon-action-label">左右表示</span></button>
            <button className="icon-action-button" onClick={handleSwapPanes} title="左右を入れ替え"><span className="icon-action-icon">⇄</span><span className="icon-action-label">入替</span></button>
            <button className={textBoxAddArmed ? "icon-action-button active" : "icon-action-button"} onClick={handleArmTextBoxAdd} title="PDF上をクリックしてテキストボックスを1つ追加"><span className="icon-action-icon">T</span><span className="icon-action-label">テキスト</span></button>
            <button className={drawingMode ? "icon-action-button active" : "icon-action-button"} onClick={handleToggleDrawing} title="PDF上にフリーハンド描画"><span className="icon-action-icon">✎</span><span className="icon-action-label">描画</span></button>
            <button className="icon-action-button" onClick={handleToggleDebugTextLayer} title="TextLayer Debug切替"><span className="icon-action-icon">▦</span><span className="icon-action-label">Debug {debugTextLayer ? "ON" : "OFF"}</span></button>
            <button className={isFullscreen ? "icon-action-button active" : "icon-action-button"} disabled={!canUseFullscreen} onClick={handleToggleFullscreen} title={canUseFullscreen ? "フルスクリーン表示" : "PDFを1枚だけ表示している時のみ使用できます"}><span className="icon-action-icon">⛶</span><span className="icon-action-label">全画面</span></button>
          </div>

          {drawingMode && (
            <div className="drawing-tool-panel">
              <label className="drawing-settings-row"><span className="small-label">色</span><input type="color" value={penColor} onChange={(event) => setPenColor(event.target.value)} /></label>
              <label className="drawing-settings-row"><span className="small-label">太さ</span><input type="range" min={1} max={32} value={penWidth} onChange={(event) => setPenWidth(Number(event.target.value))} /></label>
              <div className="control-row"><button type="button" onClick={() => undoStroke()}>1本戻す</button><button type="button" onClick={() => clearStrokes()}>全消去</button></div>
            </div>
          )}

          {textBoxAddArmed && <div className="text-box-armed-message">PDF上をクリックすると、テキストボックスを1つ追加します。<button type="button" onClick={cancelTextBoxAdd} className="text-box-armed-cancel">キャンセル</button></div>}

          <PaneControls title="左ペイン" pane="left" fileName={panes.left.title} pageNumber={panes.left.pageNumber} totalPages={panes.left.totalPages} userScale={panes.left.userScale} fitScale={getFitScale(panes.left as PaneScaleInfo)} canClose={isDualPdfMode} onFileChange={handleFileChange} onClear={handleClearPane} onJumpPage={handleJumpPage} onZoomIn={() => handleZoomIn("left")} onZoomOut={() => handleZoomOut("left")} onFitWidth={() => handleSetScale("left", getFitScale(panes.left as PaneScaleInfo))} onSetScale={handleSetScale} onPrint={() => void handlePrint("left")} isPrinting={printingPane === "left"} onSave={() => void handleExportAnnotatedPdf("left")} isSaving={savingPane === "left"} />
          <PaneControls title="右ペイン" pane="right" fileName={panes.right.title} pageNumber={panes.right.pageNumber} totalPages={panes.right.totalPages} userScale={panes.right.userScale} fitScale={getFitScale(panes.right as PaneScaleInfo)} canClose={isDualPdfMode} onFileChange={handleFileChange} onClear={handleClearPane} onJumpPage={handleJumpPage} onZoomIn={() => handleZoomIn("right")} onZoomOut={() => handleZoomOut("right")} onFitWidth={() => handleSetScale("right", getFitScale(panes.right as PaneScaleInfo))} onSetScale={handleSetScale} onPrint={() => void handlePrint("right")} isPrinting={printingPane === "right"} onSave={() => void handleExportAnnotatedPdf("right")} isSaving={savingPane === "right"} />
        </div>
      )}

      {tab === "pdfCreate" && (
        <div className="sidebar-content pdf-create-panel">
          <section className="pane-control-card pdf-create-card">
            <h2>PDF作成</h2>
            <button type="button" className="pdf-create-action-button" disabled={isDualPdfMode || (!panes.left.pdfUrl && !panes.right.pdfUrl)} onClick={() => void handleCreateBlankPdf()} title={isDualPdfMode ? "左右2画面表示中は白紙PDFを作成できません" : "反対側に白紙PDFを作成します"}>白紙PDF作成</button>
            <button type="button" className="pdf-create-action-button" disabled={!blankPane} onClick={() => void handleAddBlankPage()}>ページ追加</button>
            <button type="button" className="pdf-create-action-button" disabled={!blankPane} onClick={() => void handleRotateBlankPage()}>現在ページを90度回転</button>
            <button type="button" className="pdf-create-action-button" disabled={!blankPane || (blankPane ? panes[blankPane].totalPages : 0) <= 1} onClick={() => void handleRemoveBlankPage()} title={blankPane && panes[blankPane].totalPages <= 1 ? "最後の1ページは削除できません" : "表示中のページを削除します"}>このページを削除</button>
            <button type="button" className={areaSelectionMode.enabled ? "pdf-create-action-button active" : "pdf-create-action-button"} disabled={!canUseAreaSelection || !areaSelectionSourcePane} onClick={handleToggleAreaSelection} title={canUseAreaSelection ? "元PDF上でドラッグして範囲を選択し、確定したら白紙PDF側へドラッグして貼り付けます" : "白紙PDFを作成してから使用できます"}>領域選択 {areaSelectionMode.enabled ? "ON" : "OFF"}</button>
            <button type="button" className="pdf-create-action-button" disabled={!clippedImageSelection && !areaSelectionMode.enabled} onClick={handleClearAreaSelection}>選択範囲をクリア</button>
            {areaSelectionMode.enabled && !clippedImageSelection && (
              <div className="small-label">元PDF上をドラッグして範囲を選択してください。</div>
            )}
            {clippedImageSelection && (
              <div className="small-label">選択範囲を白紙PDF側へドラッグすると、その位置に貼り付けられます。</div>
            )}
            <div className="small-label">白紙PDF: {blankPane ? `${blankPane} ペイン` : "未作成"}</div>
            <div className="small-label">領域選択元: {areaSelectionSourcePane ?? "なし"}</div>
          </section>
        </div>
      )}

      {tab === "textbox" && selectedTextBox && <TextBoxSettings selectedTextBox={selectedTextBox as ExtendedTextBox} updateTextBox={updateTextBox} removeTextBox={removeTextBox} selectTextBox={selectTextBox} setTab={setTab} />}

      {tab === "search" && <div className="sidebar-content"><input className="search-input" placeholder="PDF内検索" value={searchQuery} onChange={(event) => { clearOutlineHighlight(); setSearchQuery(event.target.value); }} onKeyDown={(event) => { if (event.key === "Escape") { setPanelSearchOpen(false); event.currentTarget.blur(); } }} /><div className="small-label">検索結果: {searchResults.length}</div><div className="result-list">{searchResults.map((result) => <button key={result.id} className="result-card" onClick={() => jumpAndHighlight({ id: result.id, pane: result.pane, page: result.page, rect: result.rect, label: result.text, source: "search" })}><div className="result-meta">{result.pane} / p.{result.page}</div><div>{result.text}</div></button>)}</div></div>}
      {tab === "outline" && <div className="sidebar-content"><OutlineList title="左ペイン" items={outlineByPane.left} onSelect={jumpAndHighlight} /><OutlineList title="右ペイン" items={outlineByPane.right} onSelect={jumpAndHighlight} /></div>}
      {tab === "latex" && <div className="sidebar-content"><button onClick={copyAllCurrentPage} disabled={formulas.length === 0}>表示中ページのLaTeXを全部コピー</button>{copiedId === "all" && <div className="copied">コピーしました</div>}<FormulaList title="左 LaTeX" formulas={formulasByPane.left} copiedId={copiedId} onCopy={copyOne} onHighlight={jumpAndHighlight} /><FormulaList title="右 LaTeX" formulas={formulasByPane.right} copiedId={copiedId} onCopy={copyOne} onHighlight={jumpAndHighlight} /></div>}

      {helpOpen && <HelpPanel onClose={() => setHelpOpen(false)} />}
    </aside>
  );
}

type TextBoxSettingsProps = {
  selectedTextBox: ExtendedTextBox;
  updateTextBox: (id: string, patch: Partial<PdfTextBox>) => void;
  removeTextBox: (id: string) => void;
  selectTextBox: (id: string | null) => void;
  setTab: (tab: SidebarTab) => void;
};

function TextBoxSettings({ selectedTextBox, updateTextBox, removeTextBox, selectTextBox, setTab }: TextBoxSettingsProps) {
  const resetTextStyle = () => updateTextBox(selectedTextBox.id, { fontSize: 15, color: "#000000", backgroundColor: "transparent", fontWeight: "normal", italic: false, underline: false, textAlign: "left", opacity: 1 } as Partial<PdfTextBox>);
  const opacityPercent = Math.round((selectedTextBox.opacity ?? 1) * 100);

  return (
    <div className="sidebar-content">
      <section className="pane-control-card textbox-settings-card">
        <div className="settings-header">
          <div><h2>テキスト設定</h2><div className="settings-subtitle">よく使う文字装飾を変更</div></div>
          <button className="settings-icon-button" onClick={() => { selectTextBox(null); setTab("controls"); }} title="選択解除">✕</button>
        </div>
        <div className="settings-group"><div className="settings-group-title">文字サイズ</div><label className="setting-row"><span className="setting-label">サイズ</span><div className="setting-stepper"><button type="button" onClick={() => updateTextBox(selectedTextBox.id, { fontSize: Math.max(6, selectedTextBox.fontSize - 1) })}>−</button><input type="number" min={6} max={72} value={selectedTextBox.fontSize} onChange={(event) => { const value = Number(event.target.value); if (!Number.isFinite(value)) return; updateTextBox(selectedTextBox.id, { fontSize: Math.min(72, Math.max(6, value)) }); }} /><button type="button" onClick={() => updateTextBox(selectedTextBox.id, { fontSize: Math.min(72, selectedTextBox.fontSize + 1) })}>＋</button></div></label></div>
        <div className="settings-group"><div className="settings-group-title">文字装飾</div><div className="format-button-grid"><button type="button" className={selectedTextBox.fontWeight === "bold" ? "format-button active" : "format-button"} onClick={() => updateTextBox(selectedTextBox.id, { fontWeight: selectedTextBox.fontWeight === "bold" ? "normal" : "bold" })} title="太字"><strong>B</strong><span>太字</span></button><button type="button" className={selectedTextBox.italic ? "format-button active" : "format-button"} onClick={() => updateTextBox(selectedTextBox.id, { italic: !selectedTextBox.italic } as Partial<PdfTextBox>)} title="斜体"><em>I</em><span>斜体</span></button><button type="button" className={selectedTextBox.underline ? "format-button active" : "format-button"} onClick={() => updateTextBox(selectedTextBox.id, { underline: !selectedTextBox.underline } as Partial<PdfTextBox>)} title="下線"><span className="underline-icon">U</span><span>下線</span></button></div></div>
        <div className="settings-group"><div className="settings-group-title">配置</div><div className="setting-icon-row">{(["left", "center", "right"] as const).map((align) => <button key={align} type="button" className={(selectedTextBox.textAlign ?? "left") === align ? "setting-icon-button active" : "setting-icon-button"} onClick={() => updateTextBox(selectedTextBox.id, { textAlign: align })} title={align === "left" ? "左揃え" : align === "center" ? "中央揃え" : "右揃え"}>{align === "left" ? "⇤" : align === "center" ? "≣" : "⇥"}</button>)}</div></div>
        <div className="settings-group"><div className="settings-group-title">色</div><label className="setting-row"><span className="setting-label">文字色</span><div className="color-control"><input type="color" value={selectedTextBox.color || "#000000"} onChange={(event) => updateTextBox(selectedTextBox.id, { color: event.target.value })} /><span>{selectedTextBox.color || "#000000"}</span></div></label><label className="setting-row"><span className="setting-label">ハイライト</span><div className="color-control"><input type="color" value={selectedTextBox.backgroundColor && selectedTextBox.backgroundColor !== "transparent" ? selectedTextBox.backgroundColor : "#ffff00"} onChange={(event) => updateTextBox(selectedTextBox.id, { backgroundColor: event.target.value })} /><span>{selectedTextBox.backgroundColor && selectedTextBox.backgroundColor !== "transparent" ? selectedTextBox.backgroundColor : "なし"}</span></div></label><button type="button" className="settings-wide-button" onClick={() => updateTextBox(selectedTextBox.id, { backgroundColor: "transparent" })}>ハイライトを解除</button></div>
        <div className="settings-group"><div className="settings-group-title">不透明度</div><label className="setting-row"><span className="setting-label">全体</span><input type="range" min={10} max={100} value={opacityPercent} onChange={(event) => updateTextBox(selectedTextBox.id, { opacity: Number(event.target.value) / 100 } as Partial<PdfTextBox>)} /><span className="setting-value">{opacityPercent}%</span></label></div>
        <div className="settings-footer"><button type="button" className="settings-secondary-button" onClick={resetTextStyle}>書式クリア</button><button type="button" className="settings-danger-button" onClick={() => { removeTextBox(selectedTextBox.id); setTab("controls"); }}>削除</button></div>
      </section>
    </div>
  );
}

type PaneControlsProps = {
  title: string;
  pane: PaneId;
  fileName: string;
  pageNumber: number;
  totalPages: number;
  userScale: number;
  fitScale: number;
  canClose: boolean;
  onFileChange: (pane: PaneId, event: ChangeEvent<HTMLInputElement>) => void;
  onClear: (pane: PaneId) => void;
  onJumpPage: (pane: PaneId, pageNumber: number) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitWidth: () => void;
  onSetScale: (pane: PaneId, scale: number) => void;
  onPrint: () => void;
  isPrinting: boolean;
  onSave: () => void;
  isSaving: boolean;
};

function PaneControls({ title, pane, fileName, pageNumber, totalPages, userScale, fitScale, canClose, onFileChange, onClear, onJumpPage, onZoomIn, onZoomOut, onFitWidth, onSetScale, onPrint, isPrinting, onSave, isSaving }: PaneControlsProps) {
  const [pageInput, setPageInput] = useState(String(pageNumber));
  const [zoomInput, setZoomInput] = useState(String(Math.round(userScale * 100)));
  useEffect(() => setPageInput(String(pageNumber)), [pageNumber]);
  useEffect(() => setZoomInput(String(Math.round(userScale * 100))), [userScale]);

  const jump = () => {
    const parsed = Number(pageInput);
    if (!Number.isFinite(parsed)) { setPageInput(String(pageNumber)); return; }
    const safePage = totalPages > 0 ? Math.min(Math.max(1, Math.floor(parsed)), totalPages) : Math.max(1, Math.floor(parsed));
    setPageInput(String(safePage));
    onJumpPage(pane, safePage);
  };

  const applyZoom = () => {
    const parsed = Number(zoomInput);
    if (!Number.isFinite(parsed)) { setZoomInput(String(Math.round(userScale * 100))); return; }
    const safePercent = Math.min(600, Math.max(25, Math.floor(parsed)));
    setZoomInput(String(safePercent));
    onSetScale(pane, safePercent / 100);
  };

  const goToPrevPage = () => onJumpPage(pane, Math.max(1, pageNumber - 1));
  const goToNextPage = () => onJumpPage(pane, totalPages > 0 ? Math.min(totalPages, pageNumber + 1) : pageNumber + 1);

  return <section className="pane-control-card"><h2>{title}</h2><div className="file-name">{fileName}</div><div className="pane-file-actions"><label className="pane-wide-button pane-open-button" title="PDFを読み込む"><span>PDFを読み込む</span><input type="file" accept="application/pdf" onChange={(event) => onFileChange(pane, event)} /></label><button className="pane-wide-button pane-close-button" disabled={!canClose} onClick={() => { if (canClose) onClear(pane); }} title={canClose ? "PDFを閉じる" : "片側表示中は閉じられません。左右表示中のみ閉じられます。"}><span>✕</span><span>閉じる</span></button><button className="pane-wide-button" disabled={totalPages <= 0 || isPrinting} onClick={onPrint} title="印刷"><span>🖨</span><span>{isPrinting ? "準備中…" : "印刷"}</span></button><button className="pane-wide-button" disabled={totalPages <= 0 || isSaving} onClick={onSave} title="注釈を書き込んで保存"><span>💾</span><span>{isSaving ? "保存中…" : "保存"}</span></button></div><div className="zoom-stepper-row fit-enabled"><button onClick={onZoomOut} title="ズームアウト">−</button><input className="zoom-input" type="number" min={25} max={600} value={zoomInput} onChange={(event) => setZoomInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") applyZoom(); }} onBlur={applyZoom} /><span>%</span><button onClick={onZoomIn} title="ズームイン">＋</button><button onClick={onFitWidth} title={`表示エリア幅に合わせる: ${Math.round(fitScale * 100)}%`}>↔</button></div><div className="page-jump-row"><button type="button" className="page-step-button" onClick={goToPrevPage} disabled={pageNumber <= 1} title="前のページ">◀</button><input className="page-jump-input" type="number" min={1} max={totalPages || undefined} value={pageInput} onChange={(event) => setPageInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") jump(); }} onBlur={jump} /><span>/ {totalPages || "-"}</span><button type="button" className="page-step-button" onClick={goToNextPage} disabled={totalPages > 0 && pageNumber >= totalPages} title="次のページ">▶</button><button onClick={jump} title="ページ移動">移動</button></div></section>;
}

function OutlineList({ title, items, onSelect }: { title: string; items: OutlineItem[]; onSelect: (target: JumpHighlightTarget) => void }) {
  const sortedItems = [...items].sort((a, b) => (a.page !== b.page ? a.page - b.page : a.rect.y !== b.rect.y ? a.rect.y - b.rect.y : a.rect.x - b.rect.x));
  return <section className="panel-section"><h2>{title}</h2>{sortedItems.length === 0 && <div className="empty-message">目次候補なし</div>}{sortedItems.map((item) => <button key={item.id} className={`outline-item level-${item.level}`} onClick={() => onSelect({ id: item.id, pane: item.pane, page: item.page, rect: item.rect, label: item.title, source: "outline" })}>p.{item.page} {item.title}</button>)}</section>;
}

function FormulaList({ title, formulas, copiedId, onCopy, onHighlight }: { title: string; formulas: FormulaCandidate[]; copiedId: string | null; onCopy: (formula: FormulaCandidate) => void; onHighlight: (target: JumpHighlightTarget) => void }) {
  return <section className="panel-section"><h2>{title}</h2>{formulas.length === 0 && <div className="empty-message">数式候補なし</div>}{formulas.map((formula) => <div key={formula.id} className="formula-card"><button className="formula-jump" onClick={() => onHighlight({ id: formula.id, pane: formula.pane, page: formula.page, rect: formula.rect, label: formula.latex, source: "formula" })}>p.{formula.page} / score {formula.score}</button><div className="formula-raw">{formula.rawText}</div><pre className="formula-latex">{formula.latex}</pre><button onClick={() => onCopy(formula)}>{copiedId === formula.id ? "コピー済み" : "LaTeXコピー"}</button></div>)}</section>;
}

function HelpPanel({ onClose }: { onClose: () => void }) {
  const [position, setPosition] = useState({ x: Math.max(12, window.innerWidth - 620), y: 72 });
  const [size] = useState({ width: Math.min(600, window.innerWidth - 24), height: Math.min(520, window.innerHeight - 24) });
  const dragStateRef = useRef({ dragging: false, startX: 0, startY: 0, initialX: 0, initialY: 0 });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target;
    if (target instanceof HTMLElement && target.closest("button, input, textarea, select, a")) return;
    event.preventDefault();
    dragStateRef.current = { dragging: true, startX: event.clientX, startY: event.clientY, initialX: position.x, initialY: position.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (!state.dragging) return;
    setPosition({ x: Math.max(12, state.initialX + event.clientX - state.startX), y: Math.max(12, state.initialY + event.clientY - state.startY) });
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragStateRef.current.dragging = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return createPortal(
    <div className="help-pip-layer">
      <div className="help-pip-panel" style={{ transform: `translate(${position.x}px, ${position.y}px)`, width: `${size.width}px`, height: `${size.height}px` }} role="dialog" aria-modal="false">
        <div className="help-pip-header" onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp}>
          <div><h2>ヘルプ</h2><p>PDF Viewer の使い方</p></div>
          <button className="help-close-button" onClick={onClose} title="ヘルプを閉じる">✕</button>
        </div>
        <div className="help-panel-content">
          <section className="help-section">
            <h3>このビューアについて</h3>
            <ul>
              <li>論文などのPDFを読みやすくするためのChrome拡張機能です。Chromeで直接PDFファイル(<strong>file://</strong>やWeb上の<strong>.pdf</strong>リンク)を開くと、自動でこのビューアに切り替わります。</li>
              <li>左右2画面表示・検索・LaTeXコピー・注釈・PDF作成・領域切り抜きなどを1つの画面で扱えます。</li>
            </ul>
          </section>

          <section className="help-section">
            <h3>PDFを開く</h3>
            <ul>
              <li>操作タブの各ペインにある<strong>「PDFを読み込む」</strong>からファイルを選択します。</li>
              <li>左右どちらかにPDFを読み込んだ状態でもう片方にも読み込むと、左右2画面表示になります。</li>
              <li><strong>「入替」</strong>ボタン(またはキーボードの<strong>S</strong>)で左右のPDFを表示位置ごと入れ替えられます(ズーム倍率も一緒に移動します)。</li>
              <li><strong>「左右表示」</strong>ボタンで、左側のPDFを右側にも複製し、左右で別ページを見比べられます。</li>
            </ul>
          </section>

          <section className="help-section">
            <h3>表示・ズーム・ページ移動</h3>
            <ul>
              <li><strong>Ctrl(⌘)+マウスホイール</strong>でカーソル位置を中心にズームします。</li>
              <li>各ペインのズーム欄の<strong>−/＋</strong>、数値直接入力、<strong>↔</strong>(表示エリア幅に合わせる)でも調整できます。</li>
              <li>ページ番号欄への直接入力、または<strong>◀/▶</strong>ボタンでページ移動します。</li>
              <li>PDFを1枚だけ表示しているときは<strong>全画面表示</strong>が使えます。全画面中は<strong>Enter/↓</strong>で次ページ、<strong>Backspace/↑</strong>で前ページ、<strong>Esc</strong>で終了します。</li>
            </ul>
          </section>

          <section className="help-section">
            <h3>検索・目次</h3>
            <ul>
              <li><strong>Ctrl(⌘)+F</strong>または検索タブでPDF内のテキストを検索します。PDFを開いた直後からページ全体が検索対象になります。</li>
              <li>検索結果をクリックすると該当ページへジャンプし、該当箇所が黄色くハイライトされます。</li>
              <li>目次タブでは見出しらしき行を自動検出して一覧表示します。フォントサイズや太字などから推定しているため、完全ではありません。</li>
            </ul>
          </section>

          <section className="help-section">
            <h3>LaTeX / 数式</h3>
            <ul>
              <li>数式らしき行を自動検出し、LaTeXタブに候補として一覧表示します。</li>
              <li>候補ごとに個別コピー、または表示中ページの数式をまとめてコピーできます。</li>
              <li>候補をクリックすると該当箇所へジャンプします。</li>
            </ul>
          </section>

          <section className="help-section">
            <h3>テキストボックス注釈</h3>
            <ul>
              <li>操作タブの<strong>「テキスト」</strong>ボタンで追加モードにし、PDF上をクリックして配置します。</li>
              <li>選択中は枠線をドラッグして移動、四隅と上下左右の8つのハンドルでリサイズできます(PowerPointの図形と同様の操作感)。</li>
              <li>「テキスト設定」タブで、文字サイズ・太字/斜体/下線・配置(左/中央/右)・文字色・ハイライト色・不透明度を変更できます。</li>
              <li>テキストボックスを選択して<strong>Ctrl(⌘)+Delete</strong>で削除、または設定タブの「削除」ボタンでも削除できます。</li>
            </ul>
          </section>

          <section className="help-section">
            <h3>フリーハンド描画</h3>
            <ul>
              <li><strong>「描画」</strong>ボタンでペンの色・太さを設定し、PDF上に手書きで書き込めます。</li>
              <li>「1本戻す」で直前のストロークを取り消し、「全消去」でそのページの描画をまとめて削除します。</li>
            </ul>
          </section>

          <section className="help-section">
            <h3>白紙PDF作成・画像の切り抜き貼り付け</h3>
            <ul>
              <li>片側にPDFを1枚だけ表示しているとき、「PDF作成」タブから反対側に白紙PDFを作成できます(左右2画面表示中は使用できません)。</li>
              <li>白紙PDFにはページの追加、現在ページの90度回転ができます。</li>
              <li>元PDF側で「領域選択」を有効にして範囲をドラッグすると、その部分を画像として白紙PDF側に貼り付けられます。</li>
            </ul>
          </section>

          <section className="help-section">
            <h3>保存・印刷</h3>
            <ul>
              <li>各ペインの詳細エリアの<strong>「保存」</strong>で、テキストボックス・フリーハンド描画・画像注釈を書き込んだPDFとして保存します。日本語を含む場合はフォント埋め込みのため保存に少し時間がかかることがあります。</li>
              <li><strong>「印刷」</strong>では、画面に表示されていないページも含めて全ページをバックグラウンドで画像化してから印刷ダイアログを開きます。</li>
              <li>開いたPDFのページ番号・ズーム倍率・各種注釈はブラウザ内に自動保存され、同じファイルを次回開いたときに復元されます(ファイル名とサイズが同じ場合のみ)。</li>
            </ul>
          </section>

          <section className="help-section">
            <h3>操作パネルの設定</h3>
            <ul>
              <li>操作パネルは通常マウスを近づけると開き、離れると自動的に隠れます。<strong>🔒/🔓</strong>で開いたまま固定/解除を切り替えられます。</li>
              <li>タイトル行のボタンで、パネルを画面左端・右端・上部のいずれかに移動できます。</li>
              <li><strong>▦ Debug</strong>(キーボードの<strong>D</strong>)で、テキストレイヤーの認識範囲を可視化するデバッグ表示を切り替えられます。</li>
            </ul>
          </section>

          <section className="help-section">
            <h3>キーボードショートカット一覧</h3>
            <ul>
              <li><strong>Ctrl(⌘)+F</strong>: 検索を開く</li>
              <li><strong>Ctrl(⌘)+マウスホイール</strong>: ズーム</li>
              <li><strong>Ctrl(⌘)+ +/-</strong>: ズームイン/アウト</li>
              <li><strong>Ctrl(⌘)+0/1/2</strong>: ズームを100%/125%/150%にする</li>
              <li><strong>PageDown / → / Space</strong>: 次のページ</li>
              <li><strong>PageUp / ←</strong>: 前のページ</li>
              <li><strong>Home / End</strong>: 先頭ページ/最終ページへ</li>
              <li><strong>S</strong>: 左右のPDFを入れ替え</li>
              <li><strong>D</strong>: テキストレイヤーのデバッグ表示切替</li>
              <li><strong>Esc</strong>: ズームプレビューやハイライトの解除、全画面表示の終了</li>
              <li>入力欄・テキストボックス編集中はショートカットは無効になり、通常の文字入力ができます。</li>
            </ul>
          </section>
        </div>
      </div>
    </div>,
    document.body
  );
}
