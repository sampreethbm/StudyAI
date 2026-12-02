# StudyAI

AI-powered study platform: upload PDFs or PowerPoints and turn them into grounded RAG chat (streaming answers with clickable page citations), structured summaries, interactive flashcards, and multiple-choice quizzes.

| Layer | Tech |
|---|---|
| Frontend | Next.js 16 (App Router) · TypeScript · Tailwind CSS v4 · shadcn/ui |
| Backend | FastAPI (async) · Pydantic v2 · SSE Streaming |
| AI | Gemini (`google-genai`) · LangChain text splitters |
| Vector DB | FAISS (disk-persisted, one index per document) |
| Deploy | Docker · Docker Compose · Render (`render.yaml`) |

## Architecture

```mermaid
sequenceDiagram
    participant B as Browser (Next.js)
    participant API as FastAPI
    participant W as Background ingestion
    participant G as Gemini (Embeddings + Chat)
    participant V as FAISS + Disk Cache

    B->>API: POST /api/v1/documents (multipart, XHR progress)
    API->>API: validate ext + magic bytes + size, stream to disk (1 MiB chunks)
    API-->>B: 202 Accepted {document, status_url}
    API->>W: BackgroundTask(process)
    W->>W: parse (pypdf / python-pptx, worker thread)
    W->>W: chunk per page (RecursiveCharacterTextSplitter)
    W->>G: batched embed_content (semaphore + exponential backoff)
    W->>V: save index.faiss + chunks.jsonl
    B->>API: POST /documents/{id}/chat/stream (SSE)
    API->>V: vector search top-k chunks
    API-->>B: event: citations [...]
    API->>G: generate_content_stream (grounded prompt)
    G-->>B: event: delta (streaming tokens) -> event: done
    B->>API: POST /documents/{id}/{summary|flashcards|quiz}
    API->>G: generate_content (structured JSON schema)
    API->>V: cache artifact on disk
    API-->>B: typed JSON study material
```

## Project structure

```
StudyAI/
├── backend/
│   ├── Dockerfile
│   ├── app/
│   │   ├── main.py                    # App factory, CORS, SSE-safe GZip, lifespan wiring
│   │   ├── core/                      # config (pydantic-settings), logging, exceptions
│   │   ├── api/
│   │   │   ├── deps.py                # DI helpers (services on app.state)
│   │   │   └── routes/                # health.py, documents.py, chat.py, study.py
│   │   ├── schemas/                   # document.py, chat.py, study.py
│   │   ├── services/
│   │   │   ├── parsing.py             # PDF/PPTX -> page-numbered text
│   │   │   ├── chunking.py            # citation-aware chunks
│   │   │   ├── embeddings.py          # Gemini embedder (batching, retries)
│   │   │   ├── llm.py                 # Gemini chat streaming + structured JSON output
│   │   │   ├── vector_store.py        # FAISS per-document store
│   │   │   ├── document_repository.py # job state + metadata persistence
│   │   │   ├── ingestion.py           # parse -> chunk -> embed -> index pipeline
│   │   │   ├── rag.py                 # retrieval + SSE streaming chat + chat history
│   │   │   └── study.py               # summaries, flashcards, quizzes + disk cache
│   │   └── utils/files.py             # upload validation + streaming to disk
│   ├── tests/                         # pytest (offline, fake embedder + fake LLM)
│   ├── requirements.txt
│   └── .env.example
├── frontend/
│   ├── Dockerfile
│   └── src/
│       ├── app/                       # layout, home (upload + library), documents/[id]
│       ├── components/
│       │   ├── upload/                # file-dropzone, upload-queue
│       │   ├── documents/             # document-card, document-workspace, status-badge
│       │   ├── study/                 # chat-panel, summary-panel, flashcards-panel, quiz-panel
│       │   ├── layout/                # site-header, theme-provider, theme-toggle
│       │   └── ui/                    # shadcn/ui primitives
│       ├── hooks/                     # use-file-upload, use-documents (polling)
│       └── lib/                       # api client (REST + SSE), config, types, utils
├── docker-compose.yml
└── render.yaml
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

## Running with Docker Compose

```powershell
$env:GEMINI_API_KEY="your-key-here"
docker compose up --build
```

- Frontend: http://localhost:3000
- Backend API & Swagger docs: http://localhost:8000/docs

## Deploying to Render

1. Push this repository to GitHub.
2. In the Render dashboard, choose **New → Blueprint** and select the repo (`render.yaml` is picked up automatically).
3. Set `GEMINI_API_KEY` on `studyai-backend` when prompted.
4. `studyai-backend` mounts a persistent disk at `/app/data` for uploaded files, FAISS indexes, chat histories, and cached study materials; `studyai-frontend` receives the backend hostname automatically via `fromService`.

## API (v1)

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/health` | Liveness probe + whether `GEMINI_API_KEY` is configured |
| POST | `/api/v1/documents` | Upload `.pdf`/`.pptx` → `202` and background processing starts |
| GET | `/api/v1/documents` | List documents with live status |
| GET | `/api/v1/documents/{id}` | One document's status & progress |
| DELETE | `/api/v1/documents/{id}` | Delete document, file, index, chat history, and study cache |
| POST | `/api/v1/documents/{id}/search` | Semantic search `{query, top_k}` |
| GET | `/api/v1/documents/{id}/chat` | Retrieve saved chat history for a document |
| DELETE | `/api/v1/documents/{id}/chat` | Clear saved chat history |
| POST | `/api/v1/documents/{id}/chat` | Grounded RAG answer (JSON) with citations |
| POST | `/api/v1/documents/{id}/chat/stream` | Grounded RAG answer streamed via SSE (`citations`, `delta`, `done`) |
| GET | `/api/v1/documents/{id}/study` | Fetch cached summary, flashcards, and quiz bundle |
| POST | `/api/v1/documents/{id}/summary` | Generate structured summary (`concise` / `detailed`) |
| POST | `/api/v1/documents/{id}/flashcards` | Generate active-recall flashcards (`count`, optional `topic`) |
| POST | `/api/v1/documents/{id}/quiz` | Generate multiple-choice quiz (`count`, `difficulty`, optional `topic`) |

## Roadmap

- [x] Phase 1: Scaffolding, CORS, env config
- [x] Phase 2: Upload UI, parsing, chunking, embeddings, FAISS
- [x] Phase 3: RAG chat (streaming answers + page citations)
- [x] Phase 4: Summaries, flashcards, quizzes (structured JSON output)
- [x] Phase 5: Dockerfiles + `render.yaml`
