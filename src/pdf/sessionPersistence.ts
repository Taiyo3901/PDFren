import type { DrawStroke } from "../store/pdfDrawingStore";
import type { PdfImageAnnotation, PdfTextBox } from "../types/pdf";

export type PaneSession = {
  fileKey: string;
  pageNumber: number;
  userScale: number;
  textBoxes: PdfTextBox[];
  strokes: DrawStroke[];
  imageAnnotations: PdfImageAnnotation[];
  savedAt: number;
};

export type PaneSessionInput = Omit<PaneSession, "fileKey" | "savedAt">;

const STORAGE_PREFIX = "pdfren:session:";
const MAX_SESSIONS = 30;

function getStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/*
 * Chrome extensions cannot read a re-selected file's on-disk path, so the
 * name + byte size is the most stable identifier available for "the same
 * file opened again" across sessions.
 */
export function buildFileKey(file: { name: string; size: number }): string {
  return `file::${file.name}::${file.size}`;
}

export function buildUrlFileKey(url: string): string {
  return `url::${url}`;
}

export function loadPaneSession(fileKey: string): PaneSession | null {
  const storage = getStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(STORAGE_PREFIX + fileKey);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<PaneSession> | null;
    if (!parsed || typeof parsed !== "object") return null;

    return {
      fileKey,
      pageNumber:
        typeof parsed.pageNumber === "number" ? parsed.pageNumber : 1,
      userScale:
        typeof parsed.userScale === "number" ? parsed.userScale : 1,
      textBoxes: Array.isArray(parsed.textBoxes) ? parsed.textBoxes : [],
      strokes: Array.isArray(parsed.strokes) ? parsed.strokes : [],
      imageAnnotations: Array.isArray(parsed.imageAnnotations)
        ? parsed.imageAnnotations
        : [],
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function savePaneSession(
  fileKey: string,
  session: PaneSessionInput
): void {
  const storage = getStorage();
  if (!storage) return;

  try {
    const record: PaneSession = { fileKey, savedAt: Date.now(), ...session };
    storage.setItem(STORAGE_PREFIX + fileKey, JSON.stringify(record));
    pruneOldSessions(storage);
  } catch {
    // Storage may be full or unavailable (private browsing) - session
    // persistence is a convenience, not a correctness requirement.
  }
}

function pruneOldSessions(storage: Storage): void {
  try {
    const entries: { key: string; savedAt: number }[] = [];

    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key || !key.startsWith(STORAGE_PREFIX)) continue;

      let savedAt = 0;
      try {
        const parsed = JSON.parse(storage.getItem(key) ?? "null");
        if (parsed && typeof parsed.savedAt === "number") {
          savedAt = parsed.savedAt;
        }
      } catch {
        // Corrupt entry - treat as oldest so it gets pruned first.
      }

      entries.push({ key, savedAt });
    }

    if (entries.length <= MAX_SESSIONS) return;

    entries.sort((a, b) => a.savedAt - b.savedAt);
    const excess = entries.length - MAX_SESSIONS;

    for (let index = 0; index < excess; index += 1) {
      storage.removeItem(entries[index].key);
    }
  } catch {
    // Ignore storage errors while pruning old sessions.
  }
}
