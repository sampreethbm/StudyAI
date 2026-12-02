"""End-to-end API tests for Phase 3 (RAG chat) and Phase 4 (study materials)."""

from __future__ import annotations

import json

from tests.conftest import build_pdf


def _upload_sample_doc(client) -> str:
    pdf = build_pdf(
        [
            "Photosynthesis happens in chloroplasts using sunlight to create glucose.",
            "The mitochondria is the powerhouse of the cell producing ATP through respiration.",
        ]
    )
    res = client.post("/api/v1/documents", files={"file": ("biology.pdf", pdf, "application/pdf")})
    assert res.status_code == 202, res.text
    doc_id = res.json()["document"]["id"]
    rec = client.get(f"/api/v1/documents/{doc_id}").json()
    assert rec["status"] == "ready"
    return doc_id


def _parse_sse(raw: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in raw.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        if data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


def test_rag_chat_streaming_and_history(client):
    doc_id = _upload_sample_doc(client)

    # Empty history initially
    hist = client.get(f"/api/v1/documents/{doc_id}/chat")
    assert hist.status_code == 200
    assert hist.json()["messages"] == []

    # Stream an answer via SSE
    res = client.post(
        f"/api/v1/documents/{doc_id}/chat/stream",
        json={"message": "What does the mitochondria produce?", "top_k": 2},
    )
    assert res.status_code == 200
    assert "text/event-stream" in res.headers["content-type"]

    events = _parse_sse(res.text)
    event_types = [e[0] for e in events]
    assert event_types[0] == "citations"
    assert "delta" in event_types
    assert event_types[-1] == "done"

    citations = events[0][1]["citations"]
    assert len(citations) >= 1
    assert citations[0]["index"] == 1
    assert citations[0]["source_label"] == "Page 2"

    streamed_text = "".join(data["text"] for kind, data in events if kind == "delta")
    done_msg = events[-1][1]["message"]
    assert "ATP" in streamed_text
    assert done_msg["content"] == streamed_text
    assert len(done_msg["citations"]) == len(citations)

    # History persisted (user + assistant)
    hist_after = client.get(f"/api/v1/documents/{doc_id}/chat").json()["messages"]
    assert len(hist_after) == 2
    assert hist_after[0]["role"] == "user"
    assert hist_after[1]["role"] == "assistant"
    assert hist_after[1]["citations"][0]["source_label"] == "Page 2"

    # Non-streaming chat endpoint appends another turn
    once = client.post(
        f"/api/v1/documents/{doc_id}/chat",
        json={"message": "Where does photosynthesis occur?"},
    )
    assert once.status_code == 200
    assert "photosynthesis" in once.json()["message"]["content"].lower()
    assert len(client.get(f"/api/v1/documents/{doc_id}/chat").json()["messages"]) == 4

    # Clear history
    cleared = client.delete(f"/api/v1/documents/{doc_id}/chat")
    assert cleared.status_code == 204
    assert client.get(f"/api/v1/documents/{doc_id}/chat").json()["messages"] == []


def test_study_summary_flashcards_quiz_and_caching(client):
    doc_id = _upload_sample_doc(client)

    # Bundle starts empty
    bundle = client.get(f"/api/v1/documents/{doc_id}/study")
    assert bundle.status_code == 200
    assert bundle.json() == {"document_id": doc_id, "summary": None, "flashcards": None, "quiz": None}

    # Generate detailed summary -> cached=False, second call -> cached=True
    s1 = client.post(f"/api/v1/documents/{doc_id}/summary", json={"length": "detailed"})
    assert s1.status_code == 200
    assert s1.json()["cached"] is False
    assert s1.json()["summary"]["title"] == "Cell Biology Study Guide"
    assert len(s1.json()["summary"]["sections"]) >= 1

    s2 = client.post(f"/api/v1/documents/{doc_id}/summary", json={"length": "detailed"})
    assert s2.status_code == 200 and s2.json()["cached"] is True

    s3 = client.post(
        f"/api/v1/documents/{doc_id}/summary", json={"length": "detailed", "force_refresh": True}
    )
    assert s3.status_code == 200 and s3.json()["cached"] is False

    # Generate flashcards with topic focus
    f1 = client.post(
        f"/api/v1/documents/{doc_id}/flashcards", json={"count": 5, "topic": "mitochondria"}
    )
    assert f1.status_code == 200
    f_body = f1.json()
    assert f_body["cached"] is False
    assert f_body["topic"] == "mitochondria"
    assert len(f_body["cards"]) == 5
    assert all(c["id"] and c["source_label"] for c in f_body["cards"])

    f2 = client.post(
        f"/api/v1/documents/{doc_id}/flashcards", json={"count": 5, "topic": "mitochondria"}
    )
    assert f2.status_code == 200 and f2.json()["cached"] is True

    # Generate quiz
    q1 = client.post(
        f"/api/v1/documents/{doc_id}/quiz", json={"count": 4, "difficulty": "medium"}
    )
    assert q1.status_code == 200
    q_body = q1.json()
    assert q_body["cached"] is False
    assert q_body["difficulty"] == "medium"
    assert len(q_body["questions"]) == 4
    assert all(len(q["options"]) == 4 and 0 <= q["correct_index"] <= 3 for q in q_body["questions"])

    q2 = client.post(
        f"/api/v1/documents/{doc_id}/quiz", json={"count": 4, "difficulty": "medium"}
    )
    assert q2.status_code == 200 and q2.json()["cached"] is True

    # Bundle now returns all three cached artifacts
    bundle_after = client.get(f"/api/v1/documents/{doc_id}/study").json()
    assert bundle_after["summary"]["cached"] is True
    assert bundle_after["flashcards"]["cached"] is True
    assert bundle_after["quiz"]["cached"] is True


def test_chat_and_study_return_404_for_missing_doc(client):
    assert client.post("/api/v1/documents/missing/chat", json={"message": "hi"}).status_code == 404
    assert (
        client.post("/api/v1/documents/missing/chat/stream", json={"message": "hi"}).status_code == 404
    )
    assert client.post("/api/v1/documents/missing/summary", json={}).status_code == 404
    assert client.post("/api/v1/documents/missing/flashcards", json={}).status_code == 404
    assert client.post("/api/v1/documents/missing/quiz", json={}).status_code == 404


def test_chat_and_study_return_409_for_failed_doc(client):
    res = client.post("/api/v1/documents", files={"file": ("empty.pdf", build_pdf([""]), "application/pdf")})
    doc_id = res.json()["document"]["id"]
    assert client.post(f"/api/v1/documents/{doc_id}/chat", json={"message": "hi"}).status_code == 409
    assert client.post(f"/api/v1/documents/{doc_id}/summary", json={}).status_code == 409
    assert client.post(f"/api/v1/documents/{doc_id}/flashcards", json={}).status_code == 409
    assert client.post(f"/api/v1/documents/{doc_id}/quiz", json={}).status_code == 409
