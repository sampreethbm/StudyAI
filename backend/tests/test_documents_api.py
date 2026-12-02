"""End-to-end API tests: upload -> background ingestion -> status -> search -> delete."""

from pathlib import Path

from tests.conftest import build_pdf, build_pptx


def _upload(client, name: str, data: bytes, mime: str = "application/pdf"):
    return client.post("/api/v1/documents", files={"file": (name, data, mime)})


def test_health(client):
    r = client.get("/api/v1/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_cors_preflight_allows_frontend(client):
    r = client.options(
        "/api/v1/documents",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "POST"},
    )
    assert r.headers["access-control-allow-origin"] == "http://localhost:3000"


def test_pdf_upload_pipeline_and_search(client):
    pdf = build_pdf(["Photosynthesis happens in chloroplasts using sunlight.",
                     "The mitochondria is the powerhouse of the cell producing ATP."])
    r = _upload(client, "biology.pdf", pdf)
    assert r.status_code == 202, r.text
    doc_id = r.json()["document"]["id"]

    # TestClient runs background tasks before returning, so it's already processed.
    rec = client.get(f"/api/v1/documents/{doc_id}").json()
    assert rec["status"] == "ready", rec
    assert rec["progress"] == 100 and rec["page_count"] == 2 and rec["chunk_count"] >= 2

    hits = client.post(f"/api/v1/documents/{doc_id}/search",
                       json={"query": "powerhouse of the cell", "top_k": 2}).json()["hits"]
    assert hits[0]["page"] == 2 and hits[0]["source_label"] == "Page 2"

    assert any(d["id"] == doc_id for d in client.get("/api/v1/documents").json()["documents"])
    assert client.delete(f"/api/v1/documents/{doc_id}").status_code == 204
    assert client.get(f"/api/v1/documents/{doc_id}").status_code == 404


def test_pptx_upload(client, tmp_path: Path):
    path = build_pptx([("Newton's Laws", "An object in motion stays in motion.")], tmp_path / "physics.pptx")
    r = _upload(client, "physics.pptx", path.read_bytes(),
                "application/vnd.openxmlformats-officedocument.presentationml.presentation")
    assert r.status_code == 202
    rec = client.get(f"/api/v1/documents/{r.json()['document']['id']}").json()
    assert rec["status"] == "ready" and rec["file_type"] == "pptx"


def test_rejects_unsupported_extension(client):
    r = _upload(client, "notes.docx", b"hello", "application/octet-stream")
    assert r.status_code == 415 and r.json()["error"]["code"] == "unsupported_file"


def test_rejects_spoofed_content(client):
    r = _upload(client, "fake.pdf", b"this is not a pdf at all")
    assert r.status_code == 415


def test_rejects_oversized_file(client):
    big = b"%PDF-1.4\n" + b"0" * (3 * 1024 * 1024)  # limit is 2 MB in test settings
    r = _upload(client, "big.pdf", big)
    assert r.status_code == 413


def test_scanned_pdf_marks_failed(client):
    r = _upload(client, "scan.pdf", build_pdf([""]))
    rec = client.get(f"/api/v1/documents/{r.json()['document']['id']}").json()
    assert rec["status"] == "failed" and "No extractable text" in rec["error"]


def test_search_before_ready_is_409_or_404(client):
    assert client.post("/api/v1/documents/missing/search", json={"query": "x"}).status_code == 404
