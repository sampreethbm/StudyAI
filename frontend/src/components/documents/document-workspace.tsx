"use client";

import {
  AlertTriangle,
  ArrowLeft,
  Brain,
  Layers,
  Loader2,
  MessagesSquare,
  Search,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { FileTypeIcon } from "@/components/documents/file-type-icon";
import { StatusBadge } from "@/components/documents/status-badge";
import { ChatPanel } from "@/components/study/chat-panel";
import { FlashcardsPanel } from "@/components/study/flashcards-panel";
import { QuizPanel } from "@/components/study/quiz-panel";
import { SummaryPanel } from "@/components/study/summary-panel";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { api, ApiError } from "@/lib/api";
import { config } from "@/lib/config";
import {
  TERMINAL_STATUSES,
  type FlashcardsResponse,
  type QuizResponse,
  type SearchHit,
  type StudyDocument,
  type SummaryResponse,
} from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

type StudyTab = "chat" | "summary" | "flashcards" | "quiz" | "search";

const TABS: Array<{ id: StudyTab; label: string; icon: typeof MessagesSquare }> = [
  { id: "chat", label: "AI Chat", icon: MessagesSquare },
  { id: "summary", label: "Summary", icon: Sparkles },
  { id: "flashcards", label: "Flashcards", icon: Layers },
  { id: "quiz", label: "Quiz", icon: Brain },
  { id: "search", label: "Search", icon: Search },
];

/**
 * Full interactive study workspace for a single document:
 * AI Chat (RAG + streaming + citations), Summary, Flashcards, Quiz, and Semantic Search.
 */
export function DocumentWorkspace({ id }: { id: string }) {
  const [doc, setDoc] = useState<StudyDocument | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<StudyTab>("chat");

  // Cached Phase 4 study materials loaded once the document is ready.
  const [summary, setSummary] = useState<SummaryResponse | null>(null);
  const [flashcards, setFlashcards] = useState<FlashcardsResponse | null>(null);
  const [quiz, setQuiz] = useState<QuizResponse | null>(null);

  // Semantic search tab state.
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Load document and keep polling while it is still processing.
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const load = async () => {
      try {
        const record = await api.getDocument(id);
        if (!active) return;
        setDoc(record);
        setLoadError(null);
        if (!TERMINAL_STATUSES.includes(record.status)) {
          timer = setTimeout(() => void load(), config.pollIntervalMs);
        }
      } catch (e) {
        if (!active) return;
        setLoadError(e instanceof ApiError ? e.message : "Failed to load document");
      }
    };

    void load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  // Fetch cached summary / flashcards / quiz bundle once ready.
  useEffect(() => {
    if (doc?.status !== "ready") return;
    let active = true;
    api
      .getStudyBundle(id)
      .then((bundle) => {
        if (!active) return;
        setSummary(bundle.summary);
        setFlashcards(bundle.flashcards);
        setQuiz(bundle.quiz);
      })
      .catch(() => {
        // Non-fatal: panels start in their generate-on-demand state.
      });
    return () => {
      active = false;
    };
  }, [doc?.status, id]);

  const onSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await api.searchDocument(id, query.trim(), 5);
      setHits(res.hits);
    } catch (err) {
      setSearchError(err instanceof ApiError ? err.message : "Search failed");
    } finally {
      setSearching(false);
    }
  };

  const isReady = doc?.status === "ready";
  const isProcessing = doc ? !TERMINAL_STATUSES.includes(doc.status) : false;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
      <Link
        href="/"
        className={buttonVariants({ variant: "ghost", size: "sm", className: "-ml-2 mb-4" })}
      >
        <ArrowLeft data-icon="inline-start" /> Library
      </Link>

      {loadError && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {loadError}
        </div>
      )}

      {!doc && !loadError && <div className="h-24 animate-pulse rounded-xl bg-muted/40" />}

      {doc && (
        <>
          {/* Document Header */}
          <header className="flex flex-wrap items-start gap-3 sm:gap-4">
            <FileTypeIcon filename={doc.filename} className="size-12" />
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-xl font-semibold sm:text-2xl">{doc.filename}</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {formatBytes(doc.size_bytes)} · {doc.page_count ?? "–"}{" "}
                {doc.file_type === "pptx" ? "slides" : "pages"} · {doc.chunk_count ?? "–"} chunks
              </p>
            </div>
            <StatusBadge status={doc.status} />
          </header>

          {/* Live processing banner */}
          {isProcessing && (
            <div className="mt-6 space-y-2 rounded-xl border bg-card p-4">
              <div className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2 font-medium">
                  <Loader2 className="size-4 animate-spin text-primary" />
                  {doc.stage_message}
                </span>
                <span className="tabular-nums text-muted-foreground">{doc.progress}%</span>
              </div>
              <Progress value={doc.progress} />
            </div>
          )}

          {/* Failed banner */}
          {doc.status === "failed" && doc.error && (
            <div className="mt-6 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
              {doc.error}
            </div>
          )}

          {/* Warnings */}
          {isReady && doc.warnings.length > 0 && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/8 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{doc.warnings.join(" ")}</span>
            </div>
          )}

          {/* Mode Tabs */}
          <nav
            aria-label="Study modes"
            className="mt-6 flex gap-1.5 overflow-x-auto rounded-xl border bg-muted/40 p-1.5"
          >
            {TABS.map(({ id: tabId, label, icon: Icon }) => {
              const active = activeTab === tabId;
              const hasBadge =
                (tabId === "summary" && Boolean(summary)) ||
                (tabId === "flashcards" && Boolean(flashcards)) ||
                (tabId === "quiz" && Boolean(quiz));

              return (
                <button
                  key={tabId}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tabId)}
                  className={cn(
                    "inline-flex flex-1 shrink-0 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-all",
                    active
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:bg-background/50 hover:text-foreground",
                  )}
                >
                  <Icon className={cn("size-4", active && "text-primary")} />
                  <span>{label}</span>
                  {hasBadge && (
                    <span
                      className="size-1.5 rounded-full bg-emerald-500"
                      title="Ready"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Active Panel */}
          <div className="mt-6">
            {activeTab === "chat" && (
              <ChatPanel key={doc.id} documentId={doc.id} filename={doc.filename} disabled={!isReady} />
            )}

            {activeTab === "summary" && (
              <SummaryPanel
                key={summary?.generated_at ?? "empty-summary"}
                documentId={doc.id}
                initialSummary={summary}
                onSummaryChange={setSummary}
                disabled={!isReady}
              />
            )}

            {activeTab === "flashcards" && (
              <FlashcardsPanel
                key={flashcards?.generated_at ?? "empty-flashcards"}
                documentId={doc.id}
                initialFlashcards={flashcards}
                onFlashcardsChange={setFlashcards}
                disabled={!isReady}
              />
            )}

            {activeTab === "quiz" && (
              <QuizPanel
                key={quiz?.generated_at ?? "empty-quiz"}
                documentId={doc.id}
                initialQuiz={quiz}
                onQuizChange={setQuiz}
                disabled={!isReady}
              />
            )}

            {activeTab === "search" && (
              <section className="rounded-xl border bg-card p-4 sm:p-6">
                <h2 className="flex items-center gap-2 font-semibold">
                  <Search className="size-4" /> Semantic search
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Find the most relevant passages by meaning, not just keywords.
                </p>

                <form onSubmit={onSearch} className="mt-4 flex flex-col gap-2 sm:flex-row">
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="e.g. What is the role of mitochondria?"
                    disabled={!isReady}
                    className="h-10 flex-1"
                  />
                  <Button
                    type="submit"
                    size="lg"
                    className="h-10"
                    disabled={searching || !isReady}
                  >
                    {searching ? <Loader2 className="animate-spin" /> : <Search />} Search
                  </Button>
                </form>

                {searchError && <p className="mt-3 text-sm text-destructive">{searchError}</p>}

                {hits && (
                  <ol className="mt-5 space-y-3">
                    {hits.length === 0 && (
                      <li className="text-sm text-muted-foreground">No matches.</li>
                    )}
                    {hits.map((hit, i) => (
                      <li key={hit.chunk_id} className="rounded-lg border bg-muted/30 p-3 sm:p-4">
                        <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">
                            #{i + 1} · {hit.source_label}
                          </span>
                          <span className="tabular-nums">
                            relevance {(hit.score * 100).toFixed(0)}%
                          </span>
                        </div>
                        <p className="text-sm leading-relaxed whitespace-pre-line">{hit.text}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}
