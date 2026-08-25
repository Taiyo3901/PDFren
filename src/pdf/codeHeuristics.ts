/*
 * Source code reads a lot like mathematics to a character-level heuristic:
 * assignments, parentheses, operators and identifiers all match the same
 * patterns. A slide deck or manual full of code was therefore reported as one
 * formula candidate after another, so the syntax that only ever appears in
 * code is scored against here.
 *
 * Each pattern is deliberately narrow: it must be something that essentially
 * never occurs inside typeset mathematics.
 */
const CODE_PATTERNS: RegExp[] = [
  // String literals. Mathematics practically never quotes anything.
  /"[^"]*"/,

  // BASIC / VBA, the dialect most often shown in teaching material.
  /\b(Sub|End\s+Sub|Dim|Then|ElseIf|End\s+If|Wend|MsgBox|InputBox|Cells|Debug\.Print)\b/,
  /\bAs\s+(String|Integer|Long|Double|Boolean|Variant|Object)\b/,

  // C-family, Python, JavaScript keywords.
  /\b(function|return|const|let|var|import|export|class|public|private|static|void|def|elif|println|foreach)\b/,

  // Member access used as a statement: obj.Property = ... / obj.method(
  /[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*\s*[=(]/,

  // Operators that exist in code but not in typeset mathematics.
  /==|!=|=>|->|&&|\|\||\+\+|\/\//,

  // A trailing statement terminator.
  /;\s*$/,

  // Control flow with a parenthesised condition.
  /\b(if|for|while|switch|case)\s*\(/,
];

export const CODE_PENALTY = 5;

/** How many independent code signals a line shows. */
export function countCodeSignals(text: string): number {
  let count = 0;

  for (const pattern of CODE_PATTERNS) {
    if (pattern.test(text)) count += 1;
  }

  return count;
}
