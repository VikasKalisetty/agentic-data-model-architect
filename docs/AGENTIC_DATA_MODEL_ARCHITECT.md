# Agentic Data Model Architect
## Product Requirements, Architecture & Build Specification (Sample Epicor ERP Edition)

**Document purpose:** This is the single source of truth for building the Agentic Data Model Architect in VS Code (using Antigravity / Codex). Treat it as the product blueprint and implementation contract. Build a working application with real deterministic SQL profiling and LangGraph orchestration—not a static mock-up.

**Working product name:** ModelCraft — Agentic Data Model Architect  
**Execution mode:** Standalone Sample ERP Demonstration (Local DuckDB; no live external database connection required)  
**Primary use case:** Discover, validate, and transform a realistic Epicor-style ERP backend schema (`Erp.*` + `Ice.*` metadata tables) into trustworthy dimensional models using observable, explainable, human-governed agent workflows.

---

# 1. Product vision

Build an agentic data-engineering platform that inspects an embedded Epicor-style sample ERP database, discovers its schema, metadata descriptions, and data characteristics, identifies minimal business keys and relationships, understands table grain and optionality, proposes dimensional models, validates joins against fan-out and grain loss, and generates executable SQL Server / T-SQL assets.

**Scope clarification (Demo-Only Sample Data):**
- This project uses **only deterministic sample data** modeled after Epicor ERP backend tables (`Erp` schema + `Ice` metadata schema).
- It is **not connected to any live external database** for now, as it is built solely for demonstration and portfolio evaluation.
- Even though the source data is synthetic sample data, **agent execution must be real**: profiling, uniqueness/minimality checks, referential match rates, fan-out validation, and LangGraph HITL checkpoint/resume must run deterministically against the embedded local DuckDB database—never hardcoded fake UI progress bars.

The product must make the work visible. A user should be able to watch a BPMN-inspired workflow of connected agents execute, inspect the input and output artifact of every agent, understand why decisions were made, and intervene only when a material/high-risk ambiguity requires human approval.

This is not:
- A chatbot that merely answers database questions.
- A static ER diagram generator.
- An LLM that invents SQL without validating it.
- A UI animation pretending agents are executing.
- A tool that blindly trusts metadata descriptions or flattens every source table into one fact table.

This is:
- An observable agentic workflow orchestration platform.
- An evidence-driven metadata and relationship discovery engine.
- A dimensional modeling assistant with explicit grain contracts.
- A data-quality and join-cardinality validation system.
- A human-governed system with persisted checkpoints, approvals, and auditability.

## Product principles

1. **Evidence before inference:** SQL profiling and deterministic checks provide evidence; LLMs interpret and recommend.
2. **Grain first:** Every proposed fact table must declare its grain before measures and joins are designed.
3. **Minimal business-relevant keys:** Discover the smallest valid key combination, not arbitrary unique supersets or system GUIDs (like `SysRowID`).
4. **No blind trust in metadata:** `Ice.TableAttribute`, `Ice.ColumnAttribute`, and declared constraints are evidence and semantic hints, not unquestionable truth.
5. **No silent fan-out:** Validate join cardinality and grain preservation before approving a model.
6. **Optional relationships are valid:** Missing child records do not automatically invalidate parent records.
7. **Facts remain at their own grain:** Avoid direct joins between raw fact tables (e.g., PO releases vs. receipts vs. AP invoices).
8. **Human intervention is exceptional:** Routine work proceeds autonomously; material ambiguity pauses only the affected path.
9. **Every agent produces artifacts:** Downstream agents consume structured, versioned outputs.
10. **Explainability:** Show what the agent did, what evidence it used, what it concluded, and what it passed forward.

---

# 2. Target users and demonstration objective

Primary audience:
- AI Product Managers and Technical Product Managers.
- Data platform and analytics engineering professionals.
- Data architects and BI/data engineering teams.
- Interviewers and portfolio reviewers evaluating the product's technical and product thinking.

The application should be compelling in a zero-setup live demonstration. A reviewer should be able to:
1. Open the application and understand its purpose quickly.
2. Launch a preconfigured Epicor ERP sample run (choosing Priority 1 Core, Priority 1+2 Extended, or Full 47-table ERP scope) without configuring any external database credentials.
3. Watch a real LangGraph workflow graph progress through agents via SSE.
4. Click any agent node or connecting edge and inspect its inputs, outputs, SQL queries, execution details, and logs.
5. Encounter a meaningful decision gateway and HITL checkpoint, approve or select an alternative, and watch execution resume from the saved checkpoint.
6. Explore discovered keys, relationships, `Ice.*` descriptions, table grains, and dimensional models.
7. Inspect generated T-SQL assets and download the output package.

Always clearly label the workspace as **Sample ERP Demo Mode** and clearly distinguish **Generated T-SQL** from queries executed locally against the embedded sample dataset.

---

# 3. Recommended technology stack

## Frontend

- Next.js (App Router) + React + TypeScript.
- Deploy frontend on Vercel.
- Tailwind CSS.
- shadcn/ui for consistent enterprise components.
- React Flow (`@xyflow/react`) for the workflow canvas and data-model graph.
- TanStack Table for table/column explorers.
- Monaco Editor for T-SQL and JSON inspection.
- Recharts for profiling and validation charts.
- Lucide icons.
- Zod for frontend validation and typed API payload validation.

## Backend

- Python 3.11+.
- FastAPI.
- LangGraph for agent orchestration, conditional routing, durable checkpointing, retries, and HITL interrupts.
- Pydantic for contracts and state schemas.
- **DuckDB** as the embedded local sample ERP database engine hosting the `Erp` (47 tables) and `Ice` (2 metadata tables) schemas.
- **T-SQL (SQL Server dialect)** as the target output dialect generated by the SQL Generation Agent (matching a real Epicor SQL Server warehouse target).
- SQLite (via SQLAlchemy/Alembic or LangGraph SQLite checkpointer) for application metadata, workflow runs, artifacts, and HITL approvals.
- SSE (Server-Sent Events) for streaming workflow events to the frontend.

> **Important separation:** Never confuse the application metadata store (`app_state.db` in SQLite) with the embedded sample source ERP database (`epicor_sample.duckdb` in DuckDB). Keep source-adapter interfaces clean so a live SQL Server connector could be added in a future phase without rewriting agent logic.

## Persistence

Persist at least:
- Projects and selected sample dataset scopes (priority tiers, modules, table filters, `Ice.*` toggle).
- Workflow definitions and versions.
- Workflow runs and node execution states.
- Agent inputs, outputs, and artifact metadata.
- Approval requests and human decisions.
- Validation findings.
- Generated model metadata and T-SQL assets.
- Audit events.

## Deployment

- Frontend: Vercel.
- Python FastAPI / LangGraph backend: deploy separately on a Python-capable service or container host (or run locally alongside Next.js for demos).
- Do not put long-running LangGraph workflows inside ordinary Vercel serverless API routes.
- Configure frontend API base URL through environment variables (`NEXT_PUBLIC_API_BASE_URL`).
- Use SSE-compatible hosting and timeouts suitable for workflow streams.
- Provide clear local development instructions for running frontend, backend, and sample database seeding.

---

# 4. Visual design and UX direction

Use the following defaults unless changed during development:
- Dark enterprise AI workspace.
- Near-black/navy canvas, neutral dark panels, electric-blue primary accent.
- Teal/green for successful validation, amber for warnings/HITL, red for failures.
- Clean typography, restrained borders, clear spacing.
- Desktop-first because the workflow canvas and schema diagrams need space; responsive tablet/mobile views should remain usable.
- Application dashboard as the default landing page, not a marketing landing page.

The interface should feel like a mature enterprise data platform, not a generic chatbot.

## Main application navigation

Persistent left navigation:
1. Overview
2. Projects & Scope
3. Workflow Runs
4. Source Explorer
5. Relationships
6. Dimensional Models
7. SQL & Exports
8. Settings

Top bar:
- Current project & selected scope preset (e.g., *Epicor P1 Core — 16 Tables*).
- Environment badge: `Sample ERP Mode (Local DuckDB)`.
- Workflow run selector/history.
- Sample dataset status badge (e.g., `47 Erp + 2 Ice Tables Ready`).

## Core screens

### Screen 1 — Overview / project dashboard

Show:
- Start New Run / Launch P1 Core Demo.
- Configure Sample ERP Scope.
- Recent projects and runs.
- Total tables in scope vs. profiled tables.
- Candidate keys validated.
- Relationships discovered.
- Fact/dimension models generated.
- Open HITL approvals.
- Recent warnings and failed runs.

All metrics must be derived from backend state.

### Screen 2 — Sample ERP scope & project setup

Replace traditional live DB credential screens with a **Sample ERP Dataset & Scope Configurator**:
- Create project and name it.
- Select **Scope Preset** based on the Epicor table priority tiers:
  - **Priority 1 — Core P2P & Inventory (16 `Erp` tables):** Fast, focused end-to-end demo (`POHeader`, `PODetail`, `PORel`, `Vendor`, `RcvHead`, `RcvDtl`, `APInvHed`, `APInvDtl`, `Part`, `PartPlant`, `PartWhse`, `PartBin`, `PartTran`, `Plant`, `Warehse`, `WhseBin`).
  - **Priority 1 + 2 — Extended Operations (35 `Erp` tables):** Adds supplier-part pricing, costing, planning, lots/serials, quality (`DMRHead`, `DMRActn`, `NonConf`), and AP distributions.
  - **Full Sample ERP Schema (All 47 `Erp` tables):** Includes Priority 3 requisitions, BOM/engineering (`PartRev`, `PartMtl`), payments (`CheckHed`), and reference master tables.
  - **Custom Selection:** Filter by Module (`Purchasing`, `Receiving`, `Accounts Payable`, `Inventory`, `Master Data`, `Costing`, `Planning`, `Warehouse`, `Quality`, `Procurement`, `Engineering`) or pick individual tables.
- Toggle **Semantic Metadata Enrichment**: Include/exclude `Ice.TableAttribute` and `Ice.ColumnAttribute` during discovery so reviewers can even see how metadata descriptions assist classification and key ranking.
- Optionally supply business context, target focus area (default: Procure-to-Pay & Inventory Analytics), KPIs, and business questions.
- Select modeling preference (`Star Schema`, `Fact Constellation`, or `Let Agent Recommend`).
- One-click **Reseed Sample Data** utility (for resetting the local DuckDB dataset if needed) and **Start Discovery Run**.

### Screen 3 — Workflow Orchestration Canvas (the signature feature)

This is the most important screen.

Build a large interactive React Flow canvas inspired by BPMN. It must be a real representation of the backend LangGraph workflow, not a decorative animation.

Show:
- Start/end events.
- Agent/task nodes.
- Decision gateways.
- Parallel gateways.
- Human approval tasks.
- Retry/loop paths.
- Directional edges with labels.
- Node and edge execution states.
- Live progress and current active node.
- Workflow-level status: `queued`, `running`, `waiting_for_approval`, `partially_blocked`, `completed`, `failed`, `cancelled`.
- Zoom, pan, fit-to-view, minimap, selection, and node inspection.
- Optional layout toggle: horizontal/vertical.
- A legend explaining node types and statuses.

Node states:
- Not started, Queued, Running, Completed, Warning, Waiting for approval, Failed, Skipped, Cancelled.

Edge states:
- Inactive, Active/in progress, Completed data handoff, Blocked, Conditional branch selected / not selected.

Each edge should be clickable to inspect the artifact/contract passed from the upstream node to the downstream node. All status updates must come from backend SSE events.

### Screen 4 — Agent inspector panel

Clicking a node opens a right-side inspector drawer without losing canvas context.

Tabs:
- **Input:** Upstream artifact(s), input schema and values, configuration/context, dependency status, artifact versions and provenance.
- **Output:** Human-readable summary, structured output viewer, raw JSON view, validation results, download artifact action, artifact ID/version/timestamp/producer.
- **Execution:** Agent purpose, actions performed, DuckDB SQL statements executed, deterministic checks, concise LLM decision summary (no hidden chain-of-thought), confidence/evidence and rationale, duration, retries, and token usage if applicable.
- **Logs:** Timestamped events, warnings/errors, retry history, state transitions.

### Screen 5 — Human approval center

Show pending approval cards and approval detail view:
- Pause reason and risk level.
- Affected node and blocked downstream nodes.
- Decision required and proposed action.
- Evidence and supporting SQL/profiling metrics.
- Alternatives and impact of approval/rejection.
- Approver, timestamp, and comment.
- Actions: Approve, Reject & re-evaluate, Choose alternative, or Cancel run.

Approvals must be genuine backend actions backed by LangGraph checkpoints. The UI must not optimistically claim that a workflow has resumed before the backend confirms it.

### Screen 6 — Source explorer and profiling

Show:
- `Erp` tables and `Ice` metadata tables (with Priority badge and Module badge).
- Table description from `Ice.TableAttribute` and column descriptions from `Ice.ColumnAttribute`.
- Column data types, row counts, null counts/percentages, distinct counts, min/max, and sample values.
- Declared constraints vs. observed uniqueness.
- Table classification: `active_relevant`, `empty_but_relevant`, `possibly_irrelevant`, `uncertain`.
- Search, filtering by Module/Priority/Classification, and sorting.
- Individual table detail drawer.

Do not discard a zero-row table (e.g., `Erp.SerialNo` or `Erp.WhseGroup`) solely because it is empty. Preserve metadata and mark it `empty_but_relevant`.

### Screen 7 — Keys and relationships

Show:
- Candidate keys and minimality evidence (showing why `SysRowID` or supersets were rejected).
- Declared keys vs. observed unique keys vs. minimal business keys.
- Parent/child relationships and cardinality (`1:1`, `1:N`, `N:1`, `M:N`).
- Referential match percentage, parents without children, and orphan child records.
- Optionality classification (`mandatory`, `optional`, `conditional`, `unknown`).
- Confidence, evidence, and interactive relationship graph (filterable by Module/Priority to avoid visual clutter).

### Screen 8 — Dimensional model workspace

Show:
- Fact tables and conformed dimension tables.
- Declared grain for each fact table.
- Measures, surrogate keys, and retained source business keys.
- SCD strategy (`Type 1` / `Type 2`).
- Role-playing dimensions (e.g., `dim_date` for Order Date, Due Date, Receipt Date, Invoice Date) and bridge tables where required.
- Star / fact constellation canvas.
- Source-to-target lineage and model warnings.

### Screen 9 — Join and model validation

Show:
- Parent uniqueness checks.
- Child match rates.
- Row counts before/after join.
- Distinct grain-key counts before/after.
- Fan-out ratio (`joined_row_count / input_row_count`).
- Duplicate key groups, unmatched records, M:N warnings, and measure reconciliation.
- Validation status and supporting evidence.

A fan-out ratio above 1 is a signal, not automatic proof of an error—interpret it against the intended grain and join cardinality.

### Screen 10 — SQL & exports

Use Monaco Editor for:
- Generated **T-SQL DDL** (`create_tables.sql`).
- Generated **T-SQL Transformations** (`transformations.sql`).
- Validation SQL (`validation_checks.sql`).
- Data dictionary / model documentation (`model_documentation.md`).
- Source-to-target mapping (`source_to_target_mapping.json`).

Allow copy/download of individual files and a ZIP bundle. Clearly badge T-SQL files as **Generated T-SQL (Not Executed on Live SQL Server)** alongside local validation status.

---

# 5. Agentic workflow design

Use LangGraph as the execution engine. React Flow is only the visual representation.

Workflow nodes:
1. Start / Sample ERP Scope Validation.
2. Metadata Discovery Agent (reads DuckDB `Erp` catalog + `Ice.TableAttribute` & `Ice.ColumnAttribute`).
3. Table Profiling Agent.
4. Table Classification Agent.
5. Business Context & Requirement Mapping Agent (optional input; may be skipped if no requirements are supplied).
6. Candidate Key Discovery Agent.
7. Relationship Intelligence Agent.
8. Relationship Completeness & Optionality Analysis.
9. Grain Classification Agent.
10. Dimensional Modeling Agent.
11. Join Cardinality & Fan-out Validation Agent.
12. Model Review / Policy Gateway (routes to HITL when high-risk ambiguity exists).
13. SQL Generation Agent (T-SQL).
14. SQL Validation Agent (static T-SQL syntax/lint checks + deterministic DuckDB grain/reconciliation verification).
15. Final Model Packaging / End Event.

The graph must support conditional branches, parallel execution where safe, retries, skipped nodes, failure handling, and HITL interrupts.

## Agent responsibilities and contracts

### 1. Metadata Discovery Agent
- Inspect DuckDB information schema / catalog for selected `Erp.*` tables, columns, types, declared PK/FK/unique constraints, and exact row counts.
- When semantic enrichment is enabled, ingest `Ice.TableAttribute` and `Ice.ColumnAttribute` to attach business descriptions, module tags, priority tiers, and system-column hints.
- Output artifact: `metadata_catalog.json`.

### 2. Table Profiling Agent
- Profile nulls, distinct counts, min/max, duplicate patterns, and bounded sample values using deterministic SQL against DuckDB.
- Output artifact: `table_profiles.json`.

### 3. Table Classification Agent
- Classify each `Erp` table as: `active_relevant`, `empty_but_relevant`, `possibly_irrelevant`, or `uncertain`.
- Use both profiling data and `Ice.TableAttribute` descriptions. Never permanently discard empty or uncertain tables.
- Output artifact: `table_classification.json`.

### 4. Business Context & Requirement Mapping Agent
- Map optional user-supplied KPIs (e.g., OTIF, Spend by Vendor, PPV, Receipt-to-Invoice variance, Inventory On-Hand Valuation) and questions to `Erp` tables/columns using `Ice.ColumnAttribute` hints.
- If no user requirements are supplied, run in discovery-driven mode and document assumptions.
- Output artifact: `business_context_map.json`.

### 5. Candidate Key Discovery Agent
- Distinguish: Declared database keys, Observed unique keys, System/technical keys (e.g., `SysRowID`), Business keys, and Warehouse surrogate keys.
- Algorithm:
  1. Combine column semantics, `Ice.ColumnAttribute` descriptions, naming conventions (`Company`, `*Num`, `*Line`, `*Code`, `*ID`), and sample values to propose bounded candidate identifiers (max composite width configurable, default 5).
  2. Test uniqueness and nullability across the full sample table in DuckDB using `GROUP BY ... HAVING COUNT(*) > 1` (never `COUNT(DISTINCT CONCAT(...))`).
  3. Test minimality via subset / backward elimination—drop any column whose removal preserves uniqueness.
  4. Penalize/exclude opaque technical columns like `SysRowID` as primary business keys even though they are unique.
  5. Store evidence, SQL query, row count, duplicate count, null count, and discovery rationale.
- Output artifact: `candidate_keys.json`.

### 6. Relationship Intelligence Agent
- Infer parent/child relationships using discovered keys, `Ice.ColumnAttribute` context, value-overlap SQL tests, and cardinality checks (`1:1`, `1:N`, `N:1`, `M:N`).
- Never assume a relationship merely because column names match—prove referential overlap via SQL.
- Output artifact: `relationship_graph.json`.

### 7. Relationship Completeness & Optionality Analysis
- Determine whether child records are `mandatory`, `optional`, `conditional`, or `unknown`.
- Measure child-to-parent match rates, parent records with no children (e.g., `PODetail` rows with no `PORel` or `RcvDtl`), and orphan child records.
- Recommend safe non-destructive modeling strategies.
- Output artifact: `relationship_completeness.json`.

### 8. Grain Classification Agent
- Define the explicit grain of each transactional and master table (e.g., Header vs. Line vs. Release vs. Receipt Line vs. Invoice Line vs. Inventory Transaction vs. Bin Snapshot).
- Detect incompatible grains and independent child business processes.
- Output artifact: `table_grains.json`.

### 9. Dimensional Modeling Agent
- Define fact processes and explicit grain before selecting measures.
- Propose fact tables, conformed dimensions, SCD Type 1/2 strategies, role-playing dates, and degenerate dimensions.
- Preserve source business keys while generating warehouse surrogate keys.
- Avoid combining unrelated processes into one mega-fact.
- Output artifact: `dimensional_model.json`.

### 10. Join Cardinality & Fan-out Validation Agent
- Run deterministic SQL join simulations on DuckDB for every proposed join before approving SQL generation.
- Check parent uniqueness, expected cardinality, matched/unmatched rows, before/after row counts, distinct grain-key counts, and fan-out ratio (`joined_row_count / input_row_count`).
- Flag duplicate multiplication, M:N joins, or cross-fact fan-out (e.g., joining `PORel` directly to `RcvDtl` or `APInvDtl`) and route high-risk findings to HITL.
- Output artifact: `join_validation_report.json`.

### 11. SQL Generation Agent
- Generate SQL Server / T-SQL DDL and transformation scripts (`CREATE TABLE`, surrogate keys, safe joins, declared grain comments, CTEs for common-grain fact reconciliation).
- Output artifacts: `create_tables.sql`, `transformations.sql`, `model_documentation.md`, `source_to_target_mapping.json`.

### 12. SQL Validation Agent
- Perform static T-SQL parsing/linting (e.g., `sqlglot` with `tsql` dialect) to verify syntax, column completeness, and absence of unsafe patterns (`SELECT *`, destructive drops).
- Run equivalent deterministic reconciliation queries in DuckDB to validate row counts and measure totals against the sample data.
- Clearly report static T-SQL validation status separately from local DuckDB reconciliation checks.
- Output artifact: `sql_validation_report.json`.

---

# 6. Key data-engineering rules and Epicor modeling examples

## 6.1 Epicor P2P & Inventory hierarchy examples

Core multi-grain hierarchies to discover and protect:

| Table (`Erp.*`) | Grain | Expected Minimal Business Key |
|---|---|---|
| `Erp.POHeader` | One row per purchase order | `Company + PONum` |
| `Erp.PODetail` | One row per PO line | `Company + PONum + POLine` |
| `Erp.PORel` | One row per PO line release | `Company + PONum + POLine + PORelNum` |
| `Erp.RcvHead` | One row per receipt header | `Company + VendorNum + PurPoint + PackSlip` |
| `Erp.RcvDtl` | One row per receipt line | `Company + VendorNum + PurPoint + PackSlip + PackLine` |
| `Erp.APInvHed` | One row per supplier invoice header | `Company + VendorNum + InvoiceNum` |
| `Erp.APInvDtl` | One row per supplier invoice line | `Company + VendorNum + InvoiceNum + InvoiceLine` |
| `Erp.PartBin` | One row per part/bin/lot/dimension balance | `Company + PartNum + WarehouseCode + BinNum + LotNum + DimCode` |
| `Erp.PartTran` | One row per inventory transaction | `Company + SysDate + SysTime + TranNum` (or `Company + TranNum`) |

The agents must **discover and verify** these keys from SQL evidence rather than hardcode them.

## 6.2 Missing release records & optionality

Example seeded scenario:
- PO 1001 has header, detail lines, and multiple releases.
- PO 1002 has header and detail lines, but **no `PORel` records**.
- PO 1003 has releases for line 1, none for line 2.

Rules:
- Never fabricate `PORel` records or drop `PODetail` rows via an inner join.
- Warn that a `LEFT JOIN` from `PODetail` to `PORel` produces mixed-grain output (released lines at release grain; unreleased lines at line grain).
- Prefer separate facts at their native grains (`fct_purchase_order_line`, `fct_purchase_order_release`).

## 6.3 Separate facts and conformed dimensions

Preferred Procure-to-Pay & Inventory constellation:
- **Facts:**
  - `fct_purchase_order_line` (grain: one PO line)
  - `fct_purchase_order_release` (grain: one PO release)
  - `fct_purchase_receipt` (grain: one receipt line)
  - `fct_ap_invoice_line` (grain: one AP invoice line)
  - `fct_inventory_transaction` (grain: one `PartTran` movement)
  - `fct_inventory_bin_snapshot` (grain: one `PartBin` balance record)
- **Conformed Dimensions:**
  - `dim_vendor`, `dim_part`, `dim_plant`, `dim_warehouse`, `dim_whse_bin`, `dim_buyer`, `dim_date` (role-playing), `dim_purchase_order`.
- **No direct raw fact-to-fact joins:** For Ordered vs. Received vs. Invoiced comparisons, aggregate each fact independently to a shared grain (e.g., `Company + PONum + POLine`) before joining on conformed keys.

## 6.4 Join safety & SQL uniqueness checks

Never use `COUNT(DISTINCT CONCAT(...))` as the sole composite-key check. Always test grouped columns and null counts separately:

```sql
SELECT Company, PONum, POLine, PORelNum, COUNT(*) AS duplicate_count
FROM Erp.PORel
GROUP BY Company, PONum, POLine, PORelNum
HAVING COUNT(*) > 1;
```

---

# 7. HITL and risk-based orchestration

Human intervention should be rare and meaningful.

Three policy levels:
1. **Low risk — autonomous:** Metadata extraction, `Ice.*` catalog ingestion, profiling, clear minimal keys, validated `1:N` relationships, static T-SQL linting.
2. **Medium risk — warning and continue:** Minor orphan counts preserved safely, empty-but-relevant tables (`SerialNo`, `WhseGroup`), secondary candidate keys, non-critical anomalies.
3. **High risk — mandatory HITL:**
   - Ambiguous business key that alters grain (e.g., competing composite keys or `SysRowID` vs. business key conflict).
   - Unresolved M:N relationship or raw cross-fact join fan-out (e.g., joining `RcvDtl` directly to `PORel` or `APInvDtl` without aggregation).
   - Material optionality ambiguity affecting spend/OTIF metrics.

HITL behavior:
- Persist an approval request in SQLite and pause **only the affected branch** via LangGraph durable checkpoints.
- Mark blocked downstream nodes as `blocked` and workflow status as `waiting_for_approval` or `partially_blocked`.
- Emit an SSE `HITL_REQUIRED` event.
- Resume from the checkpoint after human approval/alternative selection without rerunning completed upstream agents.
- Record approver, timestamp, action, comment, artifact version, and resulting state.

---

# 8. Workflow graph schema and artifact contracts

Maintain a single versioned workflow definition shared between backend and frontend (no disconnected hardcoded node arrays in the UI).

- **Node definition fields:** `node_id`, `agent_type`, `display_name`, `description`, `node_type` (`start`, `agent`, `gateway`, `human_task`, `parallel_gateway`, `end`), `input_schema`, `output_schema`, `dependencies`, `retry_policy`, `timeout_seconds`, `approval_policy`, `config`.
- **Run node state fields:** `run_id`, `node_id`, `status`, `started_at`, `completed_at`, `duration_ms`, `attempt`, `input_artifact_ids`, `output_artifact_ids`, `error`, `warning_count`.
- **Artifact metadata fields:** `artifact_id`, `project_id`, `run_id`, `producer_node_id`, `artifact_type`, `version`, `schema_version`, `created_at`, `content_location`, `content_hash`, `lineage`.

Keep LangGraph state compact: pass artifact IDs and summaries in graph state while persisting full JSON/SQL artifacts to the repository.

Example workflow / HITL SSE payloads:

```json
{
  "event_id": "evt_001",
  "run_id": "run_0042",
  "node_id": "join_validation_agent",
  "event_type": "HITL_REQUIRED",
  "status": "waiting_for_approval",
  "reason_code": "CROSS_FACT_FANOUT_RISK",
  "approval_request_id": "approval_001",
  "artifact_ids": ["artifact_019"],
  "blocked_downstream_nodes": [
    "sql_generation_agent",
    "sql_validation_agent"
  ],
  "timestamp": "2026-12-05T14:00:00Z"
}
```

---

# 9. API design

## Projects & sample ERP scope
- `POST /api/projects`
- `GET /api/projects`
- `GET /api/projects/{project_id}`
- `PUT /api/projects/{project_id}/scope` (update priority preset, modules, table list, and `Ice.*` toggle)
- `POST /api/sample-erp/reseed` (rebuild deterministic DuckDB sample database)
- `GET /api/sample-erp/catalog` (list all 47 `Erp` + 2 `Ice` tables with priority, module, row count, and descriptions)
- `GET /api/projects/{project_id}/sources/tables`
- `GET /api/projects/{project_id}/sources/tables/{table_name}`

## Workflow
- `POST /api/projects/{project_id}/runs`
- `GET /api/runs/{run_id}`
- `GET /api/runs/{run_id}/workflow`
- `GET /api/runs/{run_id}/events` (SSE)
- `GET /api/runs/{run_id}/history` (paginated persisted event replay)
- `POST /api/runs/{run_id}/cancel`
- `POST /api/runs/{run_id}/nodes/{node_id}/retry`

## Artifacts
- `GET /api/runs/{run_id}/artifacts`
- `GET /api/artifacts/{artifact_id}`
- `GET /api/artifacts/{artifact_id}/download`

## HITL
- `GET /api/approvals`
- `GET /api/approvals/{approval_id}`
- `POST /api/approvals/{approval_id}/decision`

## Models and SQL
- `GET /api/projects/{project_id}/models`
- `GET /api/models/{model_id}`
- `GET /api/models/{model_id}/sql`
- `POST /api/models/{model_id}/validate`
- `GET /api/models/{model_id}/export`

---

# 10. Embedded DuckDB source engine & T-SQL generation details

## Source engine (DuckDB)
- Store the seeded database at `backend/data/epicor_sample.duckdb`.
- Create two explicit schemas: `CREATE SCHEMA IF NOT EXISTS Erp;` and `CREATE SCHEMA IF NOT EXISTS Ice;`.
- Open DuckDB in read-only mode during agent discovery/profiling runs so agents can never accidentally mutate the sample source dataset.
- Quote all schema and table identifiers safely; apply query timeouts and row limits for sample previews.

## Metadata catalog (`Ice` schema)
ModelCraft must generate and populate two Epicor-style metadata tables in the `Ice` schema describing every generated `Erp` table and column:

1. **`Ice.TableAttribute`**
   - `SchemaName` (e.g., `'Erp'`)
   - `TableName` (e.g., `'POHeader'`)
   - `Module` (e.g., `'Purchasing'`)
   - `Priority` (`1`, `2`, or `3`)
   - `TableDescription` (human-readable business description of the table)
   - `ExpectedGrainHint` (grain hint from the catalog, treated as evidence to verify, not blind truth)
   - `IsSystemTable` (`BOOLEAN`)

2. **`Ice.ColumnAttribute`**
   - `SchemaName`
   - `TableName`
   - `ColumnName`
   - `DataType`
   - `ColumnDescription` (business meaning of the column, e.g., *"Unique company identifier partitioning multi-entity ERP records"*)
   - `IsNullableHint`
   - `IsDeclaredKeyHint`
   - `IsSystemColumn` (flags technical fields like `SysRowID`, `SysRevID`)

## Generated output dialect (T-SQL)
- Even though profiling executes against local DuckDB, the **SQL Generation Agent** targets **SQL Server / T-SQL**:
  - Use T-SQL types (`NVARCHAR`, `DECIMAL(18,4)`, `BIGINT`, `DATETIME2`, `BIT`).
  - Use T-SQL constructs (`CREATE SCHEMA dw;`, `IDENTITY(1,1)` or hash surrogate keys, `ISNULL`/`COALESCE`, CTEs, `MERGE` or staging-load patterns).
  - Validate syntax with `sqlglot` (`read="tsql"`).
  - Never claim that generated T-SQL DDL was executed against a live SQL Server instance.

---

# 11. LLM and deterministic processing boundary

Use LLMs (optional via provider abstraction, with a full deterministic fallback when no LLM API key is configured) for:
- Semantic table/column interpretation (leveraging `Ice.TableAttribute` and `Ice.ColumnAttribute`).
- Candidate business key proposals and ranking.
- Relationship hypotheses and grain explanations.
- Dimensional modeling recommendations and executive rationale summaries.

Use deterministic SQL (DuckDB) + Python for:
- Row counts, null percentages, distinct counts, min/max.
- Composite uniqueness and minimality proofs.
- Referential match rates, missing-child counts, and orphan detection.
- Cardinality checks, join row-count before/after, fan-out ratio, and measure reconciliation.
- Static T-SQL parsing and local DuckDB logic checks.

Never expose hidden chain-of-thought. Surface concise decision summaries, SQL queries, validation outcomes, and structured evidence.

---

# 12. Sample Epicor ERP Dataset Specification (47 `Erp` + 2 `Ice` Tables)

All 47 raw source tables must be generated in the **`Erp`** schema following Epicor backend naming conventions (`Company`, `PONum`, `POLine`, `PORelNum`, `VendorNum`, `PurPoint`, `PartNum`, `Plant`, `WarehouseCode`, `BinNum`, `LotNum`, `PackSlip`, `PackLine`, `InvoiceNum`, `InvoiceLine`, `TranNum`, `SysRowID`, etc.), accompanied by **`Ice.TableAttribute`** and **`Ice.ColumnAttribute`**.

## 12.1 Complete `Erp` Schema Table Inventory

| Priority | Table Name | Module | Grain (one row represents) |
|---|---|---|---|
| 1 | `POHeader` | Purchasing | One purchase order |
| 1 | `PODetail` | Purchasing | One purchase order line |
| 1 | `PORel` | Purchasing | One PO line release |
| 1 | `Vendor` | Purchasing | One supplier |
| 1 | `RcvHead` | Receiving | One receipt header |
| 1 | `RcvDtl` | Receiving | One receipt line |
| 1 | `APInvHed` | Accounts Payable | One supplier invoice header |
| 1 | `APInvDtl` | Accounts Payable | One supplier invoice line |
| 1 | `Part` | Inventory | One part/item master |
| 1 | `PartPlant` | Inventory | One part per plant |
| 1 | `PartWhse` | Inventory | One part per warehouse |
| 1 | `PartBin` | Inventory | One part/bin/lot/dimension balance |
| 1 | `PartTran` | Inventory | One inventory transaction |
| 1 | `Plant` | Master Data | One plant |
| 1 | `Warehse` | Master Data | One warehouse |
| 1 | `WhseBin` | Master Data | One bin within a warehouse |
| 2 | `VendPart` | Purchasing | One supplier-part relationship |
| 2 | `VendorPP` | Purchasing | One supplier purchasing point |
| 2 | `Buyer` | Purchasing | One buyer |
| 2 | `PartClass` | Inventory | One part classification |
| 2 | `ProdGrup` | Inventory | One product group |
| 2 | `PartCost` | Costing | One part/cost ID record |
| 2 | `PartUOM` | Inventory | One part/UOM relationship |
| 2 | `PartDtl` | Planning | One supply/demand detail |
| 2 | `PlantWhse` | Inventory | One part/plant/warehouse association |
| 2 | `PartLot` | Inventory | One lot for a part |
| 2 | `SerialNo` | Inventory | One serialized part record |
| 2 | `PartAlloc` | Inventory | One inventory allocation |
| 2 | `WhseZone` | Warehouse | One zone within a warehouse |
| 2 | `DMRHead` | Quality | One discrepant material report |
| 2 | `DMRActn` | Quality | One action against a DMR |
| 2 | `NonConf` | Quality | One non-conformance |
| 2 | `APInvExp` | Accounts Payable | One invoice expense distribution |
| 2 | `APInvTax` | Accounts Payable | One invoice tax detail |
| 2 | `APTran` | Accounts Payable | One AP financial transaction |
| 3 | `PurReq` | Procurement | One purchase requisition header |
| 3 | `PurReqLine` | Procurement | One requisition line |
| 3 | `PurTerms` | Master Data | One payment term |
| 3 | `CheckHed` | Accounts Payable | One supplier payment/check header |
| 3 | `PartRev` | Engineering | One part revision |
| 3 | `PartMtl` | Engineering | One BOM component line |
| 3 | `UOM` | Master Data | One unit-of-measure definition |
| 3 | `UOMClass` | Master Data | One UOM class |
| 3 | `Currency` | Master Data | One currency definition |
| 3 | `Country` | Master Data | One country reference |
| 3 | `ShipVia` | Master Data | One shipping method |
| 3 | `WhseGroup` | Warehouse | One warehouse grouping/configuration record |

## 12.2 `Ice` Schema Metadata Tables

| Schema | Table Name | Purpose |
|---|---|---|
| `Ice` | `TableAttribute` | Contains table-level metadata and business descriptions for all 47 generated `Erp` tables |
| `Ice` | `ColumnAttribute` | Contains column-level metadata, data types, system-column flags, and business descriptions for every column across all 47 `Erp` tables |

## 12.3 Mandatory Seeded Edge Cases (`scripts/seed_demo.py`)

The deterministic seed script (fixed random seed, realistic multi-company data e.g. `COMP01`, `COMP02`) must intentionally embed these data engineering scenarios so every agent proves its value on real data:

1. **Multi-company composite business keys:** Include `Company` across `Erp` tables so `PONum` alone collides across companies while `Company + PONum` is minimal and unique.
2. **System GUID & redundant key trap:** Include `SysRowID` (unique UUID) on every `Erp` table and at least one misleading/bloated declared key hint (e.g., `Company + PONum + VendorNum + BuyerID` on `POHeader`) so the Candidate Key Discovery Agent proves minimality elimination and rejects `SysRowID` as a business key.
3. **Optional child hierarchy (`PODetail` without `PORel`):** Seed PO lines that legitimately have zero `PORel` rows alongside PO lines with 1–4 staggered releases.
4. **Independent multi-child fan-out traps:** Seed multiple `RcvDtl` partial receipts and multiple `APInvDtl` partial invoices for the same PO line/release, plus receipt lines with missing/blank `PORelNum` references.
5. **Orphan / data-quality anomalies:** Include a small percentage (e.g., 2–4%) of orphan `RcvDtl` or `APInvDtl` rows referencing non-existent PO lines or inactive vendors to trigger measurable quality findings.
6. **Empty-but-relevant tables:** Leave `Erp.SerialNo` and `Erp.WhseGroup` at **0 rows** (with full schema and `Ice.*` descriptions) to demonstrate preserving empty structural tables.
7. **Deterministic HITL trigger:** Ensure the Priority 1 Core run reliably encounters at least **one genuine high-risk ambiguity** (e.g., `Erp.RcvDtl` -> `Erp.PORel` / `Erp.APInvDtl` cross-fact fan-out or ambiguous join key resolution) that pauses the affected branch via LangGraph checkpointing and awaits human approval before generating T-SQL.
8. **Laptop-friendly size:** Seed enough rows across P1/P2/P3 tables (e.g., 100–2,000 rows on transactional tables like `PartTran`, `PORel`, `RcvDtl`, `APInvDtl`; 10–150 rows on master tables) so full-table SQL profiling runs in milliseconds while producing realistic distributions.

---

# 13. Data model for the application itself

Application metadata tables (stored in SQLite with portable SQLAlchemy models & migrations):
- `projects` (includes scope JSON: priority preset, selected tables, `use_ice_metadata` flag)
- `workflow_definitions`
- `workflow_definition_versions`
- `workflow_runs`
- `workflow_node_runs`
- `workflow_events`
- `artifacts`
- `artifact_lineage`
- `approval_requests`
- `approval_decisions`
- `discovered_tables`
- `table_profiles`
- `candidate_keys`
- `relationships`
- `table_grains`
- `dimensional_models`
- `model_entities`
- `model_columns`
- `validation_results`
- `generated_assets`

---

# 14. Suggested repository structure

Use a monorepo:

```text
agentic-data-model-architect/
├── README.md
├── AGENTS.md
├── .gitignore
├── .env.example
├── docs/
│   ├── PRODUCT_SPEC.md
│   ├── ARCHITECTURE.md
│   ├── WORKFLOW_DESIGN.md
│   ├── DATA_MODELING_RULES.md
│   ├── API_CONTRACTS.md
│   └── EPICOR_SAMPLE_SCHEMA.md
├── frontend/
│   ├── app/
│   ├── components/
│   │   ├── workflow/
│   │   ├── inspectors/
│   │   ├── source-explorer/
│   │   ├── model-canvas/
│   │   ├── approvals/
│   │   └── ui/
│   ├── hooks/
│   ├── lib/
│   ├── types/
│   └── package.json
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── api/
│   │   ├── core/
│   │   ├── db/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── services/
│   │   ├── agents/
│   │   ├── workflows/
│   │   ├── artifacts/
│   │   ├── validation/
│   │   └── sample_erp/
│   ├── data/                # Generated epicor_sample.duckdb & app_state.db (gitignored)
│   ├── migrations/
│   ├── tests/
│   └── pyproject.toml
└── scripts/
    ├── seed_demo.py         # Deterministically generates all 47 Erp + 2 Ice tables in DuckDB
    └── dev.sh
```

---

# 15. Implementation phases

Work in phases, keep the app runnable after each phase, and test each phase before moving on.

**Sequencing note:** The default remains Phase 0 through Phase 8 in order. If an explicitly requested phase is implemented out of order, verify its prerequisites and integration contracts, test the boundary with already-completed phases, and then continue in the documented order. In this repository, Phase 2 (sample data, persistence, API, and SSE workflow) was completed before Phase 1 (workspace UI); Phase 1 was subsequently integrated against those APIs. No persistence migration was required. Phases 1-8 are now complete.

## Phase 0 — Project foundation
- Inspect existing repository before changing files.
- Create monorepo structure (`frontend/`, `backend/`, `scripts/`, `docs/`).
- Set up Next.js / TypeScript / Tailwind / shadcn/ui.
- Set up FastAPI / Pydantic / DuckDB / SQLite / LangGraph dependencies.
- Add health endpoint, `.env.example`, linting, formatting, and README.

Acceptance:
- Frontend and backend run locally.
- Frontend calls backend health endpoint cleanly.

## Phase 1 — UI shell and workflow canvas
- Build dark enterprise workspace navigation, top bar (`Sample ERP Mode`), Overview dashboard, and Scope Configurator shell.
- Build React Flow BPMN-inspired workflow canvas with real node types, edge states, pan/zoom/minimap, and legend.
- Build right-side Agent Inspector drawer (`Input` / `Output` / `Execution` / `Logs`).

Acceptance:
- Nodes and edges are selectable and inspectable.
- Canvas renders distinct statuses and conditional/HITL branches.

## Phase 2 — Epicor 49-table DuckDB seed & SSE workflow spine
- Build `scripts/seed_demo.py` generating all **47 `Erp` tables** (Priority 1, 2, 3) plus **`Ice.TableAttribute`** and **`Ice.ColumnAttribute`** with all Section 12.3 edge cases.
- Implement artifact repository and SQLite run persistence.
- Wire FastAPI + LangGraph SSE event streaming to React Flow.
- Implement Screen 2 (Sample ERP Scope Selector: P1 Core / P1+P2 / Full 47 / Custom + `Ice.*` toggle).

Acceptance:
- Running `seed_demo.py` cleanly builds `backend/data/epicor_sample.duckdb` with all 49 tables and verified edge cases.
- Clicking **Start Discovery Run** triggers a backend-controlled workflow updating React Flow nodes/edges live via SSE.

## Phase 3 — Real DuckDB metadata discovery, `Ice.*` enrichment & profiling
- Implement Metadata Discovery Agent reading DuckDB catalogs + `Ice.TableAttribute` & `Ice.ColumnAttribute`.
- Implement Table Profiling Agent running real deterministic SQL aggregations over the selected scope.
- Implement Table Classification Agent (`active_relevant`, `empty_but_relevant`, `possibly_irrelevant`, `uncertain`).
- Connect Screen 6 (Source Explorer & Profiling) to live backend artifacts.

Acceptance:
- All selected `Erp` tables show real profiled metrics and `Ice.*` descriptions.
- `Erp.SerialNo` and `Erp.WhseGroup` appear as `empty_but_relevant` rather than being dropped.

Implementation: Completed. The workflow persists `metadata_catalog.json`, `table_profiles.json`, and `table_classification.json`; profiling uses read-only DuckDB queries, and the Source Explorer surfaces run-backed metrics and filters.

## Phase 4 — Candidate keys, relationships & optionality
- Implement bounded Candidate Key Discovery with minimality elimination and `SysRowID` filtering.
- Implement Relationship Intelligence with SQL value-overlap and cardinality verification.
- Implement Relationship Completeness & Optionality Analysis (missing `PORel`, orphan `RcvDtl`/`APInvDtl`).
- Connect Screen 7 (Keys & Relationships + filterable relationship graph).

Acceptance:
- `POHeader` discovers `Company + PONum`, `PODetail` discovers `Company + PONum + POLine`, `PORel` discovers `Company + PONum + POLine + PORelNum`.
- Redundant supersets and `SysRowID` are rejected with logged SQL evidence.
- Missing `PORel` rows and orphan records are quantified accurately.

Implementation: Completed. The workflow persists `candidate_keys.json`, `relationship_graph.json`, and `relationship_completeness.json`. Candidate keys use bounded grouped SQL tests with explicit null and minimality evidence; relationships require observed value overlap, and completeness reports optionality, missing releases, and orphan receipt/invoice details. Findings outside a run's verified scope are labeled unverified or not in scope rather than reported as zero. Screen 7 presents filterable key evidence and a verified relationship graph.

## Phase 5 — Grain classification & dimensional modeling
- Implement Grain Classification Agent across Purchasing, Receiving, AP, and Inventory tables.
- Implement Dimensional Modeling Agent producing separate fact tables (`fct_purchase_order_line`, `fct_purchase_order_release`, `fct_purchase_receipt`, `fct_ap_invoice_line`, `fct_inventory_transaction`) and conformed dimensions (`dim_vendor`, `dim_part`, `dim_plant`, `dim_warehouse`, `dim_date`, etc.).
- Connect Screen 8 (Dimensional Model Workspace & star/constellation canvas).

Acceptance:
- Every fact declares an explicit grain; raw facts are never silently merged.
- Optional child absences do not drop parent/detail records.

Implementation: Complete. Workflow version `1.3.0` persists `table_grains.json` and `dimensional_model.json`. Grain hints are cross-checked against SQL-verified business keys and relationship cardinalities. The model proposes separate purchase-order-line, purchase-order-release, receipt, AP-invoice-line, inventory-transaction, and inventory-bin-snapshot facts; conformed dimensions; role-playing date roles; SCD strategies; source lineage; and warnings. Dimension lookups require verified non-fan-out relationship paths. Related child facts are reconciled only after separate aggregation, with left-join semantics preserving the PO-line base. Screen 8 reads these artifacts and presents an interactive constellation canvas. No warehouse table or SQL transformation is materialized or claimed as executed.

## Phase 6 — Join validation & LangGraph HITL checkpoint/resume
- Implement Join Cardinality & Fan-out Validation Agent running real SQL join simulations in DuckDB.
- Implement risk policy gateway and LangGraph durable checkpoint interrupts.
- Connect Screen 5 (Human Approval Center) and Screen 9 (Join & Model Validation).

Acceptance:
- High-risk ambiguity (e.g., cross-fact fan-out or ambiguous join path) pauses the affected branch while allowing independent branches to proceed.
- Approving or choosing an alternative in Screen 5 persists the audit record and resumes LangGraph from the checkpoint without rerunning upstream agents.

Implementation: Complete. Workflow version `1.4.0` validates verified dimension joins and diagnostic raw independent-fact pairs with read-only DuckDB SQL, recording uniqueness, cardinality, matched/unmatched rows, fan-out, distinct grain counts, duplicate groups, M:N detection, and measure reconciliation in `join_validation_report.json`. High-risk findings create a persisted SQLite approval request and interrupt the LangGraph run; the independent model-preview branch completes while packaging remains blocked. Approval, alternative selection, rejection/re-evaluation, and paused-run cancellation use the approval APIs. Decisions persist approver, action, alternative, comment, evidence version, timestamp, and resulting resume state. Rejection produces versioned re-validation evidence without rerunning upstream model work. Screens 5 and 9 display pending approvals, evidence, decisions, SQL, and validation findings. The P1 and full-scope workflow tests verify checkpoint pause/resume, fan-out detection, branch completion, and rejection behavior. No T-SQL is executed against SQL Server.

## Phase 7 — T-SQL generation, validation & exports
- Implement SQL Generation Agent outputting T-SQL DDL, transformations, documentation, and lineage mapping.
- Implement SQL Validation Agent (static `sqlglot` T-SQL verification + DuckDB reconciliation checks).
- Connect Screen 10 (Monaco Editor + individual and ZIP exports).

Acceptance:
- Generated T-SQL is clearly badged as Generated (Not Executed on Live SQL Server) alongside static and local reconciliation results.
- Exports bundle SQL, JSON artifacts, and Markdown documentation.

Implementation: Complete. Workflow version `1.5.0` generates versioned `create_tables.sql`, `transformations.sql`, `model_documentation.md`, and `source_to_target_mapping.json` only after the model review/approval branch and independent preview have both completed. Facts remain at verified native grain; common-grain comparisons independently aggregate each fact source before joining to the `PODetail` base. Static SQLGlot parsing checks T-SQL syntax, explicit projections, destructive patterns, and generated target-column completeness. A separate read-only DuckDB reconciliation checks source profiles, verified grain uniqueness, additive/weighted measures, common-grain row preservation, and orphan groups. The report distinguishes warning findings from failures and explicitly records that generated T-SQL was not executed against SQL Server. Screen 10 provides Monaco editing, save-and-validate, individual downloads, and a ZIP containing the latest run JSON, SQL, and Markdown artifacts. Project/model listing, SQL retrieval, validation, and ZIP export APIs are available; integration tests cover approval gating, T-SQL parsing, edited SQL validation, raw SQL downloads, and ZIP contents.

## Phase 8 — Hardening, tests & deployment docs
- Add retries, cancellation, timeouts, SSE reconnect safety, and workflow replay/history.
- Complete automated test suite and update `README.md` with local run and Vercel + backend deployment steps.

Implementation: Complete. Workflow invocations have a configurable timeout, read-only DuckDB queries are interrupted at a configurable per-query timeout, active run tasks can be cancelled and are cancelled gracefully on shutdown, and failed graph nodes can be retried from their LangGraph checkpoint up to `MAX_NODE_RETRIES`. Persisted run history is paginated, SSE supports query cursors and `Last-Event-ID` reconnects, and the workflow screen restores history before subscribing for newer events. Focused integration tests cover active cancellation, workflow and DuckDB query timeout events, checkpoint retry without replaying upstream nodes, retry limits, paginated history, and SSE cursor behavior. Deployment instructions in the README use Vercel for the frontend and a single long-running backend process with persistent storage for SQLite metadata/checkpoints and the DuckDB sample. Vercel serverless functions are not suitable for workflow execution.

---

# 16. Testing strategy

Implement unit, integration, and end-to-end tests covering:
1. Seed script creates all 47 `Erp` tables + `Ice.TableAttribute` + `Ice.ColumnAttribute` with zero schema drift.
2. Composite uniqueness detects `Company + PONum` across multi-company data (rejecting `PONum` alone).
3. Minimality removes unnecessary columns from a unique superset and rejects `SysRowID` as a business key.
4. Null-containing candidate keys are not silently treated as valid primary keys.
5. `Ice.TableAttribute` and `Ice.ColumnAttribute` enrich discovery without overriding failing SQL evidence.
6. Zero-row tables (`Erp.SerialNo`, `Erp.WhseGroup`) are preserved as `empty_but_relevant`.
7. Parent `PODetail` rows with no `PORel` children do not disappear under the approved optional relationship strategy.
8. `LEFT JOIN` mixed-grain behavior is detected and labeled.
9. Child-to-parent `N:1` joins preserve intended child grain (`fan_out_ratio == 1.0`).
10. Joining independent child facts (`PORel` x `RcvDtl` or `APInvDtl`) triggers a fan-out warning / HITL pause.
11. Separate fact tables aggregate accurately to a common business grain (`Company + PONum + POLine`).
12. LangGraph HITL pauses and resumes from checkpoint without rerunning completed nodes.
13. Rejecting an approval routes back for re-evaluation.
14. SSE reconnect preserves accurate workflow state on the React Flow canvas.
15. Generated T-SQL passes static `sqlglot` T-SQL parsing and is never mislabeled as executed on a live SQL Server.

---

# 17. Security, reliability & operational requirements

- Keep optional LLM provider API keys strictly server-side via environment variables; never expose them in frontend bundles, API responses, or logs.
- Ensure the entire application runs end-to-end in deterministic mode even with **zero LLM API keys configured**.
- Open the sample DuckDB source database read-only during workflow runs so agents cannot mutate source tables.
- Apply query timeouts, row limits on preview samples, and strict identifier quoting.
- Never load full raw tables into LLM prompts—pass only bounded samples, schema metadata (`Ice.*`), and aggregate profiles.
- Version workflow definitions and artifact schemas; persist checkpoints and audit logs durably.
- Provide clear failure states and actionable error messages in the UI.

---

# 18. Product quality bar

The finished application must be:
- **Observable:** Every agent, edge handoff, status transition, and artifact is inspectable.
- **Explainable:** Decisions cite deterministic SQL queries, profiling metrics, and `Ice.*` metadata context.
- **Trustworthy:** Deterministic SQL proves keys, match rates, optionality, and join safety.
- **Human-governed:** Routine steps run autonomously; material ambiguity pauses for audited approval.
- **Grain-aware & Fan-out-safe:** Properly separates `POHeader`, `PODetail`, `PORel`, `RcvDtl`, `APInvDtl`, and `PartTran` grains.
- **Zero-setup Demo-ready:** Anyone can clone, seed the 49-table Epicor DuckDB sample dataset, and run the complete interactive workflow immediately.

---

# 19. Instructions to the AI Coding Agent (Antigravity / Codex)

You are acting as a senior full-stack engineer, data architect, and agentic AI engineer.

Follow these instructions strictly:
1. Read this entire specification before writing code.
2. Do **not** build live SQL Server connection forms, `pyodbc` drivers, or external DB credential management. Everything runs against the embedded local DuckDB Epicor sample dataset (`47 Erp + 2 Ice` tables).
3. Create a concise phase plan and execute **one phase at a time**, keeping the application runnable and tested after each phase.
4. Do not build fake UI mock animations. Connect React Flow states, inspector tabs, profiling views, and approvals to real backend artifacts, DuckDB queries, and SSE events.
5. Seed all 47 `Erp` tables from Section 12.1 plus `Ice.TableAttribute` and `Ice.ColumnAttribute` cleanly and deterministically in `scripts/seed_demo.py`.
6. Keep workflow definitions shared and versioned between backend and frontend.
7. Implement real LangGraph checkpoint/resume semantics for HITL approvals; never fake resume in the UI.
8. Generate valid SQL Server / T-SQL in the SQL Generation Agent and clearly badge it as Generated (Not Executed).
9. Keep LLM calls behind a clean provider abstraction with a deterministic fallback so the app works without API keys.
10. Do not expose hidden chain-of-thought; expose structured evidence, executed SQL, and concise rationale.
11. Update `README.md` and `.env.example` whenever setup steps or environment variables change.
12. If a minor design detail is ambiguous, choose the safest non-destructive behavior, document the assumption, and proceed.

## First deliverable (Phases 0–2 milestone)
Before building advanced modeling agents, deliver:
- Working Next.js dark enterprise frontend shell + Sample ERP Scope Selector + React Flow workflow canvas + Agent Inspector (`Input`/`Output`/`Execution`/`Logs`).
- Working FastAPI backend + `scripts/seed_demo.py` generating all 47 `Erp` + 2 `Ice` tables in DuckDB.
- End-to-end backend-driven SSE workflow execution streaming real node transitions and persisted artifacts.
- `README.md` with exact local run commands.

**Definition of done:** A user can seed the 49-table Epicor sample database, choose a Priority scope (e.g., P1 Core 16 tables or Full 47 tables), run the observable agent workflow, inspect real DuckDB profiling and `Ice.*` metadata artifacts on every node/edge, resolve a genuine LangGraph HITL checkpoint, watch execution resume, and export a grain-safe dimensional model with validated T-SQL.
