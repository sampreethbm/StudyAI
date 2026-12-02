"use client";

import { Brain, FileStack, Layers, MessagesSquare, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { DocumentCard } from "@/components/documents/document-card";
import { Button } from "@/components/ui/button";
import { FileDropzone } from "@/components/upload/file-dropzone";
import { UploadQueue } from "@/components/upload/upload-queue";
import { useDocuments } from "@/hooks/use-documents";
import { useFileUpload } from "@/hooks/use-file-upload";

const FEATURES = [
  { icon: MessagesSquare, label: "Chat with citations" },
  { icon: Sparkles, label: "Smart summaries" },
  { icon: Layers, label: "Flashcards" },
  { icon: Brain, label: "Adaptive quizzes" },
];

export default function HomePage() {
  const { documents, isLoading, error, refresh, upsert, remove } = useDocuments();
  const { items, upload, cancel, dismiss } = useFileUpload({
    onUploaded: (doc) => {
      upsert(doc);
      toast.success(`${doc.filename} uploaded`, { description: "Processing has started." });
    },
    onError: (file, message) => toast.error(`${file.name}: ${message}`),
  });

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      {/* Hero */}
      <section className="mx-auto max-w-2xl text-center">
        <h1 className="text-3xl font-bold tracking-tight text-balance sm:text-5xl">
          Turn static notes into an{" "}
          <span className="bg-linear-to-r from-violet-600 to-sky-500 bg-clip-text text-transparent">
            interactive tutor
          </span>
        </h1>
        <p className="mt-4 text-base text-pretty text-muted-foreground sm:text-lg">
          Upload a PDF or PowerPoint. StudyAI reads it, indexes every page, and gets it ready for
          chat, summaries, flashcards and quizzes.
        </p>
        <ul className="mt-6 flex flex-wrap justify-center gap-2">
          {FEATURES.map(({ icon: Icon, label }) => (
            <li
              key={label}
              className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground sm:text-sm"
            >
              <Icon className="size-3.5 text-primary" /> {label}
            </li>
          ))}
        </ul>
      </section>

      {/* Upload */}
      <section className="mx-auto mt-10 max-w-3xl space-y-4" aria-label="Upload">
        <FileDropzone onFiles={upload} />
        <UploadQueue items={items} onCancel={cancel} onDismiss={dismiss} />
      </section>

      {/* Library */}
      <section className="mt-12" aria-labelledby="library-heading">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 id="library-heading" className="text-lg font-semibold sm:text-xl">
            Your library
          </h2>
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            <RefreshCw /> Refresh
          </Button>
        </div>

        {error && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            {error}
          </div>
        )}

        {isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-32 animate-pulse rounded-xl border bg-muted/40" />
            ))}
          </div>
        ) : documents.length === 0 && !error ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed py-12 text-center text-muted-foreground">
            <FileStack className="size-8" />
            <p className="text-sm">No documents yet. Upload your first study file above.</p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {documents.map((doc) => (
              <DocumentCard key={doc.id} doc={doc} onDelete={remove} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
