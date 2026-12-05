from __future__ import annotations

from pathlib import Path
from typing import Any

from app.sample_erp.catalog import ALL_ERP_TABLES, quote_identifier
from app.sample_erp.duckdb_queries import (
    TimedDuckDBConnection,
    connect_read_only,
)

SAMPLE_VALUE_LIMIT = 5
SYSTEM_COLUMNS = {"SysRowID", "SysRevID"}


def profile_tables(
    database_path: str | Path,
    table_names: list[str],
    sample_limit: int = SAMPLE_VALUE_LIMIT,
) -> dict[str, Any]:
    if not table_names or not set(table_names).issubset(set(ALL_ERP_TABLES)):
        raise ValueError("Scope contains unknown or empty ERP table selection")
    if sample_limit < 1:
        raise ValueError("Sample value limit must be positive")

    path = Path(database_path).expanduser().resolve()
    if not path.exists():
        raise FileNotFoundError(f"Sample ERP database does not exist: {path}")

    connection = connect_read_only(str(path))
    try:
        tables = [
            _profile_table(connection, table_name, sample_limit)
            for table_name in dict.fromkeys(table_names)
        ]
    finally:
        connection.close()

    return {
        "source": "embedded_duckdb",
        "method": "exact deterministic SQL aggregates",
        "sample_value_limit": sample_limit,
        "tables": tables,
    }


def _profile_table(
    connection: TimedDuckDBConnection,
    table_name: str,
    sample_limit: int,
) -> dict[str, Any]:
    table_identifier = f"Erp.{quote_identifier(table_name)}"
    columns = connection.execute(
        """
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'Erp' AND table_name = ?
        ORDER BY ordinal_position
        """,
        [table_name],
    ).fetchall()
    if not columns:
        raise ValueError(f"ERP table {table_name} is missing from DuckDB")

    expressions = ["COUNT(*) AS row_count"]
    for index, (column_name, _, _) in enumerate(columns):
        identifier = quote_identifier(column_name)
        expressions.extend(
            (
                f"COUNT(*) FILTER (WHERE {identifier} IS NULL) AS nulls_{index}",
                f"COUNT(DISTINCT {identifier}) AS distinct_{index}",
                f"MIN({identifier}) AS min_{index}",
                f"MAX({identifier}) AS max_{index}",
            )
        )
    aggregates = connection.execute(
        f"SELECT {', '.join(expressions)} FROM {table_identifier}"
    ).fetchone()
    row_count = int(aggregates[0])

    column_profiles = []
    for index, (column_name, data_type, is_nullable) in enumerate(columns):
        identifier = quote_identifier(column_name)
        null_count = int(aggregates[1 + index * 4])
        distinct_count = int(aggregates[2 + index * 4])
        non_null_count = row_count - null_count
        sample_values = [
            row[0]
            for row in connection.execute(
                f"""
                SELECT DISTINCT {identifier}
                FROM {table_identifier}
                WHERE {identifier} IS NOT NULL
                ORDER BY {identifier}
                LIMIT ?
                """,
                [sample_limit],
            ).fetchall()
        ]
        column_profiles.append(
            {
                "name": column_name,
                "data_type": data_type,
                "is_nullable": is_nullable == "YES",
                "is_system_column": column_name in SYSTEM_COLUMNS,
                "row_count": row_count,
                "null_count": null_count,
                "null_percent": round(null_count * 100 / row_count, 2)
                if row_count
                else 0.0,
                "non_null_count": non_null_count,
                "distinct_count": distinct_count,
                "duplicate_count": non_null_count - distinct_count,
                "observed_unique": bool(
                    row_count > 0 and null_count == 0 and distinct_count == row_count
                ),
                "min_value": aggregates[3 + index * 4],
                "max_value": aggregates[4 + index * 4],
                "sample_values": sample_values,
            }
        )

    grouped_columns = ", ".join(
        quote_identifier(column_name) for column_name, _, _ in columns
    )
    duplicate_row_count = int(
        connection.execute(
            f"""
            SELECT COALESCE(SUM(duplicate_rows), 0)
            FROM (
                SELECT COUNT(*) - 1 AS duplicate_rows
                FROM {table_identifier}
                GROUP BY {grouped_columns}
                HAVING COUNT(*) > 1
            )
            """
        ).fetchone()[0]
    )
    return {
        "schema": "Erp",
        "name": table_name,
        "row_count": row_count,
        "duplicate_row_count": duplicate_row_count,
        "columns": column_profiles,
    }


def classify_tables(
    metadata_catalog: dict[str, Any],
    table_profiles: dict[str, Any],
) -> dict[str, Any]:
    metadata_by_name = {
        table["name"]: table for table in metadata_catalog.get("tables", [])
    }
    profiles_by_name = {
        table["name"]: table for table in table_profiles.get("tables", [])
    }
    classifications = []

    for table_name, metadata in metadata_by_name.items():
        profile = profiles_by_name.get(table_name)
        if profile is None or not profile.get("columns"):
            classification = "uncertain"
            rationale = "A complete table profile was not available."
            row_count = profile.get("row_count") if profile else None
        elif profile["row_count"] == 0:
            classification = "empty_but_relevant"
            rationale = (
                "No rows are present; the table is retained because its ERP "
                "schema and catalog grain remain useful."
            )
            row_count = 0
        else:
            business_columns = [
                column
                for column in profile["columns"]
                if not column["is_system_column"]
            ]
            has_values = any(
                column["non_null_count"] > 0 for column in business_columns
            )
            has_variation = any(
                column["distinct_count"] > 1 for column in business_columns
            )
            has_description = bool(
                metadata_catalog.get("metadata_enriched")
                and metadata.get("description")
            )
            if has_variation or (has_values and has_description):
                classification = "active_relevant"
                rationale = (
                    "Business columns contain observed data variation."
                    if has_variation
                    else "Business data is present and Ice metadata describes the table."
                )
            elif not has_values:
                classification = "uncertain"
                rationale = "No non-system column contains values; retain for review."
            else:
                classification = "possibly_irrelevant"
                rationale = (
                    "Business columns contain data but no observed variation or "
                    "enriched table description; retain for review."
                )
            row_count = profile["row_count"]

        classifications.append(
            {
                "schema": "Erp",
                "name": table_name,
                "module": metadata.get("module"),
                "priority": metadata.get("priority"),
                "row_count": row_count,
                "classification": classification,
                "rationale": rationale,
            }
        )

    counts = {
        classification: sum(
            item["classification"] == classification for item in classifications
        )
        for classification in (
            "active_relevant",
            "empty_but_relevant",
            "possibly_irrelevant",
            "uncertain",
        )
    }
    return {
        "metadata_enriched": bool(metadata_catalog.get("metadata_enriched")),
        "counts": counts,
        "tables": classifications,
    }
