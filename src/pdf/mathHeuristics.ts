import type { PdfTextItem } from "../types/pdf";
import { getMedian } from "./textLayout";

/*
 * Characters that essentially only ever appear in mathematics.
 *
 * This is deliberately narrower than the general "math symbol" set: it leaves
 * out = + - ( ) / * because those are just as common in program code and in
 * ordinary prose, which is what made code look like mathematics. What is left
 * is notation no other kind of text uses, so its presence is strong positive
 * evidence on its own.
 *
 * The Japanese variants matter here: textbooks in Japan set "less than or
 * equal" as U+2266 and "nearly equal" as U+2252, not the forms used in
 * Anglophone typesetting.
 */
const STRONG_MATH_CHARS =
  /[√∛∜∫∬∮∑∏∞≠≤≥≦≧≒≈≡≢∝±∓×÷⋅∈∉∋⊂⊆⊄⊃⊇∪∩∅∀∃∂∇⊥∠°′″¬∧∨∴∵→←↔⇒⇐⇔↦αβγδεζηθικλμνξοπρστυφχψωΓΔΘΛΞΠΣΦΨΩ²³¹⁰⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉ℓℝℕℤℚℂ]/;

/** Relations that chain a calculation together: a = b = c. */
const RELATION_CHARS = /[=≠≤≥≦≧≒≈≡]/g;

/** Arithmetic between two numbers, with no variable involved at all. */
const NUMERIC_ARITHMETIC = /\d\s*[+\-−×÷*/·]\s*\d/;

/** A short standalone token such as a fraction's numerator. */
const SHORT_TOKEN = /^[0-9A-Za-z().,+\-−√]{1,8}$/;

export function hasStrongMath(text: string): boolean {
  return STRONG_MATH_CHARS.test(text);
}

export function countRelations(text: string): number {
  return (text.match(RELATION_CHARS) ?? []).length;
}

export function hasNumericArithmetic(text: string): boolean {
  return NUMERIC_ARITHMETIC.test(text);
}

export function isShortToken(text: string): boolean {
  return SHORT_TOKEN.test(text);
}

/*
 * How many runs of a line sit off the baseline as a superscript or subscript.
 *
 * Exponents and indices are a structural feature of mathematics that neither
 * prose nor source code has, so this survives even when the document sets its
 * mathematics in an ordinary text font - which Japanese textbook PDFs commonly
 * do, and which the font-based signal alone therefore cannot see.
 */
export function countScriptItems(items: PdfTextItem[]): number {
  if (items.length < 2) return 0;

  const heights = items.map((item) => item.height);
  const medianHeight = getMedian(heights) || 10;

  const centers = items
    .map((item) => item.y + item.height / 2)
    .sort((a, b) => a - b);
  const medianCenterY = centers[Math.floor(centers.length / 2)] ?? 0;

  let count = 0;

  for (const item of items) {
    if (item.height >= medianHeight * 0.9) continue;

    const centerY = item.y + item.height / 2;
    const offset = Math.abs(centerY - medianCenterY);

    if (offset > medianHeight * 0.18) count += 1;
  }

  return count;
}
