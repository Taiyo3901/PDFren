import { create } from "zustand";
import type { PaneId } from "../types/pdf";

export type PanelId = "outline" | "search" | "latex" | "annotate" | "create" | "textbox";
export type ThemeMode = "light" | "dark" | "system";

const THEME_STORAGE_KEY = "pdfren.theme";

function readStoredTheme(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") {
      return stored;
    }
  } catch {
    // Private mode / blocked storage: fall back to following the OS.
  }

  return "system";
}

/*
 * Chrome-level UI state that several sibling components need to agree on:
 * which side panel is open, which pane is busy printing or saving, the search
 * query, and the theme. It lives in a store rather than in a common ancestor
 * so the app bar, the per-pane toolbars and the side panel can each read and
 * drive it without prop chains through the viewer.
 */
type UiState = {
  activePanel: PanelId | null;
  helpOpen: boolean;
  theme: ThemeMode;
  searchQuery: string;
  printingPane: PaneId | null;
  savingPane: PaneId | null;
  activePane: PaneId;
  debugTextLayer: boolean;

  setActivePanel: (panel: PanelId | null) => void;
  togglePanel: (panel: PanelId) => void;
  setHelpOpen: (open: boolean) => void;
  setTheme: (theme: ThemeMode) => void;
  cycleTheme: () => void;
  setSearchQuery: (query: string) => void;
  setPrintingPane: (pane: PaneId | null) => void;
  setSavingPane: (pane: PaneId | null) => void;
  setActivePane: (pane: PaneId) => void;
  toggleDebugTextLayer: () => void;
};

export const useUiStore = create<UiState>((set, get) => ({
  activePanel: null,
  helpOpen: false,
  theme: readStoredTheme(),
  searchQuery: "",
  printingPane: null,
  savingPane: null,
  activePane: "left",
  debugTextLayer: false,

  setActivePanel: (panel) => set({ activePanel: panel }),

  togglePanel: (panel) =>
    set((state) => ({
      activePanel: state.activePanel === panel ? null : panel,
    })),

  setHelpOpen: (open) => set({ helpOpen: open }),

  setTheme: (theme) => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Persisting the preference is best effort.
    }

    set({ theme });
  },

  cycleTheme: () => {
    const order: ThemeMode[] = ["system", "light", "dark"];
    const next = order[(order.indexOf(get().theme) + 1) % order.length];
    get().setTheme(next);
  },

  setSearchQuery: (query) => set({ searchQuery: query }),
  setPrintingPane: (pane) => set({ printingPane: pane }),
  setSavingPane: (pane) => set({ savingPane: pane }),
  setActivePane: (pane) => set({ activePane: pane }),

  toggleDebugTextLayer: () =>
    set((state) => ({ debugTextLayer: !state.debugTextLayer })),
}));

export function resolveTheme(theme: ThemeMode): "light" | "dark" {
  if (theme !== "system") return theme;

  return window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}
