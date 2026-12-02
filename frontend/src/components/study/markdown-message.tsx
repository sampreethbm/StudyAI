"use client";

import type { ReactNode } from "react";

import type { Citation } from "@/lib/types";
import { cn } from "@/lib/utils";

interface MarkdownMessageProps {
  content: string;
  citations?: Citation[];
  activeCitation?: number | null;
  onSelectCitation?: (index: number) => void;
  streaming?: boolean;
}

const INLINE_TOKEN_RE = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`|\[\d+\])/g;

function renderInline(
  text: string,
  citations: Citation[],
  activeCitation: number | null | undefined,
  onSelectCitation: ((index: number) => void) | undefined,
  keyPrefix: string,
): ReactNode[] {
  const citationMap = new Map(citations.map((c) => [c.index, c]));
  const parts = text.split(INLINE_TOKEN_RE);

  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={key} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={key} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={key}
          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.82em] text-foreground"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^\[\d+\]$/.test(part)) {
      const num = Number(part.slice(1, -1));
      const matched = citationMap.get(num);
      if (matched) {
        const isActive = activeCitation === num;
        return (
          <button
            key={key}
            type="button"
            onClick={() => onSelectCitation?.(num)}
            title={`${matched.source_label}: ${matched.excerpt}`}
            className={cn(
              "mx-0.5 inline-flex h-4.5 min-w-4.5 -translate-y-0.5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold transition-colors",
              isActive
                ? "bg-primary text-primary-foreground"
                : "bg-primary/12 text-primary hover:bg-primary/25",
            )}
          >
            {num}
          </button>
        );
      }
    }
    return part;
  });
}

/**
 * Lightweight, zero-dependency Markdown renderer supporting headings, lists,
 * fenced code blocks, bold/italic/inline code, and clickable `[N]` citations.
 */
export function MarkdownMessage({
  content,
  citations = [],
  activeCitation,
  onSelectCitation,
  streaming = false,
}: MarkdownMessageProps) {
  const blocks: ReactNode[] = [];
  const lines = content.split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trimStart().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="my-2.5 overflow-x-auto rounded-lg border bg-muted/60 p-3 font-mono text-xs leading-relaxed"
        >
          {lang && <span className="mb-1 block text-[10px] uppercase text-muted-foreground">{lang}</span>}
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const cls =
        level === 1
          ? "mt-3 mb-1.5 text-base font-semibold"
          : level === 2
            ? "mt-3 mb-1 text-sm font-semibold"
            : "mt-2 mb-1 text-sm font-medium";
      blocks.push(
        <p key={`h-${i}`} className={cls}>
          {renderInline(text, citations, activeCitation, onSelectCitation, `h-${i}`)}
        </p>,
      );
      i++;
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 list-disc space-y-1 pl-5">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, citations, activeCitation, onSelectCitation, `ul-${i}-${idx}`)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-2 list-decimal space-y-1 pl-5">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, citations, activeCitation, onSelectCitation, `ol-${i}-${idx}`)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (coalesce contiguous non-special lines)
    const paraLines: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trimStart().startsWith("```") &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`p-${i}`} className="my-1.5 leading-relaxed first:mt-0 last:mb-0">
        {renderInline(paraLines.join(" "), citations, activeCitation, onSelectCitation, `p-${i}`)}
      </p>,
    );
  }

  return (
    <div className="text-sm text-foreground/95">
      {blocks}
      {streaming && (
        <span
          className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-primary align-text-bottom"
          aria-hidden="true"
        />
      )}
    </div>
  );
}
