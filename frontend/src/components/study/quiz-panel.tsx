"use client";

import {
  Brain,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trophy,
  XCircle,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { api, ApiError } from "@/lib/api";
import type { QuizDifficulty, QuizResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

interface QuizPanelProps {
  documentId: string;
  initialQuiz: QuizResponse | null;
  onQuizChange: (res: QuizResponse) => void;
  disabled?: boolean;
}

const COUNT_OPTIONS = [5, 8, 12] as const;
const DIFFICULTIES: readonly QuizDifficulty[] = ["mixed", "easy", "medium", "hard"];
const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

export function QuizPanel({
  documentId,
  initialQuiz,
  onQuizChange,
  disabled = false,
}: QuizPanelProps) {
  const [count, setCount] = useState<number>(initialQuiz?.questions.length || 8);
  const [difficulty, setDifficulty] = useState<QuizDifficulty>(initialQuiz?.difficulty ?? "mixed");
  const [topic, setTopic] = useState(initialQuiz?.topic ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [showSummary, setShowSummary] = useState(false);

  const questions = initialQuiz?.questions ?? [];
  const answeredCount = questions.filter((q) => answers[q.id] !== undefined).length;
  const correctCount = questions.filter((q) => answers[q.id] === q.correct_index).length;
  const allAnswered = questions.length > 0 && answeredCount === questions.length;
  const progressPct = questions.length ? Math.round((answeredCount / questions.length) * 100) : 0;
  const currentQuestion = questions[currentIndex] ?? null;

  const generate = async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.generateQuiz(documentId, {
        count,
        difficulty,
        topic: topic.trim() || undefined,
        force_refresh: forceRefresh,
      });
      onQuizChange(res);
      if (!res.cached) toast.success(`Generated ${res.questions.length}-question quiz`);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to generate quiz.";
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

  const selectOption = (questionId: string, optionIdx: number) => {
    if (answers[questionId] !== undefined) return;
    setAnswers((prev) => ({ ...prev, [questionId]: optionIdx }));
  };

  const retakeQuiz = () => {
    setAnswers({});
    setCurrentIndex(0);
    setShowSummary(false);
  };

  return (
    <div className="space-y-5">
      {/* Controls */}
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:flex-wrap sm:items-center"
      >
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Questions:</span>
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

        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Difficulty:</span>
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
            {DIFFICULTIES.map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setDifficulty(lvl)}
                disabled={loading || disabled}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors",
                  difficulty === lvl
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>

        <Input
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="Optional focus topic"
          disabled={loading || disabled}
          className="h-9 flex-1 sm:min-w-44"
        />

        <Button type="submit" size="sm" className="h-9" disabled={loading || disabled}>
          {loading ? (
            <Loader2 className="animate-spin" />
          ) : initialQuiz ? (
            <RefreshCw />
          ) : (
            <Sparkles />
          )}
          {initialQuiz ? "New quiz" : "Generate quiz"}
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
            Writing {count} {difficulty} multiple-choice questions…
          </p>
        </div>
      )}

      {/* Empty state */}
      {!loading && !initialQuiz && (
        <div className="flex flex-col items-center rounded-xl border border-dashed bg-card/50 px-6 py-14 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Brain className="size-6" />
          </span>
          <h3 className="mt-4 text-base font-semibold">Test your understanding</h3>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Take an interactive multiple-choice quiz grounded in your document with instant feedback
            and detailed explanations.
          </p>
          <Button
            className="mt-5"
            size="lg"
            onClick={() => void generate(false)}
            disabled={disabled}
          >
            <Sparkles /> Generate {count}-question quiz
          </Button>
        </div>
      )}

      {/* Active quiz or score summary */}
      {!loading && initialQuiz && questions.length > 0 && (
        <div className="space-y-4">
          {/* Progress header */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
            <div className="min-w-44 flex-1 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">
                  Answered {answeredCount}/{questions.length}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  Score: {correctCount}/{answeredCount || questions.length}
                </span>
              </div>
              <Progress value={progressPct} />
            </div>

            <div className="flex items-center gap-2">
              {allAnswered && (
                <Button
                  variant={showSummary ? "secondary" : "default"}
                  size="sm"
                  onClick={() => setShowSummary((s) => !s)}
                >
                  <Trophy /> {showSummary ? "Back to questions" : "View results"}
                </Button>
              )}
              {answeredCount > 0 && (
                <Button variant="outline" size="sm" onClick={retakeQuiz}>
                  <RotateCcw /> Retake
                </Button>
              )}
            </div>
          </div>

          {showSummary ? (
            /* Results screen */
            <div className="space-y-4">
              <div className="flex flex-col items-center rounded-2xl border bg-card px-6 py-8 text-center">
                <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <Trophy className="size-7" />
                </span>
                <p className="mt-4 text-3xl font-bold tabular-nums">
                  {Math.round((correctCount / questions.length) * 100)}%
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  You answered {correctCount} out of {questions.length} questions correctly.
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <Button variant="outline" onClick={retakeQuiz}>
                    <RotateCcw /> Retake quiz
                  </Button>
                  <Button onClick={() => void generate(true)}>
                    <RefreshCw /> Generate fresh quiz
                  </Button>
                </div>
              </div>

              <div className="space-y-3">
                {questions.map((q, idx) => {
                  const chosen = answers[q.id];
                  const isCorrect = chosen === q.correct_index;
                  return (
                    <article key={q.id} className="rounded-xl border bg-card p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                          {isCorrect ? (
                            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                          ) : (
                            <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                          )}
                          <p className="text-sm font-medium">
                            {idx + 1}. {q.question}
                          </p>
                        </div>
                        <Badge variant="outline" className="shrink-0 text-[11px] font-normal">
                          {q.source_label}
                        </Badge>
                      </div>
                      <div className="mt-2.5 space-y-1 pl-6 text-xs">
                        {!isCorrect && chosen !== undefined && (
                          <p className="text-destructive">
                            Your answer: {OPTION_LETTERS[chosen]}. {q.options[chosen]}
                          </p>
                        )}
                        <p className="font-medium text-emerald-700 dark:text-emerald-400">
                          Correct answer: {OPTION_LETTERS[q.correct_index]}.{" "}
                          {q.options[q.correct_index]}
                        </p>
                        <p className="pt-1 leading-relaxed text-muted-foreground">
                          {q.explanation}
                        </p>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          ) : (
            currentQuestion && (
              <div className="space-y-4">
                {/* Question number pills */}
                <div className="flex flex-wrap gap-1.5">
                  {questions.map((q, idx) => {
                    const chosen = answers[q.id];
                    const isAnswered = chosen !== undefined;
                    const isCorrect = chosen === q.correct_index;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => setCurrentIndex(idx)}
                        className={cn(
                          "flex size-8 items-center justify-center rounded-lg border text-xs font-medium tabular-nums transition-colors",
                          idx === currentIndex && "ring-2 ring-ring/50",
                          isAnswered
                            ? isCorrect
                              ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                              : "border-destructive/40 bg-destructive/12 text-destructive"
                            : idx === currentIndex
                              ? "border-primary bg-primary text-primary-foreground"
                              : "bg-card text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>

                {/* Question card */}
                <div className="rounded-2xl border bg-card p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-muted-foreground">
                      Question {currentIndex + 1} of {questions.length}
                    </span>
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary" className="capitalize">
                        {currentQuestion.difficulty}
                      </Badge>
                      <Badge variant="outline" className="font-normal">
                        {currentQuestion.source_label}
                      </Badge>
                    </div>
                  </div>

                  <h3 className="mt-4 text-base leading-snug font-semibold sm:text-lg">
                    {currentQuestion.question}
                  </h3>

                  <div className="mt-5 space-y-2.5">
                    {currentQuestion.options.map((opt, idx) => {
                      const chosen = answers[currentQuestion.id];
                      const isLocked = chosen !== undefined;
                      const isCorrect = idx === currentQuestion.correct_index;
                      const isSelected = idx === chosen;

                      return (
                        <button
                          key={idx}
                          type="button"
                          disabled={isLocked}
                          onClick={() => selectOption(currentQuestion.id, idx)}
                          className={cn(
                            "flex w-full items-start gap-3 rounded-xl border p-3.5 text-left text-sm transition-all",
                            !isLocked && "hover:border-primary/50 hover:bg-muted/40",
                            isLocked &&
                              isCorrect &&
                              "border-emerald-500 bg-emerald-500/10 text-foreground",
                            isLocked &&
                              isSelected &&
                              !isCorrect &&
                              "border-destructive bg-destructive/10 text-foreground",
                            isLocked && !isCorrect && !isSelected && "opacity-60",
                          )}
                        >
                          <span
                            className={cn(
                              "flex size-6 shrink-0 items-center justify-center rounded-md border text-xs font-semibold",
                              isLocked &&
                                isCorrect &&
                                "border-emerald-600 bg-emerald-600 text-white",
                              isLocked &&
                                isSelected &&
                                !isCorrect &&
                                "border-destructive bg-destructive text-white",
                            )}
                          >
                            {OPTION_LETTERS[idx]}
                          </span>
                          <span className="flex-1 leading-relaxed">{opt}</span>
                          {isLocked && isCorrect && (
                            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                          )}
                          {isLocked && isSelected && !isCorrect && (
                            <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Explanation */}
                  {answers[currentQuestion.id] !== undefined && (
                    <div
                      className={cn(
                        "mt-5 rounded-xl border p-4 text-sm",
                        answers[currentQuestion.id] === currentQuestion.correct_index
                          ? "border-emerald-500/30 bg-emerald-500/8"
                          : "border-amber-500/30 bg-amber-500/8",
                      )}
                    >
                      <p className="font-semibold">
                        {answers[currentQuestion.id] === currentQuestion.correct_index
                          ? "Correct!"
                          : `Not quite — the right answer is ${OPTION_LETTERS[currentQuestion.correct_index]}.`}
                      </p>
                      <p className="mt-1 leading-relaxed text-muted-foreground">
                        {currentQuestion.explanation}
                      </p>
                    </div>
                  )}
                </div>

                {/* Prev / Next */}
                <div className="flex items-center justify-between">
                  <Button
                    variant="outline"
                    onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                    disabled={currentIndex === 0}
                  >
                    <ChevronLeft /> Previous
                  </Button>

                  {currentIndex < questions.length - 1 ? (
                    <Button
                      variant={answers[currentQuestion.id] !== undefined ? "default" : "outline"}
                      onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
                    >
                      Next <ChevronRight />
                    </Button>
                  ) : (
                    <Button onClick={() => setShowSummary(true)} disabled={!allAnswered}>
                      <Trophy /> Finish &amp; see score
                    </Button>
                  )}
                </div>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
