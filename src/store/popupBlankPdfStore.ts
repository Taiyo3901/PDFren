import { create } from "zustand";

/*
 * The floating "popup" blank PDF that appears when the user asks to create a
 * blank PDF while both split-view panes are already occupied by real
 * documents (see BlankPdfPopup). It intentionally does not live in
 * viewerStore: that store's Record<PaneId, PaneState> assumes exactly the two
 * split-view panes everywhere (swap-on-"S", session persistence, keyboard
 * navigation, ...), and a floating scratch window is not a third side of the
 * split view - it never takes part in any of that. Its image annotations
 * still live in the shared pdfImageAnnotationStore, tagged with the "popup"
 * pane id, so cutting and pasting works the same way to and from it as it
 * does between the left and right panes.
 */
type PopupBlankPdfState = {
  isOpen: boolean;
  pdfBytes: ArrayBuffer | null;
  pageNumber: number;
  totalPages: number;

  open: (params: { bytes: ArrayBuffer; totalPages: number }) => void;
  close: () => void;
  replacePdf: (params: {
    bytes: ArrayBuffer;
    totalPages: number;
    pageNumber?: number;
  }) => void;
  setPageNumber: (page: number) => void;
};

function clampPage(pageNumber: number, totalPages: number): number {
  if (!Number.isFinite(pageNumber)) return 1;
  const page = Math.floor(pageNumber);
  return totalPages > 0 ? Math.min(Math.max(1, page), totalPages) : Math.max(1, page);
}

export const usePopupBlankPdfStore = create<PopupBlankPdfState>((set) => ({
  isOpen: false,
  pdfBytes: null,
  pageNumber: 1,
  totalPages: 0,

  open: ({ bytes, totalPages }) =>
    set({
      isOpen: true,
      pdfBytes: bytes,
      totalPages,
      pageNumber: 1,
    }),

  close: () =>
    set({
      isOpen: false,
      pdfBytes: null,
      pageNumber: 1,
      totalPages: 0,
    }),

  replacePdf: ({ bytes, totalPages, pageNumber }) =>
    set((state) => ({
      pdfBytes: bytes,
      totalPages,
      pageNumber: clampPage(pageNumber ?? state.pageNumber, totalPages),
    })),

  setPageNumber: (page) =>
    set((state) => ({
      pageNumber: clampPage(page, state.totalPages),
    })),
}));
