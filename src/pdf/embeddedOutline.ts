import type { OutlineItem, PaneId } from "../types/pdf";

const MAX_DEPTH = 4;
const MAX_ITEMS = 500;

type RawOutlineNode = {
  title?: unknown;
  dest?: unknown;
  url?: unknown;
  items?: unknown;
};

function getTitle(node: RawOutlineNode): string {
  if (typeof node.title !== "string") return "";

  return node.title
    .replace(/\s+/g, " ")
    .replace(/^[\u0000-\u001f]+/, "")
    .trim();
}

/*
 * Resolves an outline destination to a 1-based page number.
 *
 * A destination is either a named destination (a string that has to be looked
 * up in the document's name tree) or an explicit array whose first element is
 * a reference to the target page.
 */
async function resolvePageNumber(
  pdf: any,
  dest: unknown,
): Promise<number | null> {
  try {
    const explicit =
      typeof dest === "string" ? await pdf.getDestination(dest) : dest;

    if (!Array.isArray(explicit) || explicit.length === 0) return null;

    const pageIndex = await pdf.getPageIndex(explicit[0]);

    return typeof pageIndex === "number" && pageIndex >= 0
      ? pageIndex + 1
      : null;
  } catch {
    // Broken or unsupported destination: the entry is simply skipped.
    return null;
  }
}

/*
 * The bookmark tree that the PDF itself ships with, exposed by PDF.js as
 * getOutline(). Anything produced by LaTeX/hyperref, Word, or a typesetting
 * pipeline carries one, and it is authoritative: real titles, real nesting,
 * and destinations that point at the exact page. Guessing headings from the
 * text layer can only ever approximate that, so the heuristic pass is kept
 * strictly as a fallback for documents with no bookmarks.
 *
 * Reading it costs nothing beyond parsing the document that is already open.
 */
export async function loadEmbeddedOutline(
  pdf: any,
  pane: PaneId,
): Promise<OutlineItem[]> {
  let rawOutline: RawOutlineNode[] | null = null;

  try {
    rawOutline = await pdf.getOutline();
  } catch {
    return [];
  }

  if (!Array.isArray(rawOutline) || rawOutline.length === 0) return [];

  const items: OutlineItem[] = [];
  let sequence = 0;

  const walk = async (nodes: RawOutlineNode[], level: number): Promise<void> => {
    if (level > MAX_DEPTH) return;

    for (const node of nodes) {
      if (items.length >= MAX_ITEMS) return;

      const title = getTitle(node);

      // External links are navigation, not structure, so they are left out.
      if (title && !node.url) {
        const page = await resolvePageNumber(pdf, node.dest);

        if (page !== null) {
          sequence += 1;

          items.push({
            id: `${pane}-bookmark-${sequence}`,
            pane,
            page,
            title,
            level,
            /*
             * Bookmarks address a page, not a run of text, so there is no box
             * to highlight. A zero-sized rect tells the jump handler to move
             * to the page without drawing a highlight over the wrong place.
             */
            rect: { page, x: 0, y: 0, width: 0, height: 0 },
          });
        }
      }

      if (Array.isArray(node.items) && node.items.length > 0) {
        await walk(node.items as RawOutlineNode[], level + 1);
      }
    }
  };

  await walk(rawOutline, 1);

  return items;
}
