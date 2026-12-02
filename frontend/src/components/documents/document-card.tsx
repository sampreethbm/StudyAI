"use client";

import { AlertTriangle, ArrowRight, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { FileTypeIcon } from "@/components/documents/file-type-icon";
import { StatusBadge } from "@/components/documents/status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { StudyDocument } from "@/lib/types";
import { cn, formatBytes, timeAgo } from "@/lib/utils";

interface DocumentCardProps {
  doc: StudyDocument;
  onDelete: (id: string) => Promise<void>;
}

export function DocumentCard({ doc, onDelete }: DocumentCardProps) {
  const [deleting, setDeleting] = useState(false);
  const processing = doc.status !== "ready" && doc.status !== "failed";
  const unit = doc.file_type === "pptx" ? "slides" : "pages";

  const handleDelete = async () => {
    if (!confirm(`Delete "${doc.filename}"? This can't be undone.`)) return;
    setDeleting(true);
    try {
      await onDelete(doc.id);
      toast.success("Document deleted");
    } catch {
      toast.error("Could not delete document");
      setDeleting(false);
    }
  };

  return (
    <article
      className={cn(
        "group flex flex-col gap-3 rounded-xl border bg-card p-4 transition-shadow hover:shadow-md",
        doc.status === "failed" && "border-destructive/30",
      )}
    >
      <div className="flex items-start gap-3">
        <FileTypeIcon filename={doc.filename} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium leading-tight" title={doc.filename}>
            {doc.filename}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {formatBytes(doc.size_bytes)}
            {doc.page_count != null && ` · ${doc.page_count} ${unit}`}
            {doc.chunk_count != null && ` · ${doc.chunk_count} chunks`}
            {" · "}
            <time dateTime={doc.created_at}>{timeAgo(doc.created_at)}</time>
          </p>
        </div>
        <StatusBadge status={doc.status} />
      </div>

      {processing && (
        <div className="space-y-1.5">
          <Progress value={doc.progress} />
          <div className="flex justify-between text-xs text-muted-foreground">
            <span className="truncate">{doc.stage_message}</span>
            <span className="tabular-nums">{doc.progress}%</span>
          </div>
        </div>
      )}

      {doc.status === "failed" && doc.error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{doc.error}</p>
      )}

      {doc.status === "ready" && doc.warnings.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>{doc.warnings[0]}</span>
        </p>
      )}

      <div className="mt-auto flex items-center justify-end gap-2 pt-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={handleDelete}
          disabled={deleting}
          className="text-muted-foreground hover:text-destructive"
          aria-label={`Delete ${doc.filename}`}
        >
          <Trash2 /> <span className="sr-only sm:not-sr-only">Delete</span>
        </Button>
        {doc.status === "ready" && (
          <Link href={`/documents/${doc.id}`} className={buttonVariants({ size: "sm" })}>
            Study <ArrowRight data-icon="inline-end" />
          </Link>
        )}
      </div>
    </article>
  );
}
