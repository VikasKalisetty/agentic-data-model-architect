from __future__ import annotations

from collections import defaultdict, deque
from typing import Any

FACT_DEFINITIONS = (
    {
        "name": "fct_purchase_order_line",
        "source_table": "PODetail",
        "grain_category": "purchase_order_line",
        "surrogate_key": "purchase_order_line_key",
        "dimensions": ("dim_purchase_order", "dim_vendor", "dim_buyer"),
        "degenerate_columns": ("LineType",),
        "measures": (
            {
                "name": "order_quantity",
                "source_column": "OrderQty",
                "aggregation": "SUM",
                "additivity": "additive",
            },
            {
                "name": "unit_cost",
                "source_column": "UnitCost",
                "aggregation": "weighted_average",
                "weight_column": "OrderQty",
                "additivity": "non_additive",
            },
        ),
    },
    {
        "name": "fct_purchase_order_release",
        "source_table": "PORel",
        "grain_category": "purchase_order_release",
        "surrogate_key": "purchase_order_release_key",
        "dimensions": ("dim_purchase_order", "dim_vendor", "dim_plant"),
        "degenerate_columns": ("PORelNum",),
        "measures": (
            {
                "name": "release_quantity",
                "source_column": "RelQty",
                "aggregation": "SUM",
                "additivity": "additive",
            },
        ),
    },
    {
        "name": "fct_purchase_receipt",
        "source_table": "RcvDtl",
        "grain_category": "receipt_line",
        "surrogate_key": "purchase_receipt_key",
        "dimensions": ("dim_vendor", "dim_part", "dim_purchase_order"),
        "degenerate_columns": ("PackSlip", "PackLine"),
        "measures": (
            {
                "name": "received_quantity",
                "source_column": "ReceivedQty",
                "aggregation": "SUM",
                "additivity": "additive",
            },
        ),
    },
    {
        "name": "fct_ap_invoice_line",
        "source_table": "APInvDtl",
        "grain_category": "ap_invoice_line",
        "surrogate_key": "ap_invoice_line_key",
        "dimensions": ("dim_vendor", "dim_part", "dim_purchase_order"),
        "degenerate_columns": ("InvoiceNum", "InvoiceLine"),
        "measures": (
            {
                "name": "invoice_extended_cost",
                "source_column": "ExtCost",
                "aggregation": "SUM",
                "additivity": "additive",
            },
        ),
    },
    {
        "name": "fct_inventory_transaction",
        "source_table": "PartTran",
        "grain_category": "inventory_transaction",
        "surrogate_key": "inventory_transaction_key",
        "dimensions": ("dim_part", "dim_plant", "dim_warehouse"),
        "degenerate_columns": ("TranNum", "TranType"),
        "measures": (
            {
                "name": "transaction_quantity",
                "source_column": "TranQty",
                "aggregation": "SUM",
                "additivity": "additive",
            },
        ),
    },
    {
        "name": "fct_inventory_bin_snapshot",
        "source_table": "PartBin",
        "grain_category": "inventory_bin_snapshot",
        "surrogate_key": "inventory_bin_snapshot_key",
        "dimensions": ("dim_part", "dim_warehouse", "dim_whse_bin"),
        "degenerate_columns": ("LotNum", "DimCode"),
        "measures": (
            {
                "name": "on_hand_quantity",
                "source_column": "OnHandQty",
                "aggregation": "LAST_NON_NULL",
                "additivity": "semi_additive",
            },
        ),
    },
)

DIMENSION_DEFINITIONS = (
    {
        "name": "dim_vendor",
        "source_table": "Vendor",
        "surrogate_key": "vendor_key",
        "scd_strategy": "Type 2",
    },
    {
        "name": "dim_part",
        "source_table": "Part",
        "surrogate_key": "part_key",
        "scd_strategy": "Type 2",
    },
    {
        "name": "dim_plant",
        "source_table": "Plant",
        "surrogate_key": "plant_key",
        "scd_strategy": "Type 1",
    },
    {
        "name": "dim_warehouse",
        "source_table": "Warehse",
        "surrogate_key": "warehouse_key",
        "scd_strategy": "Type 1",
    },
    {
        "name": "dim_whse_bin",
        "source_table": "WhseBin",
        "surrogate_key": "whse_bin_key",
        "scd_strategy": "Type 1",
    },
    {
        "name": "dim_buyer",
        "source_table": "Buyer",
        "surrogate_key": "buyer_key",
        "scd_strategy": "Type 1",
    },
    {
        "name": "dim_purchase_order",
        "source_table": "POHeader",
        "surrogate_key": "purchase_order_key",
        "scd_strategy": "Type 2",
    },
)

DATE_ROLE_DEFINITIONS = (
    {
        "fact_name": "fct_purchase_order_line",
        "role": "order_date",
        "source_table": "POHeader",
        "source_column": "OrderDate",
        "label": "Order Date",
    },
    {
        "fact_name": "fct_purchase_order_release",
        "role": "due_date",
        "source_table": "PORel",
        "source_column": "DueDate",
        "label": "Due Date",
    },
    {
        "fact_name": "fct_purchase_receipt",
        "role": "receipt_date",
        "source_table": "RcvDtl",
        "source_column": "ReceiptDate",
        "label": "Receipt Date",
    },
    {
        "fact_name": "fct_ap_invoice_line",
        "role": "invoice_date",
        "source_table": "APInvHed",
        "source_column": "InvoiceDate",
        "label": "Invoice Date",
    },
    {
        "fact_name": "fct_inventory_transaction",
        "role": "transaction_date",
        "source_table": "PartTran",
        "source_column": "TranDate",
        "label": "Transaction Date",
    },
)


def classify_table_grains(
    metadata_catalog: dict[str, Any],
    table_profiles: dict[str, Any],
    candidate_keys: dict[str, Any],
    relationship_graph: dict[str, Any],
    relationship_completeness: dict[str, Any],
) -> dict[str, Any]:
    metadata_tables = metadata_catalog.get("tables", [])
    profile_by_name = {
        table["name"]: table for table in table_profiles.get("tables", [])
    }
    key_by_name = {table["name"]: table for table in candidate_keys.get("tables", [])}
    completeness_by_id = {
        item["relationship_id"]: item
        for item in relationship_completeness.get("relationships", [])
    }
    relationships = relationship_graph.get("relationships", [])
    grain_tables = []
    warnings = []

    for metadata in metadata_tables:
        name = metadata["name"]
        profile = profile_by_name.get(name)
        key_table = key_by_name.get(name)
        business_keys = key_table.get("business_keys", []) if key_table else []
        key = business_keys[0] if business_keys else None
        grain_hint = metadata.get("grain_hint")
        grain_category = _grain_category(grain_hint)
        table_relationships = [
            relationship
            for relationship in relationships
            if name in (relationship["parent_table"], relationship["child_table"])
        ]
        table_warnings = []
        if not key:
            table_warnings.append(
                "No SQL-verified minimal business key is available for this table."
            )
        if grain_hint is None:
            table_warnings.append("No metadata grain hint is available.")
        for relationship in table_relationships:
            if (
                relationship["parent_table"] == name
                and relationship["cardinality"] == "1:N"
            ):
                warning = {
                    "type": "grain_change_on_join",
                    "parent_table": name,
                    "child_table": relationship["child_table"],
                    "relationship_id": relationship["id"],
                    "message": (
                        f"Joining {name} rows directly to {relationship['child_table']} "
                        "changes the parent grain; aggregate or preserve separate facts."
                    ),
                }
                warnings.append(warning)
                table_warnings.append(warning["message"])

        grain_tables.append(
            {
                "schema": metadata.get("schema", "Erp"),
                "name": name,
                "module": metadata.get("module"),
                "priority": metadata.get("priority"),
                "row_count": profile.get("row_count") if profile else None,
                "grain": grain_hint,
                "grain_category": grain_category,
                "business_key": key["columns"] if key else None,
                "grain_verified": bool(key and grain_hint),
                "confidence": "high"
                if key and grain_hint
                else "medium"
                if key or grain_hint
                else "low",
                "evidence": {
                    "metadata_grain_hint": grain_hint,
                    "key_row_count": key.get("row_count") if key else None,
                    "key_duplicate_count": key.get("duplicate_count") if key else None,
                    "key_null_count": key.get("null_count") if key else None,
                    "relationship_ids": [
                        relationship["id"] for relationship in table_relationships
                    ],
                    "optionality": [
                        completeness_by_id[relationship["id"]]["optionality"]
                        for relationship in table_relationships
                        if relationship["id"] in completeness_by_id
                    ],
                },
                "warnings": table_warnings,
            }
        )

    independent_children = _independent_child_processes(grain_tables, relationships)
    for item in independent_children:
        warnings.append(
            {
                "type": "independent_child_processes",
                **item,
                "message": (
                    f"{item['parent_table']} has independent one-to-many child processes "
                    f"({', '.join(item['child_tables'])}); do not raw-join these facts."
                ),
            }
        )
    return {
        "source": "run_metadata_and_duckdb_evidence",
        "method": "grain hints cross-checked with SQL-verified keys and relationship cardinality",
        "tables": grain_tables,
        "independent_child_processes": independent_children,
        "warnings": warnings,
        "summary": {
            "tables_classified": len(grain_tables),
            "verified_grains": sum(item["grain_verified"] for item in grain_tables),
            "unverified_grains": sum(
                not item["grain_verified"] for item in grain_tables
            ),
            "grain_warnings": len(warnings),
        },
    }


def _grain_category(grain_hint: str | None) -> str:
    if not grain_hint:
        return "unknown"
    normalized = grain_hint.lower()
    if "release" in normalized:
        return "purchase_order_release"
    if "receipt" in normalized and "line" in normalized:
        return "receipt_line"
    if "invoice" in normalized and "line" in normalized:
        return "ap_invoice_line"
    if "transaction" in normalized:
        return "inventory_transaction"
    if "bin" in normalized and ("balance" in normalized or "snapshot" in normalized):
        return "inventory_bin_snapshot"
    if "purchase order line" in normalized:
        return "purchase_order_line"
    if "header" in normalized or "purchase order" in normalized:
        return "header"
    if "line" in normalized:
        return "purchase_order_line"
    if "balance" in normalized or "snapshot" in normalized:
        return "snapshot"
    return "master_or_reference"


def _independent_child_processes(
    grain_tables: list[dict[str, Any]],
    relationships: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    grain_by_name = {table["name"]: table for table in grain_tables}
    children_by_parent: dict[str, list[str]] = defaultdict(list)
    relationship_ids: dict[tuple[str, str], str] = {}
    for relationship in relationships:
        if relationship["cardinality"] != "1:N":
            continue
        parent = relationship["parent_table"]
        child = relationship["child_table"]
        child_category = grain_by_name.get(child, {}).get("grain_category")
        if child_category in {
            "purchase_order_release",
            "receipt_line",
            "ap_invoice_line",
            "inventory_transaction",
        }:
            children_by_parent[parent].append(child)
            relationship_ids[(parent, child)] = relationship["id"]
    return [
        {
            "parent_table": parent,
            "child_tables": sorted(set(children)),
            "relationship_ids": [
                relationship_ids[(parent, child)] for child in sorted(set(children))
            ],
        }
        for parent, children in sorted(children_by_parent.items())
        if len(set(children)) > 1
    ]


def build_dimensional_model(
    metadata_catalog: dict[str, Any],
    table_profiles: dict[str, Any],
    candidate_keys: dict[str, Any],
    relationship_graph: dict[str, Any],
    relationship_completeness: dict[str, Any],
    table_grains: dict[str, Any],
) -> dict[str, Any]:
    metadata_by_name = {
        table["name"]: table for table in metadata_catalog.get("tables", [])
    }
    profiles_by_name = {
        table["name"]: table for table in table_profiles.get("tables", [])
    }
    keys_by_name = {table["name"]: table for table in candidate_keys.get("tables", [])}
    grains_by_name = {table["name"]: table for table in table_grains.get("tables", [])}
    in_scope = set(metadata_by_name)
    relationships = relationship_graph.get("relationships", [])
    dimensions_by_name: dict[str, dict[str, Any]] = {}
    out_of_scope_dimensions = []
    warnings: list[dict[str, Any]] = []

    for definition in DIMENSION_DEFINITIONS:
        source_table = definition["source_table"]
        if source_table not in in_scope:
            out_of_scope_dimensions.append(
                {
                    "name": definition["name"],
                    "source_table": source_table,
                    "status": "not_in_scope",
                }
            )
            continue
        source_metadata = metadata_by_name[source_table]
        profile = profiles_by_name.get(source_table, {})
        key = _preferred_key(keys_by_name.get(source_table, {}), source_metadata)
        if key is None:
            warnings.append(
                {
                    "type": "dimension_key_unverified",
                    "model_object": definition["name"],
                    "source_table": source_table,
                    "message": f"{definition['name']} has no SQL-verified source business key.",
                }
            )
        dimension_columns = [
            column["name"]
            for column in profile.get("columns", [])
            if column["name"] not in (key or [])
            and column["name"] not in {"SysRowID", "SysRevID"}
        ]
        dimensions_by_name[definition["name"]] = {
            "name": definition["name"],
            "source_table": source_table,
            "status": "ready" if key else "needs_review",
            "grain": source_metadata.get("grain_hint"),
            "business_key_columns": key,
            "surrogate_key": {
                "name": definition["surrogate_key"],
                "data_type": "BIGINT",
                "generation": "warehouse-generated; not materialized in the sample source",
            },
            "scd_strategy": definition["scd_strategy"],
            "scd_attributes": dimension_columns,
            "source_columns": [column["name"] for column in profile.get("columns", [])],
            "source_to_target_lineage": [
                {
                    "source_table": source_table,
                    "source_column": column,
                    "target_object": definition["name"],
                    "target_column": column,
                    "mapping": "direct",
                }
                for column in profile.get("columns", [])
                if column["name"] not in {"SysRowID", "SysRevID"}
            ],
            "conformed": True,
        }

    selected_date_roles = []
    for role in DATE_ROLE_DEFINITIONS:
        fact = next(
            (item for item in FACT_DEFINITIONS if item["name"] == role["fact_name"]),
            None,
        )
        if fact is None or fact["source_table"] not in in_scope:
            continue
        if role["source_table"] not in in_scope:
            warnings.append(
                {
                    "type": "date_role_source_out_of_scope",
                    "model_object": role["fact_name"],
                    "source_table": role["source_table"],
                    "source_column": role["source_column"],
                    "message": (
                        f"{role['label']} is unavailable because its source table "
                        f"{role['source_table']} is outside this run's scope."
                    ),
                }
            )
            continue
        date_column = next(
            (
                column
                for column in metadata_by_name[role["source_table"]].get("columns", [])
                if column["name"] == role["source_column"]
            ),
            None,
        )
        if date_column is None or not date_column["data_type"].upper().startswith(
            ("DATE", "TIMESTAMP")
        ):
            warnings.append(
                {
                    "type": "date_role_source_unavailable",
                    "model_object": role["fact_name"],
                    "source_table": role["source_table"],
                    "source_column": role["source_column"],
                    "message": (
                        f"{role['label']} is excluded because "
                        f"{role['source_table']}.{role['source_column']} is not a "
                        "verified date or timestamp column."
                    ),
                }
            )
            continue
        path = _safe_lookup_path(
            fact["source_table"],
            role["source_table"],
            relationships,
        )
        if path is None:
            warnings.append(
                {
                    "type": "date_role_unverified",
                    "model_object": role["fact_name"],
                    "source_table": role["source_table"],
                    "source_column": role["source_column"],
                    "message": (
                        f"{role['label']} is excluded because its source table cannot be "
                        "reached without a one-to-many fact expansion."
                    ),
                }
            )
            continue
        selected_date_roles.append(
            {
                **role,
                "date_dimension": "dim_date",
                "date_key": f"{role['role']}_key",
                "lookup_path": path,
            }
        )

    if selected_date_roles:
        date_values = [
            (profiles_by_name.get(role["source_table"], {}).get("columns", []))
            for role in selected_date_roles
        ]
        date_ranges = []
        for role, columns in zip(selected_date_roles, date_values, strict=True):
            profile = next(
                (
                    column
                    for column in columns
                    if column["name"] == role["source_column"]
                ),
                None,
            )
            if profile:
                date_ranges.append(
                    {
                        "role": role["label"],
                        "source_table": role["source_table"],
                        "source_column": role["source_column"],
                        "minimum": str(profile.get("min_value"))
                        if profile.get("min_value") is not None
                        else None,
                        "maximum": str(profile.get("max_value"))
                        if profile.get("max_value") is not None
                        else None,
                    }
                )
        dimensions_by_name["dim_date"] = {
            "name": "dim_date",
            "source_table": None,
            "status": "generated_calendar",
            "grain": "One row per calendar date",
            "business_key_columns": ["DateValue"],
            "surrogate_key": {
                "name": "date_key",
                "data_type": "INTEGER",
                "generation": "warehouse-generated YYYYMMDD key",
            },
            "scd_strategy": "Type 1",
            "scd_attributes": [
                "DateValue",
                "CalendarYear",
                "CalendarQuarter",
                "CalendarMonth",
                "DayOfMonth",
                "DayOfWeek",
            ],
            "source_columns": sorted(
                {
                    f"{role['source_table']}.{role['source_column']}"
                    for role in selected_date_roles
                }
            ),
            "date_ranges": date_ranges,
            "role_playing_roles": [
                {
                    "fact_name": role["fact_name"],
                    "role": role["role"],
                    "label": role["label"],
                    "source_table": role["source_table"],
                    "source_column": role["source_column"],
                    "date_key": role["date_key"],
                    "lookup_path": role["lookup_path"],
                }
                for role in selected_date_roles
            ],
            "conformed": True,
        }

    facts = []
    excluded_facts = []
    constellation_edges = []
    date_roles_by_fact: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for role in selected_date_roles:
        date_roles_by_fact[role["fact_name"]].append(role)

    for definition in FACT_DEFINITIONS:
        source_table = definition["source_table"]
        if source_table not in in_scope:
            excluded_facts.append(
                {
                    "name": definition["name"],
                    "source_table": source_table,
                    "status": "not_in_scope",
                }
            )
            continue

        source_metadata = metadata_by_name[source_table]
        source_profile = profiles_by_name.get(source_table, {})
        source_columns = {
            column["name"] for column in source_profile.get("columns", [])
        }
        source_key = _preferred_key(keys_by_name.get(source_table, {}), source_metadata)
        lineage = []
        for column in source_key or []:
            lineage.append(
                {
                    "source_table": source_table,
                    "source_column": column,
                    "target_object": definition["name"],
                    "target_column": f"source_{column}",
                    "mapping": "retained_business_key",
                }
            )
        measures = [
            dict(measure)
            for measure in definition["measures"]
            if measure["source_column"] in source_columns
        ]
        for measure in measures:
            lineage.append(
                {
                    "source_table": source_table,
                    "source_column": measure["source_column"],
                    "target_object": definition["name"],
                    "target_column": measure["name"],
                    "mapping": "measure",
                }
            )
        if definition["name"] == "fct_purchase_order_line" and {
            "OrderQty",
            "UnitCost",
        }.issubset(source_columns):
            measures.append(
                {
                    "name": "extended_cost",
                    "source_expression": "OrderQty * UnitCost",
                    "aggregation": "SUM",
                    "additivity": "additive",
                    "materialized": False,
                }
            )
            lineage.append(
                {
                    "source_table": source_table,
                    "source_columns": ["OrderQty", "UnitCost"],
                    "target_object": definition["name"],
                    "target_column": "extended_cost",
                    "mapping": "derived_expression_not_executed",
                }
            )

        fact_dimensions = []
        for dimension_name in definition["dimensions"]:
            dimension = dimensions_by_name.get(dimension_name)
            if dimension is None:
                continue
            path = _safe_lookup_path(
                source_table,
                dimension["source_table"],
                relationships,
            )
            if path is None:
                warnings.append(
                    {
                        "type": "dimension_lookup_unverified",
                        "model_object": definition["name"],
                        "dimension": dimension_name,
                        "message": (
                            f"No verified many-to-one path from {source_table} to "
                            f"{dimension['source_table']} preserves the fact grain."
                        ),
                    }
                )
                continue
            fact_dimensions.append(
                {
                    "name": dimension_name,
                    "role": dimension_name.removeprefix("dim_"),
                    "source_table": dimension["source_table"],
                    "lookup_path": path,
                    "lookup_cardinality": "many_to_one_or_one_to_one",
                    "surrogate_key": dimension["surrogate_key"]["name"],
                }
            )
            lineage.append(
                {
                    "source_table": source_table,
                    "source_columns": [
                        column for step in path for column in step["join_columns"]
                    ],
                    "relationship_path": path,
                    "target_object": definition["name"],
                    "target_column": dimension["surrogate_key"]["name"],
                    "mapping": "verified_dimension_lookup",
                }
            )
            constellation_edges.append(
                {
                    "fact_name": definition["name"],
                    "dimension_name": dimension_name,
                    "role": dimension_name.removeprefix("dim_"),
                    "lookup_path": path,
                }
            )
        for role in date_roles_by_fact.get(definition["name"], []):
            fact_dimensions.append(
                {
                    "name": "dim_date",
                    "role": role["role"],
                    "source_table": role["source_table"],
                    "source_column": role["source_column"],
                    "lookup_path": role["lookup_path"],
                    "surrogate_key": role["date_key"],
                }
            )
            lineage.append(
                {
                    "source_table": role["source_table"],
                    "source_column": role["source_column"],
                    "relationship_path": role["lookup_path"],
                    "target_object": definition["name"],
                    "target_column": role["date_key"],
                    "mapping": "role_playing_date_lookup",
                }
            )
            constellation_edges.append(
                {
                    "fact_name": definition["name"],
                    "dimension_name": "dim_date",
                    "role": role["label"],
                    "lookup_path": role["lookup_path"],
                }
            )

        degenerate_columns = [
            column
            for column in definition["degenerate_columns"]
            if column in source_columns
        ]
        grain = grains_by_name.get(source_table, {})
        if not source_key:
            warnings.append(
                {
                    "type": "fact_grain_unverified",
                    "model_object": definition["name"],
                    "source_table": source_table,
                    "message": f"{definition['name']} has no SQL-verified source grain key.",
                }
            )
        if not measures:
            warnings.append(
                {
                    "type": "fact_measures_unavailable",
                    "model_object": definition["name"],
                    "source_table": source_table,
                    "message": f"No configured measures were found in {source_table}.",
                }
            )
        optional_children = [
            {
                "child_table": item["child_table"],
                "optionality": item["optionality"],
                "parent_without_children": item["parent_without_children"],
                "orphan_child_rows": item["orphan_child_rows"],
                "safe_strategy": item["safe_strategy"],
            }
            for item in relationship_completeness.get("relationships", [])
            if item["parent_table"] == source_table
        ]
        facts.append(
            {
                "name": definition["name"],
                "source_table": source_table,
                "status": "proposed",
                "grain": grain.get("grain"),
                "grain_category": definition["grain_category"],
                "grain_verified": bool(source_key and grain.get("grain_verified")),
                "source_business_key_columns": source_key,
                "surrogate_key": {
                    "name": definition["surrogate_key"],
                    "data_type": "BIGINT",
                    "generation": "warehouse-generated; not materialized in the sample",
                },
                "measures": measures,
                "dimensions": fact_dimensions,
                "degenerate_dimensions": degenerate_columns,
                "optional_child_findings": optional_children,
                "preservation_policy": (
                    "Preserve source fact rows at native grain. Optional children are modeled "
                    "as separate facts and are never required by an inner join."
                ),
                "source_to_target_lineage": lineage,
            }
        )

    line_key = _preferred_key(
        keys_by_name.get("PODetail", {}), metadata_by_name.get("PODetail", {})
    )
    common_grain = None
    if line_key:
        common_columns = line_key
        reconciliation_sources = []
        for fact in facts:
            source_table = fact["source_table"]
            source_columns = {
                column["name"]
                for column in profiles_by_name.get(source_table, {}).get("columns", [])
            }
            if set(common_columns).issubset(source_columns):
                reconciliation_sources.append(
                    {
                        "fact_name": fact["name"],
                        "source_table": source_table,
                        "group_by": common_columns,
                        "measures": [measure["name"] for measure in fact["measures"]],
                        "already_at_common_grain": source_table == "PODetail",
                    }
                )
        if len(reconciliation_sources) > 1:
            common_grain = {
                "status": "available",
                "grain": "One row per Company + PONum + POLine",
                "key_columns": common_columns,
                "fact_sources": reconciliation_sources,
                "strategy": (
                    "Aggregate each source fact independently to the line grain, then "
                    "LEFT JOIN those aggregates to fct_purchase_order_line. Never join "
                    "raw PORel, RcvDtl, and APInvDtl rows to one another."
                ),
                "preserves_parent_rows_without_children": True,
                "no_child_rows_are_synthesized": True,
            }
    if common_grain is None:
        common_grain = {
            "status": "not_available",
            "grain": None,
            "key_columns": [],
            "fact_sources": [],
            "strategy": (
                "No verified PODetail common grain is available in this run's scope; "
                "do not combine raw fact rows."
            ),
            "preserves_parent_rows_without_children": False,
            "no_child_rows_are_synthesized": True,
        }
        warnings.append(
            {
                "type": "common_grain_unavailable",
                "model_object": "fact_constellation",
                "message": "A verified PODetail line key is required for common-grain reconciliation.",
            }
        )

    independent_processes = table_grains.get("independent_child_processes", [])
    for process in independent_processes:
        warnings.append(
            {
                "type": "cross_fact_fanout_risk",
                "model_object": process["parent_table"],
                "child_tables": process["child_tables"],
                "message": (
                    f"Independent child processes ({', '.join(process['child_tables'])}) "
                    f"must remain separate; aggregate independently to reconcile at "
                    f"{process['parent_table']} grain."
                ),
            }
        )
    if "PartBin" in in_scope:
        warnings.append(
            {
                "type": "snapshot_date_unavailable",
                "model_object": "fct_inventory_bin_snapshot",
                "source_table": "PartBin",
                "message": (
                    "PartBin has no source as-of date; this proposal cannot represent "
                    "historical inventory snapshots without an explicit load-date policy."
                ),
            }
        )

    return {
        "model_name": "procure_to_pay_inventory_constellation",
        "model_version": "1.0.0",
        "source": "embedded_duckdb_sample",
        "execution_status": "design_only_not_materialized",
        "facts": facts,
        "dimensions": list(dimensions_by_name.values()),
        "out_of_scope_facts": excluded_facts,
        "out_of_scope_dimensions": out_of_scope_dimensions,
        "role_playing_dimensions": selected_date_roles,
        "constellation_edges": constellation_edges,
        "bridge_tables": [],
        "common_grain_reconciliation": common_grain,
        "warnings": warnings,
        "summary": {
            "fact_count": len(facts),
            "dimension_count": len(dimensions_by_name),
            "role_playing_date_count": len(selected_date_roles),
            "warning_count": len(warnings),
            "separate_fact_processes": len(facts),
        },
    }


def _preferred_key(
    key_table: dict[str, Any],
    metadata: dict[str, Any],
) -> list[str] | None:
    business_keys = key_table.get("business_keys", [])
    if not business_keys:
        return None
    column_order = {
        column["name"]: index
        for index, column in enumerate(metadata.get("columns", []))
    }
    return sorted(
        business_keys[0]["columns"],
        key=lambda column: (column_order.get(column, len(column_order)), column),
    )


def _safe_lookup_path(
    source_table: str,
    dimension_table: str | None,
    relationships: list[dict[str, Any]],
) -> list[dict[str, Any]] | None:
    if not dimension_table:
        return None
    if source_table == dimension_table:
        return []

    adjacency: dict[str, list[tuple[str, dict[str, Any], str]]] = defaultdict(list)
    for relationship in relationships:
        parent = relationship["parent_table"]
        child = relationship["child_table"]
        cardinality = relationship["cardinality"]
        if cardinality == "1:1":
            adjacency[parent].append((child, relationship, "one_to_one"))
            adjacency[child].append((parent, relationship, "one_to_one"))
        elif cardinality == "1:N":
            adjacency[child].append((parent, relationship, "child_to_parent"))

    queue = deque([(source_table, [])])
    visited = {source_table}
    while queue:
        current, path = queue.popleft()
        for target, relationship, direction in sorted(
            adjacency.get(current, []),
            key=lambda item: (item[0], item[1]["id"]),
        ):
            if target in visited:
                continue
            next_path = [
                *path,
                {
                    "relationship_id": relationship["id"],
                    "from_table": current,
                    "to_table": target,
                    "join_columns": relationship["columns"],
                    "direction": direction,
                },
            ]
            if target == dimension_table:
                return next_path
            visited.add(target)
            queue.append((target, next_path))
    return None
