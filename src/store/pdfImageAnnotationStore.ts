import { create } from "zustand";
import type {
  AnnotationPaneId,
  PdfImageAnnotation,
  PdfPageViewportInfo,
} from "../types/pdf";
import { rotateRectClockwise } from "../pdf/rotateGeometry";

export type PdfClippedImageSelection = {
  id: string;
  sourcePane: AnnotationPaneId;
  sourcePage: number;
  imageDataUrl: string;
  width: number;
  height: number;
};

type PdfImageAnnotationState = {
  imageAnnotations: PdfImageAnnotation[];
  selectedImageAnnotationId: string | null;
  clippedImageSelection: PdfClippedImageSelection | null;
  setClippedImageSelection: (
    selection: PdfClippedImageSelection | null
  ) => void;
  addImageAnnotation: (annotation: PdfImageAnnotation) => void;
  updateImageAnnotation: (
    id: string,
    patch: Partial<PdfImageAnnotation>
  ) => void;
  removeImageAnnotation: (id: string) => void;
  selectImageAnnotation: (id: string | null) => void;
  clearPaneImageAnnotations: (pane: AnnotationPaneId) => void;
  restorePaneImageAnnotations: (
    pane: AnnotationPaneId,
    annotations: PdfImageAnnotation[]
  ) => void;
  swapPaneImageAnnotations: () => void;
  scalePageImageAnnotations: (
    pane: AnnotationPaneId,
    page: number,
    previousViewport: PdfPageViewportInfo,
    nextViewport: PdfPageViewportInfo
  ) => void;
  rotatePageImageAnnotations90: (
    pane: AnnotationPaneId,
    page: number,
    containerHeight: number
  ) => void;
  removePageAndShiftImageAnnotations: (
    pane: AnnotationPaneId,
    deletedPage: number
  ) => void;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export const usePdfImageAnnotationStore =
  create<PdfImageAnnotationState>((set) => ({
    imageAnnotations: [],
    selectedImageAnnotationId: null,
    clippedImageSelection: null,

    setClippedImageSelection: (selection) =>
      set({
        clippedImageSelection: selection,
      }),

    addImageAnnotation: (annotation) =>
      set((state) => ({
        imageAnnotations: [...state.imageAnnotations, annotation],
        selectedImageAnnotationId: annotation.id,
      })),

    updateImageAnnotation: (id, patch) =>
      set((state) => ({
        imageAnnotations: state.imageAnnotations.map((annotation) =>
          annotation.id === id
            ? { ...annotation, ...patch }
            : annotation
        ),
      })),

    removeImageAnnotation: (id) =>
      set((state) => ({
        imageAnnotations: state.imageAnnotations.filter(
          (annotation) => annotation.id !== id
        ),
        selectedImageAnnotationId:
          state.selectedImageAnnotationId === id
            ? null
            : state.selectedImageAnnotationId,
      })),

    selectImageAnnotation: (id) =>
      set({
        selectedImageAnnotationId: id,
      }),

    clearPaneImageAnnotations: (pane) =>
      set((state) => ({
        imageAnnotations: state.imageAnnotations.filter(
          (annotation) => annotation.pane !== pane
        ),
        selectedImageAnnotationId: null,
        clippedImageSelection:
          state.clippedImageSelection?.sourcePane === pane
            ? null
            : state.clippedImageSelection,
      })),

    restorePaneImageAnnotations: (pane, annotations) =>
      set((state) => ({
        imageAnnotations: [
          ...state.imageAnnotations.filter(
            (annotation) => annotation.pane !== pane
          ),
          ...annotations,
        ],
      })),

    /*
     * Only "left" and "right" swap identity here - a "popup" pane belongs to
     * the floating blank-PDF window, not to either side of the split view, so
     * it must pass through unchanged rather than defaulting to "left".
     */
    swapPaneImageAnnotations: () =>
      set((state) => ({
        imageAnnotations: state.imageAnnotations.map((annotation) => ({
          ...annotation,
          pane:
            annotation.pane === "left"
              ? "right"
              : annotation.pane === "right"
                ? "left"
                : annotation.pane,
          sourcePane:
            annotation.sourcePane === "left"
              ? "right"
              : annotation.sourcePane === "right"
                ? "left"
                : annotation.sourcePane,
        })),
        clippedImageSelection: state.clippedImageSelection
          ? {
              ...state.clippedImageSelection,
              sourcePane:
                state.clippedImageSelection.sourcePane === "left"
                  ? "right"
                  : state.clippedImageSelection.sourcePane === "right"
                    ? "left"
                    : state.clippedImageSelection.sourcePane,
            }
          : null,
        selectedImageAnnotationId: null,
      })),

    scalePageImageAnnotations: (
      pane,
      page,
      previousViewport,
      nextViewport
    ) =>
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

        return {
          imageAnnotations: state.imageAnnotations.map((annotation) => {
            if (annotation.pane !== pane || annotation.page !== page) {
              return annotation;
            }

            const width = Math.max(1, annotation.width * scaleX);
            const height = Math.max(1, annotation.height * scaleY);

            return {
              ...annotation,
              x: clamp(
                annotation.x * scaleX,
                0,
                Math.max(0, nextViewport.width - width)
              ),
              y: clamp(
                annotation.y * scaleY,
                0,
                Math.max(0, nextViewport.height - height)
              ),
              width,
              height,
            };
          }),
          clippedImageSelection:
            state.clippedImageSelection?.sourcePane === pane &&
            state.clippedImageSelection.sourcePage === page
              ? {
                  ...state.clippedImageSelection,
                  width: Math.max(
                    1,
                    state.clippedImageSelection.width * scaleX
                  ),
                  height: Math.max(
                    1,
                    state.clippedImageSelection.height * scaleY
                  ),
                }
              : state.clippedImageSelection,
        };
      }),

    rotatePageImageAnnotations90: (pane, page, containerHeight) =>
      set((state) => {
        if (containerHeight <= 0) return state;

        return {
          imageAnnotations: state.imageAnnotations.map((annotation) => {
            if (annotation.pane !== pane || annotation.page !== page) {
              return annotation;
            }

            const rotated = rotateRectClockwise(annotation, containerHeight);
            return { ...annotation, ...rotated };
          }),
        };
      }),

    removePageAndShiftImageAnnotations: (pane, deletedPage) =>
      set((state) => ({
        imageAnnotations: state.imageAnnotations
          .filter(
            (annotation) =>
              annotation.pane !== pane || annotation.page !== deletedPage
          )
          .map((annotation) =>
            annotation.pane === pane && annotation.page > deletedPage
              ? { ...annotation, page: annotation.page - 1 }
              : annotation
          ),
      })),
  }));
