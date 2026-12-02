from pathlib import Path

import pytest

from app.core.exceptions import ParsingError
from app.schemas.document import FileType
from app.services.chunking import chunk_document
from app.services.parsing import _compact_ranges, clean_text, parse_document
from tests.conftest import build_pdf, build_pptx


def test_clean_text_fixes_hyphenation_and_whitespace():
    assert clean_text("infor-\nmation   is\r\n\n\n\nkey") == "information is\n\nkey"


def test_compact_ranges():
    assert _compact_ranges([1, 2, 3, 7, 9, 10]) == "1-3, 7, 9-10"


def test_parse_pdf_keeps_page_numbers(tmp_path: Path):
    pdf = tmp_path / "a.pdf"
    pdf.write_bytes(build_pdf(["Photosynthesis converts light energy.", "", "Mitochondria make ATP."]))
    doc = parse_document(pdf, FileType.PDF)
    assert [p.number for p in doc.pages] == [1, 3]
    assert "Photosynthesis" in doc.pages[0].text
    assert doc.warnings and "3" not in doc.warnings[0].split(":")[-1]  # page 2 flagged empty


def test_parse_pptx_extracts_titles_and_body(tmp_path: Path):
    path = build_pptx([("Cell Biology", "The cell is the basic unit of life."), ("Genetics", "DNA stores info.")],
                      tmp_path / "deck.pptx")
    doc = parse_document(path, FileType.PPTX)
    assert doc.page_count == 2
    assert doc.pages[0].title == "Cell Biology"
    assert doc.label_for(2) == "Slide 2"


def test_empty_pdf_raises(tmp_path: Path):
    pdf = tmp_path / "empty.pdf"
    pdf.write_bytes(build_pdf([""]))
    with pytest.raises(ParsingError):
        parse_document(pdf, FileType.PDF)


def test_chunks_map_to_single_pages(tmp_path: Path):
    long_page = "\n".join(f"Sentence number {i} about enzymes and catalysis." for i in range(40))
    pdf = tmp_path / "long.pdf"
    pdf.write_bytes(build_pdf([long_page, "Short second page about the Krebs cycle."]))
    doc = parse_document(pdf, FileType.PDF)
    chunks = chunk_document(doc, "doc1", chunk_size=300, chunk_overlap=50)
    assert len(chunks) > 2
    assert all(len(c.text) <= 300 for c in chunks)
    assert chunks[-1].page == 2 and chunks[-1].source_label == "Page 2"
    assert [c.index for c in chunks] == list(range(len(chunks)))
