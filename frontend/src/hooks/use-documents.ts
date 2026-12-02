"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { api, ApiError } from "@/lib/api";
import { config } from "@/lib/config";
import { TERMINAL_STATUSES, type StudyDocument } from "@/lib/types";

/**
 * Document library state with smart polling: while any document is still being
 * processed, the list is refreshed every `pollIntervalMs`; once everything is
 * ready/failed, polling stops. (Short-polling is simple, proxy-friendly and
 * works on Render's free tier; SSE/WebSockets can replace it later.)
 */
export function useDocuments() {
  const [documents, setDocuments] = useState<StudyDocument[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const docs = await api.listDocuments();
      setDocuments(docs);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed to load documents");
    } finally {
      setIsLoading(false);
    }
  }, []);

  /** Optimistically add/replace a document (e.g. right after upload). */
  const upsert = useCallback((doc: StudyDocument) => {
    setDocuments((prev) => [doc, ...prev.filter((d) => d.id !== doc.id)]);
  }, []);

  const remove = useCallback(async (id: string) => {
    const snapshot = documents;
    setDocuments((prev) => prev.filter((d) => d.id !== id));
    try {
      await api.deleteDocument(id);
    } catch (e) {
      setDocuments(snapshot); // roll back
      throw e;
    }
  }, [documents]);

  // Initial load (state is only set in async callbacks; ignored after unmount).
  useEffect(() => {
    let active = true;
    api
      .listDocuments()
      .then((docs) => active && (setDocuments(docs), setError(null)))
      .catch((e) => active && setError(e instanceof ApiError ? e.message : "Failed to load documents"))
      .finally(() => active && setIsLoading(false));
    return () => {
      active = false;
    };
  }, []);

  // Poll only while something is in-flight.
  const hasActive = documents.some((d) => !TERMINAL_STATUSES.includes(d.status));
  useEffect(() => {
    if (!hasActive) return;
    const tick = async () => {
      // Skip work while the tab is hidden; resume on next tick.
      if (document.visibilityState === "visible") await refresh();
      timer.current = setTimeout(tick, config.pollIntervalMs);
    };
    timer.current = setTimeout(tick, config.pollIntervalMs);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [hasActive, refresh]);

  return { documents, isLoading, error, refresh, upsert, remove };
}
