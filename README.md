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

Phases 0 through 6 are complete. Phase 2's DuckDB seed, persistence, APIs, and SSE workflow were implemented before the Phase 1 workspace, then Phase 1 was integrated against those contracts. That ordering caused no persistence or API incompatibility: the UI consumes the persisted project, run, workflow, event, and artifact endpoints. Integration added the recent-runs endpoint and aligned the backend graph, frontend canvas, and tests around the conditional Ice-metadata branch.

The current workspace includes the dashboard, scope configurator, recent-run restoration, node/edge inspectors, artifact downloads, and a searchable Source Explorer. Phase 3 performs read-only DuckDB metadata discovery and exact column/table profiling, persists `metadata_catalog.json`, `table_profiles.json`, and `table_classification.json`, and retains zero-row tables as `empty_but_relevant`. Phase 4 discovers minimal candidate keys with grouped SQL/null evidence, verifies relationships with SQL overlap/cardinality checks, and reports optionality, missing releases, and orphan receipt/invoice details. Findings without verified in-scope evidence are not presented as zero. Phase 5 classifies table grains using verified keys and relationship evidence, then persists separate fact and conformed-dimension proposals in `table_grains.json` and `dimensional_model.json`. Screen 8 displays the model constellation, measures, keys, SCD choices, date roles, lineage, and warnings. Phase 6 runs read-only DuckDB join simulations, persists `join_validation_report.json`, and pauses high-risk cross-fact fan-out at a durable LangGraph approval checkpoint. Screens 5 and 9 expose the approval decision, audit history, join evidence, and measured fan-out. Approve, reject-and-re-evaluate, choose-alternative, and cancel actions are backed by persisted APIs. Resume does not rerun completed upstream modeling nodes. Optional child absences remain preserved; warehouse objects are still proposals only, and no generated T-SQL is claimed as executed against SQL Server.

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

## Current API surface

- `GET /api/sample-erp/catalog` and `POST /api/sample-erp/reseed`
- `POST /api/projects`, `GET /api/projects`, and `PUT /api/projects/{id}/scope`
- `POST /api/projects/{id}/runs`, `GET /api/runs/{id}`, and `GET /api/runs/{id}/events` (SSE)
- `GET /api/runs?limit=5` for recent dashboard runs
- `GET /api/runs/{id}/workflow` and `GET /api/runs/{id}/artifacts`
- `GET /api/artifacts/{id}` and `GET /api/artifacts/{id}/download`

Completed runs persist scope validation, metadata catalog, table profile, classification, candidate keys, relationship graph, relationship completeness, table grains, dimensional model, and workflow manifest artifacts. The Source Explorer, Keys & Relationships, and Dimensional Model screens read these versioned run artifacts to show observed nulls, distinct counts, min/max, sample values, duplicate patterns, SQL key evidence, verified joins, completeness findings, fact grains, conformed dimensions, and source lineage.

Run backend checks:

```bash
cd backend
uv run pytest
uv run ruff check .
```
