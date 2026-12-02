import type { Metadata } from "next";
import { Suspense } from "react";

import { DocumentWorkspace } from "@/components/documents/document-workspace";

export const metadata: Metadata = { title: "Study" };

/** Resolves the dynamic `id` param at request time (inside Suspense, per Cache Components). */
async function Workspace({ params }: { params: PageProps<"/documents/[id]">["params"] }) {
  const { id } = await params;
  return <DocumentWorkspace id={id} />;
}

export default function DocumentPage({ params }: PageProps<"/documents/[id]">) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6">
          <div className="h-24 animate-pulse rounded-xl bg-muted/40" />
        </div>
      }
    >
      <Workspace params={params} />
    </Suspense>
  );
}
