from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import sqlglot
from sqlglot import ErrorLevel
from sqlglot.errors import ParseError

from app.sample_erp.catalog import quote_identifier
from app.sample_erp.duckdb_queries import TimedDuckDBConnection, connect_read_only

_SQL_FILES = ("create_tables.sql", "transformations.sql")
_UNSAFE_SQL = re.compile(
    r"\b(?:DROP\b|TRUNCATE\s+TABLE\b|DELETE\s+FROM\b)",
    re.IGNORECASE,
)
_SELECT_STAR = re.compile(
    r"\bSELECT\s+(?:DISTINCT\s+)?(?:[A-Za-z_][A-Za-z0-9_]*\s*\.\s*)?\*\s+FROM\b",
    re.IGNORECASE,
)
_SIMPLE_MULTIPLICATION = re.compile(
    r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*\*\s*([A-Za-z_][A-Za-z0-9_]*)\s*$"
)


def _tsql_identifier(value: str) -> str:
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", value):
        raise ValueError(f"Invalid SQL Server identifier: {value!r}")
    return f"[{value}]"


def _tsql_table(name: str, schema: str = "Erp") -> str:
    return f"{_tsql_identifier(schema)}.{_tsql_identifier(name)}"


def _duckdb_table(name: str, schema: str = "Erp") -> str:
    return f"{quote_identifier(schema)}.{quote_identifier(name)}"


def _sqlserver_type(source_type: str | None) -> str:
    normalized = (source_type or "").strip().upper()
    decimal_match = re.fullmatch(r"(?:DECIMAL|NUMERIC)\s*\((\d+)\s*,\s*(\d+)\)", normalized)
    if decimal_match:
        precision = min(int(decimal_match.group(1)), 38)
        scale = min(int(decimal_match.group(2)), precision)
        return f"DECIMAL({precision}, {scale})"
    if normalized.startswith(("VARCHAR", "CHAR", "STRING", "TEXT")):
        return "NVARCHAR(4000)"
    if normalized.startswith(("DECIMAL", "NUMERIC")):
        return "DECIMAL(19, 4)"
    if normalized in {"DOUBLE", "FLOAT", "REAL"}:
        return "DECIMAL(19, 4)"
    if normalized in {"BIGINT", "UBIGINT"}:
        return "BIGINT"
    if normalized in {"INTEGER", "INT", "UINTEGER"}:
        return "INT"
    if normalized in {"SMALLINT", "USMALLINT"}:
        return "SMALLINT"
    if normalized in {"TINYINT", "UTINYINT"}:
        return "TINYINT"
    if normalized in {"BOOLEAN", "BOOL"}:
        return "BIT"
    if normalized == "DATE":
        return "DATE"
    if normalized.startswith(("TIMESTAMP", "DATETIME")):
        return "DATETIME2(6)"
    if normalized.startswith("TIME"):
        return "TIME(6)"
    if normalized in {"UUID", "UNIQUEIDENTIFIER"}:
        return "UNIQUEIDENTIFIER"
    if normalized in {"BLOB", "BYTEA", "VARBINARY"}:
        return "VARBINARY(MAX)"
    return "NVARCHAR(4000)"


def _column_type(
    metadata_by_name: dict[str, dict[str, Any]],
    table_name: str,
    column_name: str,
) -> str:
    table = metadata_by_name.get(table_name)
    if table is None:
        raise ValueError(f"Model source table {table_name} is outside the run scope")
    column = next(
        (item for item in table.get("columns", []) if item["name"] == column_name),
        None,
    )
    if column is None:
        raise ValueError(
            f"Model source column {table_name}.{column_name} is not in the discovered catalog"
        )
    return _sqlserver_type(column.get("data_type"))


def _append_column(
    columns: list[tuple[str, str]],
    seen: set[str],
    name: str,
    sql_type: str,
) -> None:
    normalized = name.casefold()
    if normalized in seen:
        return
    columns.append((name, sql_type))
    seen.add(normalized)


def _measure_expression(
    measure: dict[str, Any],
    source_alias: str,
    *,
    aggregate: bool = False,
) -> str:
    source_column = measure.get("source_column")
    aggregation = measure.get("aggregation")
    if source_column:
        expression = f"{source_alias}.{_tsql_identifier(source_column)}"
        if aggregate and aggregation == "weighted_average":
            weight = measure.get("weight_column")
            if not weight:
                raise ValueError(f"Weighted measure {measure['name']} has no weight")
            weight_expression = f"{source_alias}.{_tsql_identifier(weight)}"
            return (
                f"SUM({expression} * {weight_expression}) / "
                f"NULLIF(SUM({weight_expression}), 0)"
            )
        return expression
    source_expression = measure.get("source_expression")
    if source_expression:
        multiplication = _SIMPLE_MULTIPLICATION.fullmatch(source_expression)
        if multiplication:
            left, right = multiplication.groups()
            return (
                f"{source_alias}.{_tsql_identifier(left)} * "
                f"{source_alias}.{_tsql_identifier(right)}"
            )
    raise ValueError(f"Unsupported source expression for measure {measure['name']}")


def _fact_table_columns(
    fact: dict[str, Any],
    metadata_by_name: dict[str, dict[str, Any]],
) -> list[tuple[str, str]]:
    source_table = fact["source_table"]
    columns: list[tuple[str, str]] = []
    seen: set[str] = set()
    for source_column in fact.get("source_business_key_columns") or []:
        _append_column(
            columns,
            seen,
            f"source_{source_column}",
            _column_type(metadata_by_name, source_table, source_column),
        )
    for source_column in fact.get("degenerate_dimensions", []):
        _append_column(
            columns,
            seen,
            f"source_{source_column}",
            _column_type(metadata_by_name, source_table, source_column),
        )
    for measure in fact.get("measures", []):
        source_column = measure.get("source_column")
        source_type = (
            _column_type(metadata_by_name, source_table, source_column)
            if source_column
            else "DECIMAL(19, 4)"
        )
        _append_column(columns, seen, measure["name"], source_type)
    for dimension in fact.get("dimensions", []):
        key_name = dimension["surrogate_key"]
        key_type = "INT" if key_name.endswith("_date_key") or key_name == "date_key" else "BIGINT"
        _append_column(columns, seen, key_name, key_type)
    _append_column(columns, seen, "load_timestamp_utc", "DATETIME2(6)")
    return columns


def _dimension_table_columns(
    dimension: dict[str, Any],
    metadata_by_name: dict[str, dict[str, Any]],
) -> list[tuple[str, str]]:
    if dimension["name"] == "dim_date":
        return [
            ("date_key", "INT"),
            ("date_value", "DATE"),
            ("calendar_year", "SMALLINT"),
            ("calendar_quarter", "TINYINT"),
            ("calendar_month", "TINYINT"),
            ("day_of_month", "TINYINT"),
            ("day_of_week", "TINYINT"),
        ]

    source_table = dimension.get("source_table")
    if not source_table:
        raise ValueError(f"Dimension {dimension['name']} has no source table")
    columns: list[tuple[str, str]] = []
    seen: set[str] = set()
    for source_column in dimension.get("source_columns", []):
        if source_column in {"SysRowID", "SysRevID"}:
            continue
        _append_column(
            columns,
            seen,
            f"source_{source_column}",
            _column_type(metadata_by_name, source_table, source_column),
        )
    if dimension.get("scd_strategy") == "Type 2":
        _append_column(columns, seen, "valid_from_utc", "DATETIME2(6)")
        _append_column(columns, seen, "valid_to_utc", "DATETIME2(6)")
        _append_column(columns, seen, "is_current", "BIT")
    _append_column(columns, seen, "load_timestamp_utc", "DATETIME2(6)")
    return columns


def _create_tables_sql(
    model: dict[str, Any],
    metadata_by_name: dict[str, dict[str, Any]],
) -> tuple[str, dict[str, list[str]]]:
    statements = [
        "-- Generated T-SQL. Not executed against SQL Server.",
        "-- Create schema before deploying these proposed warehouse objects.",
        "CREATE SCHEMA [dw];",
        "",
    ]
    target_columns: dict[str, list[str]] = {}
    for dimension in model.get("dimensions", []):
        table_name = dimension["name"]
        columns = _dimension_table_columns(dimension, metadata_by_name)
        surrogate = dimension["surrogate_key"]["name"]
        if table_name == "dim_date":
            body = [
                f"    {_tsql_identifier(name)} {sql_type} NOT NULL"
                for name, sql_type in columns
            ]
            body.append(
                f"    CONSTRAINT {_tsql_identifier(f'PK_{table_name}')} "
                f"PRIMARY KEY ({_tsql_identifier(surrogate)})"
            )
        else:
            body = [
                f"    {_tsql_identifier(surrogate)} BIGINT IDENTITY(1,1) NOT NULL"
            ]
            for name, sql_type in columns:
                nullability = (
                    "NOT NULL"
                    if name in {"valid_from_utc", "load_timestamp_utc"}
                    else "NULL"
                )
                if name == "is_current":
                    nullability = "NOT NULL"
                body.append(
                    f"    {_tsql_identifier(name)} {sql_type} {nullability}"
                )
            body.append(
                f"    CONSTRAINT {_tsql_identifier(f'PK_{table_name}')} "
                f"PRIMARY KEY ({_tsql_identifier(surrogate)})"
            )
        statements.append(
            f"CREATE TABLE [dw].{_tsql_identifier(table_name)} (\n"
            + ",\n".join(body)
            + "\n);"
        )
        target_columns[table_name] = (
            [name for name, _ in columns]
            if table_name == "dim_date"
            else [surrogate, *(name for name, _ in columns)]
        )
        statements.append("")

    for fact in model.get("facts", []):
        table_name = fact["name"]
        columns = _fact_table_columns(fact, metadata_by_name)
        surrogate = fact["surrogate_key"]["name"]
        body = [
            f"    {_tsql_identifier(surrogate)} BIGINT IDENTITY(1,1) NOT NULL"
        ]
        for name, sql_type in columns:
            nullability = "NOT NULL" if name == "load_timestamp_utc" else "NULL"
            body.append(f"    {_tsql_identifier(name)} {sql_type} {nullability}")
        body.append(
            f"    CONSTRAINT {_tsql_identifier(f'PK_{table_name}')} "
            f"PRIMARY KEY ({_tsql_identifier(surrogate)})"
        )
        statements.append(
            f"CREATE TABLE [dw].{_tsql_identifier(table_name)} (\n"
            + ",\n".join(body)
            + "\n);"
        )
        target_columns[table_name] = [
            surrogate,
            *(name for name, _ in columns),
        ]
        statements.append("")
    return "\n".join(statements).rstrip() + "\n", target_columns


def _source_path_joins(
    source_table: str,
    path: list[dict[str, Any]],
    alias_suffix: str,
) -> tuple[list[str], str]:
    aliases = {source_table: "src"}
    joins = []
    for index, step in enumerate(path):
        from_table = step["from_table"]
        to_table = step["to_table"]
        from_alias = aliases.get(from_table)
        if from_alias is None:
            raise ValueError(f"Lookup path is disconnected at {from_table}")
        to_alias = f"lk_{alias_suffix}_{index}"
        conditions = [
            f"{from_alias}.{_tsql_identifier(column)} = "
            f"{to_alias}.{_tsql_identifier(column)}"
            for column in step["join_columns"]
        ]
        if not conditions:
            raise ValueError("Verified lookup path has no join columns")
        joins.append(
            f"LEFT JOIN {_tsql_table(to_table)} AS {_tsql_identifier(to_alias)} "
            f"ON {' AND '.join(conditions)}"
        )
        aliases[to_table] = to_alias
    return joins, aliases[path[-1]["to_table"]] if path else "src"


def _dimension_load_sql(
    dimension: dict[str, Any],
    metadata_by_name: dict[str, dict[str, Any]],
) -> tuple[str | None, list[str]]:
    table_name = dimension["name"]
    if table_name == "dim_date":
        date_roles = dimension.get("role_playing_roles", [])
        if not date_roles:
            return None, []
        date_selects = []
        for role in date_roles:
            source_table = role["source_table"]
            source_column = role["source_column"]
            date_selects.append(
                f"SELECT CAST({_tsql_identifier(source_column)} AS DATE) AS [date_value] "
                f"FROM {_tsql_table(source_table)} "
                f"WHERE {_tsql_identifier(source_column)} IS NOT NULL"
            )
        sql = (
            ";WITH [source_dates] AS (\n    "
            + "\n    UNION\n    ".join(date_selects)
            + "\n)\n"
            "INSERT INTO [dw].[dim_date] "
            "([date_key], [date_value], [calendar_year], [calendar_quarter], "
            "[calendar_month], [day_of_month], [day_of_week])\n"
            "SELECT CONVERT(INT, CONVERT(CHAR(8), [date_value], 112)), "
            "[date_value], DATEPART(YEAR, [date_value]), "
            "DATEPART(QUARTER, [date_value]), DATEPART(MONTH, [date_value]), "
            "DATEPART(DAY, [date_value]), DATEPART(WEEKDAY, [date_value])\n"
            "FROM [source_dates] AS [dates]\n"
            "WHERE NOT EXISTS (\n"
            "    SELECT 1 FROM [dw].[dim_date] AS [existing]\n"
            "    WHERE [existing].[date_value] = [dates].[date_value]\n"
            ");"
        )
        return sql, [
            "date_key",
            "date_value",
            "calendar_year",
            "calendar_quarter",
            "calendar_month",
            "day_of_month",
            "day_of_week",
        ]

    source_table = dimension.get("source_table")
    business_keys = dimension.get("business_key_columns") or []
    if not source_table or not business_keys:
        return None, []
    source_metadata = metadata_by_name[source_table]
    source_columns = [
        column["name"]
        for column in source_metadata.get("columns", [])
        if column["name"] not in {"SysRowID", "SysRevID"}
    ]
    output_columns = [f"source_{name}" for name in source_columns]
    selection = [
        f"src.{_tsql_identifier(name)} AS {_tsql_identifier(f'source_{name}')}"
        for name in source_columns
    ]
    if dimension.get("scd_strategy") == "Type 2":
        output_columns.extend(["valid_from_utc", "valid_to_utc", "is_current"])
        selection.extend(
            [
                "SYSUTCDATETIME() AS [valid_from_utc]",
                "CAST(NULL AS DATETIME2(6)) AS [valid_to_utc]",
                "CAST(1 AS BIT) AS [is_current]",
            ]
        )
    output_columns.append("load_timestamp_utc")
    selection.append("SYSUTCDATETIME() AS [load_timestamp_utc]")
    key_match = " AND ".join(
        f"[existing].{_tsql_identifier(f'source_{key}')} = "
        f"src.{_tsql_identifier(key)}"
        for key in business_keys
    )
    current_filter = (
        " AND [existing].[is_current] = 1"
        if dimension.get("scd_strategy") == "Type 2"
        else ""
    )
    non_null_filter = " AND ".join(
        f"src.{_tsql_identifier(key)} IS NOT NULL" for key in business_keys
    )
    sql = (
        (
            "-- Type 2 template inserts unseen business keys only; source-specific "
            "attribute change detection and history maintenance still require an explicit policy.\n"
            if dimension.get("scd_strategy") == "Type 2"
            else ""
        )
        + f"INSERT INTO [dw].{_tsql_identifier(table_name)} "
        f"({', '.join(_tsql_identifier(name) for name in output_columns)})\n"
        f"SELECT {', '.join(selection)}\n"
        f"FROM {_tsql_table(source_table)} AS [src]\n"
        f"WHERE {non_null_filter} AND NOT EXISTS (\n"
        f"    SELECT 1 FROM [dw].{_tsql_identifier(table_name)} AS [existing]\n"
        f"    WHERE {key_match}{current_filter}\n"
        ");"
    )
    return sql, output_columns


def _fact_load_sql(
    fact: dict[str, Any],
    model: dict[str, Any],
    metadata_by_name: dict[str, dict[str, Any]],
) -> tuple[str, list[str]]:
    source_table = fact["source_table"]
    target_table = fact["name"]
    insert_columns = [name for name, _ in _fact_table_columns(fact, metadata_by_name)]
    select_items = []
    selected_columns: set[str] = set()
    joins = []

    def add_select(target: str, expression: str) -> None:
        normalized = target.casefold()
        if normalized not in selected_columns:
            select_items.append(
                f"{expression} AS {_tsql_identifier(target)}"
            )
            selected_columns.add(normalized)

    for source_column in fact.get("source_business_key_columns") or []:
        add_select(
            f"source_{source_column}",
            f"src.{_tsql_identifier(source_column)}",
        )
    for source_column in fact.get("degenerate_dimensions", []):
        add_select(
            f"source_{source_column}",
            f"src.{_tsql_identifier(source_column)}",
        )
    for measure in fact.get("measures", []):
        expression = _measure_expression(measure, "src")
        add_select(measure["name"], expression)

    for index, dimension in enumerate(fact.get("dimensions", [])):
        dimension_name = dimension["name"]
        alias_suffix = f"{target_table}_{index}"
        path = dimension.get("lookup_path", [])
        if dimension_name == "dim_date":
            date_column = dimension.get("source_column")
            if not date_column:
                add_select(
                    dimension["surrogate_key"],
                    "CAST(NULL AS INT)",
                )
                continue
            path_joins, source_alias = _source_path_joins(
                source_table, path, alias_suffix
            )
            joins.extend(path_joins)
            date_alias = f"date_{alias_suffix}"
            joins.append(
                f"LEFT JOIN [dw].[dim_date] AS {_tsql_identifier(date_alias)} "
                f"ON {_tsql_identifier(date_alias)}.[date_value] = "
                f"CAST({_tsql_identifier(source_alias)}."
                f"{_tsql_identifier(date_column)} AS DATE)"
            )
            add_select(
                dimension["surrogate_key"],
                f"{_tsql_identifier(date_alias)}."
                f"{_tsql_identifier(dimension['surrogate_key'])}",
            )
            continue

        model_dimension = next(
            (
                item
                for item in model.get("dimensions", [])
                if item["name"] == dimension_name
            ),
            None,
        )
        dimension_key = (
            model_dimension.get("business_key_columns") if model_dimension else None
        )
        dimension_source = (
            model_dimension.get("source_table") if model_dimension else None
        )
        if not dimension_key or not dimension_source:
            add_select(
                dimension["surrogate_key"],
                "CAST(NULL AS BIGINT)",
            )
            continue
        path_joins, final_alias = _source_path_joins(
            source_table, path, alias_suffix
        )
        joins.extend(path_joins)
        dimension_alias = f"dim_{alias_suffix}"
        key_conditions = [
            f"{_tsql_identifier(dimension_alias)}."
            f"{_tsql_identifier(f'source_{key}')} = "
            f"{_tsql_identifier(final_alias)}.{_tsql_identifier(key)}"
            for key in dimension_key
        ]
        if model_dimension.get("scd_strategy") == "Type 2":
            key_conditions.append(f"{_tsql_identifier(dimension_alias)}.[is_current] = 1")
        joins.append(
            f"LEFT JOIN [dw].{_tsql_identifier(dimension_name)} AS "
            f"{_tsql_identifier(dimension_alias)} ON "
            + " AND ".join(key_conditions)
        )
        add_select(
            dimension["surrogate_key"],
            f"{_tsql_identifier(dimension_alias)}."
            f"{_tsql_identifier(dimension['surrogate_key'])}",
        )

    add_select("load_timestamp_utc", "SYSUTCDATETIME()")
    key_columns = fact.get("source_business_key_columns") or []
    if key_columns:
        dedupe = " AND ".join(
            f"[existing].{_tsql_identifier(f'source_{key}')} = "
            f"src.{_tsql_identifier(key)}"
            for key in key_columns
        )
        key_filter = " AND ".join(
            f"src.{_tsql_identifier(key)} IS NOT NULL" for key in key_columns
        )
        not_exists = f"\nWHERE {key_filter} AND NOT EXISTS (SELECT 1 FROM [dw].{_tsql_identifier(target_table)} AS [existing] WHERE {dedupe})"
    else:
        not_exists = ""

    sql = (
        f"-- Native-grain load for {target_table}; optional dimension lookups use LEFT JOIN.\n"
        f"INSERT INTO [dw].{_tsql_identifier(target_table)} "
        f"({', '.join(_tsql_identifier(name) for name in insert_columns)})\n"
        f"SELECT {', '.join(select_items)}\n"
        f"FROM {_tsql_table(source_table)} AS [src]"
        + ("\n" + "\n".join(joins) if joins else "")
        + not_exists
        + ";"
    )
    return sql, insert_columns


def _common_grain_sql(
    model: dict[str, Any],
    fact_by_name: dict[str, dict[str, Any]],
) -> str | None:
    reconciliation = model.get("common_grain_reconciliation", {})
    if reconciliation.get("status") != "available":
        return None
    key_columns = reconciliation.get("key_columns", [])
    sources = reconciliation.get("fact_sources", [])
    line_source = next(
        (
            source
            for source in sources
            if source["source_table"] == "PODetail"
        ),
        None,
    )
    if line_source is None:
        return None
    ctes = []
    aliases = {}
    for index, source in enumerate(sources):
        fact = fact_by_name.get(source["fact_name"])
        if fact is None:
            continue
        source_table = source["source_table"]
        alias = f"g{index}"
        aliases[source_table] = alias
        select_items = [
            f"src.{_tsql_identifier(column)}"
            for column in key_columns
        ]
        for measure in fact.get("measures", []):
            try:
                expression = _measure_expression(measure, "src", aggregate=True)
            except ValueError:
                continue
            if measure.get("aggregation") == "weighted_average":
                expression = (
                    f"SUM(src.{_tsql_identifier(measure['source_column'])} * "
                    f"src.{_tsql_identifier(measure['weight_column'])}) / "
                    f"NULLIF(SUM(src.{_tsql_identifier(measure['weight_column'])}), 0)"
                )
            elif measure.get("aggregation") == "LAST_NON_NULL":
                continue
            else:
                expression = f"SUM({expression})"
            select_items.append(
                f"{expression} AS {_tsql_identifier(measure['name'])}"
            )
        ctes.append(
            f"{_tsql_identifier(alias)} AS (\n"
            f"    SELECT {', '.join(select_items)}\n"
            f"    FROM {_tsql_table(source_table)} AS [src]\n"
            f"    GROUP BY {', '.join(f'src.{_tsql_identifier(column)}' for column in key_columns)}\n"
            ")"
        )
    base_alias = aliases.get("PODetail")
    if not base_alias:
        return None
    joins = []
    select_items = [
        f"{_tsql_identifier(base_alias)}.{_tsql_identifier(column)}"
        for column in key_columns
    ]
    for source in sources:
        source_table = source["source_table"]
        alias = aliases.get(source_table)
        if not alias or source_table == "PODetail":
            continue
        joins.append(
            f"LEFT JOIN {_tsql_identifier(alias)} ON "
            + " AND ".join(
                f"{_tsql_identifier(base_alias)}.{_tsql_identifier(column)} = "
                f"{_tsql_identifier(alias)}.{_tsql_identifier(column)}"
                for column in key_columns
            )
        )
    for source in sources:
        source_table = source["source_table"]
        alias = aliases.get(source_table)
        fact = fact_by_name.get(source["fact_name"])
        if not alias or fact is None:
            continue
        for measure in fact.get("measures", []):
            if measure.get("aggregation") == "LAST_NON_NULL":
                continue
            if measure.get("aggregation") == "weighted_average":
                continue
            target_column = f"{source_table}_{measure['name']}"
            select_items.append(
                f"{_tsql_identifier(alias)}.{_tsql_identifier(measure['name'])} "
                f"AS {_tsql_identifier(target_column)}"
            )
    return (
        "-- Diagnostic reconciliation: each fact is aggregated independently before LEFT JOIN.\n"
        ";WITH "
        + ",\n".join(ctes)
        + "\nSELECT "
        + ",\n       ".join(select_items)
        + f"\nFROM {_tsql_identifier(base_alias)}\n"
        + "\n".join(joins)
        + ";"
    )


def _documentation(model: dict[str, Any], run_id: str) -> str:
    lines = [
        f"# {model['model_name']}",
        "",
        f"- Model version: `{model['model_version']}`",
        f"- Workflow run: `{run_id}`",
        "- Status: Generated proposal; not executed against SQL Server.",
        f"- Facts: {model['summary']['fact_count']}",
        f"- Dimensions: {model['summary']['dimension_count']}",
        "",
        "## Fact grains",
        "",
    ]
    for fact in model.get("facts", []):
        keys = fact.get("source_business_key_columns") or []
        lines.extend(
            [
                f"### `{fact['name']}`",
                "",
                f"- Source: `Erp.{fact['source_table']}`",
                f"- Grain: {fact.get('grain') or 'Unverified'}",
                f"- Source business key: `{ ' + '.join(keys) if keys else 'Unverified' }`",
                f"- Surrogate key: `{fact['surrogate_key']['name']}`",
                f"- Measures: {', '.join(measure['name'] for measure in fact.get('measures', [])) or 'None'}",
                f"- Dimensions: {', '.join(dimension['name'] for dimension in fact.get('dimensions', [])) or 'None'}",
                f"- Preservation: {fact['preservation_policy']}",
                "",
            ]
        )
    lines.extend(["## Dimensions", ""])
    for dimension in model.get("dimensions", []):
        lines.append(
            f"- `{dimension['name']}`: source `{dimension.get('source_table') or 'generated calendar'}`, "
            f"key `{dimension['surrogate_key']['name']}`, SCD `{dimension['scd_strategy']}`."
        )
    lines.extend(
        [
            "",
            "## Load-template limitations",
            "",
            (
                "Type 2 dimension templates insert unseen business keys only. "
                "Source-specific attribute change detection, effective-dating, "
                "and historical version maintenance require an explicit policy "
                "before deployment."
            ),
            "",
            "## Common-grain reconciliation",
            "",
            model.get("common_grain_reconciliation", {}).get(
                "strategy", "No common-grain strategy is available."
            ),
            "",
            "## Model warnings",
            "",
        ]
    )
    warnings = model.get("warnings", [])
    lines.extend(
        [f"- {warning['message']}" for warning in warnings]
        or ["- No model warnings were recorded."]
    )
    lines.extend(
        [
            "",
            "These scripts are generated design artifacts. They are not a claim that SQL Server was available or that any T-SQL was executed.",
            "",
        ]
    )
    return "\n".join(lines)


def generate_sql_assets(
    model: dict[str, Any],
    metadata_catalog: dict[str, Any],
    run_id: str,
) -> dict[str, Any]:
    metadata_by_name = {
        table["name"]: table for table in metadata_catalog.get("tables", [])
    }
    create_tables, target_columns = _create_tables_sql(model, metadata_by_name)
    dimension_loads = []
    insert_columns: dict[str, list[str]] = {}
    for dimension in model.get("dimensions", []):
        sql, columns = _dimension_load_sql(dimension, metadata_by_name)
        if sql:
            dimension_loads.append(sql)
            insert_columns[dimension["name"]] = columns

    fact_loads = []
    fact_by_name = {fact["name"]: fact for fact in model.get("facts", [])}
    for fact in model.get("facts", []):
        sql, columns = _fact_load_sql(fact, model, metadata_by_name)
        fact_loads.append(sql)
        insert_columns[fact["name"]] = columns

    common_grain = _common_grain_sql(model, fact_by_name)
    transformations = [
        "-- Generated T-SQL. Not executed against SQL Server.",
        "-- Dimensions load before fact rows so surrogate lookups resolve.",
        *dimension_loads,
        *fact_loads,
    ]
    if common_grain:
        transformations.extend(["", common_grain])
    else:
        transformations.extend(
            [
                "",
                "-- Common-grain reconciliation is omitted because no verified in-scope key exists.",
            ]
        )

    mapping = {
        "model_name": model["model_name"],
        "model_version": model["model_version"],
        "workflow_run_id": run_id,
        "execution_status": "generated_not_executed",
        "mappings": [
            lineage
            for item in [*model.get("dimensions", []), *model.get("facts", [])]
            for lineage in item.get("source_to_target_lineage", [])
        ],
    }
    return {
        "files": {
            "create_tables.sql": {
                "content": create_tables,
                "content_type": "application/sql",
            },
            "transformations.sql": {
                "content": "\n\n".join(transformations).rstrip() + "\n",
                "content_type": "application/sql",
            },
            "model_documentation.md": {
                "content": _documentation(model, run_id),
                "content_type": "text/markdown",
            },
            "source_to_target_mapping.json": {
                "content": mapping,
                "content_type": "application/json",
            },
        },
        "target_columns": target_columns,
        "insert_columns": insert_columns,
        "common_grain_sql_available": common_grain is not None,
    }


def _static_validate(assets: dict[str, Any]) -> dict[str, Any]:
    file_results = []
    findings = []
    for filename in _SQL_FILES:
        sql = assets["files"][filename]["content"]
        comment_stripped = re.sub(r"--[^\n]*|/\*.*?\*/", "", sql, flags=re.DOTALL)
        try:
            parsed_statements = sqlglot.parse(
                sql,
                read="tsql",
                error_level=ErrorLevel.RAISE,
            )
            statements = [
                statement for statement in parsed_statements if statement is not None
            ]
            parsed = bool(statements)
            parse_error = None
        except ParseError as error:
            statements = []
            parsed = False
            parse_error = str(error)
        if not parsed:
            findings.append(
                {
                    "type": "tsql_parse_error",
                    "file": filename,
                    "message": parse_error or "No SQL statements were parsed.",
                }
            )
        if _SELECT_STAR.search(comment_stripped):
            findings.append(
                {
                    "type": "select_star",
                    "file": filename,
                    "message": "SELECT * is prohibited; generated projections must be explicit.",
                }
            )
        if _UNSAFE_SQL.search(comment_stripped):
            findings.append(
                {
                    "type": "destructive_statement",
                    "file": filename,
                    "message": "Destructive statements are prohibited in generated assets.",
                }
            )
        file_results.append(
            {
                "file": filename,
                "parse_status": "passed" if parsed else "failed",
                "statement_count": len(statements),
                "parse_error": parse_error,
            }
        )

    missing_columns = {
        table: sorted(set(columns) - set(assets["target_columns"].get(table, [])))
        for table, columns in assets["insert_columns"].items()
        if set(columns) - set(assets["target_columns"].get(table, []))
    }
    if missing_columns:
        findings.append(
            {
                "type": "target_column_completeness",
                "message": "Generated INSERT targets include undeclared target columns.",
                "missing_columns_by_table": missing_columns,
            }
        )
    return {
        "status": "passed" if not findings else "failed",
        "files": file_results,
        "column_completeness": {
            "status": "passed" if not missing_columns else "failed",
            "target_table_count": len(assets["target_columns"]),
            "insert_target_count": len(assets["insert_columns"]),
            "missing_columns_by_table": missing_columns,
        },
        "checks": {
            "parsed_all_tsql_files": all(
                item["parse_status"] == "passed" for item in file_results
            ),
            "no_select_star": not any(
                item["type"] == "select_star" for item in findings
            ),
            "no_destructive_statements": not any(
                item["type"] == "destructive_statement" for item in findings
            ),
        },
        "findings": findings,
    }


def _duckdb_measure_expression(
    measure: dict[str, Any],
    alias: str,
    available_columns: set[str],
) -> str | None:
    source_column = measure.get("source_column")
    if source_column and source_column not in available_columns:
        return None
    aggregation = measure.get("aggregation")
    if aggregation == "SUM" and source_column:
        return f"SUM({alias}.{quote_identifier(source_column)})"
    if aggregation == "weighted_average" and source_column:
        weight = measure.get("weight_column")
        if not weight or weight not in available_columns:
            return None
        return (
            f"SUM({alias}.{quote_identifier(source_column)} * "
            f"{alias}.{quote_identifier(weight)}) / "
            f"NULLIF(SUM({alias}.{quote_identifier(weight)}), 0)"
        )
    source_expression = measure.get("source_expression")
    if source_expression:
        multiplication = _SIMPLE_MULTIPLICATION.fullmatch(source_expression)
        if multiplication:
            left, right = multiplication.groups()
            if left in available_columns and right in available_columns:
                return (
                    f"SUM({alias}.{quote_identifier(left)} * "
                    f"{alias}.{quote_identifier(right)})"
                )
    return None


def _duckdb_common_grain_reconciliation(
    connection: TimedDuckDBConnection,
    model: dict[str, Any],
    metadata_by_name: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    reconciliation = model.get("common_grain_reconciliation", {})
    if reconciliation.get("status") != "available":
        return {
            "status": "not_available",
            "grain": reconciliation.get("grain"),
            "source_facts": [],
            "joined_row_count": None,
            "fan_out_ratio": None,
            "base_rows_preserved": None,
            "findings": [],
        }

    key_columns = reconciliation.get("key_columns", [])
    fact_by_source = {
        fact["source_table"]: fact for fact in model.get("facts", [])
    }
    sources = [
        source
        for source in reconciliation.get("fact_sources", [])
        if source["source_table"] in fact_by_source
    ]
    base_source = next(
        (source for source in sources if source["source_table"] == "PODetail"),
        None,
    )
    if base_source is None:
        return {
            "status": "not_available",
            "grain": reconciliation.get("grain"),
            "source_facts": [],
            "joined_row_count": None,
            "fan_out_ratio": None,
            "base_rows_preserved": None,
            "findings": ["The verified PODetail base is unavailable."],
        }

    aggregates: dict[str, dict[str, Any]] = {}
    ctes = []
    for source_index, source in enumerate(sources):
        table_name = source["source_table"]
        metadata = metadata_by_name[table_name]
        available_columns = {column["name"] for column in metadata["columns"]}
        invalid_keys = [key for key in key_columns if key not in available_columns]
        if invalid_keys:
            raise ValueError(
                f"Common-grain columns missing from {table_name}: {invalid_keys}"
            )
        fact = fact_by_source[table_name]
        cte_name = f"g{source_index}"
        group_by = ", ".join(
            quote_identifier(column) for column in key_columns
        )
        select_measures = []
        measures = []
        for measure in fact.get("measures", []):
            expression = _duckdb_measure_expression(
                measure, "src", available_columns
            )
            if expression is None:
                continue
            select_measures.append(
                f"{expression} AS {quote_identifier(measure['name'])}"
            )
            measures.append(measure["name"])
        select_list = [group_by, *select_measures]
        cte_sql = (
            f"{quote_identifier(cte_name)} AS ("
            f"SELECT {', '.join(select_list)} "
            f"FROM {_duckdb_table(table_name)} AS src "
            f"GROUP BY {group_by})"
        )
        ctes.append(cte_sql)
        sql = (
            f"SELECT {', '.join(select_list)} "
            f"FROM {_duckdb_table(table_name)} AS src GROUP BY {group_by}"
        )
        aggregate_rows = connection.execute(sql).fetchall()
        source_rows = connection.execute(
            f"SELECT COUNT(*) FROM {_duckdb_table(table_name)}"
        ).fetchone()[0]
        aggregates[table_name] = {
            "source": source,
            "fact": fact,
            "cte_name": cte_name,
            "measures": measures,
            "rows": aggregate_rows,
            "row_count": len(aggregate_rows),
            "source_row_count": int(source_rows),
        }

    base_rows = aggregates["PODetail"]["row_count"]
    base_keys = {
        tuple(row[: len(key_columns)]) for row in aggregates["PODetail"]["rows"]
    }
    base_alias = quote_identifier(aggregates["PODetail"]["cte_name"])
    join_clauses = []
    for table_name, aggregate in aggregates.items():
        if table_name == "PODetail":
            continue
        alias = quote_identifier(aggregate["cte_name"])
        join_clauses.append(
            f"LEFT JOIN {alias} ON "
            + " AND ".join(
                f"{base_alias}.{quote_identifier(column)} IS NOT DISTINCT FROM "
                f"{alias}.{quote_identifier(column)}"
                for column in key_columns
            )
        )
    joined_metric_aliases: list[tuple[str, str]] = []
    joined_select = ["COUNT(*) AS joined_row_count"]
    for table_name, aggregate in aggregates.items():
        if table_name == "PODetail":
            continue
        for measure in aggregate["fact"].get("measures", []):
            if measure.get("aggregation") == "LAST_NON_NULL":
                continue
            if measure.get("aggregation") == "weighted_average":
                continue
            if measure["name"] not in aggregate["measures"]:
                continue
            result_alias = f"m{len(joined_metric_aliases)}"
            joined_select.append(
                f"SUM({quote_identifier(aggregate['cte_name'])}."
                f"{quote_identifier(measure['name'])}) AS {quote_identifier(result_alias)}"
            )
            joined_metric_aliases.append(
                (f"{table_name}.{measure['name']}", result_alias)
            )
    reconciliation_sql = (
        "WITH "
        + ", ".join(ctes)
        + "\nSELECT "
        + ", ".join(joined_select)
        + f"\nFROM {base_alias}\n"
        + "\n".join(join_clauses)
    )
    joined_result = connection.execute(reconciliation_sql).fetchone()
    joined_row_count = int(joined_result[0])
    joined_measures: dict[str, float | None] = {
        name: (
            float(joined_result[index + 1])
            if joined_result[index + 1] is not None
            else None
        )
        for index, (name, _) in enumerate(joined_metric_aliases)
    }

    facts_report = []
    findings = []
    for table_name, aggregate in aggregates.items():
        group_keys = {tuple(row[: len(key_columns)]) for row in aggregate["rows"]}
        orphan_groups = (
            len(group_keys - base_keys) if table_name != "PODetail" else 0
        )
        measure_reports = []
        for index, measure_name in enumerate(aggregate["measures"], start=len(key_columns)):
            grouped_total = sum(
                float(row[index]) for row in aggregate["rows"] if row[index] is not None
            )
            source_measure = next(
                measure
                for measure in aggregate["fact"]["measures"]
                if measure["name"] == measure_name
            )
            source_expression = _duckdb_measure_expression(
                source_measure,
                "src",
                {column["name"] for column in metadata_by_name[table_name]["columns"]},
            )
            source_total = None
            if source_expression:
                source_total = connection.execute(
                    f"SELECT {source_expression} FROM {_duckdb_table(table_name)} AS src"
                ).fetchone()[0]
            if source_measure.get("aggregation") == "weighted_average":
                weight_column = source_measure["weight_column"]
                value_column = source_measure["source_column"]
                grouped_average = connection.execute(
                    f"SELECT SUM(weighted_value) / NULLIF(SUM(weight_total), 0) "
                    f"FROM (SELECT SUM(src.{quote_identifier(value_column)} * "
                    f"src.{quote_identifier(weight_column)}) AS weighted_value, "
                    f"SUM(src.{quote_identifier(weight_column)}) AS weight_total "
                    f"FROM {_duckdb_table(table_name)} AS src "
                    f"GROUP BY {', '.join(quote_identifier(key) for key in key_columns)}) "
                    "AS grouped_measures"
                ).fetchone()[0]
                grouped_total = (
                    float(grouped_average) if grouped_average is not None else 0.0
                )
            if source_total is not None:
                source_total = float(source_total)
            if source_total is not None and abs(source_total - grouped_total) > 1e-8:
                findings.append(
                    {
                        "type": "aggregate_measure_mismatch",
                        "table": table_name,
                        "measure": measure_name,
                        "source_total": source_total,
                        "grouped_total": grouped_total,
                    }
                )
            measure_reports.append(
                {
                    "measure": measure_name,
                    "source_total": source_total,
                    "independently_aggregated_total": grouped_total,
                }
            )
        if orphan_groups:
            findings.append(
                {
                    "type": "orphan_common_grain_groups",
                    "table": table_name,
                    "group_count": orphan_groups,
                    "message": (
                        "These independent fact groups have no PODetail line and are "
                        "reported rather than silently joined to the PO-line base."
                    ),
                }
            )
        facts_report.append(
            {
                "fact_name": aggregate["fact"]["name"],
                "source_table": table_name,
                "source_row_count": aggregate["source_row_count"],
                "independently_aggregated_grain_count": aggregate["row_count"],
                "orphan_grain_groups": orphan_groups,
                "measures": measure_reports,
            }
        )

    if joined_row_count != base_rows:
        findings.append(
            {
                "type": "common_grain_join_row_mismatch",
                "base_grain_count": base_rows,
                "joined_row_count": joined_row_count,
                "message": "The independently aggregated LEFT JOIN did not preserve the PO-line base grain.",
            }
        )
    for table_name, aggregate in aggregates.items():
        if table_name == "PODetail":
            continue
        if aggregate["row_count"] != len(
            {tuple(row[: len(key_columns)]) for row in aggregate["rows"]}
        ):
            findings.append(
                {
                    "type": "aggregated_fact_key_not_unique",
                    "table": table_name,
                    "message": "Common-grain aggregation did not produce unique keys.",
                }
            )

    return {
        "status": "failed"
        if joined_row_count != base_rows
        else "warnings"
        if findings
        else "passed",
        "grain": reconciliation.get("grain"),
        "key_columns": key_columns,
        "source_facts": facts_report,
        "joined_row_count": joined_row_count,
        "base_grain_count": base_rows,
        "fan_out_ratio": round(joined_row_count / base_rows, 4) if base_rows else None,
        "base_rows_preserved": joined_row_count == base_rows,
        "joined_measure_totals": joined_measures,
        "reconciliation_sql": reconciliation_sql,
        "findings": findings,
    }


def _duckdb_reconcile(
    database_path: str | Path,
    model: dict[str, Any],
    metadata_catalog: dict[str, Any],
    table_profiles: dict[str, Any],
) -> dict[str, Any]:
    path = Path(database_path).expanduser().resolve()
    if not path.exists():
        raise FileNotFoundError(f"Sample ERP database does not exist: {path}")
    metadata_by_name = {
        table["name"]: table for table in metadata_catalog.get("tables", [])
    }
    profiles_by_name = {
        table["name"]: table for table in table_profiles.get("tables", [])
    }
    connection = connect_read_only(str(path))
    try:
        fact_reports = []
        findings = []
        for fact in model.get("facts", []):
            table_name = fact["source_table"]
            metadata = metadata_by_name.get(table_name)
            if metadata is None:
                findings.append(
                    {
                        "type": "fact_out_of_scope",
                        "table": table_name,
                        "message": "Fact source is outside the discovered run scope.",
                    }
                )
                continue
            available_columns = {column["name"] for column in metadata["columns"]}
            source_key = fact.get("source_business_key_columns") or []
            missing_keys = [key for key in source_key if key not in available_columns]
            if missing_keys:
                raise ValueError(
                    f"Fact key columns missing from {table_name}: {missing_keys}"
                )
            source_table = _duckdb_table(table_name)
            source_rows = int(
                connection.execute(f"SELECT COUNT(*) FROM {source_table}").fetchone()[0]
            )
            profile_rows = profiles_by_name.get(table_name, {}).get("row_count")
            if profile_rows is not None and int(profile_rows) != source_rows:
                findings.append(
                    {
                        "type": "profile_row_count_mismatch",
                        "table": table_name,
                        "profile_row_count": int(profile_rows),
                        "source_row_count": source_rows,
                        "message": "The stored profile count differs from the current sample table.",
                    }
                )
            distinct_grain_rows = None
            if source_key:
                group_by = ", ".join(
                    quote_identifier(column) for column in source_key
                )
                distinct_grain_rows = int(
                    connection.execute(
                        f"SELECT COUNT(*) FROM (SELECT {group_by} FROM {source_table} "
                        f"GROUP BY {group_by}) AS grain_groups"
                    ).fetchone()[0]
                )
            if fact.get("grain_verified") and distinct_grain_rows != source_rows:
                findings.append(
                    {
                        "type": "verified_fact_grain_mismatch",
                        "table": table_name,
                        "source_row_count": source_rows,
                        "distinct_grain_count": distinct_grain_rows,
                        "message": "A SQL-verified business key did not preserve source row count.",
                    }
                )
            measure_reports = []
            for measure in fact.get("measures", []):
                source_column = measure.get("source_column")
                if (
                    measure.get("aggregation") != "SUM"
                    or not source_column
                    or source_column not in available_columns
                ):
                    continue
                total = connection.execute(
                    f"SELECT SUM({quote_identifier(source_column)}) FROM {source_table}"
                ).fetchone()[0]
                measure_reports.append(
                    {
                        "measure": measure["name"],
                        "source_column": source_column,
                        "source_total": float(total) if total is not None else None,
                        "aggregation": "SUM",
                    }
                )
            fact_reports.append(
                {
                    "fact_name": fact["name"],
                    "source_table": table_name,
                    "source_row_count": source_rows,
                    "profile_row_count": profile_rows,
                    "profile_count_matches": profile_rows is None
                    or int(profile_rows) == source_rows,
                    "distinct_grain_count": distinct_grain_rows,
                    "grain_preserved": distinct_grain_rows == source_rows
                    if distinct_grain_rows is not None
                    else None,
                    "measure_totals": measure_reports,
                }
            )

        common_grain = _duckdb_common_grain_reconciliation(
            connection,
            model,
            metadata_by_name,
        )
        if common_grain["status"] == "failed":
            findings.extend(common_grain["findings"])
        return {
            "status": "failed"
            if common_grain["status"] == "failed"
            or any(
                item["type"] in {
                    "verified_fact_grain_mismatch",
                    "profile_row_count_mismatch",
                }
                for item in findings
            )
            else "warnings"
            if findings or common_grain["findings"]
            else "passed",
            "source": "embedded_duckdb_read_only",
            "facts": fact_reports,
            "common_grain_reconciliation": common_grain,
            "findings": findings,
        }
    finally:
        connection.close()


def validate_sql_assets(
    database_path: str | Path,
    model: dict[str, Any],
    metadata_catalog: dict[str, Any],
    table_profiles: dict[str, Any],
    assets: dict[str, Any],
) -> dict[str, Any]:
    static_validation = _static_validate(assets)
    duckdb_reconciliation = _duckdb_reconcile(
        database_path,
        model,
        metadata_catalog,
        table_profiles,
    )
    statuses = {static_validation["status"], duckdb_reconciliation["status"]}
    overall_status = (
        "failed"
        if "failed" in statuses
        else "warnings"
        if "warnings" in statuses
        else "passed"
    )
    return {
        "overall_status": overall_status,
        "static_tsql_validation": static_validation,
        "duckdb_reconciliation": duckdb_reconciliation,
        "generated_tsql_executed_on_sql_server": False,
        "notes": [
            "Static T-SQL parsing is separate from DuckDB reconciliation.",
            "DuckDB executes source-equivalent read-only checks, never generated T-SQL.",
            "The transformation template preserves native fact grain and pre-aggregates common-grain fact sources independently.",
        ],
    }
