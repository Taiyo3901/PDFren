import { create } from "zustand";
import type { PaneId } from "../types/pdf";
import { rotatePointClockwise } from "../pdf/rotateGeometry";

export type DrawPoint = {
  x: number;
  y: number;
};

export type DrawStroke = {
  id: string;
  pane: PaneId;
  page: number;
  color: string;
  width: number;
  points: DrawPoint[];
};

export type DrawTool = "pen" | "eraser";

/*
 * Whether a stroke point falls inside the eraser at `center`. The eraser is
 * a circle in on-screen pixels, but stroke points are stored as fractions of
 * the page's width/height (see FreehandDrawLayer) so they survive zoom and
 * rotation. radiusX/radiusY are that same circle's radius pre-divided by the
 * page's current width/height, which turns the pixel-space circle test into
 * an equivalent ellipse test in fraction space - exact, not an approximation.
 */
function isPointErased(
  point: DrawPoint,
  center: DrawPoint,
  radiusX: number,
  radiusY: number
): boolean {
  if (radiusX <= 0 || radiusY <= 0) return false;

  const dx = (point.x - center.x) / radiusX;
  const dy = (point.y - center.y) / radiusY;

  return dx * dx + dy * dy <= 1;
}

/*
 * Erases the part of a stroke that falls under the eraser, splitting it into
 * however many unbroken pieces remain (zero, one, or several - erasing the
 * middle of a stroke leaves two). Returns null when the stroke is untouched,
 * so the caller can keep the original object and avoid needless re-renders.
 */
function eraseStroke(
  stroke: DrawStroke,
  center: DrawPoint,
  radiusX: number,
  radiusY: number
): DrawStroke[] | null {
  const points = stroke.points;
  const hits = points.map((point) => isPointErased(point, center, radiusX, radiusY));

  if (!hits.some(Boolean)) return null;

  const segments: DrawPoint[][] = [];
  let current: DrawPoint[] = [];

  for (let index = 0; index < points.length; index += 1) {
    if (hits[index]) {
      if (current.length >= 2) segments.push(current);
      current = [];
    } else {
      current.push(points[index]);
    }
  }

  if (current.length >= 2) segments.push(current);

  return segments.map((segmentPoints, index) => ({
    ...stroke,
    id: segments.length === 1 ? stroke.id : `${stroke.id}-e${index}`,
    points: segmentPoints,
  }));
}

type PdfDrawingState = {
  drawingMode: boolean;
  tool: DrawTool;
  penColor: string;
  penWidth: number;
  eraserWidth: number;
  strokes: DrawStroke[];

  setDrawingMode: (enabled: boolean) => void;
  toggleDrawingMode: () => void;
  setTool: (tool: DrawTool) => void;
  setPenColor: (color: string) => void;
  setPenWidth: (width: number) => void;
  setEraserWidth: (width: number) => void;

  addStroke: (stroke: DrawStroke) => void;
  eraseAt: (
    pane: PaneId,
    page: number,
    point: DrawPoint,
    radiusX: number,
    radiusY: number
  ) => void;
  undoStroke: (pane?: PaneId, page?: number) => void;
  clearStrokes: (pane?: PaneId, page?: number) => void;
  clearPaneStrokes: (pane: PaneId) => void;
  restorePaneStrokes: (pane: PaneId, strokes: DrawStroke[]) => void;
  swapPaneStrokes: () => void;
  rotatePageStrokes90: (
    pane: PaneId,
    page: number,
    containerHeight: number
  ) => void;
  removePageAndShiftStrokes: (pane: PaneId, deletedPage: number) => void;
};

export const usePdfDrawingStore = create<PdfDrawingState>((set) => ({
  drawingMode: false,
  tool: "pen",
  penColor: "#ef4444",
  penWidth: 3,
  eraserWidth: 24,
  strokes: [],

  setDrawingMode: (enabled) => {
    set({ drawingMode: enabled });
  },

  toggleDrawingMode: () => {
    set((state) => ({
      drawingMode: !state.drawingMode,
    }));
  },

  setTool: (tool) => {
    set({ tool });
  },

  setPenColor: (color) => {
    set({ penColor: color });
  },

  setPenWidth: (width) => {
    set({
      penWidth: Math.min(32, Math.max(1, Math.floor(width))),
    });
  },

  setEraserWidth: (width) => {
    set({
      eraserWidth: Math.min(120, Math.max(8, Math.floor(width))),
    });
  },

  addStroke: (stroke) => {
    set((state) => ({
      strokes: [...state.strokes, stroke],
    }));
  },

  eraseAt: (pane, page, point, radiusX, radiusY) => {
    set((state) => {
      let changed = false;
      const nextStrokes: DrawStroke[] = [];

      for (const stroke of state.strokes) {
        if (stroke.pane !== pane || stroke.page !== page) {
          nextStrokes.push(stroke);
          continue;
        }

        const result = eraseStroke(stroke, point, radiusX, radiusY);

        if (result === null) {
          nextStrokes.push(stroke);
        } else {
          changed = true;
          nextStrokes.push(...result);
        }
      }

      return changed ? { strokes: nextStrokes } : state;
    });
  },

  undoStroke: (pane, page) => {
    set((state) => {
        const targetIndex = [...state.strokes]
        .map((stroke, index) => ({ stroke, index }))
        .reverse()
        .find(({ stroke }) => {
            if (pane && stroke.pane !== pane) return false;
            if (typeof page === "number" && stroke.page !== page) return false;
            return true;
        })?.index;

        if (typeof targetIndex !== "number") {
        return state;
        }

        return {
        strokes: state.strokes.filter((_, index) => index !== targetIndex),
        };
    });
  },

  clearStrokes: (pane, page) => {
    set((state) => ({
      strokes: state.strokes.filter((stroke) => {
        if (pane && stroke.pane !== pane) return true;
        if (typeof page === "number" && stroke.page !== page) return true;
        return false;
      }),
    }));
  },

  clearPaneStrokes: (pane) => {
    set((state) => ({
      strokes: state.strokes.filter((stroke) => stroke.pane !== pane),
    }));
  },

  restorePaneStrokes: (pane, strokes) => {
    set((state) => ({
      strokes: [
        ...state.strokes.filter((stroke) => stroke.pane !== pane),
        ...strokes,
      ],
    }));
  },

  swapPaneStrokes: () => {
    set((state) => ({
      strokes: state.strokes.map((stroke) => ({
        ...stroke,
        pane: stroke.pane === "left" ? "right" : "left",
      })),
    }));
  },

  rotatePageStrokes90: (pane, page, containerHeight) => {
    set((state) => {
      if (containerHeight <= 0) return state;

      return {
        strokes: state.strokes.map((stroke) => {
          if (stroke.pane !== pane || stroke.page !== page) return stroke;

          return {
            ...stroke,
            points: stroke.points.map((point) =>
              rotatePointClockwise(point, containerHeight)
            ),
          };
        }),
      };
    });
  },

  removePageAndShiftStrokes: (pane, deletedPage) => {
    set((state) => ({
      strokes: state.strokes
        .filter((stroke) => stroke.pane !== pane || stroke.page !== deletedPage)
        .map((stroke) =>
          stroke.pane === pane && stroke.page > deletedPage
            ? { ...stroke, page: stroke.page - 1 }
            : stroke
        ),
    }));
  },
}));