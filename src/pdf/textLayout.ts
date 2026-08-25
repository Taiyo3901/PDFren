import type { PdfTextItem, TextLine } from "../types/pdf";

type RoughRow = {
  page: number;
  items: PdfTextItem[];
};

/** An empty vertical corridor that runs down a page between two columns. */
type Gutter = {
  start: number;
  end: number;
};

/*
 * Every threshold in this file is expressed relative to the text's own metrics
 * (median glyph height, median character width, width of the text block).
 *
 * PdfTextItem coordinates come from the page viewport, so they are already
 * multiplied by the current zoom. Absolute pixel constants therefore mean
 * different things at different zoom levels: the previous 36px floor for a
 * "column gap" was, at 100% zoom and a 10pt body font, wider than a real
 * two-column gutter (~18px), so the two columns were merged into one line and
 * headings and formulas came out spliced together.
 */
const ROW_CENTER_TOLERANCE_RATIO = 0.45;
const ROW_CENTER_MIN_RATIO = 0.28;

const GUTTER_BINS = 400;
const GUTTER_MIN_ROWS = 8;
const GUTTER_ROW_TOLERANCE_RATIO = 0.06;
const GUTTER_MIN_CHAR_WIDTHS = 3.5;
const GUTTER_MIN_TEXT_WIDTH_RATIO = 0.015;

const FALLBACK_GAP_HEIGHT_RATIO = 2.4;
const FALLBACK_GAP_CHAR_RATIO = 7;

/*
 * How far apart two runs may be in the content stream and still be considered
 * part of the same block. Consecutive runs of one text object differ by 1; a
 * different text box, or the other column of a paper, is emitted as a whole,
 * so the jump is large. A little slack absorbs runs that PDF producers emit
 * slightly out of order within a line.
 */
const MAX_ORDER_JUMP = 3;
const ORDER_SPLIT_MIN_CHAR_GAP = 0.6;

export function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function getMedian(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function getMedianCharWidth(items: PdfTextItem[], fallback: number): number {
  const widths = items
    .filter((item) => item.str.length > 0)
    .map((item) => item.width / Math.max(1, item.str.length))
    .filter((value) => Number.isFinite(value) && value > 0);

  return getMedian(widths) || fallback;
}

function getLineBounds(items: PdfTextItem[]): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const minX = Math.min(...items.map((item) => item.x));
  const maxX = Math.max(...items.map((item) => item.x + item.width));
  const minY = Math.min(...items.map((item) => item.y));
  const maxY = Math.max(...items.map((item) => item.y + item.height));

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function joinLineItems(items: PdfTextItem[]): string {
  const sorted = [...items].sort((a, b) => a.x - b.x);

  let text = "";
  let previousRight = 0;

  const medianHeight = getMedian(sorted.map((item) => item.height)) || 10;
  const medianCharWidth = getMedianCharWidth(sorted, medianHeight * 0.45);

  for (const item of sorted) {
    const gap = item.x - previousRight;

    if (
      text.length > 0 &&
      gap > Math.max(medianCharWidth * 0.55, medianHeight * 0.16)
    ) {
      text += " ";
    }

    text += item.str;
    previousRight = item.x + item.width;
  }

  return normalizeText(text);
}

function buildRoughRows(items: PdfTextItem[]): RoughRow[] {
  const sortedItems = [...items]
    .filter((item) => item.str.trim().length > 0)
    .sort((a, b) => {
      if (a.page !== b.page) {
        return a.page - b.page;
      }

      const aCenterY = a.y + a.height / 2;
      const bCenterY = b.y + b.height / 2;
      const yDiff = aCenterY - bCenterY;
      const minHeight = Math.min(a.height, b.height);

      if (
        Math.abs(yDiff) >
        Math.max(
          minHeight * ROW_CENTER_MIN_RATIO,
          minHeight * ROW_CENTER_TOLERANCE_RATIO,
        )
      ) {
        return yDiff;
      }

      return a.x - b.x;
    });

  const rows: RoughRow[] = [];

  for (const item of sortedItems) {
    const itemCenterY = item.y + item.height / 2;

    let matchedRow: RoughRow | null = null;

    for (const row of rows) {
      if (row.page !== item.page) {
        continue;
      }

      const rowHeights = row.items.map((rowItem) => rowItem.height);
      const rowMedianHeight = getMedian(rowHeights) || item.height || 10;

      const rowCenters = row.items.map(
        (rowItem) => rowItem.y + rowItem.height / 2,
      );
      const rowCenterY = getMedian(rowCenters);

      const threshold = Math.max(
        Math.min(rowMedianHeight, item.height) * ROW_CENTER_MIN_RATIO,
        Math.min(
          Math.max(rowMedianHeight, item.height) * ROW_CENTER_TOLERANCE_RATIO,
          rowMedianHeight * 0.75,
        ),
      );

      if (Math.abs(rowCenterY - itemCenterY) <= threshold) {
        matchedRow = row;
        break;
      }
    }

    if (matchedRow) {
      matchedRow.items.push(item);
      matchedRow.items.sort((a, b) => a.x - b.x);
    } else {
      rows.push({
        page: item.page,
        items: [item],
      });
    }
  }

  return rows;
}

/*
 * Finds the vertical corridors that separate the columns of one page.
 *
 * A per-row gap test cannot tell a wide word space from a column boundary,
 * because it only ever sees one row. A real gutter is instead visible in the
 * page as a whole: it is a band of x positions that stays empty over almost
 * every row. Projecting the rows onto the x axis and looking for such bands
 * needs no magic pixel constant and adapts to any zoom, page size or layout.
 */
function detectPageGutters(rows: RoughRow[]): Gutter[] {
  if (rows.length < GUTTER_MIN_ROWS) return [];

  const items = rows.flatMap((row) => row.items);
  if (items.length === 0) return [];

  const minX = Math.min(...items.map((item) => item.x));
  const maxX = Math.max(...items.map((item) => item.x + item.width));
  const textWidth = maxX - minX;

  if (!Number.isFinite(textWidth) || textWidth <= 0) return [];

  const binWidth = textWidth / GUTTER_BINS;
  if (binWidth <= 0) return [];

  // How many rows have any text over each slice of the page width.
  const rowCoverage = new Uint32Array(GUTTER_BINS);
  const covered = new Uint8Array(GUTTER_BINS);

  for (const row of rows) {
    covered.fill(0);

    for (const item of row.items) {
      const from = Math.max(0, Math.floor((item.x - minX) / binWidth));
      const to = Math.min(
        GUTTER_BINS - 1,
        Math.ceil((item.x + item.width - minX) / binWidth) - 1,
      );

      for (let bin = from; bin <= to; bin += 1) covered[bin] = 1;
    }

    for (let bin = 0; bin < GUTTER_BINS; bin += 1) {
      if (covered[bin]) rowCoverage[bin] += 1;
    }
  }

  /*
   * A handful of rows may legitimately cross a gutter - a title, a wide table,
   * a full-width figure caption - so a band is still considered empty when a
   * small share of the rows covers it.
   */
  const tolerance = Math.floor(rows.length * GUTTER_ROW_TOLERANCE_RATIO);

  const medianHeight = getMedian(items.map((item) => item.height)) || 10;
  const medianCharWidth = getMedianCharWidth(items, medianHeight * 0.45);
  const minGutterWidth = Math.max(
    medianCharWidth * GUTTER_MIN_CHAR_WIDTHS,
    textWidth * GUTTER_MIN_TEXT_WIDTH_RATIO,
  );

  const gutters: Gutter[] = [];
  let runStart = -1;

  for (let bin = 0; bin <= GUTTER_BINS; bin += 1) {
    const isEmpty = bin < GUTTER_BINS && rowCoverage[bin] <= tolerance;

    if (isEmpty) {
      if (runStart === -1) runStart = bin;
      continue;
    }

    if (runStart === -1) continue;

    // Runs touching either edge are the page margins, not interior gutters.
    if (runStart > 0 && bin < GUTTER_BINS) {
      const start = minX + runStart * binWidth;
      const end = minX + bin * binWidth;

      if (end - start >= minGutterWidth) {
        gutters.push({ start, end });
      }
    }

    runStart = -1;
  }

  return gutters;
}

function getColumnIndex(item: PdfTextItem, gutters: Gutter[]): number {
  /*
   * Placed by the item's centre, so an element that deliberately spans a
   * gutter (a banner title) stays in one piece instead of being cut in half.
   */
  const center = item.x + item.width / 2;
  let index = 0;

  for (const gutter of gutters) {
    if (center > (gutter.start + gutter.end) / 2) index += 1;
  }

  return index;
}

function splitRowAtGutters(row: RoughRow, gutters: Gutter[]): PdfTextItem[][] {
  const items = [...row.items].sort((a, b) => a.x - b.x);

  if (gutters.length === 0 || items.length <= 1) {
    return [items];
  }

  const byColumn = new Map<number, PdfTextItem[]>();

  for (const item of items) {
    const column = getColumnIndex(item, gutters);
    const current = byColumn.get(column) ?? [];
    current.push(item);
    byColumn.set(column, current);
  }

  return [...byColumn.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, columnItems]) => columnItems);
}

/*
 * Splits a row wherever two neighbouring runs are far apart in the content
 * stream.
 *
 * Geometry alone cannot separate a slide's floating callout box from the body
 * text it happens to sit beside: there is no page-wide gutter, and the gap can
 * be small. But the producer wrote each text box as one uninterrupted run of
 * drawing operations, so their positions in the content stream are far apart -
 * which is exactly the evidence needed, and it costs nothing to keep.
 */
function splitRowByContentOrder(items: PdfTextItem[]): PdfTextItem[][] {
  if (items.length <= 1) return [items];
  if (items.some((item) => typeof item.order !== "number")) return [items];

  const medianHeight = getMedian(items.map((item) => item.height)) || 10;
  const medianCharWidth = getMedianCharWidth(items, medianHeight * 0.45);
  const minGap = medianCharWidth * ORDER_SPLIT_MIN_CHAR_GAP;

  const groups: PdfTextItem[][] = [];
  let currentGroup: PdfTextItem[] = [items[0]];

  for (let index = 1; index < items.length; index += 1) {
    const previous = items[index - 1];
    const current = items[index];

    const orderJump = Math.abs((current.order ?? 0) - (previous.order ?? 0));
    const gap = current.x - (previous.x + previous.width);

    /*
     * Both conditions are required: a large jump on its own happens inside a
     * single line when a producer interleaves runs, and a gap on its own is
     * just wide spacing.
     */
    if (orderJump > MAX_ORDER_JUMP && gap > minGap) {
      groups.push(currentGroup);
      currentGroup = [current];
    } else {
      currentGroup.push(current);
    }
  }

  groups.push(currentGroup);

  return groups;
}

/*
 * Secondary split for text that shares a row without a page-wide gutter
 * between it - table cells, or a two-up layout on a page with too few rows to
 * detect gutters from. The threshold is deliberately generous so that ordinary
 * word and sentence spacing never splits a line.
 */
function splitRowByLargeHorizontalGaps(items: PdfTextItem[]): PdfTextItem[][] {
  if (items.length <= 1) {
    return [items];
  }

  const medianHeight = getMedian(items.map((item) => item.height)) || 10;
  const medianCharWidth = getMedianCharWidth(items, medianHeight * 0.45);

  const largeGapThreshold = Math.max(
    medianHeight * FALLBACK_GAP_HEIGHT_RATIO,
    medianCharWidth * FALLBACK_GAP_CHAR_RATIO,
  );

  const groups: PdfTextItem[][] = [];
  let currentGroup: PdfTextItem[] = [items[0]];

  for (let index = 1; index < items.length; index += 1) {
    const previous = items[index - 1];
    const current = items[index];

    const gap = current.x - (previous.x + previous.width);

    if (gap > largeGapThreshold) {
      groups.push(currentGroup);
      currentGroup = [current];
    } else {
      currentGroup.push(current);
    }
  }

  groups.push(currentGroup);

  return groups;
}

export function buildTextLines(items: PdfTextItem[]): TextLine[] {
  const roughRows = buildRoughRows(items);

  const rowsByPage = new Map<number, RoughRow[]>();

  for (const row of roughRows) {
    const current = rowsByPage.get(row.page) ?? [];
    current.push(row);
    rowsByPage.set(row.page, current);
  }

  const lines: TextLine[] = [];

  for (const [page, pageRows] of rowsByPage) {
    const gutters = detectPageGutters(pageRows);

    for (const row of pageRows) {
      for (const columnItems of splitRowAtGutters(row, gutters)) {
        for (const orderedItems of splitRowByContentOrder(columnItems)) {
          for (const group of splitRowByLargeHorizontalGaps(orderedItems)) {
            if (group.length === 0) continue;

            const bounds = getLineBounds(group);
            const text = joinLineItems(group);

            if (!text) continue;

            lines.push({
              items: [...group].sort((a, b) => a.x - b.x),
              text,
              page,
              x: bounds.x,
              y: bounds.y,
              width: bounds.width,
              height: bounds.height,
              column: getColumnIndex(group[0], gutters),
            });
          }
        }
      }
    }
  }

  return lines.sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page;

    const columnA = a.column ?? 0;
    const columnB = b.column ?? 0;
    if (columnA !== columnB) return columnA - columnB;

    const yDiff = a.y - b.y;
    const tolerance = Math.min(a.height, b.height) * 0.3;

    if (Math.abs(yDiff) > tolerance) return yDiff;

    return a.x - b.x;
  });
}

export function itemsToPlainText(items: PdfTextItem[]): string {
  return buildTextLines(items)
    .map((line) => line.text)
    .filter(Boolean)
    .join("\n");
}
