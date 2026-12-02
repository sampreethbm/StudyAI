"""Document parsers: turn PDF / PPTX files into page-addressable text.

Every parser returns a list of `ParsedPage` objects so downstream chunks keep
a reference to the original page/slide number — the basis for citations.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from pathlib import Path

from app.core.exceptions import ParsingError
from app.schemas.document import FileType

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class ParsedPage:
    number: int  # 1-based page or slide number
    text: str
    title: str | None = None


@dataclass(slots=True)
class ParsedDocument:
    file_type: FileType
    pages: list[ParsedPage]
    warnings: list[str] = field(default_factory=list)

    @property
    def page_count(self) -> int:
        return len(self.pages)

    @property
    def char_count(self) -> int:
        return sum(len(p.text) for p in self.pages)

    @property
    def unit_name(self) -> str:
        return "slides" if self.file_type == FileType.PPTX else "pages"

    def label_for(self, page: int) -> str:
        return f"{'Slide' if self.file_type == FileType.PPTX else 'Page'} {page}"


# --- Text normalisation -------------------------------------------------------
_HYPHEN_BREAK = re.compile(r"(\w)-\n(\w)")  # "infor-\nmation" -> "information"
_MULTI_SPACE = re.compile(r"[ \t\u00a0]+")
_MULTI_NEWLINE = re.compile(r"\n{3,}")


def clean_text(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    text = _HYPHEN_BREAK.sub(r"\1\2", text)
    text = _MULTI_SPACE.sub(" ", text)
    text = "\n".join(line.strip() for line in text.split("\n"))
    text = _MULTI_NEWLINE.sub("\n\n", text)
    return text.strip()


# --- PDF ----------------------------------------------------------------------
def parse_pdf(path: Path) -> ParsedDocument:
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(str(path))
    except PdfReadError as exc:
        raise ParsingError(f"Could not read PDF: {exc}") from exc

    if reader.is_encrypted:
        # Many PDFs are "encrypted" with an empty user password (print/copy restrictions).
        try:
            if not reader.decrypt(""):
                raise ParsingError("This PDF is password-protected.")
        except ParsingError:
            raise
        except Exception as exc:  # pypdf may need `cryptography` for AES
            raise ParsingError("This PDF is encrypted and cannot be opened.") from exc

    pages: list[ParsedPage] = []
    empty_pages: list[int] = []
    for idx, page in enumerate(reader.pages, start=1):
        try:
            raw = page.extract_text() or ""
        except Exception as exc:  # malformed page objects shouldn't kill the whole doc
            logger.warning("Failed to extract page %s: %s", idx, exc)
            raw = ""
        text = clean_text(raw)
        if text:
            pages.append(ParsedPage(number=idx, text=text))
        else:
            empty_pages.append(idx)

    warnings: list[str] = []
    if empty_pages:
        warnings.append(
            f"{len(empty_pages)} page(s) had no extractable text (scanned images?): "
            f"{_compact_ranges(empty_pages)}"
        )
    return ParsedDocument(file_type=FileType.PDF, pages=pages, warnings=warnings)


# --- PPTX ---------------------------------------------------------------------
def _shape_texts(shape) -> list[str]:
    """Recursively collect text from a shape (text frames, tables, groups)."""
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    texts: list[str] = []
    if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
        for sub in shape.shapes:
            texts.extend(_shape_texts(sub))
        return texts
    if getattr(shape, "has_text_frame", False) and shape.has_text_frame:
        t = shape.text_frame.text
        if t.strip():
            texts.append(t)
    if getattr(shape, "has_table", False) and shape.has_table:
        for row in shape.table.rows:
            cells = [c.text.strip() for c in row.cells if c.text.strip()]
            if cells:
                texts.append(" | ".join(cells))
    return texts


def parse_pptx(path: Path) -> ParsedDocument:
    from pptx import Presentation

    try:
        prs = Presentation(str(path))
    except Exception as exc:
        raise ParsingError(f"Could not read PowerPoint file: {exc}") from exc

    pages: list[ParsedPage] = []
    empty: list[int] = []
    for idx, slide in enumerate(prs.slides, start=1):
        title_shape = slide.shapes.title
        title = title_shape.text.strip() if title_shape is not None and title_shape.has_text_frame else None

        parts: list[str] = []
        for shape in slide.shapes:
            parts.extend(_shape_texts(shape))

        if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                parts.append(f"Speaker notes: {notes}")

        text = clean_text("\n".join(parts))
        if text:
            pages.append(ParsedPage(number=idx, text=text, title=title or None))
        else:
            empty.append(idx)

    warnings = [f"{len(empty)} slide(s) had no text: {_compact_ranges(empty)}"] if empty else []
    return ParsedDocument(file_type=FileType.PPTX, pages=pages, warnings=warnings)


# --- Dispatcher ---------------------------------------------------------------
def parse_document(path: Path, file_type: FileType) -> ParsedDocument:
    parser = {FileType.PDF: parse_pdf, FileType.PPTX: parse_pptx}[file_type]
    doc = parser(path)
    if not doc.pages:
        raise ParsingError(
            "No extractable text found. The file may be scanned images only "
            "(OCR is not supported yet) or empty."
        )
    return doc


def _compact_ranges(nums: list[int]) -> str:
    """[1,2,3,7,9,10] -> '1-3, 7, 9-10'."""
    if not nums:
        return ""
    out, start, prev = [], nums[0], nums[0]
    for n in nums[1:] + [None]:  # type: ignore[list-item]
        if n is not None and n == prev + 1:
            prev = n
            continue
        out.append(f"{start}-{prev}" if start != prev else str(start))
        if n is not None:
            start = prev = n
    return ", ".join(out)
