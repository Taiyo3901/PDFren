import { create } from "zustand";
import type {
  AnnotationPaneId,
  PaneId,
  PdfPageViewportInfo,
  PdfTextBox,
} from "../types/pdf";
import { rotateRectClockwise } from "../pdf/rotateGeometry";

type PdfTextBoxState = {
  textBoxAddArmed: boolean;
  selectedTextBoxId: string | null;
  textBoxes: PdfTextBox[];
  viewportInfos: PdfPageViewportInfo[];
  armTextBoxAdd: () => void;
  cancelTextBoxAdd: () => void;
  addTextBox: (box: PdfTextBox) => void;
  updateTextBox: (id: string, patch: Partial<PdfTextBox>) => void;
  removeTextBox: (id: string) => void;
  clearPaneTextBoxes: (pane: AnnotationPaneId) => void;
  restorePaneTextBoxes: (pane: PaneId, boxes: PdfTextBox[]) => void;
  swapPaneTextBoxes: () => void;
  selectTextBox: (id: string | null) => void;
  setViewportInfo: (info: PdfPageViewportInfo) => void;
  scalePageTextBoxes: (
    pane: PaneId,
    page: number,
    previousViewport: PdfPageViewportInfo,
    nextViewport: PdfPageViewportInfo
  ) => void;
  rotatePageTextBoxes90: (
    pane: PaneId,
    page: number,
    containerHeight: number
  ) => void;
  removePageAndShiftTextBoxes: (pane: PaneId, deletedPage: number) => void;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export const usePdfTextBoxStore = create<PdfTextBoxState>((set) => ({
  textBoxAddArmed: false,
  selectedTextBoxId: null,
  textBoxes: [],
  viewportInfos: [],

  armTextBoxAdd: () =>
    set({
      textBoxAddArmed: true,
      selectedTextBoxId: null,
    }),

  cancelTextBoxAdd: () =>
    set({
      textBoxAddArmed: false,
    }),

  addTextBox: (box) =>
    set((state) => ({
      textBoxes: [...state.textBoxes, box],
      selectedTextBoxId: box.id,
      textBoxAddArmed: false,
    })),

  updateTextBox: (id, patch) =>
    set((state) => ({
      textBoxes: state.textBoxes.map((box) =>
        box.id === id ? { ...box, ...patch } : box
      ),
    })),

  removeTextBox: (id) =>
    set((state) => ({
      textBoxes: state.textBoxes.filter((box) => box.id !== id),
      selectedTextBoxId:
        state.selectedTextBoxId === id ? null : state.selectedTextBoxId,
    })),

  clearPaneTextBoxes: (pane) =>
    set((state) => ({
      textBoxes: state.textBoxes.filter((box) => box.pane !== pane),
      viewportInfos: state.viewportInfos.filter((info) => info.pane !== pane),
      selectedTextBoxId: null,
      textBoxAddArmed: false,
    })),

  restorePaneTextBoxes: (pane, boxes) =>
    set((state) => ({
      textBoxes: [
        ...state.textBoxes.filter((box) => box.pane !== pane),
        ...boxes,
      ],
    })),

  /*
   * viewportInfos also carries baselines the popup blank-PDF window writes
   * under the "popup" pane id (see BlankPdfPopup) so exporting it can find
   * its page scale. That id is not a side of the split view, so it must pass
   * through a left/right swap unchanged rather than defaulting to "left".
   */
  swapPaneTextBoxes: () =>
    set((state) => ({
      textBoxes: state.textBoxes.map((box) => ({
        ...box,
        pane: box.pane === "left" ? "right" : "left",
      })),
      viewportInfos: state.viewportInfos.map((info) => ({
        ...info,
        pane:
          info.pane === "left" ? "right" : info.pane === "right" ? "left" : info.pane,
      })),
      selectedTextBoxId: null,
      textBoxAddArmed: false,
    })),

  selectTextBox: (id) =>
    set({
      selectedTextBoxId: id,
      textBoxAddArmed: false,
    }),

  setViewportInfo: (info) =>
    set((state) => ({
      viewportInfos: [
        ...state.viewportInfos.filter(
          (current) =>
            !(current.pane === info.pane && current.page === info.page)
        ),
        info,
      ],
    })),

  scalePageTextBoxes: (pane, page, previousViewport, nextViewport) =>
    set((state) => {
      if (
        previousViewport.width <= 0 ||
        previousViewport.height <= 0 ||
        nextViewport.width <= 0 ||
        nextViewport.height <= 0
      ) {
        return state;
      }

      const scaleX = nextViewport.width / previousViewport.width;
      const scaleY = nextViewport.height / previousViewport.height;
      const fontScale = (scaleX + scaleY) / 2;

      return {
        textBoxes: state.textBoxes.map((box) => {
          if (box.pane !== pane || box.page !== page) return box;

          const width = Math.max(1, box.width * scaleX);
          const height = Math.max(1, box.height * scaleY);

          return {
            ...box,
            x: clamp(
              box.x * scaleX,
              0,
              Math.max(0, nextViewport.width - width)
            ),
            y: clamp(
              box.y * scaleY,
              0,
              Math.max(0, nextViewport.height - height)
            ),
            width,
            height,
            fontSize: Math.max(1, box.fontSize * fontScale),
          };
        }),
        viewportInfos: [
          ...state.viewportInfos.filter(
            (info) => !(info.pane === pane && info.page === page)
          ),
          nextViewport,
        ],
      };
    }),

  rotatePageTextBoxes90: (pane, page, containerHeight) =>
    set((state) => {
      if (containerHeight <= 0) return state;

      return {
        textBoxes: state.textBoxes.map((box) => {
          if (box.pane !== pane || box.page !== page) return box;

          const rotated = rotateRectClockwise(box, containerHeight);
          return { ...box, ...rotated };
        }),
        viewportInfos: state.viewportInfos.filter(
          (info) => !(info.pane === pane && info.page === page)
        ),
      };
    }),

  removePageAndShiftTextBoxes: (pane, deletedPage) =>
    set((state) => ({
      textBoxes: state.textBoxes
        .filter((box) => box.pane !== pane || box.page !== deletedPage)
        .map((box) =>
          box.pane === pane && box.page > deletedPage
            ? { ...box, page: box.page - 1 }
            : box
        ),
      viewportInfos: state.viewportInfos
        .filter((info) => !(info.pane === pane && info.page === deletedPage))
        .map((info) =>
          info.pane === pane && info.page > deletedPage
            ? { ...info, page: info.page - 1 }
            : info
        ),
    })),
}));
