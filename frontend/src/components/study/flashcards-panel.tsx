"use client";

import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Layers,
  Lightbulb,
  Loader2,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { api, ApiError } from "@/lib/api";
import type { DifficultyLevel, Flashcard, FlashcardsResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

interface FlashcardsPanelProps {
  documentId: string;
  initialFlashcards: FlashcardsResponse | null;
  onFlashcardsChange: (res: FlashcardsResponse) => void;
  disabled?: boolean;
}

const COUNT_OPTIONS = [5, 10, 15] as const;

const DIFFICULTY_STYLES: Record<DifficultyLevel, string> = {
  easy: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  medium: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
  hard: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
};

export function FlashcardsPanel({
  documentId,
  initialFlashcards,
  onFlashcardsChange,
  disabled = false,
}: FlashcardsPanelProps) {
  const [count, setCount] = useState<number>(initialFlashcards?.cards.length || 10);
  const [topic, setTopic] = useState(initialFlashcards?.topic ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cardsSource = useMemo(() => initialFlashcards?.cards ?? [], [initialFlashcards]);
  const [viewMode, setViewMode] = useState<"deck" | "grid">("deck");
  const [filterUnmastered, setFilterUnmastered] = useState(false);
  const [order, setOrder] = useState<string[]>(() => cardsSource.map((c) => c.id));
  const [currentIndex, setCurrentIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [mastered, setMastered] = useState<Record<string, boolean>>({});

  const orderedCards = useMemo(() => {
    const byId = new Map(cardsSource.map((c) => [c.id, c]));
    const list =
      order.length === cardsSource.length
        ? order.map((id) => byId.get(id)).filter((c): c is Flashcard => Boolean(c))
        : cardsSource;
    return filterUnmastered ? list.filter((c) => !mastered[c.id]) : list;
  }, [cardsSource, filterUnmastered, mastered, order]);

  const safeIndex = Math.min(currentIndex, Math.max(orderedCards.length - 1, 0));
  const currentCard = orderedCards[safeIndex] ?? null;

  const masteredCount = useMemo(
    () => cardsSource.filter((c) => mastered[c.id]).length,
    [cardsSource, mastered],
  );
  const masteryPct = cardsSource.length ? Math.round((masteredCount / cardsSource.length) * 100) : 0;

  const goPrev = useCallback(() => {
    setCurrentIndex((i) => Math.max(0, i - 1));
    setFlipped(false);
    setShowHint(false);
  }, []);

  const goNext = useCallback(() => {
    setCurrentIndex((i) => Math.min(Math.max(orderedCards.length - 1, 0), i + 1));
    setFlipped(false);
    setShowHint(false);
  }, [orderedCards.length]);

  // Keyboard shortcuts for fast studying in Deck view.
  useEffect(() => {
    if (viewMode !== "deck" || !currentCard) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.code === "Space") {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentCard, goNext, goPrev, viewMode]);

  const generate = async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.generateFlashcards(documentId, {
        count,
        topic: topic.trim() || undefined,
        force_refresh: forceRefresh,
      });
      onFlashcardsChange(res);
      if (!res.cached) toast.success(`Generated ${res.cards.length} flashcards`);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to generate flashcards.";
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void generate(true);
  };

  const handleShuffle = () => {
    const ids = [...cardsSource.map((c) => c.id)];
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    setOrder(ids);
    setCurrentIndex(0);
    setFlipped(false);
    setShowHint(false);
    toast.success("Deck shuffled");
  };

  const markCard = (cardId: string, isMastered: boolean) => {
    setMastered((prev) => ({ ...prev, [cardId]: isMastered }));
    if (safeIndex < orderedCards.length - 1) {
      setCurrentIndex((i) => i + 1);
      setFlipped(false);
      setShowHint(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Controls */}
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:flex-wrap sm:items-center"
      >
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Cards:</span>
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
            {COUNT_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setCount(n)}
                disabled={loading || disabled}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium tabular-nums transition-colors",
                  count === n
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        <Input
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="Optional focus topic (e.g. cellular respiration)"
          disabled={loading || disabled}
          className="h-9 flex-1 sm:min-w-52"
        />

        <Button type="submit" size="sm" className="h-9" disabled={loading || disabled}>
          {loading ? (
            <Loader2 className="animate-spin" />
          ) : initialFlashcards ? (
            <RefreshCw />
          ) : (
            <Sparkles />
          )}
          {initialFlashcards ? "Regenerate" : "Generate flashcards"}
        </Button>
      </form>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="flex h-72 flex-col items-center justify-center gap-3 rounded-xl border bg-card">
          <Loader2 className="size-6 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">
            Crafting {count} active-recall flashcards…
          </p>
        </div>
      )}

      {/* Empty state */}
      {!loading && !initialFlashcards && (
        <div className="flex flex-col items-center rounded-xl border border-dashed bg-card/50 px-6 py-14 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Layers className="size-6" />
          </span>
          <h3 className="mt-4 text-base font-semibold">Study with active-recall flashcards</h3>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Flip through concept cards with hints, page references, keyboard shortcuts, and mastery
            tracking.
          </p>
          <Button
            className="mt-5"
            size="lg"
            onClick={() => void generate(false)}
            disabled={disabled}
          >
            <Sparkles /> Generate {count} flashcards
          </Button>
        </div>
      )}

      {/* Deck & Grid views */}
      {!loading && initialFlashcards && (
        <div className="space-y-4">
          {/* Progress + toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
            <div className="min-w-44 flex-1 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">
                  Mastery: {masteredCount}/{cardsSource.length} cards
                </span>
                <span className="tabular-nums text-muted-foreground">{masteryPct}%</span>
              </div>
              <Progress value={masteryPct} />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant={filterUnmastered ? "secondary" : "outline"}
                size="sm"
                onClick={() => {
                  setFilterUnmastered((v) => !v);
                  setCurrentIndex(0);
                  setFlipped(false);
                }}
                disabled={masteredCount === 0}
              >
                {filterUnmastered ? "Showing needs review" : "Review missed"}
              </Button>
              <Button variant="outline" size="sm" onClick={handleShuffle}>
                <Shuffle /> Shuffle
              </Button>
              <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode("deck")}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium",
                    viewMode === "deck"
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground",
                  )}
                >
                  <Layers className="size-3.5" /> Deck
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("grid")}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium",
                    viewMode === "grid"
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground",
                  )}
                >
                  <LayoutGrid className="size-3.5" /> Grid
                </button>
              </div>
            </div>
          </div>

          {orderedCards.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl border bg-card px-6 py-12 text-center">
              <CheckCircle2 className="size-10 text-emerald-500" />
              <h3 className="mt-3 text-base font-semibold">All cards mastered!</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Great job! You have marked every flashcard in this deck as mastered.
              </p>
              <Button
                className="mt-4"
                variant="outline"
                onClick={() => {
                  setFilterUnmastered(false);
                  setMastered({});
                  setCurrentIndex(0);
                  setFlipped(false);
                }}
              >
                <RotateCcw /> Reset progress
              </Button>
            </div>
          ) : viewMode === "deck" && currentCard ? (
            <div className="space-y-4">
              {/* Interactive card */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setFlipped((f) => !f)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setFlipped((f) => !f);
                }}
                className={cn(
                  "flex min-h-72 cursor-pointer flex-col justify-between rounded-2xl border p-6 transition-all select-none sm:p-8",
                  flipped
                    ? "border-primary/40 bg-primary/5 shadow-sm"
                    : "bg-card hover:border-primary/30 hover:shadow-sm",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-[11px] uppercase">
                      {flipped ? "Answer" : "Question"}
                    </Badge>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-medium capitalize",
                        DIFFICULTY_STYLES[currentCard.difficulty],
                      )}
                    >
                      {currentCard.difficulty}
                    </span>
                  </div>
                  <Badge variant="secondary" className="font-normal">
                    {currentCard.source_label}
                  </Badge>
                </div>

                <div className="my-6 text-center">
                  <p className="text-lg leading-relaxed font-medium text-balance sm:text-xl">
                    {flipped ? currentCard.back : currentCard.front}
                  </p>

                  {!flipped && currentCard.hint && (
                    <div className="mt-4" onClick={(e) => e.stopPropagation()}>
                      {showHint ? (
                        <p className="mx-auto max-w-md rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">Hint:</span>{" "}
                          {currentCard.hint}
                        </p>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowHint(true)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                        >
                          <Lightbulb className="size-3.5" /> Show hint
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    Card {safeIndex + 1} of {orderedCards.length}
                  </span>
                  <span>Click card or press Space to flip</span>
                </div>
              </div>

              {/* Deck navigation & mastery buttons */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button variant="outline" onClick={goPrev} disabled={safeIndex === 0}>
                  <ChevronLeft /> Previous
                </Button>

                <div className="flex items-center gap-2">
                  <Button
                    variant={!mastered[currentCard.id] ? "secondary" : "outline"}
                    onClick={() => markCard(currentCard.id, false)}
                  >
                    Still learning
                  </Button>
                  <Button
                    variant={mastered[currentCard.id] ? "default" : "outline"}
                    className={cn(
                      !mastered[currentCard.id] &&
                        "border-emerald-500/40 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300",
                    )}
                    onClick={() => markCard(currentCard.id, true)}
                  >
                    <CheckCircle2 /> Got it!
                  </Button>
                </div>

                <Button
                  variant="outline"
                  onClick={goNext}
                  disabled={safeIndex >= orderedCards.length - 1}
                >
                  Next <ChevronRight />
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {orderedCards.map((card, idx) => (
                <article
                  key={card.id}
                  className={cn(
                    "flex flex-col justify-between gap-3 rounded-xl border bg-card p-4",
                    mastered[card.id] && "border-emerald-500/40 bg-emerald-500/5",
                  )}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-muted-foreground">#{idx + 1}</span>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-medium capitalize",
                          DIFFICULTY_STYLES[card.difficulty],
                        )}
                      >
                        {card.difficulty}
                      </span>
                      <Badge variant="outline" className="text-[11px] font-normal">
                        {card.source_label}
                      </Badge>
                    </div>
                  </div>
                  <div>
                    <p className="text-sm font-semibold leading-snug">{card.front}</p>
                    <p className="mt-2 border-t pt-2 text-sm leading-relaxed text-muted-foreground">
                      {card.back}
                    </p>
                  </div>
                  <div className="flex justify-end">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        setMastered((prev) => ({ ...prev, [card.id]: !prev[card.id] }))
                      }
                    >
                      <CheckCircle2
                        className={cn(mastered[card.id] && "text-emerald-600")}
                      />
                      {mastered[card.id] ? "Mastered" : "Mark mastered"}
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
