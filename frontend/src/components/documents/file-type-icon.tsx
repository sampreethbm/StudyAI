import { FileText, Presentation } from "lucide-react";

import { cn } from "@/lib/utils";

export function FileTypeIcon({ filename, className }: { filename: string; className?: string }) {
  const isPptx = filename.toLowerCase().endsWith(".pptx");
  const Icon = isPptx ? Presentation : FileText;
  return (
    <div
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg",
        isPptx ? "bg-orange-500/10 text-orange-500" : "bg-red-500/10 text-red-500",
        className,
      )}
    >
      <Icon className="size-5" />
    </div>
  );
}
