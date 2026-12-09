import duckdb

from app.sample_erp.keys_relationships import (
    analyze_relationship_completeness,
    discover_candidate_keys,
    infer_relationships,
)
from app.sample_erp.profiling import profile_tables
from app.sample_erp.seed import read_table_metadata, seed_sample_database
from app.schemas.api import ProjectScope, table_names_for_scope


def test_candidate_keys_are_minimal_sql_verified_and_reject_system_supersets(
    tmp_path,
) -> None:
    database_path = tmp_path / "keys.duckdb"
    seed_sample_database(database_path)
    table_names = table_names_for_scope(ProjectScope(preset="p1_core"))
    metadata = read_table_metadata(database_path, table_names, True)
    profiles = profile_tables(database_path, table_names)

    result = discover_candidate_keys(database_path, table_names, metadata, profiles)
    tables = {table["name"]: table for table in result["tables"]}

    assert tables["POHeader"]["business_keys"][0]["columns"] == ["Company", "PONum"]
    assert tables["PODetail"]["business_keys"][0]["columns"] == [
        "Company",
        "POLine",
        "PONum",
    ]
    assert tables["PORel"]["business_keys"][0]["columns"] == [
        "Company",
        "POLine",
        "PONum",
        "PORelNum",
    ]

    header_evidence = tables["POHeader"]["sql_evidence"]
    ponum_alone = next(item for item in header_evidence if item["columns"] == ["PONum"])
    assert ponum_alone["outcome"] == "rejected_duplicates"
    assert ponum_alone["duplicate_count"] > 0
    assert "GROUP BY" in ponum_alone["uniqueness_sql"]
    assert "HAVING COUNT(*) > 1" in ponum_alone["uniqueness_sql"]

    system_key = next(
        item for item in header_evidence if item["columns"] == ["SysRowID"]
    )
    assert system_key["outcome"] == "rejected_system_column"
    assert system_key["duplicate_count"] == 0
    assert "GROUP BY" in system_key["uniqueness_sql"]
    assert any(
        item["columns"] == ["BuyerID", "Company", "PONum", "VendorNum"]
        and item["outcome"] == "rejected_redundant_superset"
        and item["duplicate_count"] == 0
        for item in header_evidence
    )
    assert not any(
        "UnitCost" in key["columns"] for key in tables["PODetail"]["business_keys"]
    )
    assert any(
        item["column"] == "UnitCost"
        for item in tables["PODetail"]["observed_unique_columns"]
    )


def test_relationship_overlap_cardinality_and_optionality_are_measured(
    tmp_path,
) -> None:
    database_path = tmp_path / "relationships.duckdb"
    seed_sample_database(database_path)
    table_names = table_names_for_scope(ProjectScope(preset="p1_core"))
    metadata = read_table_metadata(database_path, table_names, True)
    profiles = profile_tables(database_path, table_names)
    candidate_keys = discover_candidate_keys(
        database_path, table_names, metadata, profiles
    )

    graph = infer_relationships(database_path, table_names, candidate_keys, metadata)
    completeness = analyze_relationship_completeness(graph)
    edges = {
        (item["parent_table"], item["child_table"]): item
        for item in graph["relationships"]
    }
    complete_edges = {
        (item["parent_table"], item["child_table"]): item
        for item in completeness["relationships"]
    }

    po_detail_release = edges[("PODetail", "PORel")]
    assert po_detail_release["cardinality"] == "1:N"
    assert po_detail_release["child_to_parent_cardinality"] == "N:1"
    assert po_detail_release["evidence"]["matching_child_rows"] > 0
    assert po_detail_release["evidence"]["orphan_child_rows"] == 0
    assert "EXISTS" in po_detail_release["evidence"]["sql"]
    assert complete_edges[("PODetail", "PORel")]["optionality"] == "optional"
    assert complete_edges[("PODetail", "PORel")]["parent_without_children"] > 0

    assert complete_edges[("PODetail", "RcvDtl")]["orphan_child_rows"] > 0
    assert complete_edges[("PODetail", "APInvDtl")]["orphan_child_rows"] > 0
    assert (
        completeness["summary"]["missing_porrel_parent_rows"]
        == complete_edges[("PODetail", "PORel")]["parent_without_children"]
    )
    assert completeness["summary"]["orphan_records_by_child_table"] == {
        "RcvDtl": complete_edges[("PODetail", "RcvDtl")]["orphan_child_rows"],
        "APInvDtl": complete_edges[("PODetail", "APInvDtl")]["orphan_child_rows"],
    }


def test_null_containing_composite_is_not_accepted_as_business_key(tmp_path) -> None:
    database_path = tmp_path / "nullable_key.duckdb"
    connection = duckdb.connect(str(database_path))
    try:
        connection.execute("CREATE SCHEMA Erp")
        connection.execute("CREATE TABLE Erp.POHeader (Company VARCHAR, PONum BIGINT)")
        connection.execute(
            "INSERT INTO Erp.POHeader VALUES ('COMP01', 1), ('COMP01', NULL), ('COMP02', 1)"
        )
    finally:
        connection.close()

    metadata = {
        "metadata_enriched": True,
        "tables": [
            {
                "name": "POHeader",
                "module": "Purchasing",
                "priority": 1,
                "row_count": 3,
                "declared_constraints": {
                    "primary_keys": [
                        {"name": "PK_POHeader", "columns": ["Company", "PONum"]}
                    ],
                    "foreign_keys": [],
                    "unique_constraints": [],
                },
                "column_descriptions": [
                    {"column": "PONum", "declared_key_hint": True, "description": ""}
                ],
            }
        ],
    }
    profiles = {
        "tables": [
            {
                "name": "POHeader",
                "row_count": 3,
                "columns": [
                    {
                        "name": "Company",
                        "null_count": 0,
                        "duplicate_count": 1,
                        "observed_unique": False,
                        "row_count": 3,
                    },
                    {
                        "name": "PONum",
                        "null_count": 1,
                        "duplicate_count": 1,
                        "observed_unique": False,
                        "row_count": 3,
                    },
                ],
            }
        ]
    }

    result = discover_candidate_keys(database_path, ["POHeader"], metadata, profiles)
    table = result["tables"][0]

    assert not table["business_keys"]
    assert table["declared_database_keys"]["primary_keys"][0]["columns"] == [
        "Company",
        "PONum",
    ]
    composite = next(
        item
        for item in table["sql_evidence"]
        if item["columns"] == ["Company", "PONum"]
    )
    assert composite["outcome"] == "rejected_nulls"
    assert composite["null_count"] == 1
    assert "IS NULL" in composite["null_sql"]


def test_matching_names_without_value_overlap_do_not_create_relationship(
    tmp_path,
) -> None:
    database_path = tmp_path / "no_overlap.duckdb"
    connection = duckdb.connect(str(database_path))
    try:
        connection.execute("CREATE SCHEMA Erp")
        connection.execute("CREATE TABLE Erp.POHeader (Company VARCHAR, PONum BIGINT)")
        connection.execute("CREATE TABLE Erp.PODetail (Company VARCHAR, PONum BIGINT)")
        connection.execute("INSERT INTO Erp.POHeader VALUES ('COMP01', 1)")
        connection.execute("INSERT INTO Erp.PODetail VALUES ('COMP01', 2)")
    finally:
        connection.close()

    metadata = {
        "tables": [
            {
                "name": name,
                "module": "Purchasing",
                "priority": 1,
                "row_count": 1,
                "columns": [{"name": "Company"}, {"name": "PONum"}],
            }
            for name in ("POHeader", "PODetail")
        ]
    }
    candidate_keys = {
        "tables": [
            {
                "name": "POHeader",
                "business_keys": [{"columns": ["Company", "PONum"]}],
            },
            {"name": "PODetail", "business_keys": []},
        ]
    }

    result = infer_relationships(
        database_path,
        ["POHeader", "PODetail"],
        candidate_keys,
        metadata,
    )

    assert result["relationships"] == []
    assert result["summary"]["rejected_no_overlap"] == 1
    rejected = result["rejected_candidates"][0]
    assert rejected["reason"] == "No shared key values were found by SQL."
    assert rejected["matching_child_rows"] == 0
    assert "NOT EXISTS" in rejected["sql"]


def test_completeness_does_not_report_zero_for_unverified_scope() -> None:
    completeness = analyze_relationship_completeness(
        {
            "tables_analyzed": ["PODetail", "PORel"],
            "relationships": [],
        }
    )

    assert completeness["summary"]["missing_porrel_parent_rows"] is None
    assert completeness["summary"]["missing_porrel_status"] == "unverified"
    assert completeness["summary"]["orphan_records_by_child_table"] == {
        "RcvDtl": None,
        "APInvDtl": None,
    }
    assert completeness["summary"]["orphan_analysis_status_by_child_table"] == {
        "RcvDtl": "not_in_scope",
        "APInvDtl": "not_in_scope",
    }
