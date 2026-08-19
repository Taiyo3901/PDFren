import { pdfjsLib } from "../lib/pdfjs";

const PRINT_ROOT_ID = "pdfren-print-root";
const PRINT_SCALE = 2;

function getOrCreatePrintRoot(): HTMLDivElement {
  const existing = document.getElementById(PRINT_ROOT_ID);
  if (existing instanceof HTMLDivElement) {
    existing.innerHTML = "";
    return existing;
  }

  const root = document.createElement("div");
  root.id = PRINT_ROOT_ID;
  document.body.appendChild(root);
  return root;
}

async function renderPageToDataUrl(
  pdf: any,
  pageNumber: number,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: PRINT_SCALE });

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);

  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Canvasの初期化に失敗しました。");

  await page.render({ canvasContext: context, viewport }).promise;

  return {
    dataUrl: canvas.toDataURL("image/jpeg", 0.92),
    width: viewport.width,
    height: viewport.height,
  };
}

/*
 * Page rendering in the main viewer is lazy (only nearby pages are drawn),
 * so printing directly from the DOM would leave most pages blank. Instead,
 * render every page to an image in a hidden print-only container and print
 * that, independent of what is currently scrolled into view.
 */
export async function printPdfBytes(
  bytes: ArrayBuffer,
  onProgress?: (current: number, total: number) => void,
): Promise<void> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes.slice(0)),
    cMapUrl: "/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/standard_fonts/",
    useSystemFonts: true,
  } as any);

  const pdf = await loadingTask.promise;
  const root = getOrCreatePrintRoot();

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const { dataUrl, width, height } = await renderPageToDataUrl(
        pdf,
        pageNumber,
      );

      const pageDiv = document.createElement("div");
      pageDiv.className = "pdfren-print-page";

      const image = document.createElement("img");
      image.src = dataUrl;
      image.width = width;
      image.height = height;
      image.style.width = "100%";
      image.style.height = "auto";

      pageDiv.appendChild(image);
      root.appendChild(pageDiv);

      onProgress?.(pageNumber, pdf.numPages);
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    }

    await new Promise<void>((resolve) => {
      const handleAfterPrint = () => {
        window.removeEventListener("afterprint", handleAfterPrint);
        resolve();
      };
      window.addEventListener("afterprint", handleAfterPrint);
      window.print();

      // Some browsers (older WebKit) never fire afterprint reliably;
      // fall back to resolving shortly after the print dialog would have
      // opened so the temporary DOM still gets cleaned up.
      window.setTimeout(resolve, 2000);
    });
  } finally {
    root.remove();
    void pdf.destroy?.();
  }
}
