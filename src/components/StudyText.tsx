import { Fragment } from "react";
import { textbookNotationTokens, type StudyNotationToken } from "../lib/studyNotation";

function FormattedToken({ token }: { token: StudyNotationToken }) {
  switch (token.kind) {
    case "text":
      return <>{token.value}</>;
    case "superscript":
      return <sup className="ml-px text-[0.7em] leading-none align-super">{token.value}</sup>;
    case "subscript":
      return <sub className="ml-px text-[0.72em] leading-none align-sub">{token.value}</sub>;
    case "root":
      return (
        <span className="inline-flex items-start align-middle mx-0.5" aria-label={`square root of ${token.value}`}>
          <span className="leading-none">√</span>
          <span className="border-t border-current px-0.5 leading-none mt-[0.11em]"><StudyText value={token.value} /></span>
        </span>
      );
    case "fraction":
      return (
        <span className="inline-flex flex-col align-middle mx-1 text-[0.86em] leading-[0.9] text-center" aria-label={`${token.numerator} over ${token.denominator}`}>
          <span className="px-0.5 border-b border-current"><StudyText value={token.numerator} /></span>
          <span className="px-0.5 pt-px"><StudyText value={token.denominator} /></span>
        </span>
      );
  }
}

function decodeVisibleEscapes(value: string): string {
  return value
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t");
}

function InlineStudyText({ value }: { value: string }) {
  const tokens = textbookNotationTokens(value);
  return (
    <span className="whitespace-pre-wrap break-words">
      {tokens.map((token, index) => <Fragment key={`${token.kind}-${index}`}><FormattedToken token={token} /></Fragment>)}
    </span>
  );
}

export default function StudyText({ value }: { value: string }) {
  const source = decodeVisibleEscapes(typeof value === "string" ? value : "");
  const chunks: Array<{ code: boolean; value: string }> = [];
  const fence = /```([^\n]*)\n?([\s\S]*?)```/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(source))) {
    if (match.index > cursor) chunks.push({ code: false, value: source.slice(cursor, match.index) });
    chunks.push({ code: true, value: match[2].trimEnd() });
    cursor = match.index + match[0].length;
  }
  if (cursor < source.length || !chunks.length) chunks.push({ code: false, value: source.slice(cursor) });
  return (
    <span className="whitespace-pre-wrap break-words">
      {chunks.map((chunk, index) => chunk.code
        ? <pre key={`code-${index}`} className="w-full overflow-x-auto rounded-2xl p-3 text-left text-[12px] leading-relaxed font-mono whitespace-pre" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}><code>{chunk.value}</code></pre>
        : <InlineStudyText key={`text-${index}`} value={chunk.value} />)}
    </span>
  );
}
