# ModelCraft - Agentic Data Model Architect

ModelCraft is a demo-only, observable, human-governed platform for profiling a synthetic Epicor-style ERP database and generating trustworthy dimensional models and T-SQL assets.

The complete product requirements, architecture, workflow design, implementation phases, and build contract are maintained in [AGENTIC_DATA_MODEL_ARCHITECT.md](docs/AGENTIC_DATA_MODEL_ARCHITECT.md).

Link to the Application -- https://agentic-data-modelling.vercel.app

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

Phases 0 through 8 are complete. Phase 2's DuckDB seed, persistence, APIs, and SSE workflow were implemented before the Phase 1 workspace, then Phase 1 was integrated against those contracts. That ordering caused no persistence or API incompatibility: the UI consumes the persisted project, run, workflow, event, and artifact endpoints. Integration added the recent-runs endpoint and aligned the backend graph, frontend canvas, and tests around the conditional Ice-metadata branch.

The current workspace includes the dashboard, scope configurator, recent-run restoration, node/edge inspectors, artifact downloads, and a searchable Source Explorer. Phase 3 performs read-only DuckDB metadata discovery and exact column/table profiling, persists `metadata_catalog.json`, `table_profiles.json`, and `table_classification.json`, and retains zero-row tables as `empty_but_relevant`. Phase 4 discovers minimal candidate keys with grouped SQL/null evidence, verifies relationships with SQL overlap/cardinality checks, and reports optionality, missing releases, and orphan receipt/invoice details. Findings without verified in-scope evidence are not presented as zero. Phase 5 classifies table grains using verified keys and relationship evidence, then persists separate fact and conformed-dimension proposals in `table_grains.json` and `dimensional_model.json`. Screen 8 displays the model constellation, measures, keys, SCD choices, date roles, lineage, and warnings. Phase 6 runs read-only DuckDB join simulations, persists `join_validation_report.json`, and pauses high-risk cross-fact fan-out at a durable LangGraph approval checkpoint. Screens 5 and 9 expose the approval decision, audit history, join evidence, and measured fan-out. Approve, reject-and-re-evaluate, choose-alternative, and cancel actions are backed by persisted APIs. Resume does not rerun completed upstream modeling nodes. Phase 7 generates versioned T-SQL, model documentation, and source-to-target mapping after approval; `sqlglot` statically parses T-SQL while independent, read-only DuckDB checks reconcile source grain and measures. Screen 10 provides Monaco editing, SQL validation, individual downloads, and ZIP export. Phase 8 adds bounded workflow and per-query DuckDB timeouts, persisted active-run cancellation, checkpoint-based failed-node retry limits, paginated replay history, and SSE reconnection from event cursors; the workflow screen exposes cancel and retry actions. Optional child absences remain preserved; warehouse objects are still proposals only, and no generated T-SQL is claimed as executed against SQL Server.

## Local development

Install `uv` and Node.js dependencies, then seed the sample database:

```bash
uv sync --project backend --group dev
cd frontend
npm ci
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

## Deployment

### Free deployment: Vercel frontend + Oracle Always Free backend

The frontend is a Next.js app and can run on [Vercel Hobby](https://vercel.com/docs/plans/hobby) for personal, non-commercial use. The backend must stay as one long-running process: it runs asynchronous workflows, serves SSE streams, and persists LangGraph checkpoints and application metadata in SQLite alongside the sample DuckDB file. Vercel Functions and free web hosts with ephemeral filesystems do not meet those persistence/runtime requirements.

The repository includes a Docker Compose deployment at `deploy/oracle/`. It runs the API and Caddy reverse proxy on an Oracle VM, keeps both databases in a persistent Docker volume, and provisions HTTPS automatically with Caddy. Oracle's [Always Free compute and storage](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) depend on account eligibility and regional capacity; this is a free-tier option, not a service guarantee.

#### 1. Create the Oracle VM and hostname

1. Create an Oracle Cloud account and launch an Ubuntu VM in your home region using an **Always Free eligible** shape. Keep compute within the Always Free allowance and the boot volume within the 200 GB total free block-storage allowance. Capacity may not be available in every region.
2. Give the VM a public IPv4 address. In the VM's VCN security list or network security group, allow inbound TCP ports **80** and **443**, and allow SSH (**22**) only from your own IP. Do not open port 8000; the API is only exposed through Caddy.
3. Create a [free DuckDNS hostname](https://www.duckdns.org/) and point it to the VM's public IPv4 address. Caddy uses that hostname to obtain and renew a public TLS certificate. Keep ports 80 and 443 reachable for certificate validation and normal HTTPS traffic.
4. Install Docker Engine and the Docker Compose plugin on the VM using [Docker's official Ubuntu instructions](https://docs.docker.com/engine/install/ubuntu/).

#### 2. Start the backend

From a clone of this repository on the VM:

```bash
cd deploy/oracle
cp .env.example .env
```

Edit `.env`: set `API_DOMAIN` to the DuckDNS hostname. The example already allows the production frontend origin `https://agentic-data-modelling.vercel.app`. Then start the API and HTTPS proxy:

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f caddy api
```

Caddy obtains a certificate after the hostname resolves to the VM and ports 80/443 are reachable. Check `https://<API_DOMAIN>/api/health`. Seed the DuckDB sample once:

```bash
curl --fail --show-error --request POST "https://<API_DOMAIN>/api/sample-erp/reseed"
```

SQLite state/checkpoints and `epicor_sample.duckdb` live in the `modelcraft-data` Docker volume. Keep one API container/replica because active-run cancellation is coordinated in-process. Back up this volume before replacing the VM or its boot disk.

#### 3. Deploy the frontend to Vercel

1. Import `VikasKalisetty/agentic-data-model-architect` from GitHub into Vercel and set **Root Directory** to `frontend`. Use the Next.js preset, `npm ci` for install, and `npm run build` for build. Keep `main` as the production branch and leave the Git integration's production deployments enabled. Vercel will then build and publish each push to `main`; pushes to other branches create preview deployments.
2. Add `NEXT_PUBLIC_API_BASE_URL=https://<API_DOMAIN>` to the Vercel project's production environment variables. This value is embedded at build time, so redeploy after changing it.
3. If the Vercel production origin changes, update `CORS_ORIGINS` in `deploy/oracle/.env` to a JSON array containing that exact origin, then apply it:

   ```bash
   docker compose up -d
   ```

4. Open the Vercel site and verify the backend health badge, sample catalog, a workflow run, and its live event stream.

#### Security and free-tier limits

This demo API has no user authentication. CORS only controls browser access from origins; it does not prevent direct API requests. Anyone who can reach the API hostname can call its write endpoints, including workflow creation and sample reseeding. Use this public deployment only with the synthetic sample data and for a personal demo; add an authentication/access-control layer before sharing it broadly. Vercel Hobby is restricted to personal, non-commercial use. A free Vercel hostname and DuckDNS hostname avoid buying a domain, but free compute availability, provider terms, and quotas can change.

## Current API surface

- `GET /api/sample-erp/catalog` and `POST /api/sample-erp/reseed`
- `POST /api/projects`, `GET /api/projects`, and `PUT /api/projects/{id}/scope`
- `POST /api/projects/{id}/runs`, `GET /api/runs/{id}`, and `GET /api/runs/{id}/events` (SSE)
- `GET /api/runs/{id}/history` (paginated replay), `POST /api/runs/{id}/cancel`, and `POST /api/runs/{id}/nodes/{node_id}/retry`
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
