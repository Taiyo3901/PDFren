import { pdfjsLib } from "../lib/pdfjs";

const PRINT_ROOT_ID = "pdfren-print-root";

/*
 * PDF user space is 72 units per inch, so a render scale of N gives 72*N DPI.
 * The previous fixed scale of 2 (144 DPI) is well below what a printer can
 * resolve and made text look coarse in the print preview. Every page is held
 * in memory as a data URL until the print dialog closes, so the target DPI is
 * lowered for long documents to keep a large job from exhausting memory.
 */
const PDF_UNITS_PER_INCH = 72;
const MAX_PIXELS_PER_PAGE = 9_000_000;
const JPEG_QUALITY = 0.95;
const DECODE_TIMEOUT_MS = 200;

function getTargetDpi(pageCount: number): number {
  if (pageCount <= 30) return 300;
  if (pageCount <= 100) return 220;
  return 150;
}

function getRenderScale(
  page: any,
  targetDpi: number,
): number {
  const baseViewport = page.getViewport({ scale: 1 });
  const requested = targetDpi / PDF_UNITS_PER_INCH;
  const basePixels = baseViewport.width * baseViewport.height;

  if (basePixels <= 0) return requested;

  const budgetScale = Math.sqrt(MAX_PIXELS_PER_PAGE / basePixels);

  return Math.max(1, Math.min(requested, budgetScale));
}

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
  targetDpi: number,
): Promise<{ dataUrl: string }> {
  const page = await pdf.getPage(pageNumber);
  const scale = getRenderScale(page, targetDpi);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);

  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Canvasの初期化に失敗しました。");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: context, viewport }).promise;

  const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);

  // Release the backing store immediately; a whole document's worth of
  // full-resolution canvases would otherwise stay alive until GC runs.
  canvas.width = 0;
  canvas.height = 0;
  page.cleanup?.();

  return { dataUrl };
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
  const targetDpi = getTargetDpi(pdf.numPages);

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const { dataUrl } = await renderPageToDataUrl(pdf, pageNumber, targetDpi);

      const pageDiv = document.createElement("div");
      pageDiv.className = "pdfren-print-page";

      /*
       * No width/height attributes: the stylesheet fits the image to the sheet
       * from its intrinsic (full render resolution) size, so the printer gets
       * every rendered pixel instead of a downsampled copy.
       */
      const image = document.createElement("img");
      image.src = dataUrl;
      image.alt = "";

      pageDiv.appendChild(image);
      root.appendChild(pageDiv);

      /*
       * The print container is display:none, so the image is never painted
       * before printing starts. Decoding it up front makes the bitmap ready by
       * the time the print preview asks for it. It is only an optimisation, and
       * decode() can stall for an image that is not being rendered, so it is
       * raced against a short timeout rather than awaited outright.
       */
      await Promise.race([
        image.decode().catch(() => undefined),
        new Promise((resolve) =>
          window.setTimeout(resolve, DECODE_TIMEOUT_MS),
        ),
      ]);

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
