import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { Menu, MenuItem, MenuSeparator } from "./Menu";
import { useViewerStore } from "../store/viewerStore";
import { useUiStore } from "../store/uiStore";
import { usePdfCreationStore } from "../store/pdfCreationStore";
import { getFitScale, useWorkspaceActions } from "../hooks/useWorkspaceActions";
import type { PaneId } from "../types/pdf";

type PaneToolbarProps = {
  pane: PaneId;
};

/*
 * Page and zoom controls live directly above the pages they act on. The old
 * layout kept one card per pane stacked inside a hover panel, which meant the
 * "left" and "right" cards looked identical and it was easy to drive the wrong
 * document.
 */
export function PaneToolbar({ pane }: PaneToolbarProps) {
  const paneState = useViewerStore((state) => state.panes[pane]);
  const otherPaneHasPdf = useViewerStore((state) =>
    Boolean(state.panes[pane === "left" ? "right" : "left"].pdfUrl),
  );
  const blankPane = usePdfCreationStore((state) => state.blankPane);

  const printingPane = useUiStore((state) => state.printingPane);
  const savingPane = useUiStore((state) => state.savingPane);

  const {
    closePane,
    fitWidth,
    jumpPage,
    openFile,
    printPane,
    savePane,
    setScale,
    zoomIn,
    zoomOut,
  } = useWorkspaceActions();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pageInput, setPageInput] = useState(String(paneState.pageNumber));
  const [zoomInput, setZoomInput] = useState(
    String(Math.round(paneState.userScale * 100)),
  );

  useEffect(
    () => setPageInput(String(paneState.pageNumber)),
    [paneState.pageNumber],
  );
  useEffect(
    () => setZoomInput(String(Math.round(paneState.userScale * 100))),
    [paneState.userScale],
  );

  const totalPages = paneState.totalPages;
  const isPrinting = printingPane === pane;
  const isSaving = savingPane === pane;
  const isBlank = blankPane === pane;

  const commitPage = () => {
    const parsed = Number(pageInput);

    if (!Number.isFinite(parsed)) {
      setPageInput(String(paneState.pageNumber));
      return;
    }

    const safePage =
      totalPages > 0
        ? Math.min(Math.max(1, Math.floor(parsed)), totalPages)
        : Math.max(1, Math.floor(parsed));

    setPageInput(String(safePage));
    jumpPage(pane, safePage);
  };

  const commitZoom = () => {
    const parsed = Number(zoomInput);

    if (!Number.isFinite(parsed)) {
      setZoomInput(String(Math.round(paneState.userScale * 100)));
      return;
    }

    const safePercent = Math.min(600, Math.max(25, Math.floor(parsed)));
    setZoomInput(String(safePercent));
    setScale(pane, safePercent / 100);
  };

  return (
    <div className="pane-toolbar">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf"
        className="visually-hidden"
        onChange={(event) => void openFile(pane, event)}
      />

      <Menu
        label={`${pane === "left" ? "左" : "右"}ペインのファイル操作`}
        trigger={({ toggle, ref, open, ...aria }) => (
          <button
            type="button"
            ref={ref as (element: HTMLButtonElement | null) => void}
            className={open ? "file-chip is-open" : "file-chip"}
            onClick={toggle}
            title={paneState.title}
            {...aria}
          >
            <span className="file-chip-name">{paneState.title}</span>
            {isBlank && <span className="badge">白紙</span>}
            <Icon name="chevron-down" size={14} />
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              icon={<Icon name="folder-open" size={16} />}
              onClick={() => {
                close();
                fileInputRef.current?.click();
              }}
            >
              別のPDFを開く
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={<Icon name="printer" size={16} />}
              disabled={totalPages <= 0 || Boolean(printingPane)}
              onClick={() => {
                close();
                void printPane(pane);
              }}
            >
              {isPrinting ? "印刷を準備中…" : "印刷"}
            </MenuItem>
            <MenuItem
              icon={<Icon name="save" size={16} />}
              disabled={totalPages <= 0 || Boolean(savingPane)}
              onClick={() => {
                close();
                void savePane(pane);
              }}
            >
              {isSaving ? "保存中…" : "注釈を書き込んで保存"}
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={<Icon name="close" size={16} />}
              danger
              disabled={!otherPaneHasPdf}
              onClick={() => {
                close();
                closePane(pane);
              }}
            >
              このPDFを閉じる
            </MenuItem>
          </>
        )}
      </Menu>

      <div className="pane-toolbar-spacer" />

      <div className="control-group" role="group" aria-label="ページ移動">
        <button
          type="button"
          className="btn btn-icon btn-sm"
          disabled={paneState.pageNumber <= 1}
          onClick={() => jumpPage(pane, Math.max(1, paneState.pageNumber - 1))}
          title="前のページ"
        >
          <Icon name="chevron-left" size={16} />
        </button>

        <div className="page-field">
          <input
            className="field field-num"
            type="text"
            inputMode="numeric"
            value={pageInput}
            aria-label="ページ番号"
            onChange={(event) => setPageInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitPage();
            }}
            onBlur={commitPage}
          />
          <span className="page-total">/ {totalPages || "-"}</span>
        </div>

        <button
          type="button"
          className="btn btn-icon btn-sm"
          disabled={totalPages > 0 && paneState.pageNumber >= totalPages}
          onClick={() =>
            jumpPage(
              pane,
              totalPages > 0
                ? Math.min(totalPages, paneState.pageNumber + 1)
                : paneState.pageNumber + 1,
            )
          }
          title="次のページ"
        >
          <Icon name="chevron-right" size={16} />
        </button>
      </div>

      <div className="pane-toolbar-spacer" />

      <div className="control-group" role="group" aria-label="表示倍率">
        <button
          type="button"
          className="btn btn-icon btn-sm"
          onClick={() => zoomOut(pane)}
          title="縮小 (Ctrl+-)"
        >
          <Icon name="zoom-out" size={16} />
        </button>

        <div className="zoom-field">
          <input
            className="field field-num"
            type="text"
            inputMode="numeric"
            value={zoomInput}
            aria-label="表示倍率(%)"
            onChange={(event) => setZoomInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitZoom();
            }}
            onBlur={commitZoom}
          />
          <span className="zoom-unit">%</span>
        </div>

        <button
          type="button"
          className="btn btn-icon btn-sm"
          onClick={() => zoomIn(pane)}
          title="拡大 (Ctrl++)"
        >
          <Icon name="zoom-in" size={16} />
        </button>

        <button
          type="button"
          className="btn btn-icon btn-sm"
          onClick={() => fitWidth(pane)}
          title={`幅に合わせる (${Math.round(getFitScale(paneState) * 100)}%)`}
        >
          <Icon name="fit-width" size={16} />
        </button>
      </div>
    </div>
  );
}
