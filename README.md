# ModelCraft - Agentic Data Model Architect

ModelCraft is a demo-only, observable, human-governed platform for profiling a synthetic Epicor-style ERP database and generating trustworthy dimensional models and T-SQL assets.

The complete product requirements, architecture, workflow design, implementation phases, and build contract are maintained in [AGENTIC_DATA_MODEL_ARCHITECT.md](docs/AGENTIC_DATA_MODEL_ARCHITECT.md).

## Repository layout

- `backend/` - FastAPI, LangGraph, DuckDB profiling, SQLite persistence, and validation services
- `frontend/` - Next.js application and React Flow workflow/model canvases
- `docs/` - Product specifications and technical documentation
- `scripts/` - Development and operational utilities

## Planned stack

- Frontend: Next.js, React, TypeScript, Tailwind CSS, React Flow
- Backend: Python 3.11+, FastAPI, LangGraph, Pydantic, SQLAlchemy
- Embedded sample source: DuckDB with 47 `Erp` tables and 2 `Ice` metadata tables
- Application metadata store: SQLite
- Generated output dialect: SQL Server T-SQL

## Demo scope

- Priority 1 core P2P and inventory: 16 `Erp` tables
- Priority 1 + 2 extended operations: 35 `Erp` tables
- Full sample ERP schema: 47 `Erp` tables
- Optional semantic enrichment from `Ice.TableAttribute` and `Ice.ColumnAttribute`

Generated T-SQL is never executed against a live SQL Server instance in the demo.

## Status

Phases 0-2 provide the local application foundation, a dashboard and workflow workspace, deterministic Epicor sample data, persisted projects/runs/artifacts, and a real SSE-driven LangGraph workflow. The workspace includes a scope configurator, recent-run restoration, a conditional Ice-metadata discovery path, and node/edge inspectors with artifact downloads. Profiling, key/relationship analysis, dimensional modeling, and HITL approval are later-phase work.

## Local development

Install `uv` and Node.js dependencies, then seed the sample database:

```bash
uv sync --project backend
cd frontend
npm install
cd ..
uv run --project backend python scripts/seed_demo.py
```

Run the backend in one terminal:

```bash
uv run --project backend uvicorn app.main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

Run the frontend in a second terminal:

```bash
cd frontend
npm run dev
```

Open `http://localhost:3000`. The frontend reports the FastAPI health state from `NEXT_PUBLIC_API_BASE_URL`, defaulting to `http://127.0.0.1:8000`.
You may also run both services with `./scripts/dev.sh`. To regenerate the deterministic sample data, use the UI's **Reseed sample data** action or rerun the seed command.

## Phase 2 API surface

- `GET /api/sample-erp/catalog` and `POST /api/sample-erp/reseed`
- `POST /api/projects`, `GET /api/projects`, and `PUT /api/projects/{id}/scope`
- `POST /api/projects/{id}/runs`, `GET /api/runs/{id}`, and `GET /api/runs/{id}/events` (SSE)
- `GET /api/runs?limit=5` for recent dashboard runs
``- `GET /api/runs/{id}/workflow` and `GET /api/runs/{id}/artifacts`
- `GET /api/artifacts/{id}` and `GET /api/artifacts/{id}/download`

Run backend checks:

```bash
cd backend
uv run pytest
uv run ruff check .
```
