from __future__ import annotations

from itertools import combinations
from pathlib import Path
from typing import Any

from app.sample_erp.catalog import quote_identifier
from app.sample_erp.duckdb_queries import TimedDuckDBConnection, connect_read_only


def validate_model_joins(
    database_path: str | Path,
    metadata_catalog: dict[str, Any],
    candidate_keys: dict[str, Any],
    relationship_graph: dict[str, Any],
    dimensional_model: dict[str, Any],
) -> dict[str, Any]:
    path = Path(database_path).expanduser().resolve()
    if not path.exists():
        raise FileNotFoundError(f"Sample ERP database does not exist: {path}")

    tables = {table["name"]: table for table in metadata_catalog.get("tables", [])}
    keys_by_table = {table["name"]: table for table in candidate_keys.get("tables", [])}
    relationships = {
        item["id"]: item for item in relationship_graph.get("relationships", [])
    }
    fact_by_source = {
        fact["source_table"]: fact for fact in dimensional_model.get("facts", [])
    }
    used_relationship_ids = {
        step["relationship_id"]
        for fact in dimensional_model.get("facts", [])
        for dimension in fact.get("dimensions", [])
        for step in dimension.get("lookup_path", [])
    }
    connection = connect_read_only(str(path))
    try:
        relationship_checks = []
        for relationship_id in sorted(used_relationship_ids):
            relationship = relationships.get(relationship_id)
            if relationship is None:
                raise ValueError(
                    f"Model references unverified relationship {relationship_id}"
                )
            parent = relationship["parent_table"]
            child = relationship["child_table"]
            if parent not in tables or child not in tables:
                raise ValueError(
                    f"Model relationship {relationship_id} is outside the run scope"
                )
            relationship_checks.append(
                _validate_relationship(
                    connection,
                    relationship,
                    _business_key(keys_by_table.get(child, {})),
                    fact_by_source,
                )
            )

        common_columns = dimensional_model.get("common_grain_reconciliation", {}).get(
            "key_columns", []
        )
        common_facts = [
            item
            for item in dimensional_model.get("common_grain_reconciliation", {}).get(
                "fact_sources", []
            )
            if item["source_table"] != "PODetail"
        ]
        cross_fact_simulations = []
        for left, right in combinations(common_facts, 2):
            left_table = left["source_table"]
            right_table = right["source_table"]
            if left_table not in tables or right_table not in tables:
                continue
            left_columns = {item["name"] for item in tables[left_table]["columns"]}
            right_columns = {item["name"] for item in tables[right_table]["columns"]}
            if not set(common_columns).issubset(left_columns & right_columns):
                continue
            cross_fact_simulations.append(
                _simulate_cross_fact_join(
                    connection,
                    left,
                    right,
                    common_columns,
                    fact_by_source,
                )
            )
    finally:
        connection.close()

    findings = []
    for simulation in cross_fact_simulations:
        if simulation["risk_level"] == "high":
            findings.append(
                {
                    "id": simulation["id"],
                    "type": "cross_fact_fanout",
                    "risk_level": "high",
                    "left_fact": simulation["left_fact"],
                    "right_fact": simulation["right_fact"],
                    "message": simulation["risk_summary"],
                }
            )
    for check in relationship_checks:
        if check["risk_level"] == "high":
            findings.append(
                {
                    "id": check["id"],
                    "type": "dimension_lookup_fanout",
                    "risk_level": "high",
                    "message": check["risk_summary"],
                }
            )

    high_risk_count = sum(item["risk_level"] == "high" for item in findings)
    medium_risk_count = sum(
        item["risk_level"] == "medium"
        for item in [*relationship_checks, *cross_fact_simulations]
    )
    return {
        "source": "embedded_duckdb_read_only",
        "status": "high_risk_findings"
        if high_risk_count
        else "warnings"
        if medium_risk_count
        else "passed",
        "design_only": True,
        "direct_relationship_checks": relationship_checks,
        "cross_fact_simulations": cross_fact_simulations,
        "findings": findings,
        "notes": [
            "Cross-fact joins are diagnostic raw-row simulations, not proposed model joins.",
            "Fan-out above 1 is a signal interpreted against expected grain and cardinality.",
            "Composite grain counts use GROUP BY; no concatenated-key distinct count is used.",
        ],
        "summary": {
            "direct_relationships_checked": len(relationship_checks),
            "cross_fact_pairs_checked": len(cross_fact_simulations),
            "high_risk_findings": high_risk_count,
            "medium_risk_checks": medium_risk_count,
            "many_to_many_pairs": sum(
                item["many_to_many"] for item in cross_fact_simulations
            ),
            "fanout_pairs": sum(
                item["fan_out_ratio"] is not None and item["fan_out_ratio"] > 1
                for item in cross_fact_simulations
            ),
        },
    }


def _business_key(key_table: dict[str, Any]) -> list[str] | None:
    business_keys = key_table.get("business_keys", [])
    if not business_keys:
        return None
    return business_keys[0]["columns"]


def _quoted_columns(alias: str, columns: list[str]) -> str:
    return ", ".join(f"{alias}.{quote_identifier(column)}" for column in columns)


def _valid_key(alias: str, columns: list[str]) -> str:
    if not columns:
        return "TRUE"
    return " AND ".join(
        f"{alias}.{quote_identifier(column)} IS NOT NULL "
        f"AND TRIM(CAST({alias}.{quote_identifier(column)} AS VARCHAR)) <> ''"
        for column in columns
    )


def _join_condition(left_alias: str, right_alias: str, columns: list[str]) -> str:
    return " AND ".join(
        f"{left_alias}.{quote_identifier(column)} = "
        f"{right_alias}.{quote_identifier(column)}"
        for column in columns
    )


def _table(name: str) -> str:
    return f"Erp.{quote_identifier(name)}"


def _group_count_expression(
    table: str,
    alias: str,
    columns: list[str],
    *,
    where: str | None = None,
) -> str:
    select_columns = _quoted_columns(alias, columns)
    where_sql = f" WHERE {where}" if where else ""
    return (
        "SELECT COUNT(*) FROM ("
        f"SELECT {select_columns} FROM {_table(table)} {alias}{where_sql} "
        f"GROUP BY {select_columns}"
        ") AS grouped_keys"
    )


def _duplicate_group_expression(
    table: str,
    alias: str,
    columns: list[str],
    valid_key: str,
) -> str:
    select_columns = _quoted_columns(alias, columns)
    return (
        "SELECT COUNT(*) FROM ("
        f"SELECT {select_columns} FROM {_table(table)} {alias} "
        f"WHERE {valid_key} GROUP BY {select_columns} HAVING COUNT(*) > 1"
        ") AS duplicate_keys"
    )


def _validate_relationship(
    connection: TimedDuckDBConnection,
    relationship: dict[str, Any],
    child_grain_key: list[str] | None,
    fact_by_source: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    parent = relationship["parent_table"]
    child = relationship["child_table"]
    columns = relationship["columns"]
    parent_valid = _valid_key("p", columns)
    child_valid = _valid_key("c", columns)
    parent_to_child_join = _join_condition("p", "c", columns)
    child_to_parent_join = _join_condition("c", "p", columns)
    parent_table = _table(parent)
    child_table = _table(child)
    child_business_key = child_grain_key or []
    child_grain_before = _group_count_expression(
        child,
        "c",
        child_business_key,
    )
    child_grain_after = (
        "SELECT COUNT(*) FROM ("
        f"SELECT {_quoted_columns('c', child_business_key)} "
        f"FROM {child_table} c LEFT JOIN {parent_table} p "
        f"ON {child_to_parent_join} "
        f"GROUP BY {_quoted_columns('c', child_business_key)}"
        ") AS joined_child_grain"
        if child_business_key
        else "SELECT NULL"
    )
    parent_grain = columns
    parent_grain_before = _group_count_expression(parent, "p", parent_grain)
    parent_grain_after = (
        "SELECT COUNT(*) FROM ("
        f"SELECT {_quoted_columns('p', parent_grain)} "
        f"FROM {parent_table} p LEFT JOIN {child_table} c "
        f"ON {parent_to_child_join} "
        f"GROUP BY {_quoted_columns('p', parent_grain)}"
        ") AS joined_parent_grain"
    )
    sql = f"""
        SELECT
            (SELECT COUNT(*) FROM {parent_table}) AS parent_row_count,
            (SELECT COUNT(*) FROM {child_table}) AS child_row_count,
            ({_duplicate_group_expression(parent, "p", columns, parent_valid)})
                AS parent_duplicate_key_groups,
            (SELECT COUNT(*) FROM {parent_table} p WHERE NOT ({parent_valid}))
                AS parent_null_key_rows,
            ({
        _duplicate_group_expression(
            child, "c", child_business_key, _valid_key("c", child_business_key)
        )
        if child_business_key
        else "SELECT 0"
    })
                AS child_duplicate_grain_groups,
            (SELECT COUNT(*) FROM {child_table} c
             WHERE {child_valid} AND EXISTS (
                 SELECT 1 FROM {parent_table} p
                 WHERE {parent_valid} AND {child_to_parent_join}
             )) AS matching_child_rows,
            (SELECT COUNT(*) FROM {child_table} c
             WHERE NOT ({child_valid}) OR NOT EXISTS (
                 SELECT 1 FROM {parent_table} p
                 WHERE {parent_valid} AND {child_to_parent_join}
             )) AS unmatched_child_rows,
            (SELECT COUNT(*) FROM {parent_table} p
             WHERE {parent_valid} AND NOT EXISTS (
                 SELECT 1 FROM {child_table} c
                 WHERE {child_valid} AND {parent_to_child_join}
             )) AS parent_without_children,
            (SELECT COUNT(*) FROM {child_table} c
             LEFT JOIN {parent_table} p ON {child_to_parent_join})
                AS child_to_parent_joined_rows,
            (SELECT COUNT(*) FROM {parent_table} p
             LEFT JOIN {child_table} c ON {parent_to_child_join})
                AS parent_to_child_joined_rows,
            ({child_grain_before}) AS child_distinct_grain_before,
            ({child_grain_after}) AS child_distinct_grain_after,
            ({parent_grain_before}) AS parent_distinct_key_before,
            ({parent_grain_after}) AS parent_distinct_key_after
    """
    result = connection.execute(sql).fetchone()
    parent_rows = int(result[0])
    child_rows = int(result[1])
    parent_duplicate_groups = int(result[2])
    parent_null_key_rows = int(result[3])
    child_duplicate_groups = int(result[4])
    child_to_parent_rows = int(result[8])
    parent_to_child_rows = int(result[9])
    child_to_parent_fanout = (
        round(child_to_parent_rows / child_rows, 4) if child_rows else None
    )
    parent_to_child_fanout = (
        round(parent_to_child_rows / parent_rows, 4) if parent_rows else None
    )
    parent_is_unique = parent_duplicate_groups == 0 and parent_null_key_rows == 0
    risk_level = (
        "high"
        if not parent_is_unique or child_to_parent_fanout and child_to_parent_fanout > 1
        else "medium"
        if int(result[6]) or int(result[7])
        else "low"
    )
    return {
        "id": relationship["id"],
        "parent_table": parent,
        "child_table": child,
        "join_columns": columns,
        "expected_cardinality": relationship["child_to_parent_cardinality"],
        "parent_row_count": parent_rows,
        "child_row_count": child_rows,
        "parent_is_unique": parent_is_unique,
        "parent_duplicate_key_groups": parent_duplicate_groups,
        "parent_null_key_rows": parent_null_key_rows,
        "child_duplicate_grain_groups": child_duplicate_groups,
        "matching_child_rows": int(result[5]),
        "unmatched_child_rows": int(result[6]),
        "parent_without_children": int(result[7]),
        "child_to_parent_joined_row_count": child_to_parent_rows,
        "child_to_parent_fan_out_ratio": child_to_parent_fanout,
        "parent_to_child_joined_row_count": parent_to_child_rows,
        "parent_to_child_fan_out_ratio": parent_to_child_fanout,
        "child_distinct_grain_key_count_before": result[10],
        "child_distinct_grain_key_count_after": result[11],
        "parent_distinct_key_count_before": result[12],
        "parent_distinct_key_count_after": result[13],
        "measure_reconciliation": _reconcile_relationship_measures(
            connection,
            parent,
            child,
            parent_to_child_join,
            fact_by_source,
        ),
        "risk_level": risk_level,
        "risk_summary": (
            "The verified parent key is not unique or child-to-parent joining expands rows."
            if risk_level == "high"
            else "Unmatched child rows or parents without children require review."
            if risk_level == "medium"
            else "Observed join behavior is consistent with the verified relationship."
        ),
        "sql": sql.strip(),
    }


def _reconcile_relationship_measures(
    connection: TimedDuckDBConnection,
    parent: str,
    child: str,
    join_condition: str,
    fact_by_source: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    measures = []
    for side, source_table, alias in (
        ("parent", parent, "p"),
        ("child", child, "c"),
    ):
        fact = fact_by_source.get(source_table)
        if not fact:
            continue
        for measure in fact.get("measures", []):
            source_column = measure.get("source_column")
            if not source_column or measure.get("aggregation") != "SUM":
                continue
            expression = f"{alias}.{quote_identifier(source_column)}"
            if side == "parent":
                sql = (
                    f"SELECT SUM({expression}) FROM {_table(parent)} p "
                    f"LEFT JOIN {_table(child)} c ON {join_condition}"
                )
            else:
                sql = (
                    f"SELECT SUM({expression}) FROM {_table(parent)} p "
                    f"LEFT JOIN {_table(child)} c ON {join_condition}"
                )
            before = connection.execute(
                f"SELECT SUM({quote_identifier(source_column)}) "
                f"FROM {_table(source_table)}"
            ).fetchone()[0]
            after = connection.execute(sql).fetchone()[0]
            measures.append(
                {
                    "fact_table": source_table,
                    "measure": measure["name"],
                    "source_column": source_column,
                    "source_total": _number(before),
                    "joined_total": _number(after),
                    "changed_by_join": _changed(before, after),
                    "sql": sql,
                }
            )
    return measures


def _simulate_cross_fact_join(
    connection: TimedDuckDBConnection,
    left: dict[str, Any],
    right: dict[str, Any],
    common_columns: list[str],
    fact_by_source: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    left_table = left["source_table"]
    right_table = right["source_table"]
    left_source = _table(left_table)
    right_source = _table(right_table)
    left_join = _join_condition("l", "r", common_columns)
    right_join = _join_condition("r", "l", common_columns)
    left_key_valid = _valid_key("l", common_columns)
    right_key_valid = _valid_key("r", common_columns)
    left_duplicate_sql = _duplicate_group_expression(
        left_table,
        "l",
        common_columns,
        left_key_valid,
    )
    right_duplicate_sql = _duplicate_group_expression(
        right_table,
        "r",
        common_columns,
        right_key_valid,
    )
    left_distinct_sql = _group_count_expression(
        left_table,
        "l",
        common_columns,
    )
    right_distinct_sql = _group_count_expression(
        right_table,
        "r",
        common_columns,
    )
    coalesced_columns = [
        f"COALESCE(l.{quote_identifier(column)}, r.{quote_identifier(column)}) "
        f"AS {quote_identifier(column)}"
        for column in common_columns
    ]
    coalesced_group = ", ".join(
        f"COALESCE(l.{quote_identifier(column)}, r.{quote_identifier(column)})"
        for column in common_columns
    )
    joined_distinct_sql = (
        "SELECT COUNT(*) FROM ("
        f"SELECT {', '.join(coalesced_columns)} "
        f"FROM {left_source} l FULL OUTER JOIN {right_source} r ON {left_join} "
        f"GROUP BY {coalesced_group}"
        ") AS joined_grain"
    )
    sql = f"""
        SELECT
            (SELECT COUNT(*) FROM {left_source}) AS left_input_rows,
            (SELECT COUNT(*) FROM {right_source}) AS right_input_rows,
            ({left_duplicate_sql}) AS left_duplicate_grain_groups,
            ({right_duplicate_sql}) AS right_duplicate_grain_groups,
            (SELECT COUNT(*) FROM {left_source} l
             LEFT JOIN {right_source} r ON {left_join}) AS left_joined_rows,
            (SELECT COUNT(*) FROM {left_source} l
             INNER JOIN {right_source} r ON {left_join}) AS matched_join_rows,
            (SELECT COUNT(*) FROM {left_source} l
             WHERE NOT EXISTS (
                 SELECT 1 FROM {right_source} r
                 WHERE {left_key_valid} AND {right_key_valid} AND {left_join}
             )) AS unmatched_left_rows,
            (SELECT COUNT(*) FROM {right_source} r
             WHERE NOT EXISTS (
                 SELECT 1 FROM {left_source} l
                 WHERE {right_key_valid} AND {left_key_valid} AND {right_join}
             )) AS unmatched_right_rows,
            ({left_distinct_sql}) AS left_distinct_grain_before,
            ({right_distinct_sql}) AS right_distinct_grain_before,
            ({joined_distinct_sql}) AS joined_distinct_grain_after
    """
    row = connection.execute(sql).fetchone()
    left_rows = int(row[0])
    right_rows = int(row[1])
    left_duplicate_groups = int(row[2])
    right_duplicate_groups = int(row[3])
    joined_rows = int(row[4])
    fan_out_ratio = round(joined_rows / left_rows, 4) if left_rows else None
    many_to_many = left_duplicate_groups > 0 and right_duplicate_groups > 0
    measure_reconciliation = _reconcile_cross_fact_measures(
        connection,
        left_table,
        right_table,
        left_join,
        fact_by_source,
    )
    has_measure_multiplication = any(
        item["left_measure_changed"] or item["right_measure_changed"]
        for item in measure_reconciliation
    )
    high_risk = bool(row[5]) and (
        (fan_out_ratio is not None and fan_out_ratio > 1)
        or many_to_many
        or has_measure_multiplication
    )
    return {
        "id": f"raw-{left_table}-to-{right_table}",
        "simulation_type": "diagnostic_raw_fact_pair",
        "left_fact": left["fact_name"],
        "right_fact": right["fact_name"],
        "left_table": left_table,
        "right_table": right_table,
        "join_columns": common_columns,
        "input_row_count": left_rows,
        "right_input_row_count": right_rows,
        "joined_row_count": joined_rows,
        "matched_join_row_count": int(row[5]),
        "fan_out_ratio": fan_out_ratio,
        "distinct_grain_key_counts_before": {
            left_table: int(row[8]),
            right_table: int(row[9]),
        },
        "distinct_grain_key_count_after": int(row[10]),
        "duplicate_key_groups": {
            left_table: left_duplicate_groups,
            right_table: right_duplicate_groups,
        },
        "unmatched_records": {
            left_table: int(row[6]),
            right_table: int(row[7]),
        },
        "many_to_many": many_to_many,
        "risk_level": "high"
        if high_risk
        else "medium"
        if int(row[6]) or int(row[7])
        else "low",
        "risk_summary": (
            "Raw independent-fact rows multiply at the shared grain and can duplicate measures."
            if high_risk
            else "No multiplicative cross-fact behavior was observed for this shared grain."
        ),
        "measure_reconciliation": measure_reconciliation,
        "sql": sql.strip(),
    }


def _reconcile_cross_fact_measures(
    connection: TimedDuckDBConnection,
    left_table: str,
    right_table: str,
    join_condition: str,
    fact_by_source: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    selected_measures = []
    for side, source_table in (("left", left_table), ("right", right_table)):
        fact = fact_by_source.get(source_table)
        if not fact:
            continue
        measure = next(
            (
                item
                for item in fact.get("measures", [])
                if item.get("source_column") and item.get("aggregation") == "SUM"
            ),
            None,
        )
        if measure:
            selected_measures.append((side, source_table, measure))

    if len(selected_measures) < 2:
        return []
    left_measure = selected_measures[0][2]
    right_measure = selected_measures[1][2]
    left_column = quote_identifier(left_measure["source_column"])
    right_column = quote_identifier(right_measure["source_column"])
    left_sql = (
        f"SELECT SUM(l.{left_column}) FROM {_table(left_table)} l "
        f"LEFT JOIN {_table(right_table)} r ON {join_condition}"
    )
    right_sql = (
        f"SELECT SUM(r.{right_column}) FROM {_table(left_table)} l "
        f"LEFT JOIN {_table(right_table)} r ON {join_condition}"
    )
    left_before = connection.execute(
        f"SELECT SUM({left_column}) FROM {_table(left_table)}"
    ).fetchone()[0]
    right_before = connection.execute(
        f"SELECT SUM({right_column}) FROM {_table(right_table)}"
    ).fetchone()[0]
    left_after = connection.execute(left_sql).fetchone()[0]
    right_after = connection.execute(right_sql).fetchone()[0]
    return [
        {
            "left_measure": left_measure["name"],
            "left_source_total": _number(left_before),
            "left_joined_total": _number(left_after),
            "left_measure_changed": _changed(left_before, left_after),
            "right_measure": right_measure["name"],
            "right_source_total": _number(right_before),
            "right_joined_total": _number(right_after),
            "right_measure_changed": _changed(right_before, right_after),
            "sql": [left_sql, right_sql],
        }
    ]


def _number(value: Any) -> float | int | None:
    if value is None:
        return None
    if isinstance(value, int):
        return value
    return float(value)


def _changed(before: Any, after: Any) -> bool:
    if before is None or after is None:
        return before != after
    return abs(float(before) - float(after)) > 1e-8
