# Data Modeling Rules

- Treat SQL profiling and constraints as evidence, not unquestioned truth.
- Preserve explicit grain contracts for every fact.
- Reject supersets and technical identifiers such as `SysRowID` as business keys.
- Validate uniqueness, nullability, optionality, referential match rates, and fan-out.
- Use `LEFT JOIN` intentionally for optional child relationships.
- Keep independent fact grains separate and reconcile measures at a common business grain.
