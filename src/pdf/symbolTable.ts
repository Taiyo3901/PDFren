/*
 * Extra glyph to LaTeX mappings for notation that Japanese textbooks use and
 * that Anglophone typesetting does not, plus the Unicode super/subscript
 * digits that PDF producers emit instead of a real script run.
 */
export const EXTRA_SYMBOL_REPLACEMENTS: Array<[RegExp, string]> = [
  // Japanese textbook relations.
  [/≦/g, "\\leqq"],
  [/≧/g, "\\geqq"],
  [/≒/g, "\\fallingdotseq"],
  [/≢/g, "\\not\\equiv"],
  [/∴/g, "\\therefore"],
  [/∵/g, "\\because"],
  [/∋/g, "\\ni"],
  [/⊄/g, "\\not\\subset"],

  // Middle dots used for multiplication.
  [/[・·]/g, "\\cdot"],

  // Roots that carry their own index.
  [/∛/g, "\\sqrt[3]"],
  [/∜/g, "\\sqrt[4]"],

  /*
   * Unicode superscript and subscript digits. A producer that writes "x²"
   * rather than setting a script run leaves the exponent as a single
   * character, which would otherwise be copied through as-is.
   */
  [/⁰/g, "^{0}"],
  [/¹/g, "^{1}"],
  [/²/g, "^{2}"],
  [/³/g, "^{3}"],
  [/⁴/g, "^{4}"],
  [/⁵/g, "^{5}"],
  [/⁶/g, "^{6}"],
  [/⁷/g, "^{7}"],
  [/⁸/g, "^{8}"],
  [/⁹/g, "^{9}"],
  [/⁺/g, "^{+}"],
  [/⁻/g, "^{-}"],
  [/₀/g, "_{0}"],
  [/₁/g, "_{1}"],
  [/₂/g, "_{2}"],
  [/₃/g, "_{3}"],
  [/₄/g, "_{4}"],
  [/₅/g, "_{5}"],
  [/₆/g, "_{6}"],
  [/₇/g, "_{7}"],
  [/₈/g, "_{8}"],
  [/₉/g, "_{9}"],

  // Full-width forms that Japanese PDFs mix into otherwise Latin expressions.
  [/＝/g, "="],
  [/＋/g, "+"],
  [/－/g, "-"],
  [/（/g, "("],
  [/）/g, ")"],
  [/｜/g, "|"],
];
