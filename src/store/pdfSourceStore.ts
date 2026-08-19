import { create } from "zustand";
import type { PaneId } from "../types/pdf";

type PdfSourceState = {
  pdfBytesByPane: Partial<Record<PaneId, ArrayBuffer>>;
  /*
   * A stable identifier for "which file is loaded in this pane", used to key
   * saved session data (page/zoom/annotations) in localStorage so it can be
   * restored the next time the same file is opened.
   */
  fileKeyByPane: Partial<Record<PaneId, string>>;
  setPdfBytes: (pane: PaneId, bytes: ArrayBuffer) => void;
  clearPdfBytes: (pane: PaneId) => void;
  copyPdfBytes: (from: PaneId, to: PaneId) => void;
  swapPdfBytes: () => void;
  setFileKey: (pane: PaneId, key: string | null) => void;
  copyFileKey: (from: PaneId, to: PaneId) => void;
  swapFileKeys: () => void;
};

export const usePdfSourceStore = create<PdfSourceState>((set) => ({
  pdfBytesByPane: {},
  fileKeyByPane: {},

  setPdfBytes: (pane, bytes) =>
    set((state) => ({
      pdfBytesByPane: {
        ...state.pdfBytesByPane,
        [pane]: bytes.slice(0),
      },
    })),

  clearPdfBytes: (pane) =>
    set((state) => {
      const next: Partial<Record<PaneId, ArrayBuffer>> = {
        ...state.pdfBytesByPane,
      };
      delete next[pane];
      return { pdfBytesByPane: next };
    }),

  copyPdfBytes: (from, to) =>
    set((state) => {
      const source = state.pdfBytesByPane[from];
      if (!source) return state;
      return {
        pdfBytesByPane: {
          ...state.pdfBytesByPane,
          [to]: source.slice(0),
        },
      };
    }),

  swapPdfBytes: () =>
    set((state) => {
      const next: Partial<Record<PaneId, ArrayBuffer>> = {};
      if (state.pdfBytesByPane.right) next.left = state.pdfBytesByPane.right.slice(0);
      if (state.pdfBytesByPane.left) next.right = state.pdfBytesByPane.left.slice(0);
      return { pdfBytesByPane: next };
    }),

  setFileKey: (pane, key) =>
    set((state) => {
      const next: Partial<Record<PaneId, string>> = { ...state.fileKeyByPane };
      if (key) {
        next[pane] = key;
      } else {
        delete next[pane];
      }
      return { fileKeyByPane: next };
    }),

  copyFileKey: (from, to) =>
    set((state) => {
      const source = state.fileKeyByPane[from];
      const next: Partial<Record<PaneId, string>> = { ...state.fileKeyByPane };
      if (source) {
        next[to] = source;
      } else {
        delete next[to];
      }
      return { fileKeyByPane: next };
    }),

  swapFileKeys: () =>
    set((state) => {
      const next: Partial<Record<PaneId, string>> = {};
      if (state.fileKeyByPane.right) next.left = state.fileKeyByPane.right;
      if (state.fileKeyByPane.left) next.right = state.fileKeyByPane.left;
      return { fileKeyByPane: next };
    }),
}));
