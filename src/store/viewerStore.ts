import { create } from "zustand";
import type { PaneId } from "../types/pdf";

export type PaneState = {
  pdfUrl: string | null;
  title: string;
  pageNumber: number;
  totalPages: number;
  userScale: number;
  fitScale: number;
  jumpRequestId: number;
};

type ViewerState = {
  panes: Record<PaneId, PaneState>;

  loadPdf: (pane: PaneId, url: string, title?: string) => void;
  updatePdfUrl: (pane: PaneId, url: string, title?: string) => void;
  clearPdf: (pane: PaneId) => void;

  setPageNumber: (pane: PaneId, pageNumber: number) => void;
  jumpToPage: (pane: PaneId, pageNumber: number) => void;
  setTotalPages: (pane: PaneId, totalPages: number) => void;

  zoomIn: (pane: PaneId) => void;
  zoomOut: (pane: PaneId) => void;

  setUserScale: (pane: PaneId, scale: number) => void;
  setFitScale: (pane: PaneId, fitScale: number) => void;

  openLeftPdfOnRightDifferentPage: () => void;
  swapPanes: () => void;
};

const MIN_SCALE = 0.25;
const MAX_SCALE = 6;
const DEFAULT_SCALE = 1.15;
const ZOOM_FACTOR = 1.1;

const initialPaneState: PaneState = {
  pdfUrl: null,
  title: "未読み込み",
  pageNumber: 1,
  totalPages: 0,
  userScale: DEFAULT_SCALE,
  fitScale: DEFAULT_SCALE,
  jumpRequestId: 0,
};

function clampScale(scale: number): number {
  return Math.min(
    MAX_SCALE,
    Math.max(MIN_SCALE, Number(scale.toFixed(3)))
  );
}

function clampPage(pageNumber: number, totalPages: number): number {
  if (!Number.isFinite(pageNumber)) return 1;

  const page = Math.floor(pageNumber);

  if (totalPages > 0) {
    return Math.min(Math.max(1, page), totalPages);
  }

  return Math.max(1, page);
}

export const useViewerStore = create<ViewerState>((set) => ({
  panes: {
    left: { ...initialPaneState },
    right: { ...initialPaneState },
  },

  loadPdf: (pane, url, title = "PDF") =>
    set((state) => ({
      panes: {
        ...state.panes,
        [pane]: {
          ...state.panes[pane],
          pdfUrl: url,
          title,
          pageNumber: 1,
          totalPages: 0,
          userScale: DEFAULT_SCALE,
          fitScale: DEFAULT_SCALE,
          jumpRequestId: state.panes[pane].jumpRequestId + 1,
        },
      },
    })),

  /*
   * Same document reloaded under a new blob URL (e.g. after adding/rotating
   * a page in a blank PDF) - unlike loadPdf, this keeps the pane's current
   * page/zoom instead of resetting to page 1 / default scale, so the edit
   * doesn't cause a visible flash back to the start of the document.
   */
  updatePdfUrl: (pane, url, title) =>
    set((state) => ({
      panes: {
        ...state.panes,
        [pane]: {
          ...state.panes[pane],
          pdfUrl: url,
          title: title ?? state.panes[pane].title,
        },
      },
    })),

  clearPdf: (pane) =>
    set((state) => ({
      panes: {
        ...state.panes,
        [pane]: { ...initialPaneState },
      },
    })),

  setPageNumber: (pane, pageNumber) =>
    set((state) => {
      const current = state.panes[pane];
      const safePage = clampPage(pageNumber, current.totalPages);

      if (current.pageNumber === safePage) return state;

      return {
        panes: {
          ...state.panes,
          [pane]: {
            ...current,
            pageNumber: safePage,
          },
        },
      };
    }),

  jumpToPage: (pane, pageNumber) =>
    set((state) => {
      const current = state.panes[pane];
      const safePage = clampPage(pageNumber, current.totalPages);

      return {
        panes: {
          ...state.panes,
          [pane]: {
            ...current,
            pageNumber: safePage,
            jumpRequestId: current.jumpRequestId + 1,
          },
        },
      };
    }),

  setTotalPages: (pane, totalPages) =>
    set((state) => {
      const current = state.panes[pane];
      const safeTotal = Math.max(0, totalPages);

      return {
        panes: {
          ...state.panes,
          [pane]: {
            ...current,
            totalPages: safeTotal,
            pageNumber: clampPage(current.pageNumber, safeTotal),
          },
        },
      };
    }),

  zoomIn: (pane) =>
    set((state) => {
      const current = state.panes[pane];

      return {
        panes: {
          ...state.panes,
          [pane]: {
            ...current,
            userScale: clampScale(current.userScale * ZOOM_FACTOR),
          },
        },
      };
    }),

  zoomOut: (pane) =>
    set((state) => {
      const current = state.panes[pane];

      return {
        panes: {
          ...state.panes,
          [pane]: {
            ...current,
            userScale: clampScale(current.userScale / ZOOM_FACTOR),
          },
        },
      };
    }),

  setUserScale: (pane, scale) =>
    set((state) => {
      const current = state.panes[pane];
      const nextScale = clampScale(scale);

      if (current.userScale === nextScale) return state;

      return {
        panes: {
          ...state.panes,
          [pane]: {
            ...current,
            userScale: nextScale,
          },
        },
      };
    }),

  setFitScale: (pane, fitScale) =>
    set((state) => {
      const current = state.panes[pane];
      const nextFitScale = clampScale(fitScale);

      if (current.fitScale === nextFitScale) return state;

      return {
        panes: {
          ...state.panes,
          [pane]: {
            ...current,
            fitScale: nextFitScale,
          },
        },
      };
    }),

  openLeftPdfOnRightDifferentPage: () =>
    set((state) => {
      const leftPane = state.panes.left;
      const rightPane = state.panes.right;

      if (!leftPane.pdfUrl) return state;

      const leftCurrentPage = leftPane.pageNumber;
      const rightPage = leftCurrentPage;

      return {
        panes: {
          ...state.panes,
          left: {
            ...leftPane,
            pageNumber: leftCurrentPage,
          },
          right: {
            ...rightPane,
            pdfUrl: leftPane.pdfUrl,
            title: leftPane.title,
            totalPages: leftPane.totalPages,
            pageNumber: rightPage,
            userScale: leftPane.userScale,
            fitScale: leftPane.fitScale,
            jumpRequestId: rightPane.jumpRequestId + 1,
          },
        },
      };
    }),

  swapPanes: () =>
    set((state) => {
      const leftPane = state.panes.left;
      const rightPane = state.panes.right;

      return {
        panes: {
          left: {
            ...rightPane,
            jumpRequestId: leftPane.jumpRequestId + 1,
          },
          right: {
            ...leftPane,
            jumpRequestId: rightPane.jumpRequestId + 1,
          },
        },
      };
    }),
}));
