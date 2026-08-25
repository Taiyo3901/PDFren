import { Icon } from "./icons";
import type { PdfTextAlign, PdfTextBox } from "../types/pdf";
import { usePdfTextBoxStore } from "../store/pdfTextBoxStore";

type ExtendedTextBox = PdfTextBox & { italic?: boolean; underline?: boolean };

const ALIGN_OPTIONS: { value: PdfTextAlign; label: string; glyph: string }[] = [
  { value: "left", label: "左揃え", glyph: "⇤" },
  { value: "center", label: "中央揃え", glyph: "≡" },
  { value: "right", label: "右揃え", glyph: "⇥" },
];

export function TextBoxSettings({ textBox }: { textBox: PdfTextBox }) {
  const updateTextBox = usePdfTextBoxStore((state) => state.updateTextBox);
  const removeTextBox = usePdfTextBoxStore((state) => state.removeTextBox);
  const selectTextBox = usePdfTextBoxStore((state) => state.selectTextBox);

  const box = textBox as ExtendedTextBox;
  const opacityPercent = Math.round((box.opacity ?? 1) * 100);
  const highlight =
    box.backgroundColor && box.backgroundColor !== "transparent"
      ? box.backgroundColor
      : null;

  const patch = (value: Partial<ExtendedTextBox>) =>
    updateTextBox(box.id, value as Partial<PdfTextBox>);

  return (
    <>
      <section className="field-group">
        <h3 className="field-group-title">文字サイズ</h3>
        <div className="stepper">
          <button
            type="button"
            className="btn btn-icon btn-sm"
            onClick={() => patch({ fontSize: Math.max(6, box.fontSize - 1) })}
            title="小さく"
          >
            <Icon name="zoom-out" size={16} />
          </button>
          <input
            className="field field-num"
            type="number"
            min={6}
            max={72}
            value={box.fontSize}
            onChange={(event) => {
              const value = Number(event.target.value);
              if (!Number.isFinite(value)) return;
              patch({ fontSize: Math.min(72, Math.max(6, value)) });
            }}
          />
          <button
            type="button"
            className="btn btn-icon btn-sm"
            onClick={() => patch({ fontSize: Math.min(72, box.fontSize + 1) })}
            title="大きく"
          >
            <Icon name="zoom-in" size={16} />
          </button>
        </div>
      </section>

      <section className="field-group">
        <h3 className="field-group-title">装飾</h3>
        <div className="segmented">
          <button
            type="button"
            className={box.fontWeight === "bold" ? "segment is-active" : "segment"}
            onClick={() =>
              patch({ fontWeight: box.fontWeight === "bold" ? "normal" : "bold" })
            }
            title="太字"
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            className={box.italic ? "segment is-active" : "segment"}
            onClick={() => patch({ italic: !box.italic })}
            title="斜体"
          >
            <em>I</em>
          </button>
          <button
            type="button"
            className={box.underline ? "segment is-active" : "segment"}
            onClick={() => patch({ underline: !box.underline })}
            title="下線"
          >
            <span style={{ textDecoration: "underline" }}>U</span>
          </button>
        </div>
      </section>

      <section className="field-group">
        <h3 className="field-group-title">配置</h3>
        <div className="segmented">
          {ALIGN_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={
                (box.textAlign ?? "left") === option.value
                  ? "segment is-active"
                  : "segment"
              }
              onClick={() => patch({ textAlign: option.value })}
              title={option.label}
            >
              {option.glyph}
            </button>
          ))}
        </div>
      </section>

      <section className="field-group">
        <h3 className="field-group-title">色</h3>

        <label className="field-row">
          <span className="field-label">文字色</span>
          <input
            type="color"
            className="color-swatch"
            value={box.color || "#000000"}
            onChange={(event) => patch({ color: event.target.value })}
          />
          <span className="field-value">{box.color || "#000000"}</span>
        </label>

        <label className="field-row">
          <span className="field-label">背景</span>
          <input
            type="color"
            className="color-swatch"
            value={highlight ?? "#ffff00"}
            onChange={(event) => patch({ backgroundColor: event.target.value })}
          />
          <span className="field-value">{highlight ?? "なし"}</span>
        </label>

        <button
          type="button"
          className="btn btn-quiet btn-block"
          disabled={!highlight}
          onClick={() => patch({ backgroundColor: "transparent" })}
        >
          背景色を解除
        </button>
      </section>

      <section className="field-group">
        <h3 className="field-group-title">不透明度</h3>
        <label className="field-row">
          <input
            type="range"
            min={10}
            max={100}
            value={opacityPercent}
            onChange={(event) =>
              patch({ opacity: Number(event.target.value) / 100 })
            }
          />
          <span className="field-value">{opacityPercent}%</span>
        </label>
      </section>

      <div className="btn-row">
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() =>
            patch({
              fontSize: 15,
              color: "#000000",
              backgroundColor: "transparent",
              fontWeight: "normal",
              italic: false,
              underline: false,
              textAlign: "left",
              opacity: 1,
            })
          }
        >
          書式をクリア
        </button>

        <button
          type="button"
          className="btn btn-quiet is-danger"
          onClick={() => {
            removeTextBox(box.id);
            selectTextBox(null);
          }}
        >
          <Icon name="trash" size={16} />
          <span>削除</span>
        </button>
      </div>
    </>
  );
}
