# Architecture

- Next.js frontend with React Flow, TanStack Table, Monaco, Recharts, and Zod.
- FastAPI and LangGraph backend.
- DuckDB for the read-only embedded Epicor sample source.
- SQLite for application metadata, workflows, artifacts, approvals, and audit events.
- SSE for workflow state and artifact events.
- SQL Server T-SQL as the generated output dialect.

The application metadata store is never treated as the ERP source database.
