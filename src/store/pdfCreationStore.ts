import { create } from "zustand";
import type { PaneId } from "../types/pdf";

/*
 * Cutting and pasting a region is no longer tied to one designated "source"
 * pane pasting into one designated "blank" pane: either side (or the popup
 * blank-PDF window) can start a selection, and a drop is accepted anywhere,
 * including back onto the page it was cut from. So this mode is now just a
 * single switch shared by every pane's PdfAreaSelectionLayer - whichever one
 * the user actually drags on is the source for that gesture.
 */
export type AreaSelectionMode = {
  enabled: boolean;
};

type PdfCreationState = {
  blankPane: PaneId | null;
  areaSelectionMode: AreaSelectionMode;
  selectionClearRequestId: number;

  setBlankPane: (pane: PaneId | null) => void;
  clearBlankPane: (pane?: PaneId) => void;
  swapBlankPane: () => void;

  enableAreaSelection: () => void;
  disableAreaSelection: () => void;
  clearAreaSelection: () => void;
};

export const usePdfCreationStore = create<PdfCreationState>((set) => ({
  blankPane: null,
  areaSelectionMode: {
    enabled: false,
  },
  selectionClearRequestId: 0,

  setBlankPane: (pane) => set({ blankPane: pane }),

  clearBlankPane: (pane) =>
    set((state) => {
      if (!pane || state.blankPane === pane) {
        return {
          blankPane: null,
          selectionClearRequestId: state.selectionClearRequestId + 1,
        };
      }

      return state;
    }),

  swapBlankPane: () =>
    set((state) => ({
      blankPane:
        state.blankPane === "left"
          ? "right"
          : state.blankPane === "right"
          ? "left"
          : null,
    })),

  enableAreaSelection: () =>
    set({
      areaSelectionMode: { enabled: true },
    }),

  disableAreaSelection: () =>
    set((state) => ({
      areaSelectionMode: { enabled: false },
      selectionClearRequestId: state.selectionClearRequestId + 1,
    })),

  clearAreaSelection: () =>
    set((state) => ({
      selectionClearRequestId: state.selectionClearRequestId + 1,
    })),
}));
