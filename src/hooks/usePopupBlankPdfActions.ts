import { useCallback } from "react";
import { exportAnnotatedPdf } from "../pdf/exportAnnotatedPdf";
import {
  addBlankPdfPage,
  removeBlankPdfPage,
  rotatePdfPage,
} from "../pdf/createBlankPdf";
import { clearPaneAnnotationViewports } from "../pdf/annotationViewportRegistry";
import { usePopupBlankPdfStore } from "../store/popupBlankPdfStore";
import { usePdfImageAnnotationStore } from "../store/pdfImageAnnotationStore";
import { usePdfTextBoxStore } from "../store/pdfTextBoxStore";

type PdfBytesLike = Uint8Array | ArrayBuffer;

function pdfBytesToArrayBuffer(bytes: PdfBytesLike): ArrayBuffer {
  if (bytes instanceof Uint8Array) {
    return bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
  }

  return bytes.slice(0);
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/*
 * Page/save/close operations for the floating popup blank PDF. This mirrors
 * the addBlankPage/rotateBlankPage/removeBlankPage/savePane actions in
 * useWorkspaceActions, but those all key off a PaneId in viewerStore's
 * left/right records - the popup has neither, so it gets its own small set of
 * actions against popupBlankPdfStore instead of trying to force it through
 * that pane-shaped machinery.
 */
export function usePopupBlankPdfActions() {
  const addPage = useCallback(async () => {
    const state = usePopupBlankPdfStore.getState();
    if (!state.pdfBytes) return;

    try {
      const bytes = await addBlankPdfPage(state.pdfBytes);

      usePopupBlankPdfStore.getState().replacePdf({
        bytes: pdfBytesToArrayBuffer(bytes),
        totalPages: state.totalPages + 1,
        pageNumber: state.totalPages + 1,
      });
    } catch (error) {
      alert(`ページ追加に失敗しました: ${getErrorMessage(error)}`);
    }
  }, []);

  const rotatePage = useCallback(async () => {
    const state = usePopupBlankPdfStore.getState();
    if (!state.pdfBytes) return;

    try {
      const pageNumber = state.pageNumber;
      const viewportInfo = usePdfTextBoxStore
        .getState()
        .viewportInfos.find(
          (info) => info.pane === "popup" && info.page === pageNumber,
        );

      const bytes = await rotatePdfPage(state.pdfBytes, pageNumber);

      if (viewportInfo && viewportInfo.height > 0) {
        usePdfImageAnnotationStore
          .getState()
          .rotatePageImageAnnotations90(
            "popup",
            pageNumber,
            viewportInfo.height,
          );
      }

      /*
       * The annotations were just rotated into the new page geometry, so the
       * recorded viewport baseline no longer describes them. Dropping it
       * stops the layer from rescaling them a second time.
       */
      clearPaneAnnotationViewports("popup");

      usePopupBlankPdfStore.getState().replacePdf({
        bytes: pdfBytesToArrayBuffer(bytes),
        totalPages: state.totalPages,
        pageNumber,
      });
    } catch (error) {
      alert(`ページ回転に失敗しました: ${getErrorMessage(error)}`);
    }
  }, []);

  const removePage = useCallback(async () => {
    const state = usePopupBlankPdfStore.getState();
    if (!state.pdfBytes || state.totalPages <= 1) return;

    try {
      const pageNumber = state.pageNumber;
      const bytes = await removeBlankPdfPage(state.pdfBytes, pageNumber);

      usePdfImageAnnotationStore
        .getState()
        .removePageAndShiftImageAnnotations("popup", pageNumber);
      // Page numbers shift, so the per-page viewport baselines no longer match.
      clearPaneAnnotationViewports("popup");

      const nextTotalPages = state.totalPages - 1;

      usePopupBlankPdfStore.getState().replacePdf({
        bytes: pdfBytesToArrayBuffer(bytes),
        totalPages: nextTotalPages,
        pageNumber: Math.min(pageNumber, nextTotalPages),
      });
    } catch (error) {
      alert(`ページ削除に失敗しました: ${getErrorMessage(error)}`);
    }
  }, []);

  const save = useCallback(async () => {
    const state = usePopupBlankPdfStore.getState();
    if (!state.pdfBytes) return;

    try {
      await exportAnnotatedPdf({
        pdfBytes: state.pdfBytes,
        pane: "popup",
        textBoxes: [],
        viewportInfos: usePdfTextBoxStore.getState().viewportInfos,
        imageAnnotations:
          usePdfImageAnnotationStore.getState().imageAnnotations,
        fileName: "blank.pdf",
        download: true,
      });
    } catch (error) {
      const message = getErrorMessage(error);
      if (message === "SAVE_CANCELLED") return;
      alert(`PDF保存に失敗しました: ${message}`);
    }
  }, []);

  const close = useCallback(() => {
    const hasAnnotations = usePdfImageAnnotationStore
      .getState()
      .imageAnnotations.some((annotation) => annotation.pane === "popup");

    if (hasAnnotations) {
      const confirmed = window.confirm(
        "貼り付けた画像が保存されていません。閉じてもよろしいですか?",
      );
      if (!confirmed) return;
    }

    usePdfImageAnnotationStore.getState().clearPaneImageAnnotations("popup");
    usePdfTextBoxStore.getState().clearPaneTextBoxes("popup");
    clearPaneAnnotationViewports("popup");
    usePopupBlankPdfStore.getState().close();
  }, []);

  return { addPage, rotatePage, removePage, save, close };
}
