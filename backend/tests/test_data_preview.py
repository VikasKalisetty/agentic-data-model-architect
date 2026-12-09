import time

from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app
from app.sample_erp.seed import seed_sample_database


def _wait_for_status(client: TestClient, run_id: str, statuses: set[str]) -> dict:
    deadline = time.monotonic() + 30
    run = client.get(f"/api/runs/{run_id}").json()
    while run["status"] not in statuses and time.monotonic() < deadline:
        time.sleep(0.05)
        run = client.get(f"/api/runs/{run_id}").json()
    assert run["status"] in statuses, run
    return run


def test_source_table_rows_pagination(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "preview_source.duckdb"
    monkeypatch.setattr(settings, "duckdb_sample_path", db_path)
    seed_sample_database(db_path)

    with TestClient(app) as client:
        page_1 = client.get("/api/sample-erp/tables/POHeader/rows?page=1&page_size=15")
        assert page_1.status_code == 200
        payload_1 = page_1.json()
        assert payload_1["kind"] == "source"
        assert payload_1["table_name"] == "POHeader"
        assert payload_1["total_rows"] >= 400
        assert payload_1["page"] == 1
        assert payload_1["page_size"] == 15
        assert payload_1["has_previous"] is False
        assert payload_1["has_next"] is True
        assert len(payload_1["rows"]) == 15

        page_2 = client.get("/api/sample-erp/tables/POHeader/rows?page=2&page_size=15")
        assert page_2.status_code == 200
        payload_2 = page_2.json()
        assert payload_2["has_previous"] is True
        ids_1 = {(row["Company"], row["PONum"]) for row in payload_1["rows"]}
        ids_2 = {(row["Company"], row["PONum"]) for row in payload_2["rows"]}
        assert ids_1.isdisjoint(ids_2)

        empty = client.get("/api/sample-erp/tables/SerialNo/rows?page=1&page_size=25")
        assert empty.status_code == 200
        assert empty.json()["total_rows"] == 0
        assert empty.json()["total_pages"] == 0
        assert empty.json()["rows"] == []

        unknown = client.get("/api/sample-erp/tables/NoSuchTable/rows")
        assert unknown.status_code == 404


def test_model_table_preview_pagination(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "preview_model.duckdb"
    monkeypatch.setattr(settings, "duckdb_sample_path", db_path)
    seed_sample_database(db_path)

    with TestClient(app) as client:
        project = client.post(
            "/api/projects",
            json={"name": "Preview Test", "scope": {"preset": "p1_core"}},
        )
        assert project.status_code == 201
        project_id = project.json()["id"]

        started = client.post(f"/api/projects/{project_id}/runs")
        assert started.status_code == 202
        run_id = started.json()["run_id"]
        try:
            run = _wait_for_status(client, run_id, {"waiting_for_approval", "completed", "failed"})
            assert run["status"] in {"waiting_for_approval", "completed"}, run.get("error")

            models = client.get(f"/api/projects/{project_id}/models")
            assert models.status_code == 200
            model_id = models.json()[0]["id"]

            dim_vendor = client.get(f"/api/models/{model_id}/tables/dim_vendor/preview?page=1&page_size=20")
            assert dim_vendor.status_code == 200
            vendor_payload = dim_vendor.json()
            assert vendor_payload["object_type"] == "dimension"
            assert vendor_payload["execution_status"] == "duckdb_source_preview_not_sql_server"
            assert vendor_payload["total_rows"] == 100
            assert vendor_payload["total_pages"] == 5
            assert len(vendor_payload["rows"]) == 20
            assert vendor_payload["rows"][0]["vendor_key"] == 1
            assert vendor_payload["rows"][0]["is_current"] is True

            dim_date = client.get(f"/api/models/{model_id}/tables/dim_date/preview?page=1&page_size=25")
            assert dim_date.status_code == 200
            date_payload = dim_date.json()
            assert date_payload["object_type"] == "dimension"
            assert date_payload["total_rows"] > 0
            assert "date_key" in date_payload["rows"][0]
            assert "calendar_year" in date_payload["rows"][0]

            fact_po = client.get(
                f"/api/models/{model_id}/tables/fct_purchase_order_line/preview?page=2&page_size=30"
            )
            assert fact_po.status_code == 200
            po_payload = fact_po.json()
            assert po_payload["object_type"] == "fact"
            assert po_payload["total_rows"] >= 1500
            assert po_payload["has_previous"] is True
            assert po_payload["has_next"] is True
            assert len(po_payload["rows"]) == 30
            first_row = po_payload["rows"][0]
            assert "purchase_order_line_key" in first_row
            assert "extended_cost" in first_row
            assert "vendor_key" in first_row
            assert "order_date_key" in first_row
            assert first_row["purchase_order_line_key"] == 31

            # Verify orphan receipt lines are preserved via LEFT JOIN with NULL dimension keys.
            fact_rcv = client.get(
                f"/api/models/{model_id}/tables/fct_purchase_receipt/preview?page=1&page_size=200"
            )
            assert fact_rcv.status_code == 200
            rcv_payload = fact_rcv.json()
            assert rcv_payload["total_rows"] >= 5000
            assert any(row["vendor_key"] is None for row in rcv_payload["rows"])

            missing_model_table = client.get(
                f"/api/models/{model_id}/tables/does_not_exist/preview"
            )
            assert missing_model_table.status_code == 404
        finally:
            client.post(f"/api/runs/{run_id}/cancel")
