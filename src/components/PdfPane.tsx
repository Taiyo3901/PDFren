import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { pdfjsLib } from "../lib/pdfjs";
import { PdfPage, type PdfPageRenderCompleteEvent } from "./PdfPage";
import type { PaneId, PdfTextItem } from "../types/pdf";
import { useViewerStore } from "../store/viewerStore";
import { buildPdfTextItems } from "../pdf/textItemsFromContent";
import { loadEmbeddedOutline } from "../pdf/embeddedOutline";
import { registerPaneScrollContainer } from "../pdf/paneScrollRegistry";
import type { OutlineItem } from "../types/pdf";

export type PdfPaneZoomPreview = {
  requestId: number;
  baseScale: number;
  targetScale: number;
  clientX: number;
  clientY: number;
};

type PdfPaneProps = {
  pane: PaneId;
  debugTextLayer: boolean;
  isActive?: boolean;
  fullscreenMode?: boolean;
  zoomPreview?: PdfPaneZoomPreview | null;
  onZoomPreviewCommitted?: (pane: PaneId, requestId: number) => void;
  onTextItems: (pane: PaneId, page: number, items: PdfTextItem[]) => void;
  onEmbeddedOutline?: (pane: PaneId, items: OutlineItem[]) => void;
};

type ScrollAnchor = {
  page: number;
  ratioX: number;
  ratioY: number;
};

type PointerScrollAnchor = ScrollAnchor & {
  viewportX: number;
  viewportY: number;
};

type PageSize = {
  width: number;
  height: number;
};

const MIN_SCALE = 0.25;
const PANE_HORIZONTAL_PADDING = 0;
const PANE_VERTICAL_PADDING = 16;
const AUTO_FIT_MARGIN = 0;
const SCALE_EPSILON = 0.0001;
const PREVIEW_SCALE_EPSILON = 0.0005;
const PAGE_RENDER_RADIUS = 2;
const TEXT_LAYER_RADIUS = 1;
const OBSERVER_ROOT_MARGIN = "120% 0px";
const PAGE_VERTICAL_MARGIN = 32;
const PAGE_HORIZONTAL_MARGIN = 32;
const ZOOM_COMMIT_FALLBACK_MS = 500;

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

type ScrollSpaceBox = {
  top: number;
  left: number;
  width: number;
  height: number;
};

/*
 * Position of an element inside the pane's scroll coordinate space - the same
 * space container.scrollTop / container.scrollLeft are expressed in.
 *
 * offsetTop/offsetLeft on their own are not usable here: both
 * .pdf-pages-content and .pdf-page-wrapper are "position: relative", so a
 * page's offsetParent is its own wrapper and its offsetTop is only the ~16px
 * page margin. Mixing that with container.scrollTop made every zoom anchor
 * collapse towards the top of the document, which is why zooming jumped back
 * to page 1. Walking the offsetParent chain up to the container gives the real
 * distance, and unlike getBoundingClientRect it is not distorted by the CSS
 * transform used for the zoom preview.
 */
function getScrollSpaceBox(
  element: HTMLElement,
  container: HTMLElement
): ScrollSpaceBox {
  let top = 0;
  let left = 0;
  let node: HTMLElement | null = element;
  let reachedContainer = false;

  while (node) {
    if (node === container) {
      reachedContainer = true;
      break;
    }

    top += node.offsetTop;
    left += node.offsetLeft;
    node = node.offsetParent as HTMLElement | null;
  }

  if (!reachedContainer) {
    // The container is not a positioned ancestor - fall back to rect math.
    const containerRect = container.getBoundingClientRect();
    const elementRect = element.getBoundingClientRect();

    top = elementRect.top - containerRect.top + container.scrollTop;
    left = elementRect.left - containerRect.left + container.scrollLeft;
  }

  return {
    top: top - container.clientTop,
    left: left - container.clientLeft,
    width: element.offsetWidth,
    height: element.offsetHeight,
  };
}

function getMaxScrollTop(container: HTMLElement): number {
  return Math.max(0, container.scrollHeight - container.clientHeight);
}

function getMaxScrollLeft(container: HTMLElement): number {
  return Math.max(0, container.scrollWidth - container.clientWidth);
}

/*
 * Finds the page whose vertical span contains a given position in the pane's
 * scroll coordinate space, via binary search over page numbers instead of
 * checking every page.
 *
 * Every page - rendered or still a placeholder - gets a wrapper div sized to
 * the document's page height as soon as basePageSize is known, so page tops
 * are monotonically increasing in page order regardless of which pages have
 * actually mounted their canvas yet. That is exactly what binary search
 * needs, and each probe is one getScrollSpaceBox call (a handful of
 * offsetParent hops) instead of a getBoundingClientRect() forced-layout read
 * on every single page. For a document with a few dozen pages the
 * difference is invisible; for one with several thousand, the linear scan
 * was slow enough to blow through the 300-650ms windows the zoom-anchor
 * restore below depends on, so a scroll or intersection event firing mid
 * restore would read a stale mid-transition layout and land on the wrong
 * page - which is what made zooming a huge PDF jump away from where the
 * user was, sometimes by hundreds of pages in either direction.
 */
function findPageAtScrollPosition(params: {
  container: HTMLElement;
  pageRefs: Record<number, HTMLDivElement | null>;
  totalPages: number;
  targetPosition: number;
}): number | null {
  const { container, pageRefs, totalPages, targetPosition } = params;
  if (totalPages <= 0) return null;

  let low = 1;
  let high = totalPages;
  let best: number | null = null;

  // Bounded by design (log2 of the page count), so this never approaches the
  // cost of the linear scan it replaces even for a document with 100k pages.
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const element = pageRefs[mid];

    if (!element) {
      // A page without a wrapper yet (component still mounting): the nearest
      // page found so far is a reasonable answer, better than guessing.
      break;
    }

    const box = getScrollSpaceBox(element, container);
    best = mid;

    if (targetPosition < box.top) {
      high = mid - 1;
    } else if (targetPosition > box.top + box.height) {
      low = mid + 1;
    } else {
      return mid;
    }
  }

  return best;
}

function getReadableErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;

  try {
    return JSON.stringify(error, null, 2);
  } catch {
    return String(error);
  }
}

function normalizePdfUrl(url: string): string {
  if (!url.startsWith("file:")) return url;

  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

function addPageRange(
  target: Set<number>,
  center: number,
  radius: number,
  totalPages: number
): void {
  const first = Math.max(1, center - radius);
  const last = Math.min(totalPages, center + radius);

  for (let page = first; page <= last; page += 1) {
    target.add(page);
  }
}

export function PdfPane({
  pane,
  debugTextLayer,
  isActive = false,
  fullscreenMode = false,
  zoomPreview = null,
  onZoomPreviewCommitted,
  onTextItems,
  onEmbeddedOutline,
}: PdfPaneProps) {
  const paneState = useViewerStore((state) => state.panes[pane]);
  const setTotalPages = useViewerStore((state) => state.setTotalPages);
  const setPageNumber = useViewerStore((state) => state.setPageNumber);
  const setUserScale = useViewerStore((state) => state.setUserScale);
  const setFitScale = useViewerStore((state) => state.setFitScale);

  const containerRef = useRef<HTMLElement | null>(null);
  const pagesContentRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const tickingRef = useRef(false);

  const initialScrollDoneRef = useRef(false);
  const lastJumpRequestIdRef = useRef(paneState.jumpRequestId);
  const previousScaleRef = useRef(paneState.userScale);
  const pendingScaleAnchorRef = useRef<ScrollAnchor | null>(null);
  const scaleRestoreRequestIdRef = useRef(0);
  const latestStableAnchorRef = useRef<ScrollAnchor | null>(null);
  const fullscreenAnchorRef = useRef<ScrollAnchor | null>(null);
  const suppressPageDetectUntilRef = useRef(0);
  const lastAvailableWidthRef = useRef<number | null>(null);
  const latestUserScaleRef = useRef(paneState.userScale);
  const lastMeasuredUserScaleRef = useRef(paneState.userScale);
  const lastFullscreenModeRef = useRef(fullscreenMode);
  const pointerZoomAnchorRef = useRef<PointerScrollAnchor | null>(null);
  const pendingZoomRequestIdRef = useRef<number | null>(null);
  const pendingZoomTargetScaleRef = useRef<number | null>(null);
  const lastEagerExtractionRef = useRef<{ pdf: any; scale: number } | null>(
    null
  );

  const [pdf, setPdf] = useState<any>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [basePageSize, setBasePageSize] = useState<PageSize | null>(null);
  const [activeZoomPreview, setActiveZoomPreview] =
    useState<PdfPaneZoomPreview | null>(null);
  const [observedPages, setObservedPages] = useState<Set<number>>(
    () => new Set([1])
  );
  const [paneViewportWidth, setPaneViewportWidth] = useState(0);

  const effectiveScale = fullscreenMode
    ? paneState.fitScale ?? paneState.userScale ?? 1
    : paneState.userScale ?? 1;

  /*
   * layoutScale owns the visible page geometry and scroll extents. During a
   * wheel preview it remains at the previously committed scale. The hidden
   * PDF canvas may render effectiveScale, but layoutScale and the CSS preview
   * are switched together only after the anchor page finishes rendering.
   */
  const [layoutScale, setLayoutScale] = useState(effectiveScale);

  const previewRatio = activeZoomPreview
    ? activeZoomPreview.targetScale /
      Math.max(MIN_SCALE, activeZoomPreview.baseScale)
    : 1;

  useEffect(() => {
    latestUserScaleRef.current = paneState.userScale;
  }, [paneState.userScale]);

  useEffect(() => {
    initialScrollDoneRef.current = false;
    lastJumpRequestIdRef.current = paneState.jumpRequestId;
    previousScaleRef.current = paneState.userScale;
    pendingScaleAnchorRef.current = null;
    scaleRestoreRequestIdRef.current += 1;
    latestStableAnchorRef.current = null;
    suppressPageDetectUntilRef.current = Date.now() + 1200;
    lastAvailableWidthRef.current = null;
    latestUserScaleRef.current = paneState.userScale;
    lastMeasuredUserScaleRef.current = paneState.userScale;
    pageRefs.current = {};
    pointerZoomAnchorRef.current = null;
    pendingZoomRequestIdRef.current = null;
    pendingZoomTargetScaleRef.current = null;
    lastEagerExtractionRef.current = null;
    setActiveZoomPreview(null);
    setBasePageSize(null);
    setObservedPages(new Set([1]));
    setLayoutScale(paneState.userScale);
    setPaneViewportWidth(0);
    fullscreenAnchorRef.current = null;

    if (!paneState.pdfUrl) {
      setPdf(null);
      setLoadError(null);
      return;
    }

    let cancelled = false;
    let passwordCancelled = false;
    let loadingTask: any = null;
    let loadedDocument: any = null;

    async function loadPdfDocument(url: string) {
      try {
        setPdf(null);
        setLoadError(null);

        loadingTask = pdfjsLib.getDocument({
          url: normalizePdfUrl(url),
          cMapUrl: "/cmaps/",
          cMapPacked: true,
          standardFontDataUrl: "/standard_fonts/",
          useSystemFonts: true,
        } as any);

        loadingTask.onPassword = (
          updatePassword: (password: string) => void,
          reason: number
        ) => {
          const password = window.prompt(
            reason === 2
              ? "パスワードが正しくありません。もう一度入力してください。"
              : "このPDFはパスワードで保護されています。パスワードを入力してください。"
          );

          if (password === null) {
            passwordCancelled = true;
            if (!cancelled) {
              setLoadError(
                "パスワード入力がキャンセルされたため、PDFを開けませんでした。"
              );
            }
            void loadingTask.destroy();
            return;
          }

          updatePassword(password);
        };

        loadedDocument = await loadingTask.promise;
        if (cancelled || passwordCancelled) return;

        setPdf(loadedDocument);
        setTotalPages(pane, loadedDocument.numPages);

        const firstPage = await loadedDocument.getPage(1);
        const baseViewport = firstPage.getViewport({ scale: 1 });

        if (!cancelled) {
          setBasePageSize({
            width: baseViewport.width,
            height: baseViewport.height,
          });
        }
      } catch (error) {
        console.error(`[${pane}] PDF load failed`, error);

        if (!cancelled && !passwordCancelled) {
          setLoadError(
            [
              "PDFの読み込みに失敗しました。",
              "",
              getReadableErrorMessage(error),
              "",
              "パスワード付きPDFの場合は、正しいパスワードを入力してください。",
              "",
              "file:/// のPDFを開いている場合は、Chrome拡張の詳細画面で",
              "「ファイルのURLへのアクセスを許可する」をONにしてください。",
              "",
              "日本語ファイル名や特殊フォントを含むPDFの場合、",
              "cMap / standardFontData の設定が必要なことがあります。",
            ].join("\n")
          );
        }
      }
    }

    void loadPdfDocument(paneState.pdfUrl);

    return () => {
      cancelled = true;
      if (loadingTask && !loadedDocument) {
        try {
          void loadingTask.destroy();
        } catch {
          // The loading task may already be complete.
        }
      }
    };
  }, [pane, paneState.pdfUrl, setTotalPages]);

  /*
   * The document's own bookmark tree, if it has one. It is far more accurate
   * than anything the heuristic pass can infer from the text layer, so it is
   * read once per document and handed to the parent, which prefers it.
   */
  useEffect(() => {
    if (!pdf || !onEmbeddedOutline) return;

    let cancelled = false;

    void loadEmbeddedOutline(pdf, pane).then((items) => {
      if (!cancelled) onEmbeddedOutline(pane, items);
    });

    return () => {
      cancelled = true;
    };
  }, [onEmbeddedOutline, pane, pdf]);

  /*
   * The visible text layer only extracts pages that are rendered, so search,
   * outline, and formula detection used to only "see" pages the user had
   * already scrolled past. Extract every page's text in the background (at
   * the pane's current scale, matching what TextLayer would produce) so
   * those features work across the whole document immediately after a PDF
   * loads. Rendering stays lazy; only the (much cheaper) text extraction is
   * eager here.
   */
  useEffect(() => {
    if (!pdf) return;

    const extractionScale = paneState.userScale;

    if (
      lastEagerExtractionRef.current &&
      lastEagerExtractionRef.current.pdf === pdf &&
      Math.abs(lastEagerExtractionRef.current.scale - extractionScale) <
        SCALE_EPSILON
    ) {
      return;
    }

    lastEagerExtractionRef.current = { pdf, scale: extractionScale };
    let cancelled = false;

    async function extractAllPages() {
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        if (cancelled) return;

        try {
          const page = await pdf.getPage(pageNumber);
          if (cancelled) return;

          const viewport = page.getViewport({ scale: extractionScale });
          const textContent = await page.getTextContent({
            disableCombineTextItems: false,
            includeMarkedContent: false,
          } as any);
          if (cancelled) return;

          onTextItems(
            pane,
            pageNumber,
            buildPdfTextItems(textContent, viewport, pageNumber)
          );
        } catch (error) {
          console.error(
            `[${pane}] background text extraction failed (page ${pageNumber})`,
            error
          );
        }

        // Yield between pages so large documents never block scrolling/typing.
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
    }

    void extractAllPages();

    return () => {
      cancelled = true;
    };
  }, [pdf, pane, paneState.userScale, onTextItems]);

  const getDominantVisiblePage = useCallback((): number => {
    if (fullscreenMode) return paneState.pageNumber;

    const container = containerRef.current;
    if (!container || !pdf) return paneState.pageNumber;

    const viewportCenter = container.scrollTop + container.clientHeight / 2;
    const found = findPageAtScrollPosition({
      container: container as HTMLElement,
      pageRefs: pageRefs.current,
      totalPages: pdf.numPages,
      targetPosition: viewportCenter,
    });

    return found ?? paneState.pageNumber;
  }, [fullscreenMode, paneState.pageNumber, pdf]);

  const getScrollAnchor = useCallback((): ScrollAnchor | null => {
    if (fullscreenMode) return latestStableAnchorRef.current;

    const container = containerRef.current;
    if (!container || !pdf) return latestStableAnchorRef.current;

    const page = getDominantVisiblePage();
    const pageElement = pageRefs.current[page];
    if (!pageElement) return latestStableAnchorRef.current;

    const box = getScrollSpaceBox(pageElement, container as HTMLElement);
    const centerXInPage =
      container.scrollLeft + container.clientWidth / 2 - box.left;
    const centerYInPage =
      container.scrollTop + container.clientHeight / 2 - box.top;

    return {
      page,
      ratioX: box.width > 0 ? clampNumber(centerXInPage / box.width, 0, 1) : 0.5,
      ratioY: box.height > 0 ? clampNumber(centerYInPage / box.height, 0, 1) : 0,
    };
  }, [fullscreenMode, getDominantVisiblePage, pdf]);

  const getPointerScrollAnchor = useCallback(
    (clientX: number, clientY: number): PointerScrollAnchor | null => {
      if (fullscreenMode) return null;

      const container = containerRef.current;
      if (!container || !pdf) return null;

      const containerRect = container.getBoundingClientRect();
      const viewportX = clampNumber(
        clientX - containerRect.left,
        0,
        container.clientWidth
      );
      const viewportY = clampNumber(
        clientY - containerRect.top,
        0,
        container.clientHeight
      );

      const page =
        findPageAtScrollPosition({
          container: container as HTMLElement,
          pageRefs: pageRefs.current,
          totalPages: pdf.numPages,
          targetPosition: container.scrollTop + viewportY,
        }) ?? getDominantVisiblePage();

      const pageElement = pageRefs.current[page];
      if (!pageElement) return null;

      /*
       * Anchor against the rendered PDF content box, not the wrapper. The
       * wrapper includes a fixed-size gutter (PAGE_HORIZONTAL_MARGIN /
       * PAGE_VERTICAL_MARGIN) that does not scale with zoom, while the CSS
       * preview transform scales the wrapper uniformly. Anchoring to the
       * gutter-inclusive wrapper would make the pointer-anchored point drift
       * between the preview and the committed layout.
       */
      const contentElement =
        pageElement.querySelector<HTMLElement>("[data-page]") ?? pageElement;

      const box = getScrollSpaceBox(contentElement, container as HTMLElement);
      const xInPage = container.scrollLeft + viewportX - box.left;
      const yInPage = container.scrollTop + viewportY - box.top;

      return {
        page,
        ratioX: box.width > 0 ? clampNumber(xInPage / box.width, 0, 1) : 0.5,
        ratioY: box.height > 0 ? clampNumber(yInPage / box.height, 0, 1) : 0,
        viewportX,
        viewportY,
      };
    },
    [fullscreenMode, getDominantVisiblePage, pdf]
  );

  const scrollToPage = useCallback(
    (pageNumber: number, behavior: ScrollBehavior = "smooth") => {
      if (fullscreenMode) return true;

      const container = containerRef.current;
      const pageElement = pageRefs.current[pageNumber];
      if (!container || !pageElement) return false;

      const box = getScrollSpaceBox(pageElement, container as HTMLElement);
      const targetLeft = box.left + box.width / 2 - container.clientWidth / 2;

      container.scrollTo({
        top: clampNumber(box.top, 0, getMaxScrollTop(container as HTMLElement)),
        left: clampNumber(
          targetLeft,
          0,
          getMaxScrollLeft(container as HTMLElement)
        ),
        behavior,
      });

      suppressPageDetectUntilRef.current =
        behavior === "smooth" ? Date.now() + 650 : Date.now() + 500;

      window.requestAnimationFrame(() => {
        latestStableAnchorRef.current = getScrollAnchor();
      });

      return true;
    },
    [fullscreenMode, getScrollAnchor]
  );

  const restoreScrollAnchor = useCallback(
    (anchor: ScrollAnchor | null) => {
      if (fullscreenMode || !anchor) return;

      const container = containerRef.current;
      const pageElement = pageRefs.current[anchor.page];
      if (!container || !pageElement) return;

      const box = getScrollSpaceBox(pageElement, container as HTMLElement);
      const targetLeft =
        box.left + box.width * anchor.ratioX - container.clientWidth / 2;
      const targetTop =
        box.top + box.height * anchor.ratioY - container.clientHeight / 2;

      container.scrollLeft = clampNumber(
        targetLeft,
        0,
        getMaxScrollLeft(container as HTMLElement)
      );
      container.scrollTop = clampNumber(
        targetTop,
        0,
        getMaxScrollTop(container as HTMLElement)
      );
      latestStableAnchorRef.current = getScrollAnchor();
    },
    [fullscreenMode, getScrollAnchor]
  );

  const restorePointerScrollAnchor = useCallback(
    (anchor: PointerScrollAnchor | null) => {
      if (fullscreenMode || !anchor) return;

      const container = containerRef.current;
      const pageElement = pageRefs.current[anchor.page];
      if (!container || !pageElement) return;

      const contentElement =
        pageElement.querySelector<HTMLElement>("[data-page]") ?? pageElement;

      const box = getScrollSpaceBox(contentElement, container as HTMLElement);
      const targetLeft = box.left + box.width * anchor.ratioX - anchor.viewportX;
      const targetTop = box.top + box.height * anchor.ratioY - anchor.viewportY;

      container.scrollLeft = clampNumber(
        targetLeft,
        0,
        getMaxScrollLeft(container as HTMLElement)
      );
      container.scrollTop = clampNumber(
        targetTop,
        0,
        getMaxScrollTop(container as HTMLElement)
      );
      latestStableAnchorRef.current = getScrollAnchor();
    },
    [fullscreenMode, getScrollAnchor]
  );

  useEffect(() => {
    if (fullscreenMode) return;

    /*
     * The parent cancels a preview when something else takes over (page jump,
     * pane swap, Escape). Drop the CSS preview and fall back to the committed
     * scale, otherwise the pane would stay visually scaled forever.
     */
    if (!zoomPreview) {
      if (pendingZoomRequestIdRef.current === null) return;

      pendingZoomRequestIdRef.current = null;
      pendingZoomTargetScaleRef.current = null;
      pointerZoomAnchorRef.current = null;
      setActiveZoomPreview(null);
      setLayoutScale(effectiveScale);
      return;
    }

    /*
     * Only the first wheel tick of a gesture may measure the anchor. Later
     * ticks arrive while .pdf-pages-content is already CSS-scaled by the
     * preview, so the pointer would map to a different content point and the
     * view would drift away from where the user started zooming.
     */
    if (!pointerZoomAnchorRef.current) {
      const pointerAnchor = getPointerScrollAnchor(
        zoomPreview.clientX,
        zoomPreview.clientY
      );

      if (pointerAnchor) {
        pointerZoomAnchorRef.current = pointerAnchor;
      }
    }

    pendingZoomRequestIdRef.current = zoomPreview.requestId;
    pendingZoomTargetScaleRef.current = zoomPreview.targetScale;
    setActiveZoomPreview(zoomPreview);
    suppressPageDetectUntilRef.current = Date.now() + 500;
  }, [effectiveScale, fullscreenMode, getPointerScrollAnchor, zoomPreview]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !basePageSize) return;

    const updateFitAndShrinkIfNeeded = () => {
      /*
       * clientWidth includes the pane's own padding, so fitting against it
       * produced a page marginally wider than the visible area. That is
       * invisible while the pane clips, but fullscreen now scrolls and the
       * overflow would show up as a page that never quite fits.
       */
      const paneStyle = window.getComputedStyle(container);
      const horizontalPadding =
        (parseFloat(paneStyle.paddingLeft) || 0) +
        (parseFloat(paneStyle.paddingRight) || 0);

      const availableWidth =
        container.clientWidth -
        horizontalPadding -
        PANE_HORIZONTAL_PADDING -
        AUTO_FIT_MARGIN;
      const availableHeight =
        container.clientHeight - PANE_VERTICAL_PADDING - AUTO_FIT_MARGIN;

      if (availableWidth <= 0 || availableHeight <= 0) return;

      setPaneViewportWidth(availableWidth);

      const fitScale = Math.max(
        MIN_SCALE,
        availableWidth / basePageSize.width
      );
      setFitScale(pane, fitScale);

      if (fullscreenMode) {
        lastAvailableWidthRef.current = availableWidth;
        lastMeasuredUserScaleRef.current = latestUserScaleRef.current;
        return;
      }

      const previousAvailableWidth = lastAvailableWidthRef.current;
      const currentUserScale = latestUserScaleRef.current;
      const previousMeasuredScale = lastMeasuredUserScaleRef.current;
      const isInitialMeasure = previousAvailableWidth === null;
      const paneBecameNarrower =
        previousAvailableWidth !== null &&
        availableWidth < previousAvailableWidth - 2;
      const scaleChangedSinceLastMeasure =
        Math.abs(currentUserScale - previousMeasuredScale) > SCALE_EPSILON;
      const shouldAutoShrink =
        !scaleChangedSinceLastMeasure &&
        (isInitialMeasure || paneBecameNarrower) &&
        basePageSize.width * currentUserScale > availableWidth;

      if (shouldAutoShrink) {
        const nextScale = Math.max(MIN_SCALE, fitScale);
        if (nextScale < currentUserScale) {
          pendingScaleAnchorRef.current = getScrollAnchor();
          setUserScale(pane, nextScale);
        }
      }

      lastAvailableWidthRef.current = availableWidth;
      lastMeasuredUserScaleRef.current = currentUserScale;
    };

    const observer = new ResizeObserver(() =>
      window.requestAnimationFrame(updateFitAndShrinkIfNeeded)
    );

    observer.observe(container);
    window.requestAnimationFrame(updateFitAndShrinkIfNeeded);

    return () => observer.disconnect();
  }, [
    pane,
    basePageSize,
    fullscreenMode,
    getScrollAnchor,
    setFitScale,
    setUserScale,
  ]);

  const renderedPages = useMemo(() => {
    const result = new Set<number>();
    if (!pdf) return result;

    if (fullscreenMode) {
      result.add(paneState.pageNumber);
      return result;
    }

    addPageRange(
      result,
      paneState.pageNumber,
      PAGE_RENDER_RADIUS,
      pdf.numPages
    );

    for (const page of observedPages) {
      addPageRange(result, page, 1, pdf.numPages);
    }

    if (pointerZoomAnchorRef.current) {
      result.add(pointerZoomAnchorRef.current.page);
    }

    return result;
  }, [fullscreenMode, observedPages, paneState.pageNumber, pdf]);

  const textLayerPages = useMemo(() => {
    const result = new Set<number>();
    if (!pdf) return result;

    addPageRange(
      result,
      paneState.pageNumber,
      TEXT_LAYER_RADIUS,
      pdf.numPages
    );

    for (const page of observedPages) {
      result.add(page);
    }

    return result;
  }, [observedPages, paneState.pageNumber, pdf]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !pdf || fullscreenMode) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const nearPages = new Set<number>();

        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const page = Number(
            (entry.target as HTMLElement).dataset.pageWrapper
          );
          if (Number.isFinite(page) && page >= 1) nearPages.add(page);
        }

        if (nearPages.size === 0) return;

        setObservedPages((current) => {
          const next = new Set(current);
          let changed = false;

          for (const page of nearPages) {
            if (!next.has(page)) {
              next.add(page);
              changed = true;
            }
          }

          return changed ? next : current;
        });
      },
      {
        root: container,
        rootMargin: OBSERVER_ROOT_MARGIN,
        threshold: 0.01,
      }
    );

    for (let page = 1; page <= pdf.numPages; page += 1) {
      const element = pageRefs.current[page];
      if (element) observer.observe(element);
    }

    return () => observer.disconnect();
  }, [fullscreenMode, pdf, basePageSize]);

  useEffect(() => {
    if (!pdf || initialScrollDoneRef.current) return;

    const targetPage = paneState.pageNumber;
    let cancelled = false;
    let attempts = 0;
    suppressPageDetectUntilRef.current = Date.now() + 1500;

    const tryScroll = () => {
      if (cancelled || initialScrollDoneRef.current) return;

      attempts += 1;
      const didScroll = scrollToPage(targetPage, "auto");

      if (didScroll || attempts >= 30) {
        initialScrollDoneRef.current = true;
        suppressPageDetectUntilRef.current = Date.now() + 500;
        latestStableAnchorRef.current = getScrollAnchor();
        return;
      }

      window.setTimeout(tryScroll, 50);
    };

    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(tryScroll)
    );

    return () => {
      cancelled = true;
    };
  }, [getScrollAnchor, pdf, paneState.pageNumber, scrollToPage]);

  useEffect(() => {
    if (!pdf || paneState.jumpRequestId === lastJumpRequestIdRef.current) {
      return;
    }

    lastJumpRequestIdRef.current = paneState.jumpRequestId;
    setObservedPages((current) => {
      const next = new Set(current);
      next.add(paneState.pageNumber);
      return next;
    });

    window.requestAnimationFrame(() => {
      const didScroll = scrollToPage(paneState.pageNumber, "smooth");
      if (!didScroll) {
        window.setTimeout(
          () => scrollToPage(paneState.pageNumber, "smooth"),
          80
        );
      }
    });
  }, [pdf, paneState.jumpRequestId, paneState.pageNumber, scrollToPage]);

  useLayoutEffect(() => {
    if (!pdf) return;

    const previousScale = previousScaleRef.current;
    if (previousScale === paneState.userScale) {
      latestStableAnchorRef.current = getScrollAnchor();
      return;
    }

    previousScaleRef.current = paneState.userScale;
    if (pendingZoomRequestIdRef.current !== null) return;

    setLayoutScale(effectiveScale);
    const anchor =
      pendingScaleAnchorRef.current ?? latestStableAnchorRef.current;

    /*
     * Button/keyboard zoom changes userScale directly with no debounce, so a
     * burst of clicks (or held-down Ctrl+/-) can trigger this effect again
     * before the previous run's double-rAF has restored the scroll position.
     * Each run used to schedule its own independent restore regardless, so
     * whichever one's rAFs happened to fire last "won" using whatever anchor
     * it had captured - typically a stale one from mid-transition - which is
     * what made rapid zooming drift away from the page the user was on. Only
     * the most recent scheduled restore may run; every earlier one it
     * superseded is a no-op, since the newest anchor is the one that reflects
     * where the user actually was before the whole burst started.
     */
    const requestId = ++scaleRestoreRequestIdRef.current;

    /*
     * Arm the suppression window right away, not only once a restore actually
     * runs. restoreScrollAnchor assigns scrollTop/scrollLeft directly, which
     * still dispatches an async native "scroll" event; during a rapid burst
     * every click but the last has its own restore skipped by the requestId
     * check above, so if the window were only (re-)armed by a restore that
     * ran, a scroll event landing in the gap between two superseded clicks
     * would go unsuppressed and updateDominantVisiblePage would read the page
     * mid-transition - between one click's layout and the next - and shove
     * paneState.pageNumber to whatever that momentary snapshot showed.
     */
    suppressPageDetectUntilRef.current = Date.now() + 300;

    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => {
        if (scaleRestoreRequestIdRef.current !== requestId) return;

        restoreScrollAnchor(anchor);
        pendingScaleAnchorRef.current = null;
        suppressPageDetectUntilRef.current = Date.now() + 300;
      })
    );
  }, [
    effectiveScale,
    getScrollAnchor,
    pdf,
    paneState.userScale,
    restoreScrollAnchor,
  ]);

  useEffect(() => {
    if (!pdf) {
      lastFullscreenModeRef.current = fullscreenMode;
      return;
    }

    const wasFullscreen = lastFullscreenModeRef.current;
    lastFullscreenModeRef.current = fullscreenMode;

    if (fullscreenMode && !wasFullscreen) {
      const startPage = getDominantVisiblePage();
      setLayoutScale(effectiveScale);
      setPageNumber(pane, startPage);
      fullscreenAnchorRef.current = getScrollAnchor();
      latestStableAnchorRef.current = fullscreenAnchorRef.current;
      suppressPageDetectUntilRef.current = Date.now() + 500;
      return;
    }

    if (!fullscreenMode && wasFullscreen) {
      const anchor =
        fullscreenAnchorRef.current ?? latestStableAnchorRef.current;
      setLayoutScale(effectiveScale);
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() => {
          restoreScrollAnchor(anchor);
          suppressPageDetectUntilRef.current = Date.now() + 500;
        })
      );
    }
  }, [
    effectiveScale,
    fullscreenMode,
    getDominantVisiblePage,
    getScrollAnchor,
    pane,
    pdf,
    restoreScrollAnchor,
    setPageNumber,
  ]);

  const handlePageRenderComplete = useCallback(
    (event: PdfPageRenderCompleteEvent) => {
      const requestId = pendingZoomRequestIdRef.current;
      const expectedScale = pendingZoomTargetScaleRef.current;
      const anchor = pointerZoomAnchorRef.current;

      if (
        requestId === null ||
        expectedScale === null ||
        !anchor ||
        event.pane !== pane ||
        event.pageNumber !== anchor.page ||
        Math.abs(event.scale - expectedScale) > PREVIEW_SCALE_EPSILON
      ) {
        return;
      }

      /*
       * Geometry and preview are committed together. This avoids a frame in
       * which the old layout is shown without the CSS preview.
       */
      setLayoutScale(expectedScale);
      setActiveZoomPreview(null);

      window.requestAnimationFrame(() => {
        restorePointerScrollAnchor(anchor);
        pointerZoomAnchorRef.current = null;
        pendingZoomRequestIdRef.current = null;
        pendingZoomTargetScaleRef.current = null;
        pendingScaleAnchorRef.current = null;
        suppressPageDetectUntilRef.current = Date.now() + 350;
        onZoomPreviewCommitted?.(pane, requestId);
      });
    },
    [onZoomPreviewCommitted, pane, restorePointerScrollAnchor]
  );

  /*
   * Safety net for the wheel-zoom handshake. The CSS preview is normally
   * dropped once the anchor page reports a render at the new scale; if that
   * render never arrives (page unmounted, render failed) the pane would stay
   * stuck on the old geometry, so commit the new scale anyway.
   */
  useEffect(() => {
    if (pendingZoomRequestIdRef.current === null) return;

    const timer = window.setTimeout(() => {
      const requestId = pendingZoomRequestIdRef.current;
      const targetScale = pendingZoomTargetScaleRef.current;

      if (requestId === null || targetScale === null) return;
      if (
        Math.abs(targetScale - latestUserScaleRef.current) >
        PREVIEW_SCALE_EPSILON
      ) {
        return;
      }

      const anchor = pointerZoomAnchorRef.current;

      setLayoutScale(targetScale);
      setActiveZoomPreview(null);

      window.requestAnimationFrame(() => {
        restorePointerScrollAnchor(anchor);
        pointerZoomAnchorRef.current = null;
        pendingZoomRequestIdRef.current = null;
        pendingZoomTargetScaleRef.current = null;
        pendingScaleAnchorRef.current = null;
        suppressPageDetectUntilRef.current = Date.now() + 350;
        onZoomPreviewCommitted?.(pane, requestId);
      });
    }, ZOOM_COMMIT_FALLBACK_MS);

    return () => window.clearTimeout(timer);
  }, [
    onZoomPreviewCommitted,
    pane,
    paneState.userScale,
    restorePointerScrollAnchor,
  ]);

  /*
   * Fullscreen fits the page to the pane width, so a portrait page is taller
   * than the viewport and has to be scrollable. Start every page at its top
   * instead of inheriting the previous page's scroll offset.
   */
  useEffect(() => {
    if (!fullscreenMode || !pdf) return;

    const container = containerRef.current;
    if (!container) return;

    container.scrollTop = 0;
    container.scrollLeft = Math.max(
      0,
      (container.scrollWidth - container.clientWidth) / 2
    );
  }, [fullscreenMode, layoutScale, paneState.pageNumber, pdf]);

  const updateDominantVisiblePage = useCallback(() => {
    if (
      !pdf ||
      !initialScrollDoneRef.current ||
      Date.now() < suppressPageDetectUntilRef.current
    ) {
      return;
    }

    const bestPage = getDominantVisiblePage();
    if (bestPage !== paneState.pageNumber) {
      setPageNumber(pane, bestPage);
    }
  }, [
    getDominantVisiblePage,
    pane,
    paneState.pageNumber,
    pdf,
    setPageNumber,
  ]);

  const handleScroll = () => {
    if (!activeZoomPreview) {
      latestStableAnchorRef.current = getScrollAnchor();
    }

    if (tickingRef.current) return;
    tickingRef.current = true;

    window.requestAnimationFrame(() => {
      if (!activeZoomPreview) {
        latestStableAnchorRef.current = getScrollAnchor();
      }
      updateDominantVisiblePage();
      tickingRef.current = false;
    });
  };

  if (!paneState.pdfUrl) {
    return (
      <section className="pdf-pane is-empty" data-pane-id={pane}>
        <p className="pane-placeholder">PDFが読み込まれていません</p>
      </section>
    );
  }

  if (loadError) {
    return (
      <section className="pdf-pane is-empty" data-pane-id={pane}>
        <div className="pane-error">
          <h3>PDFを開けませんでした</h3>
          <pre>{loadError}</pre>
        </div>
      </section>
    );
  }

  if (!pdf || !basePageSize) {
    return (
      <section className="pdf-pane is-empty" data-pane-id={pane}>
        <p className="pane-placeholder">
          <span className="spinner" aria-hidden="true" />
          読み込み中…
        </p>
      </section>
    );
  }

  const visiblePageNumbers = fullscreenMode
    ? [paneState.pageNumber]
    : Array.from({ length: pdf.numPages }, (_, index) => index + 1);

  const placeholderWidth = basePageSize.width * layoutScale;
  const placeholderHeight = basePageSize.height * layoutScale;
  const pagesContentWidth = Math.max(
    paneViewportWidth,
    placeholderWidth + PAGE_HORIZONTAL_MARGIN
  );

  const previewTransformOrigin = (() => {
    if (!activeZoomPreview) return "50% 50%";

    const container = containerRef.current;
    const pagesContent = pagesContentRef.current;
    if (!container || !pagesContent) return "50% 50%";

    const containerRect = container.getBoundingClientRect();
    const originX =
      container.scrollLeft +
      activeZoomPreview.clientX -
      containerRect.left -
      pagesContent.offsetLeft;
    const originY =
      container.scrollTop +
      activeZoomPreview.clientY -
      containerRect.top -
      pagesContent.offsetTop;

    return `${originX}px ${originY}px`;
  })();

  return (
    <section
      ref={(element) => {
        containerRef.current = element;
        registerPaneScrollContainer(pane, element);
      }}
      className={isActive ? "pdf-pane active-pane" : "pdf-pane"}
      data-pane-id={pane}
      data-zoom-preview={activeZoomPreview ? "true" : "false"}
      onScroll={handleScroll}
    >
      {/*
        Page number and zoom now live in the pane's own toolbar. Fullscreen
        hides that toolbar behind a hover affordance, so a minimal read-only
        indicator stands in for it there.
      */}
      {fullscreenMode && (
        <div className="pane-hud">
          {paneState.pageNumber} / {paneState.totalPages}
        </div>
      )}

      <div
        ref={pagesContentRef}
        className={
          activeZoomPreview
            ? "pdf-pages-content zoom-preview-active"
            : "pdf-pages-content"
        }
        style={{
          width: `${pagesContentWidth}px`,
          minWidth: "100%",
          transform: activeZoomPreview
            ? `scale(${previewRatio})`
            : "none",
          transformOrigin: previewTransformOrigin,
        }}
      >
        {visiblePageNumbers.map((pageNumber) => {
          const shouldRender = renderedPages.has(pageNumber);
          const renderTextLayer = textLayerPages.has(pageNumber);

          return (
            <div
              key={pageNumber}
              className={
                shouldRender
                  ? "pdf-page-wrapper is-mounted"
                  : "pdf-page-wrapper is-placeholder"
              }
              ref={(element) => {
                pageRefs.current[pageNumber] = element;
              }}
              data-page-wrapper={pageNumber}
              style={{
                width: "100%",
                minWidth: `${placeholderWidth + PAGE_HORIZONTAL_MARGIN}px`,
                minHeight: `${placeholderHeight + PAGE_VERTICAL_MARGIN}px`,
                display: "flex",
                justifyContent: "center",
              }}
            >
              {shouldRender && (
                <PdfPage
                  pane={pane}
                  pdf={pdf}
                  pageNumber={pageNumber}
                  scale={effectiveScale}
                  debugTextLayer={debugTextLayer}
                  shouldRender
                  renderTextLayer={renderTextLayer}
                  onTextItems={(page, items) =>
                    onTextItems(pane, page, items)
                  }
                  onRenderComplete={handlePageRenderComplete}
                />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
