import { create } from "zustand";
import type { PaneId } from "../types/pdf";

export type PdfFontInfo = {
  /** The font's real PostScript name, e.g. "CMMI10" or "NimbusRomNo9L-Medi". */
  name: string;
  bold: boolean;
  italic: boolean;
  isMath: boolean;
};

/*
 * TeX math fonts (Computer Modern math italic/symbol/extension, AMS symbol
 * fonts, Euler, script and stmaryrd), plus any OpenType math font - those are
 * conventionally named "... Math" (Latin Modern Math, XITS Math, STIX Two
 * Math, Cambria Math, Asana Math ...).
 *
 * Subset fonts are prefixed with a six-letter tag such as "ABCDEF+CMMI10", so
 * that prefix is stripped before matching.
 */
const TEX_MATH_FONT = /^(?:CM(?:MI|SY|EX|BSY|MIB)|MSA?M|MSBM|EU[FSR]M|RSFS|STMARY|LASY|LM(?:Math|Sy|Ex))/i;

function stripSubsetTag(name: string): string {
  return name.replace(/^[A-Z]{6}\+/, "");
}

export function isMathFontName(name: string): boolean {
  const base = stripSubsetTag(name);

  return TEX_MATH_FONT.test(base) || /math/i.test(base);
}

function isBoldFontName(name: string): boolean {
  return /bold|black|heavy|semibold|demibold/i.test(stripSubsetTag(name));
}

type FontRegistryState = {
  /*
   * Keyed by `${pane}:${loadedName}`. PDF.js loaded names such as "g_d0_f1"
   * are document-global rather than per-page, so one entry serves every page
   * that uses the font.
   */
  fonts: Record<string, PdfFontInfo>;
  /** Bumped only when something new is learned, to re-run dependent memos. */
  version: number;
  paneHasMathFont: Record<string, boolean>;

  recordFonts: (pane: PaneId, entries: Record<string, PdfFontInfo>) => void;
  clearPane: (pane: PaneId) => void;
};

export const useFontRegistry = create<FontRegistryState>((set) => ({
  fonts: {},
  version: 0,
  paneHasMathFont: {},

  recordFonts: (pane, entries) =>
    set((state) => {
      let changed = false;
      const fonts = { ...state.fonts };
      let hasMath = state.paneHasMathFont[pane] ?? false;

      for (const [loadedName, info] of Object.entries(entries)) {
        const key = `${pane}:${loadedName}`;
        if (fonts[key]) continue;

        fonts[key] = info;
        changed = true;
        if (info.isMath) hasMath = true;
      }

      if (!changed) return state;

      return {
        fonts,
        version: state.version + 1,
        paneHasMathFont: { ...state.paneHasMathFont, [pane]: hasMath },
      };
    }),

  clearPane: (pane) =>
    set((state) => {
      const fonts: Record<string, PdfFontInfo> = {};

      for (const [key, info] of Object.entries(state.fonts)) {
        if (!key.startsWith(`${pane}:`)) fonts[key] = info;
      }

      return {
        fonts,
        version: state.version + 1,
        paneHasMathFont: { ...state.paneHasMathFont, [pane]: false },
      };
    }),
}));

export type FontResolver = {
  get: (loadedName?: string) => PdfFontInfo | null;
  /** True once a mathematics font has been seen anywhere in this pane's PDF. */
  paneHasMathFont: boolean;
  /**
   * False until at least one of the pane's fonts has been resolved. Without it
   * "this document contains no mathematics" cannot be told apart from "nothing
   * has been rendered yet".
   */
  hasAnyFont: boolean;
};

export function createFontResolver(pane: PaneId): FontResolver {
  const { fonts, paneHasMathFont } = useFontRegistry.getState();
  const prefix = `${pane}:`;

  return {
    get: (loadedName) => (loadedName ? (fonts[prefix + loadedName] ?? null) : null),
    paneHasMathFont: paneHasMathFont[pane] ?? false,
    hasAnyFont: Object.keys(fonts).some((key) => key.startsWith(prefix)),
  };
}

/*
 * Harvests the real font metadata for a page.
 *
 * getTextContent() only reports PDF.js's internal loaded name plus a generic
 * fallback family ("serif" / "sans-serif"), which says nothing about weight or
 * whether the run is mathematics. The real font object - carrying the
 * PostScript name and the bold/italic flags - is published to commonObjs when
 * the page's operator list is built, i.e. once the page has been rendered. So
 * this is called after a render commits, and silently does nothing for fonts
 * that are not resolved yet.
 */
export function recordFontsForPage(
  pane: PaneId,
  page: any,
  textContent: any,
): void {
  const commonObjs = page?.commonObjs;
  if (!commonObjs || typeof commonObjs.has !== "function") return;

  const loadedNames = new Set<string>();

  for (const item of textContent?.items ?? []) {
    if (typeof item?.fontName === "string") loadedNames.add(item.fontName);
  }

  const entries: Record<string, PdfFontInfo> = {};

  for (const loadedName of loadedNames) {
    if (!commonObjs.has(loadedName)) continue;

    try {
      const font = commonObjs.get(loadedName);
      const name = typeof font?.name === "string" ? font.name : "";
      if (!name) continue;

      entries[loadedName] = {
        name,
        bold: Boolean(font.bold) || Boolean(font.black) || isBoldFontName(name),
        italic: Boolean(font.italic),
        isMath: isMathFontName(name),
      };
    } catch {
      // The object can disappear if the page was destroyed mid-flight.
    }
  }

  if (Object.keys(entries).length > 0) {
    useFontRegistry.getState().recordFonts(pane, entries);
  }
}
