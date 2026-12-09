from __future__ import annotations

import math
import re
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from app.sample_erp.catalog import TABLE_BY_NAME, quote_identifier
from app.sample_erp.duckdb_queries import TimedDuckDBConnection, connect_read_only

_SIMPLE_MULTIPLICATION = re.compile(
    r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*\*\s*([A-Za-z_][A-Za-z0-9_]*)\s*$"
)


def _serialize_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray)):
        return value.decode("utf-8", errors="replace")
    return value


def _paginate_query(
    connection: TimedDuckDBConnection,
    count_sql: str,
    rows_sql: str,
    params: list[Any],
    page: int,
    page_size: int,
) -> tuple[list[str], list[dict[str, Any]], int, int]:
    total_rows = int(connection.execute(count_sql, params).fetchone()[0])
    total_pages = math.ceil(total_rows / page_size) if total_rows > 0 else 0
    offset = (page - 1) * page_size
    cursor = connection.execute(rows_sql, [*params, page_size, offset])
    raw_rows = cursor.fetchall()
    column_names = [desc[0] for desc in (cursor.description or [])]
    rows = [
        {
            column_name: _serialize_value(value)
            for column_name, value in zip(column_names, row, strict=True)
        }
        for row in raw_rows
    ]
    return column_names, rows, total_rows, total_pages


def _table_column_types(
    connection: TimedDuckDBConnection,
    table_name: str,
) -> list[tuple[str, str, bool]]:
    rows = connection.execute(
        """
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'Erp' AND table_name = ?
        ORDER BY ordinal_position
        """,
        [table_name],
    ).fetchall()
    if not rows:
        raise ValueError(f"ERP table {table_name} is missing from DuckDB")
    return [(name, data_type, is_nullable == "YES") for name, data_type, is_nullable in rows]


def preview_source_table(
    database_path: str | Path,
    table_name: str,
    *,
    page: int = 1,
    page_size: int = 25,
) -> dict[str, Any]:
    if table_name not in TABLE_BY_NAME:
        raise ValueError(f"Unknown ERP table: {table_name}")
    path = Path(database_path).expanduser().resolve()
    if not path.exists():
        raise FileNotFoundError(f"Sample ERP database does not exist: {path}")

    connection = connect_read_only(str(path))
    try:
        column_meta = _table_column_types(connection, table_name)
        column_names = [name for name, _, _ in column_meta]
        column_set = set(column_names)
        order_columns = [
            col for col in TABLE_BY_NAME[table_name].business_key if col in column_set
        ]
        if "SysRevID" in column_set and "SysRevID" not in order_columns:
            order_columns.append("SysRevID")
        order_clause = (
            " ORDER BY " + ", ".join(quote_identifier(col) for col in order_columns)
            if order_columns
            else ""
        )
        select_cols = ", ".join(quote_identifier(col) for col in column_names)
        table_ident = f"Erp.{quote_identifier(table_name)}"
        count_sql = f"SELECT COUNT(*) FROM {table_ident}"
        rows_sql = f"SELECT {select_cols} FROM {table_ident}{order_clause} LIMIT ? OFFSET ?"
        _, rows, total_rows, total_pages = _paginate_query(
            connection, count_sql, rows_sql, [], page, page_size
        )
    finally:
        connection.close()

    return {
        "kind": "source",
        "schema": "Erp",
        "table_name": table_name,
        "columns": [
            {"name": name, "data_type": data_type, "is_nullable": is_nullable}
            for name, data_type, is_nullable in column_meta
        ],
        "rows": rows,
        "page": page,
        "page_size": page_size,
        "total_rows": total_rows,
        "total_pages": total_pages,
        "has_previous": page > 1,
        "has_next": page < total_pages,
        "source": "embedded_duckdb",
    }


def _lookup_path_joins_duckdb(
    source_table: str,
    path: list[dict[str, Any]],
    alias_prefix: str,
) -> tuple[list[str], str]:
    aliases = {source_table: "src"}
    joins: list[str] = []
    for step_index, step in enumerate(path):
        from_table = step["from_table"]
        to_table = step["to_table"]
        from_alias = aliases.get(from_table)
        if from_alias is None:
            raise ValueError(f"Lookup path is disconnected at {from_table}")
        to_alias = f"lk_{alias_prefix}_{step_index}"
        conditions = [
            f"{from_alias}.{quote_identifier(column)} = {to_alias}.{quote_identifier(column)}"
            for column in step["join_columns"]
        ]
        if not conditions:
            raise ValueError("Verified lookup path has no join columns")
        joins.append(
            f"LEFT JOIN Erp.{quote_identifier(to_table)} AS {quote_identifier(to_alias)} "
            f"ON {' AND '.join(conditions)}"
        )
        aliases[to_table] = to_alias
    final_alias = aliases[path[-1]["to_table"]] if path else "src"
    return joins, final_alias


def _measure_duckdb_expr(measure: dict[str, Any], source_alias: str) -> str:
    source_column = measure.get("source_column")
    if source_column:
        return f"{source_alias}.{quote_identifier(source_column)}"
    source_expression = measure.get("source_expression")
    if source_expression:
        multiplication = _SIMPLE_MULTIPLICATION.fullmatch(source_expression)
        if multiplication:
            left, right = multiplication.groups()
            return (
                f"({source_alias}.{quote_identifier(left)} * "
                f"{source_alias}.{quote_identifier(right)})"
            )
    raise ValueError(f"Unsupported source expression for measure {measure['name']}")


def _source_type_map(
    connection: TimedDuckDBConnection,
    metadata_catalog: dict[str, Any] | None,
    table_name: str,
) -> dict[str, str]:
    if metadata_catalog:
        table = next(
            (item for item in metadata_catalog.get("tables", []) if item["name"] == table_name),
            None,
        )
        if table:
            return {col["name"]: col["data_type"] for col in table.get("columns", [])}
    return {name: data_type for name, data_type, _ in _table_column_types(connection, table_name)}


def _preview_dim_date(
    connection: TimedDuckDBConnection,
    dimension: dict[str, Any],
    model_id: str,
    page: int,
    page_size: int,
) -> dict[str, Any]:
    columns_meta = [
        {"name": "date_key", "data_type": "INTEGER", "role": "surrogate_key"},
        {"name": "date_value", "data_type": "DATE", "role": "business_key"},
        {"name": "calendar_year", "data_type": "INTEGER", "role": "attribute"},
        {"name": "calendar_quarter", "data_type": "INTEGER", "role": "attribute"},
        {"name": "calendar_month", "data_type": "INTEGER", "role": "attribute"},
        {"name": "day_of_month", "data_type": "INTEGER", "role": "attribute"},
        {"name": "day_of_week", "data_type": "INTEGER", "role": "attribute"},
    ]
    date_roles = dimension.get("role_playing_roles", [])
    if not date_roles:
        return {
            "kind": "model",
            "model_id": model_id,
            "table_name": "dim_date",
            "object_type": "dimension",
            "source_table": None,
            "grain": dimension.get("grain"),
            "execution_status": "duckdb_source_preview_not_sql_server",
            "disclaimer": "Computed read-only from the embedded DuckDB sample source. Generated T-SQL was not executed against SQL Server.",
            "columns": columns_meta,
            "rows": [],
            "page": page,
            "page_size": page_size,
            "total_rows": 0,
            "total_pages": 0,
            "has_previous": False,
            "has_next": False,
        }

    unions = [
        f"SELECT CAST({quote_identifier(role['source_column'])} AS DATE) AS date_value "
        f"FROM Erp.{quote_identifier(role['source_table'])} "
        f"WHERE {quote_identifier(role['source_column'])} IS NOT NULL"
        for role in date_roles
    ]
    cte = f"WITH source_dates AS ({' UNION '.join(unions)})"
    count_sql = f"{cte} SELECT COUNT(*) FROM source_dates"
    rows_sql = (
        f"{cte} SELECT "
        "CAST(strftime(date_value, '%Y%m%d') AS INTEGER) AS date_key, "
        "date_value, "
        "CAST(EXTRACT(YEAR FROM date_value) AS INTEGER) AS calendar_year, "
        "CAST(EXTRACT(QUARTER FROM date_value) AS INTEGER) AS calendar_quarter, "
        "CAST(EXTRACT(MONTH FROM date_value) AS INTEGER) AS calendar_month, "
        "CAST(EXTRACT(DAY FROM date_value) AS INTEGER) AS day_of_month, "
        "CAST(EXTRACT(DOW FROM date_value) + 1 AS INTEGER) AS day_of_week "
        "FROM source_dates ORDER BY date_value LIMIT ? OFFSET ?"
    )
    _, rows, total_rows, total_pages = _paginate_query(
        connection, count_sql, rows_sql, [], page, page_size
    )
    return {
        "kind": "model",
        "model_id": model_id,
        "table_name": "dim_date",
        "object_type": "dimension",
        "source_table": None,
        "grain": dimension.get("grain"),
        "execution_status": "duckdb_source_preview_not_sql_server",
        "disclaimer": "Computed read-only from the embedded DuckDB sample source. Generated T-SQL was not executed against SQL Server.",
        "columns": columns_meta,
        "rows": rows,
        "page": page,
        "page_size": page_size,
        "total_rows": total_rows,
        "total_pages": total_pages,
        "has_previous": page > 1,
        "has_next": page < total_pages,
    }


def _preview_source_dimension(
    connection: TimedDuckDBConnection,
    dimension: dict[str, Any],
    metadata_catalog: dict[str, Any] | None,
    model_id: str,
    page: int,
    page_size: int,
) -> dict[str, Any]:
    source_table = dimension.get("source_table")
    if not source_table:
        raise ValueError(f"Dimension {dimension['name']} has no source table")
    type_map = _source_type_map(connection, metadata_catalog, source_table)
    business_keys = dimension.get("business_key_columns") or []
    surrogate = dimension["surrogate_key"]["name"]
    source_columns = [
        col
        for col in dimension.get("source_columns", [])
        if col not in {"SysRowID", "SysRevID"} and col in type_map
    ]
    order_columns = business_keys or source_columns[:1] or ["SysRevID"]
    order_expr = ", ".join(f"src.{quote_identifier(col)}" for col in order_columns)
    where_clause = (
        " WHERE " + " AND ".join(f"src.{quote_identifier(col)} IS NOT NULL" for col in business_keys)
        if business_keys
        else ""
    )

    columns_meta: list[dict[str, str]] = [
        {"name": surrogate, "data_type": "BIGINT", "role": "surrogate_key"}
    ]
    select_items = [
        f"ROW_NUMBER() OVER (ORDER BY {order_expr}) AS {quote_identifier(surrogate)}"
    ]
    bk_set = set(business_keys)
    for col in source_columns:
        target_name = f"source_{col}"
        columns_meta.append(
            {
                "name": target_name,
                "data_type": type_map.get(col, "VARCHAR"),
                "role": "business_key" if col in bk_set else "attribute",
            }
        )
        select_items.append(f"src.{quote_identifier(col)} AS {quote_identifier(target_name)}")
    if dimension.get("scd_strategy") == "Type 2":
        columns_meta.append({"name": "is_current", "data_type": "BOOLEAN", "role": "scd_metadata"})
        select_items.append("TRUE AS is_current")

    table_ident = f"Erp.{quote_identifier(source_table)}"
    count_sql = f"SELECT COUNT(*) FROM {table_ident} AS src{where_clause}"
    rows_sql = (
        f"SELECT {', '.join(select_items)} "
        f"FROM {table_ident} AS src{where_clause} "
        f"ORDER BY {order_expr} LIMIT ? OFFSET ?"
    )
    _, rows, total_rows, total_pages = _paginate_query(
        connection, count_sql, rows_sql, [], page, page_size
    )
    return {
        "kind": "model",
        "model_id": model_id,
        "table_name": dimension["name"],
        "object_type": "dimension",
        "source_table": source_table,
        "grain": dimension.get("grain"),
        "execution_status": "duckdb_source_preview_not_sql_server",
        "disclaimer": "Computed read-only from the embedded DuckDB sample source. Generated T-SQL was not executed against SQL Server.",
        "columns": columns_meta,
        "rows": rows,
        "page": page,
        "page_size": page_size,
        "total_rows": total_rows,
        "total_pages": total_pages,
        "has_previous": page > 1,
        "has_next": page < total_pages,
    }


def _preview_fact(
    connection: TimedDuckDBConnection,
    fact: dict[str, Any],
    model: dict[str, Any],
    metadata_catalog: dict[str, Any] | None,
    model_id: str,
    page: int,
    page_size: int,
) -> dict[str, Any]:
    source_table = fact["source_table"]
    type_map = _source_type_map(connection, metadata_catalog, source_table)
    surrogate = fact["surrogate_key"]["name"]
    key_columns = fact.get("source_business_key_columns") or []
    degenerate_columns = fact.get("degenerate_dimensions") or []
    order_columns = key_columns or degenerate_columns or ["SysRevID"]
    order_expr = ", ".join(f"src.{quote_identifier(col)}" for col in order_columns)
    where_clause = (
        " WHERE " + " AND ".join(f"src.{quote_identifier(col)} IS NOT NULL" for col in key_columns)
        if key_columns
        else ""
    )

    columns_meta: list[dict[str, str]] = []
    select_items: list[str] = []
    seen_columns: set[str] = set()

    def add_column(name: str, data_type: str, role: str, expr: str) -> None:
        normalized = name.casefold()
        if normalized in seen_columns:
            return
        seen_columns.add(normalized)
        columns_meta.append({"name": name, "data_type": data_type, "role": role})
        select_items.append(f"{expr} AS {quote_identifier(name)}")

    add_column(
        surrogate,
        "BIGINT",
        "surrogate_key",
        f"ROW_NUMBER() OVER (ORDER BY {order_expr})",
    )
    for col in key_columns:
        if col in type_map:
            add_column(f"source_{col}", type_map[col], "business_key", f"src.{quote_identifier(col)}")
    for col in degenerate_columns:
        if col in type_map:
            add_column(f"source_{col}", type_map[col], "degenerate", f"src.{quote_identifier(col)}")
    for measure in fact.get("measures", []):
        source_col = measure.get("source_column")
        data_type = type_map.get(source_col, "DECIMAL(18,4)") if source_col else "DECIMAL(18,4)"
        add_column(
            measure["name"],
            data_type,
            "measure",
            _measure_duckdb_expr(measure, "src"),
        )

    dimensions_by_name = {dim["name"]: dim for dim in model.get("dimensions", [])}
    ctes: dict[str, str] = {}
    joins: list[str] = []

    for index, dim_ref in enumerate(fact.get("dimensions", [])):
        dim_name = dim_ref["name"]
        sk_name = dim_ref["surrogate_key"]
        path = dim_ref.get("lookup_path", [])
        if dim_name == "dim_date":
            date_col = dim_ref.get("source_column")
            if not date_col:
                add_column(sk_name, "INTEGER", "dimension_key", "CAST(NULL AS INTEGER)")
                continue
            path_joins, final_alias = _lookup_path_joins_duckdb(source_table, path, f"d{index}")
            joins.extend(path_joins)
            add_column(
                sk_name,
                "INTEGER",
                "dimension_key",
                f"CAST(strftime(CAST({final_alias}.{quote_identifier(date_col)} AS DATE), '%Y%m%d') AS INTEGER)",
            )
            continue

        model_dim = dimensions_by_name.get(dim_name)
        dim_keys = model_dim.get("business_key_columns") if model_dim else None
        dim_source = model_dim.get("source_table") if model_dim else None
        if not dim_keys or not dim_source:
            add_column(sk_name, "BIGINT", "dimension_key", "CAST(NULL AS BIGINT)")
            continue

        cte_name = f"dim_cte_{dim_name}"
        if cte_name not in ctes:
            dim_order = ", ".join(quote_identifier(col) for col in dim_keys)
            dim_non_null = " AND ".join(f"{quote_identifier(col)} IS NOT NULL" for col in dim_keys)
            dim_cols = ", ".join(quote_identifier(col) for col in dim_keys)
            ctes[cte_name] = (
                f"{quote_identifier(cte_name)} AS ("
                f"SELECT ROW_NUMBER() OVER (ORDER BY {dim_order}) AS {quote_identifier(sk_name)}, "
                f"{dim_cols} FROM Erp.{quote_identifier(dim_source)} WHERE {dim_non_null}"
                ")"
            )

        path_joins, final_alias = _lookup_path_joins_duckdb(source_table, path, f"d{index}")
        joins.extend(path_joins)
        dim_alias = f"dim_lk_{index}"
        on_clause = " AND ".join(
            f"{quote_identifier(dim_alias)}.{quote_identifier(col)} = "
            f"{final_alias}.{quote_identifier(col)}"
            for col in dim_keys
        )
        joins.append(
            f"LEFT JOIN {quote_identifier(cte_name)} AS {quote_identifier(dim_alias)} "
            f"ON {on_clause}"
        )
        add_column(
            sk_name,
            "BIGINT",
            "dimension_key",
            f"{quote_identifier(dim_alias)}.{quote_identifier(sk_name)}",
        )

    cte_prefix = f"WITH {', '.join(ctes.values())} " if ctes else ""
    table_ident = f"Erp.{quote_identifier(source_table)}"
    join_clause = (" " + " ".join(joins)) if joins else ""
    count_sql = f"{cte_prefix}SELECT COUNT(*) FROM {table_ident} AS src{where_clause}"
    rows_sql = (
        f"{cte_prefix}SELECT {', '.join(select_items)} "
        f"FROM {table_ident} AS src{join_clause}{where_clause} "
        f"ORDER BY {order_expr} LIMIT ? OFFSET ?"
    )
    _, rows, total_rows, total_pages = _paginate_query(
        connection, count_sql, rows_sql, [], page, page_size
    )
    return {
        "kind": "model",
        "model_id": model_id,
        "table_name": fact["name"],
        "object_type": "fact",
        "source_table": source_table,
        "grain": fact.get("grain"),
        "execution_status": "duckdb_source_preview_not_sql_server",
        "disclaimer": "Computed read-only from the embedded DuckDB sample source. Generated T-SQL was not executed against SQL Server.",
        "columns": columns_meta,
        "rows": rows,
        "page": page,
        "page_size": page_size,
        "total_rows": total_rows,
        "total_pages": total_pages,
        "has_previous": page > 1,
        "has_next": page < total_pages,
    }


def preview_model_table(
    database_path: str | Path,
    model: dict[str, Any],
    metadata_catalog: dict[str, Any] | None,
    model_id: str,
    table_name: str,
    *,
    page: int = 1,
    page_size: int = 25,
) -> dict[str, Any]:
    path = Path(database_path).expanduser().resolve()
    if not path.exists():
        raise FileNotFoundError(f"Sample ERP database does not exist: {path}")

    dimension = next(
        (item for item in model.get("dimensions", []) if item["name"] == table_name),
        None,
    )
    fact = next(
        (item for item in model.get("facts", []) if item["name"] == table_name),
        None,
    )
    if dimension is None and fact is None:
        raise ValueError(f"Modelled table {table_name} does not exist in this model")

    connection = connect_read_only(str(path))
    try:
        if dimension is not None:
            if dimension["name"] == "dim_date":
                return _preview_dim_date(connection, dimension, model_id, page, page_size)
            return _preview_source_dimension(
                connection, dimension, metadata_catalog, model_id, page, page_size
            )
        assert fact is not None
        return _preview_fact(
            connection, fact, model, metadata_catalog, model_id, page, page_size
        )
    finally:
        connection.close()
