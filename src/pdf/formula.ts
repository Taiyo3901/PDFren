import type {
  FormulaCandidate,
  PaneId,
  PdfTextItem,
  TextLine,
} from "../types/pdf";
import { buildTextLines, getMedian, normalizeText } from "./textLayout";
import type { FontResolver } from "./fontRegistry";
import { CODE_PENALTY, countCodeSignals } from "./codeHeuristics";
import {
  countRelations,
  countScriptItems,
  hasNumericArithmetic,
  hasStrongMath,
  isShortToken,
} from "./mathHeuristics";
import { EXTRA_SYMBOL_REPLACEMENTS } from "./symbolTable";

const MATH_SYMBOL_REGEX = /[=+\-−×÷*/^_√∫∑ΣΠπ∞≈≠≤≥<>±∂∆∇{}()[\]|]/;
const LATIN_VARIABLE_REGEX = /[a-zA-Z]\s*[=+\-−×÷*/^_<>]/;
const UPPERCASE_VARIABLE_REGEX =
  /\b[A-Z]\b|[A-Z]\s*[=+\-−×÷*/^_<>]|[A-Z]\s*\^\s*T/;
const NUMBER_OPERATOR_REGEX = /\d+\s*[=+\-−×÷*/^_]\s*\d+/;
const FUNCTION_REGEX = /\b(sin|cos|tan|log|ln|lim|max|min|exp)\b/i;
const GREEK_REGEX = /[αβγδθλμσφωΩΓΔΛ]/i;
const MATRIX_PROBABILITY_REGEX =
  /\b(P|Pr|E|Var|Cov)\s*\(|[A-Z]\s*\^\s*T|[A-Z]_[a-zA-Z0-9]+/;

/** e.g. "(12)", "(3.4)", "(A.1)", "(5a)" set flush right beside an equation. */
const EQUATION_NUMBER_REGEX = /^\(\s*[A-Za-z]?\.?\d+(?:\.\d+)*[a-z]?\s*\)$/;

function normalizeFormulaText(text: string): string {
  return normalizeText(text)
    .replace(/−/g, "-")
    .replace(/×/g, "*")
    .replace(/÷/g, "/");
}

function scoreFormulaLine(text: string): number {
  const normalized = normalizeFormulaText(text);

  let score = 0;

  if (MATH_SYMBOL_REGEX.test(normalized)) score += 4;
  if (LATIN_VARIABLE_REGEX.test(normalized)) score += 2;
  if (UPPERCASE_VARIABLE_REGEX.test(normalized)) score += 2;
  if (NUMBER_OPERATOR_REGEX.test(normalized)) score += 2;
  if (GREEK_REGEX.test(normalized)) score += 2;
  if (FUNCTION_REGEX.test(normalized)) score += 3;
  if (MATRIX_PROBABILITY_REGEX.test(normalized)) score += 2;

  if (/[A-Za-z][0-9]/.test(normalized)) score += 1;
  if (/[A-Za-z]\([A-Za-z0-9]/.test(normalized)) score += 2;
  if (/\b\d+\.\d+\b/.test(normalized)) score += 1;

  if (hasStrongMath(normalized)) score += 6;
  if (countRelations(normalized) >= 2) score += 3;
  if (hasNumericArithmetic(normalized)) score += 2;

  if (normalized.length <= 2 && !hasStrongMath(normalized)) score -= 3;
  if (/^[。、，．・:：\s]+$/.test(normalized)) score -= 5;

  if (/^[ぁ-んァ-ヶ一-龠\s。、，．・:：]+$/.test(normalized)) {
    score -= 4;
  }

  score -= countCodeSignals(normalized) * CODE_PENALTY;

  return score;
}

function escapeLatexText(text: string): string {
  return text
    .replace(/\\/g, "\\backslash ")
    .replace(/#/g, "\\#")
    .replace(/%/g, "\\%")
    .replace(/&/g, "\\&");
}

/*
 * Unicode glyph to LaTeX command. PDF text extraction hands back the actual
 * characters a math font maps to, so the more of them are named here, the less
 * raw Unicode ends up in the copied source.
 */
const SYMBOL_REPLACEMENTS: Array<[RegExp, string]> = [
  // Lowercase Greek
  [/α/g, "\\alpha"],
  [/β/g, "\\beta"],
  [/γ/g, "\\gamma"],
  [/δ/g, "\\delta"],
  [/ε/g, "\\varepsilon"],
  [/ϵ/g, "\\epsilon"],
  [/ζ/g, "\\zeta"],
  [/η/g, "\\eta"],
  [/θ/g, "\\theta"],
  [/ϑ/g, "\\vartheta"],
  [/ι/g, "\\iota"],
  [/κ/g, "\\kappa"],
  [/λ/g, "\\lambda"],
  [/μ/g, "\\mu"],
  [/ν/g, "\\nu"],
  [/ξ/g, "\\xi"],
  [/π/g, "\\pi"],
  [/ρ/g, "\\rho"],
  [/ϱ/g, "\\varrho"],
  [/σ/g, "\\sigma"],
  [/ς/g, "\\varsigma"],
  [/τ/g, "\\tau"],
  [/υ/g, "\\upsilon"],
  [/φ/g, "\\phi"],
  [/ϕ/g, "\\varphi"],
  [/χ/g, "\\chi"],
  [/ψ/g, "\\psi"],
  [/ω/g, "\\omega"],

  // Uppercase Greek
  [/Γ/g, "\\Gamma"],
  [/Δ/g, "\\Delta"],
  [/Θ/g, "\\Theta"],
  [/Λ/g, "\\Lambda"],
  [/Ξ/g, "\\Xi"],
  [/Π/g, "\\Pi"],
  [/Σ/g, "\\Sigma"],
  [/Φ/g, "\\Phi"],
  [/Ψ/g, "\\Psi"],
  [/Ω/g, "\\Omega"],

  // Large operators
  [/∑/g, "\\sum"],
  [/∏/g, "\\prod"],
  [/∫/g, "\\int"],
  [/∬/g, "\\iint"],
  [/∮/g, "\\oint"],
  [/√\s*([A-Za-z0-9]+)/g, "\\sqrt{$1}"],

  // Relations
  [/≈/g, "\\approx"],
  [/≠/g, "\\neq"],
  [/≤/g, "\\leq"],
  [/≥/g, "\\geq"],
  [/≡/g, "\\equiv"],
  [/≃/g, "\\simeq"],
  [/≅/g, "\\cong"],
  [/∼/g, "\\sim"],
  [/∝/g, "\\propto"],
  [/≪/g, "\\ll"],
  [/≫/g, "\\gg"],

  // Operators and sets
  [/±/g, "\\pm"],
  [/∓/g, "\\mp"],
  [/⋅/g, "\\cdot"],
  [/⊗/g, "\\otimes"],
  [/⊕/g, "\\oplus"],
  [/∈/g, "\\in"],
  [/∉/g, "\\notin"],
  [/⊂/g, "\\subset"],
  [/⊆/g, "\\subseteq"],
  [/⊃/g, "\\supset"],
  [/⊇/g, "\\supseteq"],
  [/∪/g, "\\cup"],
  [/∩/g, "\\cap"],
  [/∅/g, "\\emptyset"],
  [/∀/g, "\\forall"],
  [/∃/g, "\\exists"],
  [/¬/g, "\\neg"],
  [/∧/g, "\\wedge"],
  [/∨/g, "\\vee"],
  [/∂/g, "\\partial"],
  [/∆/g, "\\Delta"],
  [/∇/g, "\\nabla"],
  [/∞/g, "\\infty"],
  [/∥/g, "\\parallel"],
  [/⊥/g, "\\perp"],
  [/∠/g, "\\angle"],

  // Arrows
  [/→/g, "\\to"],
  [/←/g, "\\leftarrow"],
  [/↔/g, "\\leftrightarrow"],
  [/⇒/g, "\\Rightarrow"],
  [/⇐/g, "\\Leftarrow"],
  [/⇔/g, "\\Leftrightarrow"],
  [/↦/g, "\\mapsto"],

  // Ellipses, primes and blackboard letters
  [/⋯/g, "\\cdots"],
  [/⋮/g, "\\vdots"],
  [/⋱/g, "\\ddots"],
  [/…/g, "\\dots"],
  [/′/g, "'"],
  [/ℓ/g, "\\ell"],
  [/ℝ/g, "\\mathbb{R}"],
  [/ℕ/g, "\\mathbb{N}"],
  [/ℤ/g, "\\mathbb{Z}"],
  [/ℚ/g, "\\mathbb{Q}"],
  [/ℂ/g, "\\mathbb{C}"],
  [/𝔼/g, "\\mathbb{E}"],

  // Operator names (longest first so "argmax" is not eaten by "max")
  [/\barg\s*max\b/gi, "\\arg\\max"],
  [/\barg\s*min\b/gi, "\\arg\\min"],
  [/\bsin\b/g, "\\sin"],
  [/\bcos\b/g, "\\cos"],
  [/\btan\b/g, "\\tan"],
  [/\blog\b/g, "\\log"],
  [/\bln\b/g, "\\ln"],
  [/\blim\b/g, "\\lim"],
  [/\bexp\b/g, "\\exp"],
  [/\bsup\b/g, "\\sup"],
  [/\binf\b/g, "\\inf"],
  [/\bmax\b/g, "\\max"],
  [/\bmin\b/g, "\\min"],
];

function applySymbolReplacements(text: string): string {
  let result = text;

  for (const [regex, replacement] of SYMBOL_REPLACEMENTS) {
    result = result.replace(regex, replacement);
  }

  for (const [regex, replacement] of EXTRA_SYMBOL_REPLACEMENTS) {
    result = result.replace(regex, replacement);
  }

  return result;
}

/*
 * A display equation is usually followed by its number, set flush right with a
 * wide gap. That number is part of the surrounding document, not of the
 * formula, so it is dropped from the generated LaTeX.
 */
function stripEquationNumber(items: PdfTextItem[]): PdfTextItem[] {
  if (items.length < 2) return items;

  const last = items[items.length - 1];
  const previous = items[items.length - 2];

  if (!EQUATION_NUMBER_REGEX.test(normalizeText(last.str))) return items;

  const gap = last.x - (previous.x + previous.width);

  return gap > last.height * 2 ? items.slice(0, -1) : items;
}

function lineItemsToLatex(items: PdfTextItem[]): string {
  if (items.length === 0) {
    return "";
  }

  const sortedItems = stripEquationNumber(
    [...items].sort((a, b) => a.x - b.x),
  );

  if (sortedItems.length === 0) {
    return "";
  }

  const medianHeight = getMedian(sortedItems.map((item) => item.height)) || 10;

  const centers = sortedItems
    .map((item) => item.y + item.height / 2)
    .sort((a, b) => a - b);

  const medianCenterY = centers[Math.floor(centers.length / 2)] || 0;

  let latex = "";
  let previousRight = 0;

  for (const item of sortedItems) {
    const raw = normalizeFormulaText(item.str);

    if (!raw) {
      continue;
    }

    const centerY = item.y + item.height / 2;
    const isSmall = item.height < medianHeight * 0.9;

    const isSuperscript =
      isSmall && centerY < medianCenterY - medianHeight * 0.18;

    const isSubscript =
      isSmall && centerY > medianCenterY + medianHeight * 0.18;

    const gap = item.x - previousRight;

    if (gap > medianHeight * 0.35 && latex.length > 0) {
      latex += " ";
    }

    const converted = applySymbolReplacements(escapeLatexText(raw));

    if (isSuperscript && latex.length > 0) {
      latex += `^{${converted}}`;
    } else if (isSubscript && latex.length > 0) {
      latex += `_{${converted}}`;
    } else {
      latex += converted;
    }

    previousRight = item.x + item.width;
  }

  latex = latex.replace(/([A-Za-z0-9)\]}])\^([A-Za-z0-9]+)/g, "$1^{$2}");
  latex = latex.replace(/([A-Za-z0-9)\]}])_([A-Za-z0-9]+)/g, "$1_{$2}");

  return latex.trim();
}

/*
 * Share of a line set in a mathematics font. This is by far the strongest
 * available signal: in a TeX-produced PDF, variables and operators come from
 * CMMI/CMSY/CMEX (or an OpenType math font) and body text never does, so it
 * separates real formulas from prose that merely contains a hyphen or a
 * parenthesis - which is what the character heuristics alone keep tripping on.
 */
function getMathFontRatio(items: PdfTextItem[], fonts: FontResolver): number {
  let counted = 0;
  let math = 0;

  for (const item of items) {
    if (!item.str.trim()) continue;

    counted += 1;
    if (fonts.get(item.fontName)?.isMath) math += 1;
  }

  return counted === 0 ? 0 : math / counted;
}

function dedupeCandidates(candidates: FormulaCandidate[]): FormulaCandidate[] {
  const seen = new Set<string>();
  const result: FormulaCandidate[] = [];

  for (const candidate of candidates) {
    const key = `${candidate.pane}-${candidate.page}-${candidate.rawText}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(candidate);
  }

  return result.sort((a, b) => b.score - a.score);
}

/*
 * Two typeset lines of one display equation are written consecutively; a
 * separate text box elsewhere on the page is not. A little slack covers runs
 * that a producer emits between them.
 */
const MAX_BLOCK_ORDER_JUMP = 6;

function lineOrderStart(line: TextLine): number {
  const orders = line.items
    .map((item) => item.order)
    .filter((order): order is number => typeof order === "number");

  return orders.length > 0 ? Math.min(...orders) : 0;
}

function lineOrderEnd(line: TextLine): number {
  const orders = line.items
    .map((item) => item.order)
    .filter((order): order is number => typeof order === "number");

  return orders.length > 0 ? Math.max(...orders) : 0;
}

type ScoredLine = {
  line: TextLine;
  latex: string;
  rawText: string;
  score: number;
  scriptCount: number;
  strongMath: boolean;
};

function scoreLine(line: TextLine, fonts?: FontResolver): ScoredLine | null {
  const rawText = normalizeFormulaText(line.text);
  const latex = lineItemsToLatex(line.items);

  if (!latex) return null;

  let score = scoreFormulaLine(rawText) + scoreFormulaLine(latex);

  const scriptCount = countScriptItems(line.items);
  const strongMath = hasStrongMath(rawText);

  // Exponents and indices are structural, and neither prose nor code has them.
  if (scriptCount > 0) score += 3;

  const mathRatio = fonts ? getMathFontRatio(line.items, fonts) : 0;

  if (fonts?.hasAnyFont) {
    if (mathRatio >= 0.5) {
      score += 8;
    } else if (mathRatio >= 0.2) {
      score += 5;
    } else if (fonts.paneHasMathFont) {
      /*
       * The document does use math fonts and this line uses none at all, so
       * whatever the character heuristics matched here is prose. Lines with
       * even a little math are left alone rather than penalised.
       */
      if (mathRatio === 0) score -= 10;
    } else if (!strongMath && scriptCount === 0) {
      /*
       * No mathematics font anywhere in the document AND nothing in this line
       * that only mathematics uses.
       *
       * The font's absence cannot carry this on its own: plenty of textbook
       * PDFs - Japanese ones especially - set radicals, fractions and
       * exponents in an ordinary text font, and penalising them wiped out
       * every equation on the page. It is only evidence of "no mathematics
       * here" when the notation is missing too.
       */
      score -= 8;
    }
  }

  return { line, latex, rawText, score, scriptCount, strongMath };
}

/*
 * A display equation broken over several typeset lines - a fraction, an
 * aligned derivation, a tall matrix - arrives as several independent rows.
 * Reporting each row separately produced fragments that were never valid on
 * their own, so consecutive rows that all look like mathematics and sit
 * directly under one another are treated as a single equation.
 */
function groupIntoBlocks(
  scored: ScoredLine[],
  medianHeight: number
): ScoredLine[][] {
  const blocks: ScoredLine[][] = [];
  let current: ScoredLine[] = [];

  const flush = () => {
    if (current.length > 0) blocks.push(current);
    current = [];
  };

  for (const entry of scored) {
    if (current.length === 0) {
      current = [entry];
      continue;
    }

    const previous = current[current.length - 1];
    const gap = entry.line.y - (previous.line.y + previous.line.height);
    const sameColumn = entry.line.column === previous.line.column;
    const sameBlock =
      Math.abs(lineOrderStart(entry.line) - lineOrderEnd(previous.line)) <=
      MAX_BLOCK_ORDER_JUMP;

    /*
     * A block is a vertical stack - a fraction, an aligned derivation. Two
     * runs that merely sit on the same baseline (an item number beside its
     * equation) must not be stacked, so they have to overlap horizontally.
     */
    const overlap =
      Math.min(
        entry.line.x + entry.line.width,
        previous.line.x + previous.line.width
      ) - Math.max(entry.line.x, previous.line.x);
    const stacked =
      overlap >= Math.min(entry.line.width, previous.line.width) * 0.3;

    if (
      sameColumn &&
      sameBlock &&
      stacked &&
      gap <= medianHeight * 0.9 &&
      gap > -medianHeight * 0.3
    ) {
      current.push(entry);
    } else {
      flush();
      current = [entry];
    }
  }

  flush();

  return blocks;
}

/*
 * A standalone display fraction: numerator and denominator centred on each
 * other with the fraction rule's hairline gap between them. The rule itself is
 * a drawing operation and never reaches the text layer, so the geometry is the
 * only evidence available - hence the deliberately tight tests. Anything less
 * clear-cut is left as separate lines rather than guessed into a wrong
 * \frac{}{}.
 */
function looksLikeFraction(
  upper: ScoredLine,
  lower: ScoredLine,
  medianHeight: number
): boolean {
  const gap = lower.line.y - (upper.line.y + upper.line.height);

  if (gap > medianHeight * 0.5) return false;

  const upperCenter = upper.line.x + upper.line.width / 2;
  const lowerCenter = lower.line.x + lower.line.width / 2;
  const maxWidth = Math.max(upper.line.width, lower.line.width);

  if (maxWidth <= 0) return false;
  if (Math.abs(upperCenter - lowerCenter) > maxWidth * 0.22) return false;

  // A relation splits an equation across lines; it never splits a fraction.
  if (/[=<>≤≥≈]/.test(upper.rawText) || /[=<>≤≥≈]/.test(lower.rawText)) {
    return false;
  }

  return true;
}

function blockToLatex(block: ScoredLine[], medianHeight: number): string {
  if (block.length === 1) return block[0].latex;

  if (block.length === 2 && looksLikeFraction(block[0], block[1], medianHeight)) {
    return `\frac{${block[0].latex}}{${block[1].latex}}`;
  }

  return block.map((entry) => entry.latex).join(" \\\\ ");
}

export function extractFormulaCandidates(
  pane: PaneId,
  page: number,
  items: PdfTextItem[],
  fonts?: FontResolver
): FormulaCandidate[] {
  const pageItems = items.filter((item) => item.page === page);
  const lines = buildTextLines(pageItems);

  const medianHeight =
    getMedian(lines.map((line) => line.height).filter((value) => value > 0)) ||
    10;

  const scored: ScoredLine[] = [];

  for (const line of lines) {
    const entry = scoreLine(line, fonts);
    if (!entry) continue;

    /*
     * Lines that show mathematical notation, an exponent, or that are a short
     * standalone token are admitted regardless of their own score: whether
     * they are mathematics is decided once they have been assembled into a
     * block, not in isolation.
     */
    const admit =
      entry.score >= 4 ||
      entry.strongMath ||
      entry.scriptCount > 0 ||
      isShortToken(entry.rawText);

    if (admit) scored.push(entry);
  }

  const candidates: FormulaCandidate[] = [];

  for (const block of groupIntoBlocks(scored, medianHeight)) {
    const blockScore = Math.max(...block.map((entry) => entry.score));
    if (blockScore < 4) continue;

    const latex = blockToLatex(block, medianHeight);
    if (!latex) continue;

    const first = block[0].line;
    const minX = Math.min(...block.map((entry) => entry.line.x));
    const maxX = Math.max(
      ...block.map((entry) => entry.line.x + entry.line.width)
    );
    const minY = Math.min(...block.map((entry) => entry.line.y));
    const maxY = Math.max(
      ...block.map((entry) => entry.line.y + entry.line.height)
    );

    candidates.push({
      id: `${pane}-${page}-${first.column}-${minX.toFixed(1)}-${minY.toFixed(1)}`,
      pane,
      page,
      rawText: block.map((entry) => entry.rawText).join(" "),
      latex,
      score: blockScore,
      rect: {
        page,
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
      },
    });
  }

  return dedupeCandidates(candidates);
}

export async function copyLatexToClipboard(latex: string): Promise<void> {
  await navigator.clipboard.writeText(latex);
}
