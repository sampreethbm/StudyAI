"""Split parsed pages into overlapping, citation-aware chunks."""

from __future__ import annotations

from dataclasses import asdict, dataclass

from langchain_text_splitters import RecursiveCharacterTextSplitter

from app.services.parsing import ParsedDocument


@dataclass(slots=True)
class Chunk:
    id: str  # "<document_id>:<index>"
    document_id: str
    index: int
    text: str
    page: int
    source_label: str  # "Page 3" / "Slide 3"
    title: str | None = None

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict) -> "Chunk":
        return cls(**data)


def chunk_document(
    doc: ParsedDocument,
    document_id: str,
    *,
    chunk_size: int,
    chunk_overlap: int,
) -> list[Chunk]:
    """Chunk page-by-page so every chunk maps to exactly one page/slide.

    Splitting per page (rather than over the concatenated document) trades a
    little context continuity for precise, trustworthy page citations.
    Separators prefer paragraph > line > sentence > word boundaries.
    """
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=min(chunk_overlap, chunk_size // 2),
        separators=["\n\n", "\n", ". ", "? ", "! ", "; ", ", ", " ", ""],
        keep_separator="end",
        strip_whitespace=True,
    )

    chunks: list[Chunk] = []
    for page in doc.pages:
        # Prefix slide titles so isolated chunks keep their topic context.
        body = f"{page.title}\n{page.text}" if page.title and not page.text.startswith(page.title) else page.text
        for piece in splitter.split_text(body):
            if len(piece.strip()) < 20:  # drop page numbers, stray headers, etc.
                continue
            idx = len(chunks)
            chunks.append(
                Chunk(
                    id=f"{document_id}:{idx}",
                    document_id=document_id,
                    index=idx,
                    text=piece,
                    page=page.number,
                    source_label=doc.label_for(page.number),
                    title=page.title,
                )
            )
    return chunks
