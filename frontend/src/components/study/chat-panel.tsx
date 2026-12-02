"use client";

import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Loader2,
  MessagesSquare,
  SendHorizontal,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";

import { MarkdownMessage } from "@/components/study/markdown-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, ApiError, streamDocumentChat } from "@/lib/api";
import type { ChatMessage, Citation } from "@/lib/types";
import { cn } from "@/lib/utils";

interface ChatPanelProps {
  documentId: string;
  filename: string;
  disabled?: boolean;
}

const STARTER_PROMPTS = [
  "Give me a clear overview of the main concepts in this document.",
  "What are the most important terms and definitions I should know?",
  "Walk me through the hardest concept step by step.",
  "What likely exam questions could be asked from this material?",
];

export function ChatPanel({ documentId, filename, disabled = false }: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Track which assistant message's sources tray is expanded + highlighted citation index.
  const [openSources, setOpenSources] = useState<Record<string, boolean>>({});
  const [activeCitation, setActiveCitation] = useState<{ msgId: string; index: number } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getChatHistory(documentId)
      .then((history) => {
        if (active) setMessages(history);
      })
      .catch(() => {
        // Non-fatal: start fresh if history can't load yet.
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, [documentId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, streaming]);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || streaming || disabled) return;

      setError(null);
      setInput("");

      const now = new Date().toISOString();
      const userId = `user-${Date.now()}`;
      const assistantId = `assistant-${Date.now()}`;

      const historyPayload = messages.slice(-10).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      setMessages((prev) => [
        ...prev,
        { id: userId, role: "user", content: text, citations: [], created_at: now },
        { id: assistantId, role: "assistant", content: "", citations: [], created_at: now },
      ]);
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        await streamDocumentChat(documentId, {
          message: text,
          history: historyPayload,
          signal: controller.signal,
          onCitations: (citations: Citation[]) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, citations } : m)),
            );
          },
          onDelta: (delta: string) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + delta } : m,
              ),
            );
          },
          onDone: (saved: ChatMessage) => {
            setMessages((prev) => prev.map((m) => (m.id === assistantId ? saved : m)));
          },
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId && !m.content
                ? { ...m, content: "_Response stopped._" }
                : m,
            ),
          );
        } else {
          const message = err instanceof ApiError ? err.message : "Failed to generate answer.";
          setError(message);
          toast.error(message);
          setMessages((prev) => prev.filter((m) => m.id !== assistantId || m.content.length > 0));
        }
      } finally {
        abortRef.current = null;
        setStreaming(false);
      }
    },
    [disabled, documentId, messages, streaming],
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(input);
    }
  };

  const handleClear = async () => {
    if (!confirm("Clear this chat conversation?")) return;
    try {
      await api.clearChatHistory(documentId);
      setMessages([]);
      setOpenSources({});
      setActiveCitation(null);
      toast.success("Chat history cleared");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not clear chat history");
    }
  };

  const handleSelectCitation = (msgId: string, index: number) => {
    setOpenSources((prev) => ({ ...prev, [msgId]: true }));
    setActiveCitation((prev) =>
      prev && prev.msgId === msgId && prev.index === index ? null : { msgId, index },
    );
  };

  return (
    <div className="flex h-[680px] flex-col overflow-hidden rounded-xl border bg-card">
      {/* Top bar */}
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <MessagesSquare className="size-4 text-primary" />
          <span>AI Tutor Chat</span>
          <Badge variant="secondary" className="font-normal">
            Grounded with page citations
          </Badge>
        </div>
        {messages.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={handleClear}
            disabled={streaming}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 /> Clear
          </Button>
        )}
      </div>

      {/* Messages area */}
      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6">
        {loadingHistory ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" /> Loading conversation…
          </div>
        ) : messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Sparkles className="size-6" />
            </span>
            <h3 className="mt-4 text-base font-semibold">Ask anything about {filename}</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Every answer is grounded in your uploaded material with clickable page/slide citations.
            </p>
            <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={disabled || streaming}
                  onClick={() => void sendMessage(prompt)}
                  className="rounded-lg border bg-background p-3 text-left text-xs leading-relaxed text-foreground/90 transition-colors hover:border-primary/40 hover:bg-muted/50 disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isLastStreaming = streaming && idx === messages.length - 1 && msg.role === "assistant";
            const isUser = msg.role === "user";
            const sourcesOpen = openSources[msg.id] ?? false;

            return (
              <div
                key={msg.id}
                className={cn("flex flex-col gap-1.5", isUser ? "items-end" : "items-start")}
              >
                <div
                  className={cn(
                    "max-w-[90%] rounded-2xl px-4 py-3 sm:max-w-[82%]",
                    isUser
                      ? "bg-primary text-primary-foreground"
                      : "border bg-muted/30 text-foreground",
                  )}
                >
                  {isUser ? (
                    <p className="text-sm leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                  ) : msg.content ? (
                    <MarkdownMessage
                      content={msg.content}
                      citations={msg.citations}
                      activeCitation={activeCitation?.msgId === msg.id ? activeCitation.index : null}
                      onSelectCitation={(index) => handleSelectCitation(msg.id, index)}
                      streaming={isLastStreaming}
                    />
                  ) : (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin" /> Thinking with retrieved passages…
                    </div>
                  )}
                </div>

                {/* Citations tray */}
                {!isUser && msg.citations.length > 0 && (
                  <div className="w-full max-w-[90%] sm:max-w-[82%]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenSources((prev) => ({ ...prev, [msg.id]: !sourcesOpen }))
                        }
                        className="inline-flex items-center gap-1 rounded-full border bg-background px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <BookOpen className="size-3" />
                        {msg.citations.length} source{msg.citations.length === 1 ? "" : "s"}
                        {sourcesOpen ? (
                          <ChevronUp className="size-3" />
                        ) : (
                          <ChevronDown className="size-3" />
                        )}
                      </button>

                      {!sourcesOpen &&
                        msg.citations.slice(0, 4).map((c) => (
                          <button
                            key={c.chunk_id}
                            type="button"
                            onClick={() => handleSelectCitation(msg.id, c.index)}
                            className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-primary/15 hover:text-primary"
                          >
                            [{c.index}] {c.source_label}
                          </button>
                        ))}
                    </div>

                    {sourcesOpen && (
                      <ol className="mt-2 space-y-2">
                        {msg.citations.map((c) => {
                          const highlighted =
                            activeCitation?.msgId === msg.id && activeCitation.index === c.index;
                          return (
                            <li
                              key={c.chunk_id}
                              className={cn(
                                "rounded-lg border bg-background p-3 text-xs transition-colors",
                                highlighted && "border-primary ring-2 ring-primary/20",
                              )}
                            >
                              <div className="mb-1 flex items-center justify-between gap-2">
                                <span className="font-semibold text-foreground">
                                  [{c.index}] {c.source_label}
                                </span>
                                <span className="tabular-nums text-muted-foreground">
                                  {(c.score * 100).toFixed(0)}% match
                                </span>
                              </div>
                              <p className="leading-relaxed text-muted-foreground">{c.excerpt}</p>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Error banner */}
      {error && (
        <div className="border-t bg-destructive/10 px-4 py-2 text-xs text-destructive">
          {error}
        </div>
      )}

      {/* Composer */}
      <form onSubmit={handleSubmit} className="border-t bg-background/60 p-3 sm:p-4">
        <div className="flex items-end gap-2">
          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled || streaming}
            placeholder={
              disabled
                ? "Document must finish processing before chatting…"
                : "Ask a question about this document… (Enter to send, Shift+Enter for new line)"
            }
            className="max-h-36 min-h-10 flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          />
          {streaming ? (
            <Button
              type="button"
              variant="destructive"
              size="lg"
              className="h-10"
              onClick={() => abortRef.current?.abort()}
            >
              <Square className="size-3.5 fill-current" /> Stop
            </Button>
          ) : (
            <Button
              type="submit"
              size="lg"
              className="h-10"
              disabled={disabled || !input.trim()}
            >
              <SendHorizontal /> Send
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
