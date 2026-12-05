# AGENTS.md

Follow [docs/AGENTIC_DATA_MODEL_ARCHITECT.md](docs/AGENTIC_DATA_MODEL_ARCHITECT.md) as the implementation contract.

## Working rules

- Implement phases in order and keep the application runnable after each phase. If the user directs an out-of-order phase, verify its dependencies, integrate it with completed phase contracts, test across the boundary, and then resume the documented sequence.
- Use the embedded DuckDB sample ERP database; do not implement live SQL Server connection forms or credential management.
- Keep application metadata in SQLite and the sample source database in DuckDB clearly separated.
- Implement real DuckDB profiling and LangGraph checkpoint/resume behavior for approvals.
- Never label generated T-SQL as executed against SQL Server.
- Use deterministic fallback behavior when no LLM API key is configured.
- Persist versioned artifacts, workflow state, approval decisions, validation findings, and audit events.
