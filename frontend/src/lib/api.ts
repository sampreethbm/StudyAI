/**
 * Thin, typed client for the StudyAI FastAPI backend.
 *
 * Uploads and SSE chat streams talk directly to FastAPI (not through a Next.js
 * route) so large files and streaming tokens aren't double-buffered.
 */
import { API_BASE } from "@/lib/config";
import type {
  ApiErrorBody,
  ChatHistoryResponse,
  ChatMessage,
  ChatRole,
  Citation,
  DocumentUploadResponse,
  FlashcardsResponse,
  QuizDifficulty,
  QuizResponse,
  SearchResponse,
  StudyBundleResponse,
  StudyDocument,
  SummaryLength,
  SummaryResponse,
} from "@/lib/types";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string = "unknown",
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function toApiError(status: number, body: ApiErrorBody | null, fallback: string): ApiError {
  if (body?.error) return new ApiError(body.error.message, status, body.error.code);
  if (Array.isArray(body?.detail)) {
    const first = body.detail[0] as { msg?: string } | undefined;
    return new ApiError(first?.msg ?? fallback, status, "validation_error");
  }
  return new ApiError(fallback, status);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { Accept: "application/json", ...(init?.headers ?? {}) },
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Cannot reach the StudyAI server. Is the backend running?", 0, "network_error");
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw toApiError(res.status, body, `Request failed (${res.status})`);
  return body as T;
}

export interface StreamChatOptions {
  message: string;
  history?: Array<{ role: ChatRole; content: string }>;
  topK?: number;
  signal?: AbortSignal;
  onCitations?: (citations: Citation[]) => void;
  onDelta?: (text: string) => void;
  onDone?: (message: ChatMessage) => void;
}

function parseSseFrame(frame: string): { event: string; data: string } | null {
  let event = "message";
  const dataLines: string[] = [];
  for (const rawLine of frame.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("event:")) {
      event = rawLine.slice(6).trim();
    } else if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join("\n") };
}

export async function streamDocumentChat(id: string, opts: StreamChatOptions): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/documents/${id}/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        message: opts.message,
        history: opts.history,
        top_k: opts.topK ?? 6,
      }),
      signal: opts.signal,
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError("Cannot reach the StudyAI server. Is the backend running?", 0, "network_error");
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw toApiError(res.status, body, `Chat request failed (${res.status})`);
  }

  if (!res.body) {
    throw new ApiError("Streaming response body is unavailable.", 500, "stream_error");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const handleFrame = (rawFrame: string) => {
    const parsed = parseSseFrame(rawFrame);
    if (!parsed) return;
    const payload = JSON.parse(parsed.data) as Record<string, unknown>;
    if (parsed.event === "citations") {
      opts.onCitations?.((payload.citations as Citation[]) ?? []);
    } else if (parsed.event === "delta") {
      if (typeof payload.text === "string") opts.onDelta?.(payload.text);
    } else if (parsed.event === "done") {
      if (payload.message) opts.onDone?.(payload.message as ChatMessage);
    } else if (parsed.event === "error") {
      throw new ApiError(
        typeof payload.message === "string" ? payload.message : "Streaming error",
        502,
        typeof payload.code === "string" ? payload.code : "stream_error",
      );
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? "";
      for (const frame of parts) {
        if (frame.trim()) handleFrame(frame);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleFrame(buffer);
  } finally {
    reader.releaseLock();
  }
}

export const api = {
  listDocuments: () =>
    request<{ documents: StudyDocument[] }>("/documents").then((r) => r.documents),

  getDocument: (id: string) => request<StudyDocument>(`/documents/${id}`),

  deleteDocument: (id: string) => request<void>(`/documents/${id}`, { method: "DELETE" }),

  searchDocument: (id: string, query: string, topK = 5) =>
    request<SearchResponse>(`/documents/${id}/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, top_k: topK }),
    }),

  // --- Phase 3: Chat ---------------------------------------------------------
  getChatHistory: (id: string) =>
    request<ChatHistoryResponse>(`/documents/${id}/chat`).then((r) => r.messages),

  clearChatHistory: (id: string) => request<void>(`/documents/${id}/chat`, { method: "DELETE" }),

  // --- Phase 4: Study Materials ----------------------------------------------
  getStudyBundle: (id: string) => request<StudyBundleResponse>(`/documents/${id}/study`),

  generateSummary: (id: string, params: { length?: SummaryLength; force_refresh?: boolean } = {}) =>
    request<SummaryResponse>(`/documents/${id}/summary`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        length: params.length ?? "detailed",
        force_refresh: params.force_refresh ?? false,
      }),
    }),

  generateFlashcards: (
    id: string,
    params: { count?: number; topic?: string; force_refresh?: boolean } = {},
  ) =>
    request<FlashcardsResponse>(`/documents/${id}/flashcards`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        count: params.count ?? 10,
        topic: params.topic?.trim() || null,
        force_refresh: params.force_refresh ?? false,
      }),
    }),

  generateQuiz: (
    id: string,
    params: {
      count?: number;
      difficulty?: QuizDifficulty;
      topic?: string;
      force_refresh?: boolean;
    } = {},
  ) =>
    request<QuizResponse>(`/documents/${id}/quiz`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        count: params.count ?? 8,
        difficulty: params.difficulty ?? "mixed",
        topic: params.topic?.trim() || null,
        force_refresh: params.force_refresh ?? false,
      }),
    }),
};

export interface UploadHandle {
  promise: Promise<DocumentUploadResponse>;
  abort: () => void;
}

/**
 * Upload a file with real byte-level progress.
 * `fetch` can't report upload progress, so this uses XMLHttpRequest.
 */
export function uploadDocument(file: File, onProgress?: (percent: number) => void): UploadHandle {
  const xhr = new XMLHttpRequest();

  const promise = new Promise<DocumentUploadResponse>((resolve, reject) => {
    const form = new FormData();
    form.append("file", file, file.name);

    xhr.open("POST", `${API_BASE}/documents`);
    xhr.responseType = "json";
    xhr.setRequestHeader("Accept", "application/json");

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      const body = xhr.response as (DocumentUploadResponse & ApiErrorBody) | null;
      if (xhr.status >= 200 && xhr.status < 300 && body) resolve(body);
      else reject(toApiError(xhr.status, body, `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () =>
      reject(new ApiError("Network error during upload. Is the backend running?", 0, "network_error"));
    xhr.onabort = () => reject(new ApiError("Upload cancelled", 0, "aborted"));

    xhr.send(form);
  });

  return { promise, abort: () => xhr.abort() };
}
