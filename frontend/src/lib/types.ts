/** Types mirroring backend/app/schemas/*.py — keep them in sync. */

export type FileType = "pdf" | "pptx";

export type DocumentStatus = "queued" | "parsing" | "chunking" | "embedding" | "ready" | "failed";

export const TERMINAL_STATUSES: readonly DocumentStatus[] = ["ready", "failed"];

export interface StudyDocument {
  id: string;
  filename: string;
  file_type: FileType;
  size_bytes: number;
  status: DocumentStatus;
  progress: number;
  stage_message: string;
  error: string | null;
  page_count: number | null;
  chunk_count: number | null;
  char_count: number | null;
  warnings: string[];
  created_at: string;
  updated_at: string;
}

export interface DocumentUploadResponse {
  document: StudyDocument;
  status_url: string;
}

export interface SearchHit {
  chunk_id: string;
  text: string;
  score: number;
  page: number;
  source_label: string;
}

export interface SearchResponse {
  document_id: string;
  query: string;
  hits: SearchHit[];
}

// --- Phase 3: RAG Chat -------------------------------------------------------
export type ChatRole = "user" | "assistant";

export interface Citation {
  index: number;
  chunk_id: string;
  page: number;
  source_label: string;
  excerpt: string;
  score: number;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  citations: Citation[];
  created_at: string;
}

export interface ChatHistoryResponse {
  document_id: string;
  messages: ChatMessage[];
}

export interface ChatResponse {
  document_id: string;
  message: ChatMessage;
}

// --- Phase 4: Study Materials ------------------------------------------------
export type SummaryLength = "concise" | "detailed";
export type DifficultyLevel = "easy" | "medium" | "hard";
export type QuizDifficulty = "easy" | "medium" | "hard" | "mixed";

export interface SummarySection {
  heading: string;
  points: string[];
  source_labels: string[];
}

export interface KeyTerm {
  term: string;
  definition: string;
  source_label: string | null;
}

export interface SummaryContent {
  title: string;
  overview: string;
  sections: SummarySection[];
  key_terms: KeyTerm[];
  takeaways: string[];
}

export interface SummaryResponse {
  document_id: string;
  length: SummaryLength;
  summary: SummaryContent;
  generated_at: string;
  cached: boolean;
}

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  hint: string | null;
  source_label: string;
  difficulty: DifficultyLevel;
}

export interface FlashcardsResponse {
  document_id: string;
  topic: string | null;
  cards: Flashcard[];
  generated_at: string;
  cached: boolean;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correct_index: number;
  explanation: string;
  source_label: string;
  difficulty: DifficultyLevel;
}

export interface QuizResponse {
  document_id: string;
  difficulty: QuizDifficulty;
  topic: string | null;
  questions: QuizQuestion[];
  generated_at: string;
  cached: boolean;
}

export interface StudyBundleResponse {
  document_id: string;
  summary: SummaryResponse | null;
  flashcards: FlashcardsResponse | null;
  quiz: QuizResponse | null;
}

export interface ApiErrorBody {
  error?: { code: string; message: string };
  detail?: unknown;
}
