"use client";

import { useCallback, useRef, useState } from "react";

import { ApiError, uploadDocument, type UploadHandle } from "@/lib/api";
import type { StudyDocument } from "@/lib/types";

export type UploadState = "uploading" | "done" | "error";

export interface UploadItem {
  key: string;
  file: File;
  progress: number; // 0-100 bytes transferred
  state: UploadState;
  error?: string;
}

interface Options {
  /** Called once the server has accepted the file and queued it for processing. */
  onUploaded?: (doc: StudyDocument) => void;
  onError?: (file: File, message: string) => void;
}

/** Manages a queue of concurrent uploads with per-file progress and cancel. */
export function useFileUpload({ onUploaded, onError }: Options = {}) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const handles = useRef(new Map<string, UploadHandle>());

  const patch = (key: string, changes: Partial<UploadItem>) =>
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...changes } : it)));

  const upload = useCallback(
    (files: File[]) => {
      for (const file of files) {
        const key = `${file.name}-${file.size}-${crypto.randomUUID()}`;
        setItems((prev) => [{ key, file, progress: 0, state: "uploading" }, ...prev]);

        const handle = uploadDocument(file, (progress) => patch(key, { progress }));
        handles.current.set(key, handle);

        handle.promise
          .then(({ document }) => {
            patch(key, { state: "done", progress: 100 });
            onUploaded?.(document);
            // Hand off to the document list (which shows processing progress).
            setTimeout(() => setItems((prev) => prev.filter((it) => it.key !== key)), 1200);
          })
          .catch((e: unknown) => {
            const message = e instanceof ApiError ? e.message : "Upload failed";
            if (e instanceof ApiError && e.code === "aborted") {
              setItems((prev) => prev.filter((it) => it.key !== key));
              return;
            }
            patch(key, { state: "error", error: message });
            onError?.(file, message);
          })
          .finally(() => handles.current.delete(key));
      }
    },
    [onUploaded, onError],
  );

  const cancel = useCallback((key: string) => handles.current.get(key)?.abort(), []);
  const dismiss = useCallback(
    (key: string) => setItems((prev) => prev.filter((it) => it.key !== key)),
    [],
  );

  return { items, upload, cancel, dismiss };
}
