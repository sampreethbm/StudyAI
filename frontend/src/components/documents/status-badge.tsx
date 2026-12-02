import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { DocumentStatus } from "@/lib/types";

const LABELS: Record<DocumentStatus, string> = {
  queued: "Queued",
  parsing: "Parsing",
  chunking: "Chunking",
  embedding: "Embedding",
  ready: "Ready",
  failed: "Failed",
};

export function StatusBadge({ status }: { status: DocumentStatus }) {
  if (status === "ready")
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 data-icon="inline-start" /> {LABELS[status]}
      </Badge>
    );
  if (status === "failed")
    return (
      <Badge variant="destructive">
        <AlertCircle data-icon="inline-start" /> {LABELS[status]}
      </Badge>
    );
  return (
    <Badge variant="secondary">
      <Loader2 data-icon="inline-start" className="animate-spin" /> {LABELS[status]}
    </Badge>
  );
}
