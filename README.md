# StudyAI

AI-powered study platform: upload PDFs / PowerPoints and turn them into chat (RAG with page citations), summaries, flashcards and quizzes.

| Layer | Tech |
|---|---|
| Frontend | Next.js 16 (App Router) · TypeScript · Tailwind CSS v4 · shadcn/ui |
| Backend | FastAPI (async) · Pydantic v2 |
| AI | Gemini (`google-genai`) · LangChain text splitters |
| Vector DB | FAISS (disk-persisted, one index per document) |
| Deploy | Render (Phase 5) |

## Architecture (Phases 1–2)

```mermaid
sequenceDiagram
    participant B as Browser (Next.js)
    participant API as FastAPI
    participant W as Background ingestion
    participant G as Gemini Embeddings
    participant V as FAISS + meta.json

    B->>API: POST /api/v1/documents (multipart, XHR progress)
    API->>API: validate ext + magic bytes + size, stream to disk (1 MiB chunks)
    API-->>B: 202 Accepted {document, status_url}
    API->>W: BackgroundTask(process)
    W->>W: parse (pypdf / python-pptx, worker thread)
    W->>W: chunk per page (RecursiveCharacterTextSplitter)
    W->>G: batched embed_content (semaphore + exponential backoff on 429/5xx)
    W->>V: save index.faiss + chunks.jsonl
    loop every 1.5s while processing
        B->>API: GET /api/v1/documents
        API-->>B: status, progress %, stage message
    end
    B->>API: POST /documents/{id}/search
    API-->>B: top-k chunks with "Page N" / "Slide N" labels
```

## Project structure

```
StudyAI/
├── backend/
│   ├── app/
│   │   ├── main.py                    # App factory, CORS, lifespan wiring
│   │   ├── core/                      # config (pydantic-settings), logging, exceptions
│   │   ├── api/
│   │   │   ├── deps.py                # DI helpers (services on app.state)
│   │   │   └── routes/                # health.py, documents.py
│   │   ├── schemas/document.py        # API contract (Pydantic)
│   │   ├── services/
│   │   │   ├── parsing.py             # PDF/PPTX -> page-numbered text
│   │   │   ├── chunking.py            # citation-aware chunks
│   │   │   ├── embeddings.py          # Gemini embedder (batching, retries)
│   │   │   ├── vector_store.py        # FAISS store
│   │   │   ├── document_repository.py # job state + metadata persistence
│   │   │   └── ingestion.py           # parse -> chunk -> embed -> index pipeline
│   │   └── utils/files.py             # upload validation + streaming to disk
│   ├── tests/                         # pytest (offline, fake embedder)
│   ├── requirements.txt
│   └── .env.example
└── frontend/
    └── src/
        ├── app/                       # layout, home (upload + library), documents/[id]
        ├── components/
        │   ├── upload/                # file-dropzone, upload-queue
        │   ├── documents/             # document-card, status-badge, file-type-icon
        │   ├── layout/site-header.tsx
        │   └── ui/                    # shadcn/ui primitives
        ├── hooks/                     # use-file-upload, use-documents (polling)
        └── lib/                       # api client, config, types, utils
```

## Running locally

**Backend** (Python 3.11+):

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1        # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env              # then set GEMINI_API_KEY
uvicorn app.main:app --reload --port 8000
```

API docs: http://localhost:8000/docs · Tests: `pytest`

**Frontend** (Node 20+):

```powershell
cd frontend
npm install
copy .env.example .env.local
npm run dev
```

Open http://localhost:3000.

## API (v1)

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/health` | Liveness + whether the LLM key is set |
| POST | `/api/v1/documents` | Upload `.pdf`/`.pptx` → `202` and processing starts |
| GET | `/api/v1/documents` | List documents with live status |
| GET | `/api/v1/documents/{id}` | One document's status/progress |
| DELETE | `/api/v1/documents/{id}` | Delete document, file, and index |
| POST | `/api/v1/documents/{id}/search` | Semantic search `{query, top_k}` |

## Roadmap

- [x] Phase 1: Scaffolding, CORS, env config
- [x] Phase 2: Upload UI, parsing, chunking, embeddings, FAISS
- [ ] Phase 3: RAG chat (streaming answers + page citations)
- [ ] Phase 4: Summaries, flashcards, quizzes (structured JSON output)
- [ ] Phase 5: Dockerfiles + `render.yaml`
