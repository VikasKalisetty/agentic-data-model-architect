# Epicor Sample Schema

The deterministic sample database contains:

- 47 tables in the `Erp` schema.
- `Ice.TableAttribute` with table descriptions and module/priority metadata.
- `Ice.ColumnAttribute` with column descriptions and system-key hints.

Scope presets are Priority 1 core (16 tables), Priority 1 + 2 extended (35 tables), and Full (47 tables). The database is generated at `backend/data/epicor_sample.duckdb` by `scripts/seed_demo.py`.
