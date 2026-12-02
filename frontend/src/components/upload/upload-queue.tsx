"use client";

import { CheckCircle2, Loader2, X, XCircle } from "lucide-react";

import { FileTypeIcon } from "@/components/documents/file-type-icon";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { UploadItem } from "@/hooks/use-file-upload";
import { cn, formatBytes } from "@/lib/utils";

interface UploadQueueProps {
  items: UploadItem[];
  onCancel: (key: string) => void;
  onDismiss: (key: string) => void;
}

/** Byte-transfer progress for in-flight uploads (processing progress lives on the document card). */
export function UploadQueue({ items, onCancel, onDismiss }: UploadQueueProps) {
  if (!items.length) return null;

  return (
    <ul className="space-y-2" aria-live="polite">
      {items.map((item) => (
        <li
          key={item.key}
          className={cn(
            "flex items-center gap-3 rounded-xl border bg-card p-3 animate-in fade-in slide-in-from-top-1",
            item.state === "error" && "border-destructive/40 bg-destructive/5",
          )}
        >
          <FileTypeIcon filename={item.file.name} />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate font-medium">{item.file.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {item.state === "uploading" && `${item.progress}%`}
                {item.state === "done" && "Uploaded"}
                {item.state === "error" && formatBytes(item.file.size)}
              </span>
            </div>
            {item.state === "error" ? (
              <p className="text-xs text-destructive">{item.error}</p>
            ) : (
              <Progress value={item.progress} />
            )}
          </div>
          {item.state === "uploading" && (
            <Button variant="ghost" size="icon-sm" onClick={() => onCancel(item.key)} aria-label="Cancel upload">
              <X />
            </Button>
          )}
          {item.state === "done" && <CheckCircle2 className="size-5 shrink-0 text-emerald-500" />}
          {item.state === "error" && (
            <Button variant="ghost" size="icon-sm" onClick={() => onDismiss(item.key)} aria-label="Dismiss">
              <XCircle className="text-destructive" />
            </Button>
          )}
          {item.state === "uploading" && item.progress === 100 && (
            <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-label="Finalising" />
          )}
        </li>
      ))}
    </ul>
  );
}
