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

Phase 0 foundation is initialized. Implementation continues through the phases and definition of done in the project specification.

## Local development

Install `uv` and Node.js dependencies, then run:

```bash
cd backend
uv sync
uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`. The frontend reports the FastAPI health state from `NEXT_PUBLIC_API_BASE_URL`, defaulting to `http://127.0.0.1:8000`.

Run backend checks:

```bash
cd backend
uv run pytest
uv run ruff check .
```
