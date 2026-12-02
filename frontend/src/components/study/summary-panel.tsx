"use client";

import { BookMarked, Check, CheckCircle2, Copy, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import type { SummaryLength, SummaryResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

interface SummaryPanelProps {
  documentId: string;
  initialSummary: SummaryResponse | null;
  onSummaryChange: (summary: SummaryResponse) => void;
  disabled?: boolean;
}

function summaryToMarkdown(res: SummaryResponse): string {
  const { summary } = res;
  const lines: string[] = [`# ${summary.title}`, "", summary.overview, ""];
  for (const section of summary.sections) {
    const refs = section.source_labels.length ? ` (${section.source_labels.join(", ")})` : "";
    lines.push(`## ${section.heading}${refs}`);
    for (const pt of section.points) lines.push(`- ${pt}`);
    lines.push("");
  }
  if (summary.key_terms.length) {
    lines.push("## Key Terms");
    for (const kt of summary.key_terms) {
      const ref = kt.source_label ? ` _(${kt.source_label})_` : "";
      lines.push(`- **${kt.term}**: ${kt.definition}${ref}`);
    }
    lines.push("");
  }
  if (summary.takeaways.length) {
    lines.push("## Key Takeaways");
    for (const t of summary.takeaways) lines.push(`- ${t}`);
  }
  return lines.join("\n");
}

export function SummaryPanel({
  documentId,
  initialSummary,
  onSummaryChange,
  disabled = false,
}: SummaryPanelProps) {
  const [length, setLength] = useState<SummaryLength>(initialSummary?.length ?? "detailed");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const generate = async (targetLength: SummaryLength, forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.generateSummary(documentId, {
        length: targetLength,
        force_refresh: forceRefresh,
      });
      onSummaryChange(res);
      if (!res.cached) toast.success("Summary generated");
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to generate summary.";
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const handleLengthChange = (next: SummaryLength) => {
    setLength(next);
    if (initialSummary && initialSummary.length !== next && !loading) {
      void generate(next, false);
    }
  };

  const handleCopy = async () => {
    if (!initialSummary) return;
    try {
      await navigator.clipboard.writeText(summaryToMarkdown(initialSummary));
      setCopied(true);
      toast.success("Copied summary as Markdown");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  return (
    <div className="space-y-5">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-muted-foreground">Depth:</span>
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
            {(["concise", "detailed"] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => handleLengthChange(opt)}
                disabled={loading || disabled}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors",
                  length === opt
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {initialSummary && (
            <Button variant="outline" size="sm" onClick={handleCopy}>
              {copied ? <Check className="text-emerald-600" /> : <Copy />}
              {copied ? "Copied" : "Copy Markdown"}
            </Button>
          )}
          <Button
            size="sm"
            onClick={() => void generate(length, Boolean(initialSummary))}
            disabled={loading || disabled}
          >
            {loading ? (
              <Loader2 className="animate-spin" />
            ) : initialSummary ? (
              <RefreshCw />
            ) : (
              <Sparkles />
            )}
            {initialSummary ? "Regenerate" : "Generate summary"}
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Loading skeleton */}
      {loading && (
        <div className="space-y-4 rounded-xl border bg-card p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin text-primary" /> Synthesizing structured study
            guide…
          </div>
          <div className="h-6 w-2/3 animate-pulse rounded bg-muted" />
          <div className="h-16 animate-pulse rounded bg-muted/70" />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="h-28 animate-pulse rounded-lg bg-muted/60" />
            <div className="h-28 animate-pulse rounded-lg bg-muted/60" />
          </div>
        </div>
      )}

      {/* Empty state */}
      {!loading && !initialSummary && (
        <div className="flex flex-col items-center rounded-xl border border-dashed bg-card/50 px-6 py-14 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Sparkles className="size-6" />
          </span>
          <h3 className="mt-4 text-base font-semibold">Generate a structured study guide</h3>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Get an executive overview, organized section notes with page citations, a key-terms
            glossary, and core exam takeaways.
          </p>
          <Button
            className="mt-5"
            size="lg"
            onClick={() => void generate(length, false)}
            disabled={disabled}
          >
            <Sparkles /> Generate {length} summary
          </Button>
        </div>
      )}

      {/* Rendered summary */}
      {!loading && initialSummary && (
        <div className="space-y-6">
          {/* Overview */}
          <section className="rounded-xl border bg-card p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-semibold tracking-tight">
                {initialSummary.summary.title}
              </h2>
              <Badge variant="secondary" className="capitalize">
                {initialSummary.length}
              </Badge>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {initialSummary.summary.overview}
            </p>
          </section>

          {/* Sections */}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
              Topic Breakdown
            </h3>
            <div className="grid gap-4">
              {initialSummary.summary.sections.map((sec, idx) => (
                <article key={idx} className="rounded-xl border bg-card p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-semibold">
                      {idx + 1}. {sec.heading}
                    </h4>
                    {sec.source_labels.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {sec.source_labels.map((label) => (
                          <Badge key={label} variant="outline" className="text-[11px] font-normal">
                            {label}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                  <ul className="mt-3 space-y-2 text-sm text-foreground/90">
                    {sec.points.map((pt, pIdx) => (
                      <li key={pIdx} className="flex gap-2.5 leading-relaxed">
                        <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </section>

          {/* Key terms */}
          {initialSummary.summary.key_terms.length > 0 && (
            <section className="space-y-3">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold tracking-wide text-muted-foreground uppercase">
                <BookMarked className="size-4" /> Key Terms
              </h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {initialSummary.summary.key_terms.map((item, idx) => (
                  <div key={idx} className="rounded-xl border bg-card p-4">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-foreground">{item.term}</p>
                      {item.source_label && (
                        <Badge variant="outline" className="shrink-0 text-[11px] font-normal">
                          {item.source_label}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                      {item.definition}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Takeaways */}
          {initialSummary.summary.takeaways.length > 0 && (
            <section className="rounded-xl border bg-primary/5 p-5">
              <h3 className="text-sm font-semibold tracking-wide text-primary uppercase">
                Key Takeaways
              </h3>
              <ul className="mt-3 space-y-2 text-sm">
                {initialSummary.summary.takeaways.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5 leading-relaxed">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
