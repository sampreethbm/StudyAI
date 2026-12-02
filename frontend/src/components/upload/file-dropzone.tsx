"use client";

import { FileText, Presentation, UploadCloud } from "lucide-react";
import { useDropzone, type FileRejection } from "react-dropzone";
import { toast } from "sonner";

import { ACCEPTED_FILE_TYPES, config } from "@/lib/config";
import { cn } from "@/lib/utils";

interface FileDropzoneProps {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * Drag-and-drop + click-to-browse upload area.
 * Validates type and size client-side for instant feedback; the backend
 * re-validates everything (extension, magic bytes, size).
 */
export function FileDropzone({ onFiles, disabled, className }: FileDropzoneProps) {
  const maxSize = config.maxUploadMb * 1024 * 1024;

  const onDrop = (accepted: File[], rejections: FileRejection[]) => {
    for (const { file, errors } of rejections) {
      const reason =
        errors[0]?.code === "file-too-large"
          ? `exceeds ${config.maxUploadMb} MB`
          : errors[0]?.code === "file-invalid-type"
            ? "only .pdf and .pptx are supported"
            : errors[0]?.message;
      toast.error(`${file.name}: ${reason}`);
    }
    if (accepted.length) onFiles(accepted);
  };

  const { getRootProps, getInputProps, isDragActive, isDragReject } = useDropzone({
    onDrop,
    accept: ACCEPTED_FILE_TYPES as unknown as Record<string, string[]>,
    maxSize,
    multiple: true,
    disabled,
  });

  return (
    <div
      {...getRootProps()}
      className={cn(
        "group relative flex cursor-pointer flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed",
        "px-6 py-10 text-center transition-all duration-200 outline-none sm:py-14",
        "border-border bg-muted/30 hover:border-primary/60 hover:bg-primary/5",
        "focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-primary/15",
        isDragActive && "scale-[1.01] border-primary bg-primary/10",
        isDragReject && "border-destructive bg-destructive/10",
        disabled && "pointer-events-none opacity-60",
        className,
      )}
      aria-label="Upload study material"
    >
      <input {...getInputProps()} />

      <div
        className={cn(
          "flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary transition-transform duration-200 sm:size-16",
          "group-hover:-translate-y-1",
          isDragActive && "-translate-y-1 animate-pulse",
        )}
      >
        <UploadCloud className="size-7 sm:size-8" />
      </div>

      <div className="space-y-1.5">
        <p className="text-base font-semibold sm:text-lg">
          {isDragReject
            ? "That file type isn't supported"
            : isDragActive
              ? "Drop to upload"
              : "Drag & drop your study material"}
        </p>
        <p className="text-sm text-muted-foreground">
          <span className="hidden sm:inline">or </span>
          <span className="font-medium text-primary underline-offset-4 group-hover:underline">
            <span className="sm:hidden">Tap to </span>browse files
          </span>{" "}
          · up to {config.maxUploadMb} MB each
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1">
          <FileText className="size-3.5 text-red-500" /> PDF
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1">
          <Presentation className="size-3.5 text-orange-500" /> PowerPoint (.pptx)
        </span>
      </div>
    </div>
  );
}
