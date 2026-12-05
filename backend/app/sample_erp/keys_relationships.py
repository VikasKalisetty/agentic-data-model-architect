from __future__ import annotations

import itertools
import re
from pathlib import Path
from typing import Any

from app.sample_erp.catalog import ALL_ERP_TABLES, quote_identifier
from app.sample_erp.duckdb_queries import TimedDuckDBConnection, connect_read_only

SYSTEM_COLUMNS = {"SysRowID", "SysRevID"}
MAX_CANDIDATE_COLUMNS = 16
MAX_CANDIDATES_PER_WIDTH = 64
MAX_RELATIONSHIP_CANDIDATES = 750


def discover_candidate_keys(
    database_path: str | Path,
    table_names: list[str],
    metadata_catalog: dict[str, Any],
    table_profiles: dict[str, Any],
    max_composite_width: int = 5,
) -> dict[str, Any]:
    if not table_names or not set(table_names).issubset(set(ALL_ERP_TABLES)):
        raise ValueError("Scope contains unknown or empty ERP table selection")
    if max_composite_width < 1:
        raise ValueError("Maximum candidate key width must be positive")

    path = Path(database_path).expanduser().resolve()
    if not path.exists():
        raise FileNotFoundError(f"Sample ERP database does not exist: {path}")

    metadata_by_name = {
        table["name"]: table for table in metadata_catalog.get("tables", [])
    }
    profiles_by_name = {
        table["name"]: table for table in table_profiles.get("tables", [])
    }
    missing_metadata = set(table_names) - metadata_by_name.keys()
    missing_profiles = set(table_names) - profiles_by_name.keys()
    if missing_metadata or missing_profiles:
        raise ValueError(
            "Candidate key discovery requires complete metadata and profiles; "
            f"missing metadata={sorted(missing_metadata)}, "
            f"missing profiles={sorted(missing_profiles)}"
        )
    connection = connect_read_only(str(path))
    try:
        tables = [
            _discover_table_keys(
                connection,
                table_name,
                metadata_by_name.get(table_name, {}),
                profiles_by_name.get(table_name, {}),
                max_composite_width,
            )
            for table_name in dict.fromkeys(table_names)
        ]
    finally:
        connection.close()

    return {
        "source": "embedded_duckdb",
        "method": "bounded grouped uniqueness tests with null and minimality checks",
        "metadata_enriched": bool(metadata_catalog.get("metadata_enriched")),
        "max_composite_width": max_composite_width,
        "max_candidate_columns": MAX_CANDIDATE_COLUMNS,
        "max_candidates_per_width": MAX_CANDIDATES_PER_WIDTH,
        "tables": tables,
        "summary": {
            "tables_analyzed": len(tables),
            "minimal_business_keys": sum(
                len(table["business_keys"]) for table in tables
            ),
            "sql_candidates_tested": sum(
                len(table["sql_evidence"]) for table in tables
            ),
            "system_keys_rejected": sum(
                sum(
                    item["outcome"] == "rejected_system_column"
                    for item in table["sql_evidence"]
                )
                for table in tables
            ),
            "redundant_supersets_rejected": sum(
                sum(
                    item["outcome"] == "rejected_redundant_superset"
                    for item in table["sql_evidence"]
                )
                for table in tables
            ),
        },
    }


def _discover_table_keys(
    connection: TimedDuckDBConnection,
    table_name: str,
    metadata: dict[str, Any],
    profile: dict[str, Any],
    max_composite_width: int,
) -> dict[str, Any]:
    column_profiles = profile.get("columns", [])
    profiles_by_column = {column["name"]: column for column in column_profiles}
    descriptions = {
        item["column"]: item for item in metadata.get("column_descriptions", [])
    }
    declared = metadata.get(
        "declared_constraints",
        {"primary_keys": [], "foreign_keys": [], "unique_constraints": []},
    )
    declared_columns = {
        column
        for key in declared.get("primary_keys", [])
        + declared.get("unique_constraints", [])
        for column in key.get("columns", [])
    }
    columns = [
        column
        for column in column_profiles
        if column["name"] not in SYSTEM_COLUMNS
        and _candidate_score(column, descriptions.get(column["name"]), declared_columns)
        > 0
    ]
    columns.sort(
        key=lambda column: (
            -_candidate_score(
                column, descriptions.get(column["name"]), declared_columns
            ),
            column["name"],
        )
    )
    columns = columns[:MAX_CANDIDATE_COLUMNS]
    score_by_name = {
        column["name"]: _candidate_score(
            column, descriptions.get(column["name"]), declared_columns
        )
        for column in columns
    }

    evidence: list[dict[str, Any]] = []
    business_keys: list[dict[str, Any]] = []
    observed_unique_columns = [
        {
            "column": column["name"],
            "null_count": int(column["null_count"]),
            "duplicate_count": int(column["duplicate_count"]),
            "is_system_column": column["name"] in SYSTEM_COLUMNS,
        }
        for column in column_profiles
        if column.get("observed_unique")
    ]
    row_count = int(profile.get("row_count", metadata.get("row_count", 0)) or 0)
    table_identifier = f"Erp.{quote_identifier(table_name)}"

    for column in column_profiles:
        if column["name"] not in SYSTEM_COLUMNS:
            continue
        result = _test_key_candidate(
            connection,
            table_identifier,
            [column["name"]],
            row_count,
            profiles_by_column,
        )
        result.update(
            {
                "outcome": "rejected_system_column",
                "is_business_key": False,
                "rationale": f"{column['name']} is a technical system column, not a business key.",
            }
        )
        evidence.append(result)

    searched_columns = {column["name"] for column in columns}
    for column in column_profiles:
        if (
            column["name"] in SYSTEM_COLUMNS
            or column["name"] in searched_columns
            or not column.get("observed_unique")
        ):
            continue
        result = _test_key_candidate(
            connection,
            table_identifier,
            [column["name"]],
            row_count,
            profiles_by_column,
        )
        result.update(
            {
                "outcome": "observed_unique_nonbusiness",
                "is_business_key": False,
                "rationale": (
                    "This column is unique in the sample but lacks business-identifier "
                    "semantics; it is recorded separately from minimal business keys."
                ),
            }
        )
        evidence.append(result)

    if row_count > 0 and columns:
        for width in range(1, min(max_composite_width, len(columns)) + 1):
            combinations = list(itertools.combinations(columns, width))
            combinations.sort(
                key=lambda items: (
                    -sum(score_by_name[item["name"]] for item in items),
                    tuple(sorted(item["name"] for item in items)),
                )
            )
            for combination in combinations[:MAX_CANDIDATES_PER_WIDTH]:
                candidate_columns = sorted(item["name"] for item in combination)
                result = _test_key_candidate(
                    connection,
                    table_identifier,
                    candidate_columns,
                    row_count,
                    profiles_by_column,
                )
                if result["duplicate_count"] > 0:
                    result.update(
                        {
                            "outcome": "rejected_duplicates",
                            "is_business_key": False,
                            "rationale": "SQL found duplicate groups for this column set.",
                        }
                    )
                elif result["null_count"] > 0:
                    result.update(
                        {
                            "outcome": "rejected_nulls",
                            "is_business_key": False,
                            "rationale": "A unique grouping with null key values is not a valid business key.",
                        }
                    )
                else:
                    minimal_subset = next(
                        (
                            key["columns"]
                            for key in business_keys
                            if set(key["columns"]).issubset(candidate_columns)
                        ),
                        None,
                    )
                    if minimal_subset:
                        result.update(
                            {
                                "outcome": "rejected_redundant_superset",
                                "is_business_key": False,
                                "minimal_subset": minimal_subset,
                                "rationale": "A smaller SQL-verified business key already identifies every row.",
                            }
                        )
                    else:
                        rationale = _key_rationale(
                            candidate_columns,
                            descriptions,
                            metadata.get("declared_constraints", {}),
                        )
                        result.update(
                            {
                                "outcome": "accepted_minimal_business_key",
                                "is_business_key": True,
                                "rationale": rationale,
                            }
                        )
                        business_keys.append(
                            {
                                "columns": candidate_columns,
                                "row_count": result["row_count"],
                                "duplicate_count": result["duplicate_count"],
                                "null_count": result["null_count"],
                                "sql_evidence_index": len(evidence),
                                "rationale": rationale,
                            }
                        )
                evidence.append(result)

    return {
        "schema": "Erp",
        "name": table_name,
        "module": metadata.get("module"),
        "priority": metadata.get("priority"),
        "row_count": row_count,
        "declared_database_keys": {
            "primary_keys": declared.get("primary_keys", []),
            "unique_constraints": declared.get("unique_constraints", []),
        },
        "observed_unique_columns": observed_unique_columns,
        "business_keys": business_keys,
        "candidate_column_count": len(columns),
        "candidate_search_truncated": len(columns) == MAX_CANDIDATE_COLUMNS
        or any(
            len(list(itertools.combinations(columns, width))) > MAX_CANDIDATES_PER_WIDTH
            for width in range(1, min(max_composite_width, len(columns)) + 1)
        ),
        "sql_evidence": evidence,
    }


def _candidate_score(
    column: dict[str, Any],
    description: dict[str, Any] | None,
    declared_columns: set[str] | None = None,
) -> int:
    name = column["name"]
    if name in SYSTEM_COLUMNS:
        return 0

    score = 0
    if name == "Company":
        score += 12
    if description and description.get("declared_key_hint"):
        score += 10
    if declared_columns and name in declared_columns:
        score += 12
    if re.search(r"(Num|Number|Line|Code|ID|Seq|Key|Slip)$", name, re.IGNORECASE):
        score += 6
    if description:
        semantic_text = description.get("description", "").lower()
        if any(
            hint in semantic_text
            for hint in (
                "identifier",
                "business key",
                "reference number",
                "line number",
                "key column",
            )
        ):
            score += 2
    return score


def _test_key_candidate(
    connection: TimedDuckDBConnection,
    table_identifier: str,
    columns: list[str],
    row_count: int,
    profiles_by_column: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    quoted_columns = [quote_identifier(column) for column in columns]
    group_by = ", ".join(quoted_columns)
    null_predicate = " OR ".join(f"{column} IS NULL" for column in quoted_columns)
    uniqueness_sql = (
        "SELECT COALESCE(SUM(group_rows - 1), 0) AS duplicate_count "
        "FROM (SELECT COUNT(*) AS group_rows "
        f"FROM {table_identifier} GROUP BY {group_by} HAVING COUNT(*) > 1) duplicate_groups"
    )
    null_sql = (
        f"SELECT COUNT(*) AS null_count FROM {table_identifier} WHERE {null_predicate}"
    )
    if row_count:
        duplicate_count = int(connection.execute(uniqueness_sql).fetchone()[0])
        null_count = int(connection.execute(null_sql).fetchone()[0])
    else:
        duplicate_count = 0
        null_count = 0
    return {
        "columns": columns,
        "row_count": row_count,
        "duplicate_count": duplicate_count,
        "null_count": null_count,
        "uniqueness_sql": uniqueness_sql,
        "null_sql": null_sql,
        "column_null_counts": {
            column: int(profiles_by_column.get(column, {}).get("null_count", 0))
            for column in columns
        },
    }


def _key_rationale(
    columns: list[str],
    descriptions: dict[str, dict[str, Any]],
    declared_constraints: dict[str, Any],
) -> str:
    hinted = [
        column
        for column in columns
        if descriptions.get(column, {}).get("declared_key_hint")
    ]
    declared_column_sets = [
        set(key.get("columns", []))
        for key in (
            declared_constraints.get("primary_keys", [])
            + declared_constraints.get("unique_constraints", [])
        )
    ]
    if set(columns) in declared_column_sets:
        return (
            "Minimal composite key is SQL-verified and matches a declared database key."
        )
    if hinted:
        return (
            "Minimal composite key is SQL-verified; Ice key hints influenced candidate ranking "
            "but did not replace uniqueness or null checks."
        )
    return "Minimal composite key is supported by grouped uniqueness and null-count SQL evidence."


def infer_relationships(
    database_path: str | Path,
    table_names: list[str],
    candidate_keys: dict[str, Any],
    metadata_catalog: dict[str, Any],
) -> dict[str, Any]:
    if not table_names or not set(table_names).issubset(set(ALL_ERP_TABLES)):
        raise ValueError("Scope contains unknown or empty ERP table selection")

    path = Path(database_path).expanduser().resolve()
    if not path.exists():
        raise FileNotFoundError(f"Sample ERP database does not exist: {path}")

    keys_by_name = {table["name"]: table for table in candidate_keys.get("tables", [])}
    metadata_by_name = {
        table["name"]: table for table in metadata_catalog.get("tables", [])
    }
    missing_metadata = set(table_names) - metadata_by_name.keys()
    missing_keys = set(table_names) - keys_by_name.keys()
    if missing_metadata or missing_keys:
        raise ValueError(
            "Relationship discovery requires complete metadata and candidate keys; "
            f"missing metadata={sorted(missing_metadata)}, "
            f"missing candidate keys={sorted(missing_keys)}"
        )
    columns_by_name = {
        name: {
            column["name"]
            for column in metadata_by_name.get(name, {}).get("columns", [])
        }
        for name in table_names
    }
    candidate_pairs: list[tuple[str, str, list[str]]] = []
    seen_pairs: set[tuple[str, str, tuple[str, ...]]] = set()
    for parent_name in dict.fromkeys(table_names):
        parent = keys_by_name.get(parent_name, {})
        for key in parent.get("business_keys", []):
            key_columns = key["columns"]
            for child_name in dict.fromkeys(table_names):
                if child_name == parent_name:
                    continue
                if not set(key_columns).issubset(
                    columns_by_name.get(child_name, set())
                ):
                    continue
                identity = (parent_name, child_name, tuple(key_columns))
                if identity not in seen_pairs:
                    seen_pairs.add(identity)
                    candidate_pairs.append((parent_name, child_name, key_columns))

    candidate_pairs.sort(key=lambda item: (item[0], item[1], item[2]))
    truncated = len(candidate_pairs) > MAX_RELATIONSHIP_CANDIDATES
    candidate_pairs = candidate_pairs[:MAX_RELATIONSHIP_CANDIDATES]
    connection = connect_read_only(str(path))
    relationships = []
    rejected_candidates = []
    try:
        for parent_name, child_name, columns in candidate_pairs:
            evidence = _test_relationship(
                connection,
                parent_name,
                child_name,
                columns,
            )
            child_rows = int(metadata_by_name.get(child_name, {}).get("row_count", 0))
            if (
                evidence["matching_child_rows"] == 0
                or evidence["matched_parent_count"] == 0
            ):
                rejected_candidates.append(
                    {
                        "parent_table": parent_name,
                        "child_table": child_name,
                        "columns": columns,
                        "reason": "No shared key values were found by SQL.",
                        **evidence,
                    }
                )
                continue

            cardinality = "1:N" if evidence["max_child_rows_per_parent"] > 1 else "1:1"
            complete_child_rows = (
                evidence["matching_child_rows"] + evidence["orphan_child_rows"]
            )
            relationship_id = f"{parent_name}:{'+'.join(columns)}->{child_name}"
            relationships.append(
                {
                    "id": relationship_id,
                    "parent_table": parent_name,
                    "child_table": child_name,
                    "parent_module": metadata_by_name.get(parent_name, {}).get(
                        "module"
                    ),
                    "child_module": metadata_by_name.get(child_name, {}).get("module"),
                    "parent_priority": metadata_by_name.get(parent_name, {}).get(
                        "priority"
                    ),
                    "child_priority": metadata_by_name.get(child_name, {}).get(
                        "priority"
                    ),
                    "columns": columns,
                    "cardinality": cardinality,
                    "child_to_parent_cardinality": (
                        "N:1" if cardinality == "1:N" else "1:1"
                    ),
                    "referential_match_percent": round(
                        evidence["matching_child_rows"] * 100 / child_rows, 2
                    )
                    if child_rows
                    else 0.0,
                    "complete_reference_match_percent": round(
                        evidence["matching_child_rows"] * 100 / complete_child_rows, 2
                    )
                    if complete_child_rows
                    else 0.0,
                    "confidence": _relationship_confidence(evidence, child_rows),
                    "evidence": evidence,
                }
            )
    finally:
        connection.close()

    relationships.sort(
        key=lambda item: (
            item["parent_table"],
            item["child_table"],
            item["columns"],
        )
    )
    return {
        "source": "embedded_duckdb",
        "method": "discovered keys with exact SQL value-overlap and cardinality tests",
        "tables_analyzed": list(dict.fromkeys(table_names)),
        "relationships": relationships,
        "rejected_candidates": rejected_candidates,
        "candidate_count": len(candidate_pairs),
        "candidate_search_truncated": truncated,
        "summary": {
            "confirmed_relationships": len(relationships),
            "rejected_no_overlap": len(rejected_candidates),
            "one_to_one": sum(item["cardinality"] == "1:1" for item in relationships),
            "one_to_many": sum(item["cardinality"] == "1:N" for item in relationships),
        },
    }


def _test_relationship(
    connection: TimedDuckDBConnection,
    parent_name: str,
    child_name: str,
    columns: list[str],
) -> dict[str, Any]:
    parent = f"Erp.{quote_identifier(parent_name)}"
    child = f"Erp.{quote_identifier(child_name)}"
    parent_join = " AND ".join(
        f"p.{quote_identifier(column)} = c.{quote_identifier(column)}"
        for column in columns
    )
    parent_valid = " AND ".join(
        _nonempty_value(f"p.{quote_identifier(column)}") for column in columns
    )
    child_valid = " AND ".join(
        _nonempty_value(f"c.{quote_identifier(column)}") for column in columns
    )
    child_group = ", ".join(f"c.{quote_identifier(column)}" for column in columns)
    child_rows_by_key = (
        f"SELECT COUNT(*) AS child_count FROM {child} c "
        f"WHERE {child_valid} GROUP BY {child_group}"
    )
    sql = f"""
        SELECT
            (SELECT COUNT(*) FROM {child}) AS child_row_count,
            (SELECT COUNT(*) FROM {child} c WHERE NOT ({child_valid}))
                AS incomplete_reference_rows,
            (SELECT COUNT(*) FROM {child} c
             WHERE {child_valid} AND EXISTS (
                 SELECT 1 FROM {parent} p WHERE {parent_valid} AND {parent_join}
             )) AS matching_child_rows,
            (SELECT COUNT(*) FROM {child} c
             WHERE {child_valid} AND NOT EXISTS (
                 SELECT 1 FROM {parent} p WHERE {parent_valid} AND {parent_join}
             )) AS orphan_child_rows,
            (SELECT COUNT(*) FROM {parent} p WHERE {parent_valid})
                AS parent_key_count,
            (SELECT COUNT(*) FROM {parent} p
             WHERE {parent_valid} AND EXISTS (
                 SELECT 1 FROM {child} c WHERE {child_valid} AND {parent_join}
             )) AS matched_parent_count,
            (SELECT COUNT(*) FROM {parent} p
             WHERE {parent_valid} AND NOT EXISTS (
                 SELECT 1 FROM {child} c WHERE {child_valid} AND {parent_join}
             )) AS parent_without_children,
            (SELECT COALESCE(MAX(child_count), 0)
             FROM ({child_rows_by_key}) grouped_child_keys)
                AS max_child_rows_per_parent,
            (SELECT COALESCE(SUM(child_count - 1), 0)
             FROM ({child_rows_by_key}) grouped_child_keys
             WHERE child_count > 1) AS duplicate_child_rows
    """
    result = connection.execute(sql).fetchone()
    return {
        "child_row_count": int(result[0]),
        "incomplete_reference_rows": int(result[1]),
        "matching_child_rows": int(result[2]),
        "orphan_child_rows": int(result[3]),
        "parent_key_count": int(result[4]),
        "matched_parent_count": int(result[5]),
        "parent_without_children": int(result[6]),
        "max_child_rows_per_parent": int(result[7]),
        "duplicate_child_rows": int(result[8]),
        "sql": sql.strip(),
    }


def _nonempty_value(expression: str) -> str:
    return f"{expression} IS NOT NULL AND TRIM(CAST({expression} AS VARCHAR)) <> ''"


def _relationship_confidence(evidence: dict[str, Any], child_rows: int) -> str:
    if child_rows == 0:
        return "low"
    match_percent = evidence["matching_child_rows"] * 100 / child_rows
    if match_percent >= 98 and evidence["incomplete_reference_rows"] == 0:
        return "high"
    if match_percent >= 80:
        return "medium"
    return "low"


def analyze_relationship_completeness(
    relationship_graph: dict[str, Any],
) -> dict[str, Any]:
    relationships = []
    for relationship in relationship_graph.get("relationships", []):
        evidence = relationship["evidence"]
        if evidence["child_row_count"] == 0 or evidence["parent_key_count"] == 0:
            optionality = "unknown"
        elif evidence["orphan_child_rows"] or evidence["incomplete_reference_rows"]:
            optionality = "conditional"
        elif evidence["parent_without_children"]:
            optionality = "optional"
        else:
            optionality = "mandatory"
        relationships.append(
            {
                "relationship_id": relationship["id"],
                "parent_table": relationship["parent_table"],
                "child_table": relationship["child_table"],
                "columns": relationship["columns"],
                "optionality": optionality,
                "child_row_count": evidence["child_row_count"],
                "matching_child_rows": evidence["matching_child_rows"],
                "incomplete_reference_rows": evidence["incomplete_reference_rows"],
                "orphan_child_rows": evidence["orphan_child_rows"],
                "parent_key_count": evidence["parent_key_count"],
                "matched_parent_count": evidence["matched_parent_count"],
                "parent_without_children": evidence["parent_without_children"],
                "referential_match_percent": relationship["referential_match_percent"],
                "safe_strategy": (
                    "Preserve parent rows with LEFT JOIN semantics; keep child facts at native grain."
                    if optionality in {"optional", "conditional"}
                    else "Validate the relationship before using it as a required join."
                ),
                "sql_evidence": evidence["sql"],
            }
        )

    analyzed_tables = set(relationship_graph.get("tables_analyzed", []))
    release_relationship = next(
        (
            relationship
            for relationship in relationships
            if relationship["parent_table"] == "PODetail"
            and relationship["child_table"] == "PORel"
        ),
        None,
    )
    release_tables_in_scope = {"PODetail", "PORel"}.issubset(analyzed_tables)
    if release_relationship:
        missing_release_rows = release_relationship["parent_without_children"]
        missing_release_status = "verified"
    else:
        missing_release_rows = None
        missing_release_status = (
            "unverified" if release_tables_in_scope else "not_in_scope"
        )

    orphan_by_child: dict[str, int | None] = {}
    orphan_status_by_child: dict[str, str] = {}
    for child_name in ("RcvDtl", "APInvDtl"):
        relationship = next(
            (
                item
                for item in relationships
                if item["parent_table"] == "PODetail"
                and item["child_table"] == child_name
            ),
            None,
        )
        if relationship:
            orphan_by_child[child_name] = relationship["orphan_child_rows"]
            orphan_status_by_child[child_name] = "verified"
        else:
            orphan_by_child[child_name] = None
            orphan_status_by_child[child_name] = (
                "unverified"
                if {"PODetail", child_name}.issubset(analyzed_tables)
                else "not_in_scope"
            )
    return {
        "source": "embedded_duckdb",
        "method": "relationship overlap counts with explicit missing, orphan, and incomplete rows",
        "relationships": relationships,
        "summary": {
            "relationship_count": len(relationships),
            "optionality_counts": {
                classification: sum(
                    item["optionality"] == classification for item in relationships
                )
                for classification in (
                    "mandatory",
                    "optional",
                    "conditional",
                    "unknown",
                )
            },
            "missing_porrel_parent_rows": missing_release_rows,
            "missing_porrel_status": missing_release_status,
            "orphan_records_by_child_table": orphan_by_child,
            "orphan_analysis_status_by_child_table": orphan_status_by_child,
        },
    }
