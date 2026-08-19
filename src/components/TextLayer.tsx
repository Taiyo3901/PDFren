import { useEffect, useMemo, useRef } from "react";
import { buildPdfTextItems } from "../pdf/textItemsFromContent";
import type { PdfTextItem } from "../types/pdf";

type TextLayerProps = {
  textContent: any;
  viewport: any;
  pageNumber: number;
  debug?: boolean;
  onItems?: (page: number, items: PdfTextItem[]) => void;
};

/*
 * A shared offscreen canvas for measuring how wide the browser would
 * naturally render a span's text at a given font/size, reused across every
 * span/page instead of allocating a new canvas per render.
 */
let measureContext: CanvasRenderingContext2D | null = null;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureContext) return measureContext;
  if (typeof document === "undefined") return null;

  const canvas = document.createElement("canvas");
  measureContext = canvas.getContext("2d");
  return measureContext;
}

/*
 * PDF fonts are frequently embedded subsets named like "ABCDEF+TimesNewRomanPSMT"
 * - the 6-letter tag is a PDF-internal subset identifier the browser has no
 * knowledge of. Strip it and fall back to a generic family that at least
 * matches the general typeface category, so the browser substitutes a font
 * with roughly similar glyph metrics instead of the page default.
 */
function resolveCssFontFamily(fontFamily?: string): string {
  const raw = (fontFamily ?? "").replace(/^[A-Z]{6}\+/, "").trim();

  if (!raw) return "sans-serif";

  const lower = raw.toLowerCase();
  const escaped = raw.replace(/"/g, '\\"');

  if (/(mincho|serif|times|georgia|garamond|cambria|book)/.test(lower)) {
    return `"${escaped}", serif`;
  }

  if (/(courier|mono|consolas|menlo|typewriter)/.test(lower)) {
    return `"${escaped}", monospace`;
  }

  return `"${escaped}", sans-serif`;
}

function getTextContentSignature(textContent: any): string {
  const items = textContent?.items as any[] | undefined;

  if (!items || items.length === 0) {
    return "empty";
  }

  const first = String(items[0]?.str ?? "");
  const last = String(items[items.length - 1]?.str ?? "");

  return `${items.length}:${first}:${last}`;
}

export function TextLayer({
  textContent,
  viewport,
  pageNumber,
  debug = false,
  onItems,
}: TextLayerProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const onItemsRef = useRef<TextLayerProps["onItems"]>(onItems);

  useEffect(() => {
    onItemsRef.current = onItems;
  }, [onItems]);

  const renderKey = useMemo(() => {
    return [
      pageNumber,
      viewport?.width,
      viewport?.height,
      viewport?.scale,
      getTextContentSignature(textContent),
      debug ? "debug" : "normal",
    ].join("|");
  }, [pageNumber, viewport, textContent, debug]);

  useEffect(() => {
    const container = layerRef.current;

    if (!container) return;

    const handleNativeSelectStart = (event: Event) => {
      if (event.target === container) {
        event.preventDefault();
      }
    };

    container.addEventListener("selectstart", handleNativeSelectStart);

    return () => {
      container.removeEventListener("selectstart", handleNativeSelectStart);
    };
  }, []);

  useEffect(() => {
    const container = layerRef.current;

    if (!container || !textContent || !viewport) return;

    container.innerHTML = "";

    const positionedItems = buildPdfTextItems(textContent, viewport, pageNumber);
    const exportedItems = positionedItems;
    const measureCtx = getMeasureContext();

    const fragment = document.createDocumentFragment();

    for (const item of positionedItems) {
      const span = document.createElement("span");

      span.textContent = item.str;
      span.dataset.pdfText = "true";

      const fontFamily = resolveCssFontFamily(item.fontFamily);
      const fontWeight = item.isBold ? "bold" : "normal";
      const fontSize = Math.max(item.height, 1);

      span.style.position = "absolute";
      span.style.left = `${item.x}px`;
      span.style.top = `${item.y}px`;
      span.style.height = `${fontSize}px`;
      span.style.fontSize = `${fontSize}px`;
      span.style.fontFamily = fontFamily;
      span.style.fontWeight = fontWeight;
      span.style.lineHeight = "1";
      span.style.whiteSpace = "pre";
      span.style.display = "block";
      span.style.transformOrigin = "0 0";
      span.style.userSelect = "text";
      span.style.webkitUserSelect = "text";
      span.style.pointerEvents = "auto";
      span.style.cursor = "text";

      /*
       * The browser rarely has the PDF's exact embedded font, so the
       * natural rendered width of the substituted font almost never matches
       * the PDF's real glyph-run width. Without correcting for this, spans
       * either clip the visible text (when the substitute renders wider) or
       * sit misaligned from the glyphs painted on the canvas underneath
       * (when narrower). Match pdf.js's own text layer technique: measure
       * the natural width and squeeze/stretch it horizontally to fit.
       */
      if (item.width > 0 && measureCtx) {
        measureCtx.font = `${fontWeight === "bold" ? "bold " : ""}${fontSize}px ${fontFamily}`;
        const naturalWidth = measureCtx.measureText(item.str).width;

        if (naturalWidth > 0) {
          const scaleX = item.width / naturalWidth;
          if (Number.isFinite(scaleX) && scaleX > 0.1 && scaleX < 10) {
            span.style.transform = `scaleX(${scaleX})`;
          }
        }
      }

      if (debug) {
        span.style.color = item.isBold ? "blue" : "red";
        span.style.background = item.isBold
          ? "rgba(0,120,255,0.15)"
          : "rgba(255,0,0,0.15)";
        span.style.outline = item.isBold
          ? "1px solid rgba(0,120,255,0.5)"
          : "1px solid rgba(255,0,0,0.4)";
      } else {
        span.style.color = "transparent";
        span.style.background = "transparent";
      }

      fragment.appendChild(span);
    }

    container.appendChild(fragment);

    onItemsRef.current?.(pageNumber, exportedItems);
  }, [renderKey, textContent, viewport, pageNumber, debug]);

  const handleMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) {
      event.preventDefault();

      const selection = window.getSelection();
      selection?.removeAllRanges();
    }
  };

  return (
    <div
      ref={layerRef}
      className="pdf-text-layer"
      onMouseDown={handleMouseDown}
      style={{
        position: "absolute",
        inset: 0,
        width: `${viewport.width}px`,
        height: `${viewport.height}px`,
        overflow: "hidden",
        zIndex: 10,
        userSelect: "none",
        WebkitUserSelect: "none",
        pointerEvents: "auto",
        border: debug ? "1px solid red" : "none",
      }}
    />
  );
}