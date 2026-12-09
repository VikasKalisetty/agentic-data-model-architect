import duckdb

from app.sample_erp.profiling import classify_tables, profile_tables
from app.sample_erp.seed import read_table_metadata, seed_sample_database
from app.schemas.api import ProjectScope, table_names_for_scope


def test_scope_presets_select_the_documented_table_counts() -> None:
    assert len(table_names_for_scope(ProjectScope(preset="p1_core"))) == 16
    assert len(table_names_for_scope(ProjectScope(preset="p1_p2"))) == 35
    assert len(table_names_for_scope(ProjectScope(preset="full"))) == 47


def test_seed_builds_catalog_and_required_edge_cases(tmp_path) -> None:
    database_path = tmp_path / "epicor_sample.duckdb"
    result = seed_sample_database(database_path)

    assert result["erp_table_count"] == 47
    assert result["ice_table_count"] == 2
    assert result["row_counts"]["SerialNo"] == 0
    assert result["row_counts"]["WhseGroup"] == 0
    assert result["row_counts"]["Vendor"] == 100
    assert result["row_counts"]["Part"] == 120
    assert result["row_counts"]["POHeader"] >= 2000
    assert result["row_counts"]["PODetail"] >= 8000
    assert result["row_counts"]["RcvDtl"] >= 25000
    assert result["row_counts"]["APInvDtl"] >= 20000
    assert result["row_counts"]["PartTran"] >= 30000
    assert sum(result["row_counts"].values()) >= 150000

    connection = duckdb.connect(str(database_path), read_only=True)
    try:
        assert (
            connection.execute(
                "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='Erp'"
            ).fetchone()[0]
            == 47
        )
        assert (
            connection.execute(
                "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='Ice'"
            ).fetchone()[0]
            == 2
        )
        assert (
            connection.execute(
                """
            SELECT COUNT(*) FROM (
                SELECT PONum FROM Erp.POHeader GROUP BY PONum HAVING COUNT(*) > 1
            )
            """
            ).fetchone()[0]
            > 0
        )
        assert (
            connection.execute(
                """
            SELECT COUNT(*) FROM (
                SELECT Company, PONum FROM Erp.POHeader
                GROUP BY Company, PONum HAVING COUNT(*) > 1
            )
            """
            ).fetchone()[0]
            == 0
        )
        assert (
            connection.execute(
                """
            SELECT COUNT(*) FROM Erp.PODetail d
            LEFT JOIN Erp.PORel r
              ON d.Company = r.Company AND d.PONum = r.PONum AND d.POLine = r.POLine
            WHERE r.PONum IS NULL
            """
            ).fetchone()[0]
            > 0
        )
        assert (
            connection.execute(
                "SELECT COUNT(*) FROM Erp.RcvDtl WHERE PORelNum IS NULL"
            ).fetchone()[0]
            > 0
        )
        assert (
            connection.execute(
                """
            SELECT COUNT(*) FROM (
                SELECT Company, PONum, POLine, PORelNum
                FROM Erp.RcvDtl
                WHERE PORelNum IS NOT NULL
                GROUP BY Company, PONum, POLine, PORelNum
                HAVING COUNT(*) > 1
            )
            """
            ).fetchone()[0]
            > 0
        )
        assert (
            connection.execute(
                """
            SELECT COUNT(*) FROM (
                SELECT Company, PONum, POLine, PORelNum
                FROM Erp.APInvDtl
                WHERE PORelNum IS NOT NULL
                GROUP BY Company, PONum, POLine, PORelNum
                HAVING COUNT(*) > 1
            )
            """
            ).fetchone()[0]
            > 0
        )
        orphan_receipts = connection.execute(
            """
            SELECT COUNT(*) FROM Erp.RcvDtl d
            LEFT JOIN Erp.PODetail p
              ON d.Company = p.Company AND d.PONum = p.PONum AND d.POLine = p.POLine
            WHERE p.PONum IS NULL
            """
        ).fetchone()[0]
        receipt_count = connection.execute(
            "SELECT COUNT(*) FROM Erp.RcvDtl"
        ).fetchone()[0]
        assert 0.02 <= orphan_receipts / receipt_count <= 0.04
        orphan_invoices = connection.execute(
            """
            SELECT COUNT(*) FROM Erp.APInvDtl d
            LEFT JOIN Erp.PODetail p
              ON d.Company = p.Company AND d.PONum = p.PONum AND d.POLine = p.POLine
            WHERE p.PONum IS NULL
            """
        ).fetchone()[0]
        invoice_line_count = connection.execute(
            "SELECT COUNT(*) FROM Erp.APInvDtl"
        ).fetchone()[0]
        assert 0.02 <= orphan_invoices / invoice_line_count <= 0.04
        assert (
            connection.execute("SELECT COUNT(*) FROM Ice.TableAttribute").fetchone()[0]
            == 47
        )
        column_count = connection.execute(
            """
            SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema = 'Erp'
            """
        ).fetchone()[0]
        assert (
            connection.execute("SELECT COUNT(*) FROM Ice.ColumnAttribute").fetchone()[0]
            == column_count
        )
        assert (
            connection.execute(
                "SELECT COUNT(DISTINCT SysRowID) FROM Erp.POHeader"
            ).fetchone()[0]
            == result["row_counts"]["POHeader"]
        )
        assert (
            connection.execute(
                """
            SELECT COUNT(*) FROM Ice.ColumnAttribute
            WHERE TableName = 'POHeader' AND ColumnName IN ('VendorNum', 'BuyerID')
              AND IsDeclaredKeyHint
            """
            ).fetchone()[0]
            == 2
        )
    finally:
        connection.close()


def test_seed_is_deterministic(tmp_path) -> None:
    first = seed_sample_database(tmp_path / "first.duckdb")
    second = seed_sample_database(tmp_path / "second.duckdb")

    assert first["row_counts"] == second["row_counts"]
    connection_a = duckdb.connect(first["database_path"], read_only=True)
    connection_b = duckdb.connect(second["database_path"], read_only=True)
    try:
        assert (
            connection_a.execute(
                "SELECT * FROM Erp.POHeader ORDER BY Company, PONum"
            ).fetchall()
            == connection_b.execute(
                "SELECT * FROM Erp.POHeader ORDER BY Company, PONum"
            ).fetchall()
        )
    finally:
        connection_a.close()
        connection_b.close()


def test_profiles_are_exact_bounded_and_preserve_empty_tables(tmp_path) -> None:
    database_path = tmp_path / "profile_sample.duckdb"
    seed_sample_database(database_path)
    selected_tables = ["POHeader", "SerialNo", "WhseGroup"]

    metadata = read_table_metadata(database_path, selected_tables, True)
    profiles = profile_tables(database_path, selected_tables)
    classifications = classify_tables(metadata, profiles)
    profile_by_name = {table["name"]: table for table in profiles["tables"]}
    classification_by_name = {
        table["name"]: table for table in classifications["tables"]
    }

    po_header = profile_by_name["POHeader"]
    assert po_header["row_count"] > 0
    assert po_header["duplicate_row_count"] == 0
    company = next(
        column for column in po_header["columns"] if column["name"] == "Company"
    )
    assert company["null_count"] == 0
    assert company["null_percent"] == 0
    assert company["distinct_count"] == 2
    assert company["observed_unique"] is False
    assert len(company["sample_values"]) <= profiles["sample_value_limit"]

    for table_name in ("SerialNo", "WhseGroup"):
        profile = profile_by_name[table_name]
        assert profile["row_count"] == 0
        assert profile["duplicate_row_count"] == 0
        assert all(
            column["null_count"] == 0
            and column["distinct_count"] == 0
            and column["min_value"] is None
            and column["max_value"] is None
            and column["sample_values"] == []
            for column in profile["columns"]
        )
        assert (
            classification_by_name[table_name]["classification"] == "empty_but_relevant"
        )

    assert classification_by_name["POHeader"]["classification"] == "active_relevant"
    po_header_metadata = next(
        table for table in metadata["tables"] if table["name"] == "POHeader"
    )
    assert po_header_metadata["declared_constraints"] == {
        "primary_keys": [],
        "foreign_keys": [],
        "unique_constraints": [],
    }
    assert all(
        "description" in column for column in po_header_metadata["column_descriptions"]
    )
