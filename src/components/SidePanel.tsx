import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { TextBoxSettings } from "./TextBoxSettings";
import { searchTextItems } from "../pdf/search";
import { copyLatexToClipboard } from "../pdf/formula";
import type {
  FormulaCandidate,
  OutlineItem,
  PaneId,
  PdfTextItem,
  SearchResult,
} from "../types/pdf";
import { useViewerStore } from "../store/viewerStore";
import { useUiStore, type PanelId } from "../store/uiStore";
import { usePdfTextBoxStore } from "../store/pdfTextBoxStore";
import { usePdfDrawingStore } from "../store/pdfDrawingStore";
import { usePdfCreationStore } from "../store/pdfCreationStore";
import { usePdfImageAnnotationStore } from "../store/pdfImageAnnotationStore";
import { useHighlightStore } from "../store/highlightStore";
import { usePopupBlankPdfStore } from "../store/popupBlankPdfStore";
import { useWorkspaceActions } from "../hooks/useWorkspaceActions";
import { usePopupBlankPdfActions } from "../hooks/usePopupBlankPdfActions";

type TextItemsByPane = { left: PdfTextItem[]; right: PdfTextItem[] };

type SidePanelProps = {
  formulas: FormulaCandidate[];
  outlineItems: OutlineItem[];
  textItemsByPane: TextItemsByPane;
};

type RailItem = {
  id: PanelId;
  icon: IconName;
  label: string;
};

const RAIL_ITEMS: RailItem[] = [
  { id: "outline", icon: "outline", label: "目次" },
  { id: "search", icon: "search", label: "検索" },
  { id: "annotate", icon: "pen", label: "注釈" },
  { id: "latex", icon: "sigma", label: "LaTeX" },
  { id: "create", icon: "page-plus", label: "PDF作成" },
];

const PANEL_TITLE: Record<PanelId, string> = {
  outline: "目次",
  search: "検索",
  annotate: "注釈ツール",
  latex: "LaTeX",
  create: "PDF作成",
  textbox: "テキスト設定",
};

export function SidePanel({
  formulas,
  outlineItems,
  textItemsByPane,
}: SidePanelProps) {
  const activePanel = useUiStore((state) => state.activePanel);
  const setActivePanel = useUiStore((state) => state.setActivePanel);
  const togglePanel = useUiStore((state) => state.togglePanel);
  const searchQuery = useUiStore((state) => state.searchQuery);
  const setSearchQuery = useUiStore((state) => state.setSearchQuery);

  const selectedTextBoxId = usePdfTextBoxStore((state) => state.selectedTextBoxId);
  const textBoxes = usePdfTextBoxStore((state) => state.textBoxes);
  const clearOutlineHighlight = useHighlightStore(
    (state) => state.clearOutlineHighlight,
  );

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedTextBox = useMemo(() => {
    if (!selectedTextBoxId) return null;
    return textBoxes.find((box) => box.id === selectedTextBoxId) ?? null;
  }, [selectedTextBoxId, textBoxes]);

  /*
   * Selecting a text box on the page swaps the panel over to its settings,
   * and deselecting returns to whatever was open before, so the panel always
   * reflects what the user is currently working on.
   */
  const panelBeforeTextBoxRef = useRef<PanelId | null>(null);

  useEffect(() => {
    if (selectedTextBox) {
      if (useUiStore.getState().activePanel !== "textbox") {
        panelBeforeTextBoxRef.current = useUiStore.getState().activePanel;
      }
      setActivePanel("textbox");
      return;
    }

    if (useUiStore.getState().activePanel === "textbox") {
      setActivePanel(panelBeforeTextBoxRef.current);
      panelBeforeTextBoxRef.current = null;
    }
  }, [selectedTextBox, setActivePanel]);

  useEffect(() => {
    const handleOpenSearch = () => {
      clearOutlineHighlight();
      usePdfTextBoxStore.getState().cancelTextBoxAdd();
      usePdfDrawingStore.getState().setDrawingMode(false);
      setActivePanel("search");

      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }),
      );
    };

    window.addEventListener("pdf-viewer-open-search", handleOpenSearch);
    return () =>
      window.removeEventListener("pdf-viewer-open-search", handleOpenSearch);
  }, [clearOutlineHighlight, setActivePanel]);

  const searchResults = useMemo<SearchResult[]>(() => {
    if (!searchQuery.trim()) return [];

    return [
      ...searchTextItems("left", searchQuery, textItemsByPane.left),
      ...searchTextItems("right", searchQuery, textItemsByPane.right),
    ];
  }, [searchQuery, textItemsByPane.left, textItemsByPane.right]);

  return (
    <>
      <nav className="rail" aria-label="サイドパネル">
        {RAIL_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={
              activePanel === item.id ? "rail-btn is-active" : "rail-btn"
            }
            aria-pressed={activePanel === item.id}
            onClick={() => {
              clearOutlineHighlight();
              togglePanel(item.id);
            }}
            title={item.label}
          >
            <Icon name={item.icon} size={19} />
            <span className="rail-label">{item.label}</span>
          </button>
        ))}
      </nav>

      {activePanel && (
        <aside className="panel" aria-label={PANEL_TITLE[activePanel]}>
          <div className="panel-header">
            <h2 className="panel-title">{PANEL_TITLE[activePanel]}</h2>
            <button
              type="button"
              className="btn btn-icon btn-sm"
              onClick={() => {
                if (activePanel === "textbox") {
                  usePdfTextBoxStore.getState().selectTextBox(null);
                  return;
                }
                setActivePanel(null);
              }}
              title="パネルを閉じる"
            >
              <Icon name="close" size={16} />
            </button>
          </div>

          <div className="panel-body">
            {activePanel === "outline" && (
              <OutlinePanel outlineItems={outlineItems} />
            )}
            {activePanel === "search" && (
              <SearchPanel
                inputRef={searchInputRef}
                query={searchQuery}
                onQueryChange={(value) => {
                  clearOutlineHighlight();
                  setSearchQuery(value);
                }}
                results={searchResults}
              />
            )}
            {activePanel === "annotate" && <AnnotatePanel />}
            {activePanel === "latex" && <LatexPanel formulas={formulas} />}
            {activePanel === "create" && <CreatePanel />}
            {activePanel === "textbox" && selectedTextBox && (
              <TextBoxSettings textBox={selectedTextBox} />
            )}
          </div>
        </aside>
      )}
    </>
  );
}

function PaneGroup({
  pane,
  children,
}: {
  pane: PaneId;
  children: ReactNode;
}) {
  const title = useViewerStore((state) => state.panes[pane].title);
  const hasPdf = useViewerStore((state) => Boolean(state.panes[pane].pdfUrl));

  if (!hasPdf) return null;

  return (
    <section className="panel-group">
      <div className="panel-group-head">
        <span className={`pane-dot pane-dot-${pane}`} aria-hidden="true" />
        <span className="panel-group-title">{title}</span>
      </div>
      {children}
    </section>
  );
}

function OutlinePanel({ outlineItems }: { outlineItems: OutlineItem[] }) {
  const { jumpAndHighlight } = useWorkspaceActions();

  const byPane = useMemo(
    () => ({
      left: outlineItems.filter((item) => item.pane === "left"),
      right: outlineItems.filter((item) => item.pane === "right"),
    }),
    [outlineItems],
  );

  const renderList = (items: OutlineItem[]) => {
    if (items.length === 0) {
      return <p className="empty-note">見出し候補は見つかりませんでした。</p>;
    }

    const sorted = [...items].sort((a, b) =>
      a.page !== b.page
        ? a.page - b.page
        : a.rect.y !== b.rect.y
          ? a.rect.y - b.rect.y
          : a.rect.x - b.rect.x,
    );

    return (
      <ul className="list">
        {sorted.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className={`list-row outline-level-${Math.min(item.level, 3)}`}
              onClick={() =>
                jumpAndHighlight({
                  id: item.id,
                  pane: item.pane,
                  page: item.page,
                  rect: item.rect,
                  label: item.title,
                  source: "outline",
                })
              }
            >
              <span className="list-row-page">{item.page}</span>
              <span className="list-row-text">{item.title}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <>
      <PaneGroup pane="left">{renderList(byPane.left)}</PaneGroup>
      <PaneGroup pane="right">{renderList(byPane.right)}</PaneGroup>
    </>
  );
}

function SearchPanel({
  inputRef,
  query,
  onQueryChange,
  results,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (value: string) => void;
  results: SearchResult[];
}) {
  const { jumpAndHighlight } = useWorkspaceActions();

  return (
    <>
      <div className="search-box">
        <Icon name="search" size={16} />
        <input
          ref={inputRef}
          className="field search-field"
          type="search"
          placeholder="PDF内を検索"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") event.currentTarget.blur();
          }}
        />
      </div>

      {query.trim().length > 0 && (
        <p className="result-count">{results.length} 件</p>
      )}

      {query.trim().length === 0 ? (
        <p className="empty-note">
          読み込み直後から全ページが検索対象です。Ctrl(⌘)+F でもここを開けます。
        </p>
      ) : results.length === 0 ? (
        <p className="empty-note">一致する箇所はありませんでした。</p>
      ) : (
        <ul className="list">
          {results.map((result) => (
            <li key={result.id}>
              <button
                type="button"
                className="list-row"
                onClick={() =>
                  jumpAndHighlight({
                    id: result.id,
                    pane: result.pane,
                    page: result.page,
                    rect: result.rect,
                    label: result.text,
                    source: "search",
                  })
                }
              >
                <span className={`pane-dot pane-dot-${result.pane}`} />
                <span className="list-row-page">{result.page}</span>
                <span className="list-row-text">{result.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function AnnotatePanel() {
  const textBoxAddArmed = usePdfTextBoxStore((state) => state.textBoxAddArmed);
  const drawingMode = usePdfDrawingStore((state) => state.drawingMode);
  const tool = usePdfDrawingStore((state) => state.tool);
  const setTool = usePdfDrawingStore((state) => state.setTool);
  const penColor = usePdfDrawingStore((state) => state.penColor);
  const penWidth = usePdfDrawingStore((state) => state.penWidth);
  const eraserWidth = usePdfDrawingStore((state) => state.eraserWidth);
  const setPenColor = usePdfDrawingStore((state) => state.setPenColor);
  const setPenWidth = usePdfDrawingStore((state) => state.setPenWidth);
  const setEraserWidth = usePdfDrawingStore((state) => state.setEraserWidth);
  const undoStroke = usePdfDrawingStore((state) => state.undoStroke);
  const clearStrokes = usePdfDrawingStore((state) => state.clearStrokes);

  const { toggleDrawing, toggleTextBoxAdd } = useWorkspaceActions();

  return (
    <>
      <div className="tool-grid">
        <button
          type="button"
          className={textBoxAddArmed ? "tool-tile is-active" : "tool-tile"}
          onClick={toggleTextBoxAdd}
        >
          <Icon name="text" size={20} />
          <span>テキストボックス</span>
        </button>

        <button
          type="button"
          className={drawingMode ? "tool-tile is-active" : "tool-tile"}
          onClick={toggleDrawing}
        >
          <Icon name="pen" size={20} />
          <span>フリーハンド</span>
        </button>
      </div>

      {drawingMode && (
        <section className="field-group">
          <h3 className="field-group-title">ツール</h3>

          <div className="segmented">
            <button
              type="button"
              className={tool === "pen" ? "segment is-active" : "segment"}
              onClick={() => setTool("pen")}
              title="ペン"
            >
              <Icon name="pen" size={14} />
              <span>ペン</span>
            </button>
            <button
              type="button"
              className={tool === "eraser" ? "segment is-active" : "segment"}
              onClick={() => setTool("eraser")}
              title="消しゴム"
            >
              <Icon name="eraser" size={14} />
              <span>消しゴム</span>
            </button>
          </div>

          {tool === "pen" ? (
            <>
              <label className="field-row">
                <span className="field-label">色</span>
                <input
                  type="color"
                  className="color-swatch"
                  value={penColor}
                  onChange={(event) => setPenColor(event.target.value)}
                />
              </label>

              <label className="field-row">
                <span className="field-label">太さ</span>
                <input
                  type="range"
                  min={1}
                  max={32}
                  value={penWidth}
                  onChange={(event) => setPenWidth(Number(event.target.value))}
                />
                <span className="field-value">{penWidth}</span>
              </label>
            </>
          ) : (
            <label className="field-row">
              <span className="field-label">大きさ</span>
              <input
                type="range"
                min={8}
                max={120}
                value={eraserWidth}
                onChange={(event) => setEraserWidth(Number(event.target.value))}
              />
              <span className="field-value">{eraserWidth}</span>
            </label>
          )}

          <div className="btn-row">
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => undoStroke()}
            >
              <Icon name="undo" size={16} />
              <span>1本戻す</span>
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => clearStrokes()}
            >
              <Icon name="trash" size={16} />
              <span>全消去</span>
            </button>
          </div>
        </section>
      )}

      <p className="empty-note">
        書き込んだ注釈は自動保存され、同じPDFを次に開いたときに復元されます。PDFに焼き込むには、各ペインのファイル名メニューから「注釈を書き込んで保存」を実行してください。
      </p>
    </>
  );
}

function LatexPanel({ formulas }: { formulas: FormulaCandidate[] }) {
  const { jumpAndHighlight } = useWorkspaceActions();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const flashCopied = (id: string) => {
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1200);
  };

  const byPane = useMemo(
    () => ({
      left: formulas.filter((formula) => formula.pane === "left"),
      right: formulas.filter((formula) => formula.pane === "right"),
    }),
    [formulas],
  );

  const renderList = (items: FormulaCandidate[]) => {
    if (items.length === 0) {
      return <p className="empty-note">表示中のページに数式候補はありません。</p>;
    }

    return (
      <div className="card-stack">
        {items.map((formula) => (
          <article key={formula.id} className="formula">
            <header className="formula-head">
              <button
                type="button"
                className="link-btn"
                onClick={() =>
                  jumpAndHighlight({
                    id: formula.id,
                    pane: formula.pane,
                    page: formula.page,
                    rect: formula.rect,
                    label: formula.latex,
                    source: "formula",
                  })
                }
              >
                p.{formula.page} へ移動
              </button>
              <span className="score">score {formula.score}</span>
            </header>

            <p className="formula-source">{formula.rawText}</p>
            <pre className="formula-latex">{formula.latex}</pre>

            <button
              type="button"
              className="btn btn-quiet btn-block"
              onClick={async () => {
                jumpAndHighlight({
                  id: formula.id,
                  pane: formula.pane,
                  page: formula.page,
                  rect: formula.rect,
                  label: formula.latex,
                  source: "formula",
                });
                await copyLatexToClipboard(formula.latex);
                flashCopied(formula.id);
              }}
            >
              <Icon name={copiedId === formula.id ? "check" : "copy"} size={16} />
              <span>{copiedId === formula.id ? "コピーしました" : "LaTeXをコピー"}</span>
            </button>
          </article>
        ))}
      </div>
    );
  };

  return (
    <>
      <PaneGroup pane="left">{renderList(byPane.left)}</PaneGroup>
      <PaneGroup pane="right">{renderList(byPane.right)}</PaneGroup>
    </>
  );
}

function CreatePanel() {
  const panes = useViewerStore((state) => state.panes);
  const blankPane = usePdfCreationStore((state) => state.blankPane);
  const areaSelectionMode = usePdfCreationStore(
    (state) => state.areaSelectionMode,
  );
  const clippedImageSelection = usePdfImageAnnotationStore(
    (state) => state.clippedImageSelection,
  );
  const popupOpen = usePopupBlankPdfStore((state) => state.isOpen);
  const popupPageNumber = usePopupBlankPdfStore((state) => state.pageNumber);
  const popupTotalPages = usePopupBlankPdfStore((state) => state.totalPages);

  const {
    addBlankPage,
    clearSelectionStates,
    createBlankPane,
    removeBlankPage,
    rotateBlankPage,
    toggleAreaSelection,
  } = useWorkspaceActions();
  const popupActions = usePopupBlankPdfActions();

  const hasLeftPdf = Boolean(panes.left.pdfUrl);
  const hasRightPdf = Boolean(panes.right.pdfUrl);
  const isDual = hasLeftPdf && hasRightPdf;

  /*
   * A blank PDF is either the embedded one in a split-view pane, or the
   * floating popup - never both, since the popup only opens when both panes
   * are already occupied and the embedded form needs one pane free. "Page
   * editing" and "cut & paste" below act on whichever one is actually open.
   */
  const hasBlankTarget = popupOpen || Boolean(blankPane);
  const blankTotalPages = popupOpen
    ? popupTotalPages
    : blankPane
      ? panes[blankPane].totalPages
      : 0;
  const addPage = popupOpen ? popupActions.addPage : addBlankPage;
  const rotatePage = popupOpen ? popupActions.rotatePage : rotateBlankPage;
  const removePage = popupOpen ? popupActions.removePage : removeBlankPage;

  // Creating another would silently replace the one already being edited.
  const canCreateBlankPdf = !hasBlankTarget && (hasLeftPdf || hasRightPdf);
  const canUseAreaSelection = hasLeftPdf || hasRightPdf;

  return (
    <>
      <section className="field-group">
        <h3 className="field-group-title">白紙PDF</h3>

        <button
          type="button"
          className="btn btn-secondary btn-block"
          disabled={!canCreateBlankPdf}
          onClick={() => void createBlankPane()}
          title={
            hasBlankTarget
              ? "既に作成した白紙PDFを閉じてから作成できます"
              : isDual
                ? "ポップアップウィンドウとして白紙PDFを作成します"
                : hasLeftPdf || hasRightPdf
                  ? "反対側に白紙PDFを作成します"
                  : "PDFを開くと使用できます"
          }
        >
          <Icon name="page-plus" size={16} />
          <span>白紙PDFを作成</span>
        </button>

        <p className="status-line">
          {popupOpen
            ? `ポップアップで編集中 (${blankTotalPages}ページ / p.${popupPageNumber})`
            : blankPane
              ? `${blankPane === "left" ? "左" : "右"}ペインで編集中 (${blankTotalPages}ページ)`
              : "まだ作成されていません"}
        </p>

        {popupOpen && (
          <button
            type="button"
            className="btn btn-quiet btn-block"
            onClick={popupActions.close}
          >
            <Icon name="close" size={16} />
            <span>ポップアップを閉じる</span>
          </button>
        )}
      </section>

      <section className="field-group">
        <h3 className="field-group-title">ページ編集</h3>

        <div className="btn-row">
          <button
            type="button"
            className="btn btn-quiet"
            disabled={!hasBlankTarget}
            onClick={() => void addPage()}
          >
            <Icon name="page-plus" size={16} />
            <span>ページ追加</span>
          </button>

          <button
            type="button"
            className="btn btn-quiet"
            disabled={!hasBlankTarget}
            onClick={() => void rotatePage()}
          >
            <Icon name="rotate" size={16} />
            <span>90度回転</span>
          </button>
        </div>

        <button
          type="button"
          className="btn btn-quiet btn-block is-danger"
          disabled={!hasBlankTarget || blankTotalPages <= 1}
          onClick={() => void removePage()}
          title={
            hasBlankTarget && blankTotalPages <= 1
              ? "最後の1ページは削除できません"
              : "表示中のページを削除します"
          }
        >
          <Icon name="trash" size={16} />
          <span>表示中のページを削除</span>
        </button>
      </section>

      <section className="field-group">
        <h3 className="field-group-title">領域の切り抜き</h3>

        <button
          type="button"
          className={
            areaSelectionMode.enabled
              ? "btn btn-secondary btn-block is-active"
              : "btn btn-secondary btn-block"
          }
          disabled={!canUseAreaSelection}
          onClick={toggleAreaSelection}
          title={
            canUseAreaSelection
              ? "PDF上でドラッグして範囲を選び、貼り付けたいPDF側へドラッグします(左右どちらでも、同じPDF内でも貼り付けられます)"
              : "PDFを開くと使用できます"
          }
        >
          <Icon name="crop" size={16} />
          <span>領域選択 {areaSelectionMode.enabled ? "ON" : "OFF"}</span>
        </button>

        <button
          type="button"
          className="btn btn-quiet btn-block"
          disabled={!clippedImageSelection && !areaSelectionMode.enabled}
          onClick={clearSelectionStates}
        >
          選択範囲をクリア
        </button>

        {areaSelectionMode.enabled && !clippedImageSelection && (
          <p className="empty-note">
            PDF上をドラッグして範囲を選択してください。左右どちらのPDF、ポップアップの白紙PDFでも選択できます。
          </p>
        )}

        {clippedImageSelection && (
          <p className="empty-note">
            選択範囲を貼り付けたい場所へドラッグしてください。切り取り元と同じPDF・同じページへも貼り付けられます。
          </p>
        )}
      </section>
    </>
  );
}
