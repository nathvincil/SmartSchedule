export type StudyNotationToken =
  | { kind: "text"; value: string }
  | { kind: "superscript"; value: string }
  | { kind: "subscript"; value: string }
  | { kind: "fraction"; numerator: string; denominator: string }
  | { kind: "root"; value: string };

const INLINE_NOTATION = /\\frac\{([^{}]{1,160})\}\{([^{}]{1,160})\}|\\sqrt\{([^{}]{1,180})\}|\bsqrt\(([^()]{1,180})\)|([A-Za-z0-9)])\^(?:\{([^{}]{1,80})\}|\(([^()]{1,80})\)|([+\-−]?\d{1,24}|[A-Za-z]))|([A-Za-z0-9)])_(?:\{([^{}]{1,80})\}|\(([^()]{1,80})\)|([+\-−]?\d{1,24}|[A-Za-z]))/g;

function normalizeText(value: string): string {
  return value
    // Some model responses contain a second JSON-escaped layer inside the
    // already-decoded card string. Turn those visible escape sequences back
    // into the line breaks the student should see.
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t")
    .replace(/\\(?:left|right)\b/g, "")
    .replace(/\\(?:text|mathrm|operatorname)\{([^{}]{1,180})\}/g, "$1")
    .replace(/\\(?:mathcal|mathbf|mathbb|mathsf|mathtt)\{([^{}]{1,180})\}/g, "$1")
    .replace(/\\times\b|\\cdot\b/g, "×")
    .replace(/\\log\b/g, "log")
    .replace(/\\leq?\b/g, "≤")
    .replace(/\\geq?\b/g, "≥")
    .replace(/\\neq\b/g, "≠")
    .replace(/\\pm\b/g, "±")
    .replace(/\\pi\b/g, "π")
    .replace(/\\theta\b/g, "θ")
    .replace(/\\alpha\b/g, "α")
    .replace(/\\beta\b/g, "β")
    .replace(/\\Delta\b/g, "Δ")
    .replace(/\\infty\b/g, "∞")
    .replace(/\\\[|\\\]|\\\(|\\\)/g, "")
    .replace(/\$([^$\n]+)\$/g, (wrapped, inner: string) => {
      const clean = inner.trim();
      // Two prices in one sentence look like a $...$ math span to a naive
      // regex. Keep the delimiters when the content begins like currency and
      // contains ordinary prose, but still unwrap real model-emitted math.
      const currencyLike = /^[+\-]?\d[\d,]*(?:\.\d+)?(?:\s|$)/.test(clean)
        && !/[=^\\]/.test(clean);
      return currencyLike ? wrapped : inner;
    });
}

function appendText(tokens: StudyNotationToken[], value: string) {
  const normalized = normalizeText(value);
  if (!normalized) return;
  const previous = tokens.at(-1);
  if (previous?.kind === "text") previous.value += normalized;
  else tokens.push({ kind: "text", value: normalized });
}

/**
 * Converts the compact notation AI models commonly emit into tokens that can be
 * rendered as readable textbook math without relying on a heavyweight renderer.
 * It deliberately only recognises unambiguous inline forms, so dates, prices,
 * and normal prose remain untouched.
 */
export function textbookNotationTokens(value: unknown): StudyNotationToken[] {
  const source = typeof value === "string" ? value.slice(0, 1_200) : "";
  if (!source) return [];

  const tokens: StudyNotationToken[] = [];
  INLINE_NOTATION.lastIndex = 0;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_NOTATION.exec(source))) {
    appendText(tokens, source.slice(cursor, match.index));
    if (match[1] !== undefined) {
      tokens.push({ kind: "fraction", numerator: normalizeText(match[1]), denominator: normalizeText(match[2]) });
    } else if (match[3] !== undefined || match[4] !== undefined) {
      tokens.push({ kind: "root", value: normalizeText(match[3] ?? match[4]) });
    } else if (match[5] !== undefined) {
      appendText(tokens, match[5]);
      tokens.push({ kind: "superscript", value: normalizeText(match[6] ?? match[7] ?? match[8]) });
    } else if (match[9] !== undefined) {
      appendText(tokens, match[9]);
      tokens.push({ kind: "subscript", value: normalizeText(match[10] ?? match[11] ?? match[12]) });
    }
    cursor = match.index + match[0].length;
  }
  appendText(tokens, source.slice(cursor));
  return tokens;
}
