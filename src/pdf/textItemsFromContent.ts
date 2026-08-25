import { pdfjsLib } from "../lib/pdfjs";
import type { PdfTextItem } from "../types/pdf";

function isBoldFont(fontName?: string, fontFamily?: string): boolean {
  const source = `${fontName ?? ""} ${fontFamily ?? ""}`.toLowerCase();

  /*
   * "Gothic" denotes a sans-serif typeface family in Japanese typography
   * (e.g. MS Gothic, Yu Gothic) - it says nothing about weight, and most
   * Japanese PDFs use a Gothic font for regular body text. Matching it here
   * previously flagged nearly all Japanese body text as bold.
   */
  return (
    source.includes("bold") ||
    source.includes("black") ||
    source.includes("heavy") ||
    source.includes("semibold") ||
    source.includes("demibold") ||
    source.includes("medium")
  );
}

/*
 * Shared by TextLayer (rendered, visible pages) and PdfPane's background
 * extraction (all pages, so search/outline/formula detection work
 * immediately instead of only across pages the user has scrolled past).
 * Both callers must agree on this math so results are identical regardless
 * of which path produced them.
 */
export function buildPdfTextItems(
  textContent: any,
  viewport: any,
  pageNumber: number,
): PdfTextItem[] {
  const rawItems = (textContent?.items ?? []) as any[];
  const styles = textContent?.styles ?? {};

  return rawItems
    .filter(
      (item) => typeof item.str === "string" && item.str.trim().length > 0,
    )
    .map((item, index) => {
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);

      const x = tx[4];
      const baselineY = tx[5];

      const height =
        Math.hypot(tx[2], tx[3]) ||
        Math.abs((item.height ?? 10) * viewport.scale) ||
        10;

      const width =
        Math.abs((item.width ?? 0) * viewport.scale) ||
        Math.max(String(item.str).length * height * 0.5, 1);

      const fontName =
        typeof item.fontName === "string" ? item.fontName : undefined;
      const styleInfo = fontName ? styles[fontName] : undefined;
      const fontFamily =
        typeof styleInfo?.fontFamily === "string"
          ? styleInfo.fontFamily
          : undefined;

      const textItem: PdfTextItem = {
        str: String(item.str),
        order: index,
        x,
        y: baselineY - height,
        width,
        height,
        page: pageNumber,
        fontName,
        fontFamily,
        isBold: isBoldFont(fontName, fontFamily),
      };

      return textItem;
    })
    .sort((a, b) => {
      const yDiff = a.y - b.y;

      if (Math.abs(yDiff) > 3) {
        return yDiff;
      }

      return a.x - b.x;
    });
}
