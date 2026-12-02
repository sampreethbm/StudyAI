"""Shared fixtures: an isolated app instance with a deterministic fake embedder."""

from __future__ import annotations

import hashlib
import re
from collections.abc import AsyncIterator, Sequence
from pathlib import Path
from typing import TypeVar

import numpy as np
import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel

from app.core.config import Settings
from app.main import create_app
from app.schemas.study import (
    FlashcardDraft,
    FlashcardsPayload,
    KeyTerm,
    QuizPayload,
    QuizQuestionDraft,
    SummaryContent,
    SummarySection,
)
from app.services.embeddings import normalize

T = TypeVar("T", bound=BaseModel)


class FakeLLMClient:
    """Deterministic offline LLM for testing streaming chat and structured JSON."""

    def __init__(self) -> None:
        self.calls: int = 0

    async def stream_chat(
        self,
        *,
        system_instruction: str,
        messages: Sequence[dict[str, str]],
        temperature: float = 0.3,
    ) -> AsyncIterator[str]:
        self.calls += 1
        answer = await self.generate_text(
            system_instruction=system_instruction,
            messages=messages,
            temperature=temperature,
        )
        # Emit in small chunks to exercise SSE streaming.
        words = answer.split(" ")
        for idx, word in enumerate(words):
            yield ("" if idx == 0 else " ") + word

    async def generate_text(
        self,
        *,
        system_instruction: str,
        messages: Sequence[dict[str, str]],
        temperature: float = 0.3,
    ) -> str:
        self.calls += 1
        last = messages[-1]["content"] if messages else ""
        question = last.split("Student question:")[-1].lower()
        if "mitochondria" in question:
            return "Mitochondria produce ATP and act as the powerhouse of the cell [1]."
        return "Based on the uploaded material, photosynthesis converts sunlight into energy [1]."

    async def generate_structured(
        self,
        *,
        system_instruction: str,
        prompt: str,
        response_schema: type[T],
        temperature: float = 0.3,
    ) -> T:
        self.calls += 1
        if response_schema is SummaryContent:
            return SummaryContent(
                title="Cell Biology Study Guide",
                overview="Overview of cellular energy processes including photosynthesis and ATP production.",
                sections=[
                    SummarySection(
                        heading="Energy Conversion",
                        points=[
                            "Chloroplasts perform photosynthesis using sunlight.",
                            "Mitochondria synthesize ATP for cellular work.",
                        ],
                        source_labels=["Page 1", "Page 2"],
                    )
                ],
                key_terms=[
                    KeyTerm(
                        term="Mitochondria",
                        definition="Organelle responsible for ATP production.",
                        source_label="Page 2",
                    )
                ],
                takeaways=["Both chloroplasts and mitochondria drive cellular energy flow."],
            )  # type: ignore[return-value]

        if response_schema is FlashcardsPayload:
            match = re.search(r"Generate exactly (\d+)", prompt)
            count = int(match.group(1)) if match else 4
            cards = [
                FlashcardDraft(
                    front=f"Concept #{i + 1}: What produces ATP?",
                    back="Mitochondria generate ATP via cellular respiration.",
                    hint="Known as the powerhouse of the cell.",
                    source_label="Page 2",
                    difficulty="easy" if i % 2 == 0 else "medium",
                )
                for i in range(count)
            ]
            return FlashcardsPayload(cards=cards)  # type: ignore[return-value]

        if response_schema is QuizPayload:
            match = re.search(r"Generate exactly (\d+)", prompt)
            count = int(match.group(1)) if match else 4
            questions = [
                QuizQuestionDraft(
                    question=f"Question #{i + 1}: Which organelle is responsible for ATP production?",
                    options=["Nucleus", "Mitochondria", "Ribosome", "Golgi apparatus"],
                    correct_index=1,
                    explanation="Page 2 states that mitochondria produce ATP.",
                    source_label="Page 2",
                    difficulty="medium",
                )
                for i in range(count)
            ]
            return QuizPayload(questions=questions)  # type: ignore[return-value]

        raise AssertionError(f"Unsupported schema in FakeLLMClient: {response_schema}")


class FakeEmbedder:
    """Hashed bag-of-words embeddings: cheap, offline, and semantically 'good enough'
    that a query sharing words with a chunk ranks it first."""

    dimensions = 256

    def _vec(self, text: str) -> np.ndarray:
        v = np.zeros(self.dimensions, dtype="float32")
        for tok in re.findall(r"[a-z0-9]+", text.lower()):
            v[int(hashlib.md5(tok.encode()).hexdigest(), 16) % self.dimensions] += 1.0
        return v

    async def embed_documents(self, texts: Sequence[str], on_progress=None) -> np.ndarray:
        if on_progress:
            await on_progress(len(texts), len(texts))
        return normalize(np.stack([self._vec(t) for t in texts]))

    async def embed_query(self, text: str) -> np.ndarray:
        return normalize(self._vec(text)[None, :])[0]


def build_pdf(pages: list[str]) -> bytes:
    """Build a tiny valid multi-page PDF with real text (no extra deps)."""
    objs: list[bytes] = []
    n = len(pages)
    font_id = 3 + 2 * n
    kids = " ".join(f"{3 + 2 * i} 0 R" for i in range(n))
    objs.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objs.append(f"<< /Type /Pages /Kids [{kids}] /Count {n} >>".encode())
    for i, text in enumerate(pages):
        page_id, content_id = 3 + 2 * i, 4 + 2 * i
        objs.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 {font_id} 0 R >> >> /Contents {content_id} 0 R >>".encode()
        )
        lines = text.replace("(", r"\(").replace(")", r"\)").split("\n")
        ops = "BT /F1 12 Tf 72 720 Td 14 TL " + " ".join(f"({ln}) Tj T*" for ln in lines) + " ET"
        objs.append(f"<< /Length {len(ops)} >>\nstream\n{ops}\nendstream".encode())
        assert page_id and content_id
    objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return bytes(out)


def build_pptx(slides: list[tuple[str, str]], path: Path) -> Path:
    from pptx import Presentation

    prs = Presentation()
    layout = prs.slide_layouts[1]  # Title and Content
    for title, body in slides:
        slide = prs.slides.add_slide(layout)
        slide.shapes.title.text = title
        slide.placeholders[1].text = body
    prs.save(str(path))
    return path


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        environment="test",
        data_dir=tmp_path / "data",
        gemini_api_key="",
        max_upload_mb=2,
        chunk_size=300,
        chunk_overlap=50,
        _env_file=None,  # type: ignore[call-arg]
    )


@pytest.fixture
def client(settings: Settings):
    app = create_app(settings, embedder_factory=FakeEmbedder, llm_factory=FakeLLMClient)
    with TestClient(app) as c:
        yield c
