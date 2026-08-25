import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { getPortalTarget } from "../pdf/portalTarget";
import { Icon } from "./icons";

const SHORTCUTS: { keys: string; description: string }[] = [
  { keys: "Ctrl / ⌘ + F", description: "検索パネルを開く" },
  { keys: "Ctrl / ⌘ + ホイール", description: "カーソル位置を中心にズーム" },
  { keys: "Ctrl / ⌘ + + / −", description: "拡大 / 縮小" },
  { keys: "Ctrl / ⌘ + 0 / 1 / 2", description: "100% / 125% / 150%" },
  { keys: "PageDown / → / Space", description: "次のページ" },
  { keys: "PageUp / ←", description: "前のページ" },
  { keys: "Home / End", description: "先頭ページ / 最終ページ" },
  { keys: "S", description: "左右のPDFを入れ替え" },
  { keys: "D", description: "テキストレイヤーのデバッグ表示" },
  { keys: "Esc", description: "ハイライト解除・全画面終了" },
];

const FULLSCREEN_SHORTCUTS: { keys: string; description: string }[] = [
  { keys: "↑ ↓ ← →", description: "表示中のページ内をスクロール" },
  { keys: "Enter", description: "次のページ" },
  { keys: "Backspace", description: "前のページ" },
  { keys: "Esc", description: "全画面を終了" },
];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };

    window.addEventListener("keydown", handleKeyDown, true);
    closeRef.current?.focus();

    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);

  return createPortal(
    <div className="dialog-scrim" onPointerDown={onClose}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-dialog-title"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="dialog-header">
          <div>
            <h2 id="help-dialog-title">PDFren の使い方</h2>
            <p>論文を読むための PDF ビューア</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="btn btn-icon"
            onClick={onClose}
            title="閉じる"
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="dialog-body">
          <section className="help-block">
            <h3>PDFを開く</h3>
            <ul>
              <li>
                上部バーの<strong>「開く」</strong>、または各ペインのファイル名メニューから
                <strong>「別のPDFを開く」</strong>でファイルを選びます。
              </li>
              <li>
                Chrome で <strong>file://</strong> や Web 上の <strong>.pdf</strong>{" "}
                を開くと、自動でこのビューアに切り替わります。
              </li>
              <li>
                片側にPDFがある状態でもう片方にも開くと、左右2画面表示になります。
              </li>
            </ul>
          </section>

          <section className="help-block">
            <h3>上部バーの操作</h3>
            <ul>
              <li>
                <strong>分割</strong>: 左のPDFを右側にも複製し、同じ文書の別ページを見比べます。
              </li>
              <li>
                <strong>入替</strong>: 左右のPDFを、ページ・ズーム・注釈ごと入れ替えます。
              </li>
              <li>
                <strong>全画面</strong>: PDFを1枚だけ表示しているときに使えます。
              </li>
              <li>
                <strong>テーマ</strong>: ライト / ダーク / OSに合わせる を切り替えます。
              </li>
            </ul>
          </section>

          <section className="help-block">
            <h3>ページとズーム</h3>
            <ul>
              <li>
                各ペインのツールバーで、そのペインだけのページ移動・倍率変更・幅合わせができます。
              </li>
              <li>
                <strong>Ctrl(⌘)+ホイール</strong>ではカーソル位置を中心にズームし、見ていた位置は保たれます。
              </li>
            </ul>
          </section>

          <section className="help-block">
            <h3>注釈</h3>
            <ul>
              <li>
                左レールの<strong>「注釈」</strong>から、テキストボックスとフリーハンド描画を使えます。
              </li>
              <li>
                テキストボックスは枠のドラッグで移動、8つのハンドルでサイズ変更します。選択すると書式パネルが開きます。
              </li>
              <li>
                注釈はブラウザ内に自動保存され、同じファイル（ファイル名とサイズが一致）を次回開いたときに復元されます。
              </li>
            </ul>
          </section>

          <section className="help-block">
            <h3>PDF作成・領域の切り抜き</h3>
            <ul>
              <li>
                片側にPDFを1枚だけ表示しているとき、<strong>「PDF作成」</strong>から反対側に白紙PDFを作れます。
              </li>
              <li>白紙PDFにはページ追加・90度回転・ページ削除ができます。</li>
              <li>
                <strong>「領域選択」</strong>を有効にして元PDF上をドラッグし、確定した範囲を白紙PDF側へドラッグすると画像として貼り付きます。
              </li>
            </ul>
          </section>

          <section className="help-block">
            <h3>保存と印刷</h3>
            <ul>
              <li>
                ファイル名メニューの<strong>「注釈を書き込んで保存」</strong>で、テキストボックス・描画・画像注釈を焼き込んだPDFを保存します。日本語を含む場合はフォント埋め込みのため少し時間がかかります。
              </li>
              <li>
                <strong>「印刷」</strong>は、画面に出ていないページも含めて全ページを高解像度で画像化してから印刷ダイアログを開きます。
              </li>
            </ul>
          </section>

          <section className="help-block">
            <h3>キーボードショートカット</h3>
            <table className="shortcut-table">
              <tbody>
                {SHORTCUTS.map((shortcut) => (
                  <tr key={shortcut.keys}>
                    <th scope="row">
                      <kbd>{shortcut.keys}</kbd>
                    </th>
                    <td>{shortcut.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <h4>全画面表示中</h4>
            <table className="shortcut-table">
              <tbody>
                {FULLSCREEN_SHORTCUTS.map((shortcut) => (
                  <tr key={shortcut.keys}>
                    <th scope="row">
                      <kbd>{shortcut.keys}</kbd>
                    </th>
                    <td>{shortcut.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <p className="help-note">
              入力欄やテキストボックスの編集中はショートカットが無効になり、通常の文字入力ができます。
            </p>
          </section>
        </div>
      </div>
    </div>,
    getPortalTarget(),
  );
}
