export type PaneId = "left" | "right";

/*
 * Image annotations and their per-page viewport baselines also need to
 * identify the floating "popup" blank PDF (see BlankPdfPopup), which is not
 * a third split-view pane - it never appears in viewerStore, never takes
 * part in a left/right swap, and is never a text box or drawing target. Only
 * the types below accept it; every left/right-swap helper that walks these
 * values must leave anything outside "left"/"right" untouched rather than
 * defaulting it to one side.
 */
export type AnnotationPaneId = PaneId | "popup";

export type PdfRect = {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PdfTextItem = {
  str: string;
  /*
   * Position of this run in the page's content stream. Runs belonging to the
   * same text object - one PowerPoint text box, one column of a paper - are
   * emitted consecutively, so a jump in this number is strong evidence that
   * two runs come from unrelated blocks even when they share a visual row.
   */
  order?: number;
  x: number;
  y: number;
  width: number;
  height: number;
  page: number;
  fontName?: string;
  fontFamily?: string;
  isBold?: boolean;
};

export type TextLine = {
  items: PdfTextItem[];
  text: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  column?: number;
};

export type FormulaCandidate = {
  id: string;
  pane: PaneId;
  page: number;
  rawText: string;
  latex: string;
  score: number;
  rect: PdfRect;
};

export type SearchResult = {
  id: string;
  pane: PaneId;
  page: number;
  text: string;
  rect: PdfRect;
};

export type OutlineItem = {
  id: string;
  pane: PaneId;
  page: number;
  title: string;
  level: number;
  rect: PdfRect;
};

export type HighlightSource = "outline" | "search" | "formula" | "manual";

export type HighlightTarget = {
  id: string;
  pane: PaneId;
  page: number;
  rect: PdfRect;
  label?: string;
  source?: HighlightSource;
};

export type OcrResult = {
  page: number;
  text: string;
};

export type PdfTextAlign = "left" | "center" | "right";
export type PdfTextFontWeight = "normal" | "bold";

export type PdfTextBox = {
  id: string;
  pane: PaneId;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fontSize: number;
  color: string;
  textAlign?: PdfTextAlign;
  fontWeight?: PdfTextFontWeight;
  italic?: boolean;
  underline?: boolean;
  backgroundColor?: string;
  opacity?: number;
};

export type PdfImageAnnotation = {
  id: string;
  pane: AnnotationPaneId;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  imageDataUrl: string;
  sourcePane?: AnnotationPaneId;
  sourcePage?: number;
};

export type PdfPageViewportInfo = {
  pane: AnnotationPaneId;
  page: number;
  width: number;
  height: number;
};
