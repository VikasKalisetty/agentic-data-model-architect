import json
import time

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app


@pytest.mark.parametrize("use_ice_metadata", [True, False])
def test_seed_scope_workflow_and_sse_artifacts(
    tmp_path, monkeypatch, use_ice_metadata: bool
) -> None:
    monkeypatch.setattr(
        settings,
        "duckdb_sample_path",
        tmp_path / "epicor_sample.duckdb",
    )
    with TestClient(app) as client:
        seeded = client.post("/api/sample-erp/reseed")
        assert seeded.status_code == 200
        assert seeded.json()["erp_table_count"] == 47

        catalog = client.get("/api/sample-erp/catalog")
        assert catalog.status_code == 200
        assert catalog.json()["seeded"] is True
        assert len(catalog.json()["tables"]) == 47

        project = client.post(
            "/api/projects",
            json={
                "name": "Phase 2 integration",
                "scope": {
                    "preset": "p1_core",
                    "use_ice_metadata": use_ice_metadata,
                },
            },
        )
        assert project.status_code == 201
        project_id = project.json()["id"]

        started = client.post(f"/api/projects/{project_id}/runs")
        assert started.status_code == 202
        run_id = started.json()["run_id"]

        deadline = time.monotonic() + 10
        run = client.get(f"/api/runs/{run_id}").json()
        while (
            run["status"] not in {"completed", "failed"} and time.monotonic() < deadline
        ):
            time.sleep(0.05)
            run = client.get(f"/api/runs/{run_id}").json()

        assert run["status"] == "completed", run.get("error")
        recent_runs = client.get("/api/runs?limit=5")
        assert recent_runs.status_code == 200
        assert any(item["id"] == run_id for item in recent_runs.json())
        workflow = client.get(f"/api/runs/{run_id}/workflow").json()
        node_statuses = {node["id"]: node["status"] for node in workflow["nodes"]}
        assert node_statuses["workflow_start"] == "completed"
        assert node_statuses["validate_scope"] == "completed"
        assert node_statuses["route_metadata"] == "completed"
        assert node_statuses["package_workflow"] == "completed"
        assert node_statuses["workflow_end"] == "completed"
        selected_node = (
            "discover_with_ice" if use_ice_metadata else "discover_without_ice"
        )
        skipped_node = (
            "discover_without_ice" if use_ice_metadata else "discover_with_ice"
        )
        assert node_statuses[selected_node] == "completed"
        assert node_statuses[skipped_node] == "skipped"

        event_response = client.get(f"/api/runs/{run_id}/events")
        assert event_response.status_code == 200
        events = [
            json.loads(line.removeprefix("data: "))
            for line in event_response.text.splitlines()
            if line.startswith("data: ")
        ]
        assert any(event["type"] == "node_status" for event in events)
        branch_event = next(
            event for event in events if event["type"] == "branch_selected"
        )
        assert branch_event["payload"]["selected_node"] == selected_node
        assert any(
            event["type"] == "run_status" and event["payload"]["status"] == "completed"
            for event in events
        )
        replay_from = events[2]["event_id"]
        replay = client.get(
            f"/api/runs/{run_id}/events",
            headers={"Last-Event-ID": str(replay_from)},
        )
        replayed_events = [
            json.loads(line.removeprefix("data: "))
            for line in replay.text.splitlines()
            if line.startswith("data: ")
        ]
        assert replayed_events
        assert all(event["event_id"] > replay_from for event in replayed_events)

        artifacts = client.get(f"/api/runs/{run_id}/artifacts").json()
        artifact_names = {artifact["name"] for artifact in artifacts}
        assert artifact_names == {
            "scope_validation.json",
            "metadata_catalog.json",
            "workflow_manifest.json",
        }
        metadata_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "metadata_catalog.json"
        )
        content = client.get(f"/api/artifacts/{metadata_artifact['id']}").json()[
            "content"
        ]
        download = client.get(f"/api/artifacts/{metadata_artifact['id']}/download")
        assert download.status_code == 200
        assert json.loads(download.content)["tables"] == content["tables"]
        assert len(content["tables"]) == 16
        assert all(
            ("column_descriptions" in table) is use_ice_metadata
            for table in content["tables"]
        )
