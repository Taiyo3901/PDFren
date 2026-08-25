import { useRef } from "react";
import { Icon } from "./icons";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "./Menu";
import { useViewerStore } from "../store/viewerStore";
import { useUiStore, type ThemeMode } from "../store/uiStore";
import { useWorkspaceActions } from "../hooks/useWorkspaceActions";
import type { PaneId } from "../types/pdf";

type AppBarProps = {
  isFullscreen: boolean;
  canUseFullscreen: boolean;
  onToggleFullscreen: () => void;
};

const THEME_ICON: Record<ThemeMode, "sun" | "moon" | "grid"> = {
  light: "sun",
  dark: "moon",
  system: "grid",
};

const THEME_LABEL: Record<ThemeMode, string> = {
  light: "ライト",
  dark: "ダーク",
  system: "OSに合わせる",
};

export function AppBar({
  isFullscreen,
  canUseFullscreen,
  onToggleFullscreen,
}: AppBarProps) {
  const panes = useViewerStore((state) => state.panes);
  const activePane = useUiStore((state) => state.activePane);
  const theme = useUiStore((state) => state.theme);
  const cycleTheme = useUiStore((state) => state.cycleTheme);
  const setHelpOpen = useUiStore((state) => state.setHelpOpen);
  const debugTextLayer = useUiStore((state) => state.debugTextLayer);
  const toggleDebugTextLayer = useUiStore((state) => state.toggleDebugTextLayer);

  const { openFile, splitSamePdf, swapPanes } = useWorkspaceActions();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hasLeft = Boolean(panes.left.pdfUrl);
  const hasRight = Boolean(panes.right.pdfUrl);
  const isSplit = hasLeft && hasRight;
  const openTarget: PaneId = hasLeft && !hasRight ? "right" : activePane;

  return (
    <header className="app-bar">
      <div className="app-bar-brand">
        <span className="app-bar-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none">
            <path
              d="M6 3.5h7.5L19 9v11.5H6z"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
            />
            <path
              d="M13.5 3.5V9H19"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
            />
            <path
              d="M9 16.5v-5h1.8a1.6 1.6 0 010 3.2H9"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className="app-bar-name">PDFren</span>
      </div>

      <div className="app-bar-spacer" />

      <div className="app-bar-actions">
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf"
          className="visually-hidden"
          onChange={(event) => void openFile(openTarget, event)}
        />

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => fileInputRef.current?.click()}
        >
          <Icon name="folder-open" />
          <span>開く</span>
        </button>

        <div className="app-bar-divider" role="none" />

        <button
          type="button"
          className="btn btn-icon"
          disabled={!hasLeft || isSplit}
          onClick={splitSamePdf}
          title={
            isSplit
              ? "すでに左右2画面表示です"
              : "同じPDFを右側にも開いて左右で見比べる"
          }
        >
          <Icon name="split" />
        </button>

        <button
          type="button"
          className="btn btn-icon"
          disabled={!isSplit}
          onClick={swapPanes}
          title="左右のPDFを入れ替え (S)"
        >
          <Icon name="swap" />
        </button>

        <button
          type="button"
          className={isFullscreen ? "btn btn-icon is-active" : "btn btn-icon"}
          disabled={!canUseFullscreen && !isFullscreen}
          onClick={onToggleFullscreen}
          title={
            canUseFullscreen || isFullscreen
              ? "全画面表示"
              : "PDFを1枚だけ表示しているときに使用できます"
          }
        >
          <Icon name={isFullscreen ? "fullscreen-exit" : "fullscreen"} />
        </button>

        <div className="app-bar-divider" role="none" />

        <button
          type="button"
          className="btn btn-icon"
          onClick={cycleTheme}
          title={`表示テーマ: ${THEME_LABEL[theme]}`}
        >
          <Icon name={THEME_ICON[theme]} />
        </button>

        <Menu
          align="end"
          label="その他のメニュー"
          trigger={({ toggle, ref, open, ...aria }) => (
            <button
              type="button"
              ref={ref as (element: HTMLButtonElement | null) => void}
              className={open ? "btn btn-icon is-active" : "btn btn-icon"}
              onClick={toggle}
              title="その他"
              {...aria}
            >
              <Icon name="help" />
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuLabel>ヘルプ</MenuLabel>
              <MenuItem
                icon={<Icon name="help" size={16} />}
                onClick={() => {
                  setHelpOpen(true);
                  close();
                }}
              >
                使い方とショートカット
              </MenuItem>
              <MenuSeparator />
              <MenuLabel>開発者向け</MenuLabel>
              <MenuItem
                icon={<Icon name="grid" size={16} />}
                hint={debugTextLayer ? "ON" : "OFF"}
                onClick={() => {
                  toggleDebugTextLayer();
                  close();
                }}
              >
                テキストレイヤーを可視化
              </MenuItem>
            </>
          )}
        </Menu>
      </div>
    </header>
  );
}
