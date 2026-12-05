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
        assert node_statuses["profile_tables"] == "completed"
        assert node_statuses["classify_tables"] == "completed"
        assert node_statuses["discover_candidate_keys"] == "completed"
        assert node_statuses["infer_relationships"] == "completed"
        assert node_statuses["analyze_optionality"] == "completed"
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
            "table_profiles.json",
            "table_classification.json",
            "candidate_keys.json",
            "relationship_graph.json",
            "relationship_completeness.json",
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
        profiles_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "table_profiles.json"
        )
        profiles = client.get(f"/api/artifacts/{profiles_artifact['id']}").json()[
            "content"
        ]
        assert len(profiles["tables"]) == 16
        assert all(table["columns"] for table in profiles["tables"])
        classifications_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "table_classification.json"
        )
        classifications = client.get(
            f"/api/artifacts/{classifications_artifact['id']}"
        ).json()["content"]
        assert len(classifications["tables"]) == 16
        assert classifications["counts"]["active_relevant"] == 16

        key_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "candidate_keys.json"
        )
        candidate_keys = client.get(f"/api/artifacts/{key_artifact['id']}").json()[
            "content"
        ]
        keys_by_table = {
            table["name"]: [key["columns"] for key in table["business_keys"]]
            for table in candidate_keys["tables"]
        }
        assert ["Company", "PONum"] in keys_by_table["POHeader"]
        assert ["Company", "POLine", "PONum"] in keys_by_table["PODetail"]
        assert ["Company", "POLine", "PONum", "PORelNum"] in keys_by_table["PORel"]

        relationship_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "relationship_graph.json"
        )
        relationships = client.get(
            f"/api/artifacts/{relationship_artifact['id']}"
        ).json()["content"]
        line_release = next(
            relationship
            for relationship in relationships["relationships"]
            if relationship["parent_table"] == "PODetail"
            and relationship["child_table"] == "PORel"
        )
        assert line_release["cardinality"] == "1:N"
        assert line_release["evidence"]["orphan_child_rows"] == 0

        completeness_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "relationship_completeness.json"
        )
        completeness = client.get(
            f"/api/artifacts/{completeness_artifact['id']}"
        ).json()["content"]
        assert completeness["summary"]["missing_porrel_parent_rows"] == 12
        assert completeness["summary"]["orphan_records_by_child_table"] == {
            "RcvDtl": 6,
            "APInvDtl": 6,
        }
        manifest_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "workflow_manifest.json"
        )
        manifest = client.get(f"/api/artifacts/{manifest_artifact['id']}").json()[
            "content"
        ]
        assert manifest["workflow_version"] == "1.2.0"
        assert "relationship_completeness.json" in manifest["artifacts_available"]


def test_full_scope_run_keeps_empty_tables_relevant(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(
        settings,
        "duckdb_sample_path",
        tmp_path / "epicor_sample.duckdb",
    )
    with TestClient(app) as client:
        assert client.post("/api/sample-erp/reseed").status_code == 200
        project = client.post(
            "/api/projects",
            json={
                "name": "Phase 3 full scope",
                "scope": {"preset": "full", "use_ice_metadata": True},
            },
        )
        assert project.status_code == 201
        started = client.post(f"/api/projects/{project.json()['id']}/runs")
        assert started.status_code == 202
        run_id = started.json()["run_id"]

        deadline = time.monotonic() + 20
        run = client.get(f"/api/runs/{run_id}").json()
        while (
            run["status"] not in {"completed", "failed"} and time.monotonic() < deadline
        ):
            time.sleep(0.05)
            run = client.get(f"/api/runs/{run_id}").json()
        assert run["status"] == "completed", run.get("error")

        artifacts = client.get(f"/api/runs/{run_id}/artifacts").json()
        profiles_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "table_profiles.json"
        )
        profiles = client.get(f"/api/artifacts/{profiles_artifact['id']}").json()[
            "content"
        ]
        profile_by_name = {table["name"]: table for table in profiles["tables"]}
        assert len(profile_by_name) == 47
        assert profile_by_name["SerialNo"]["row_count"] == 0
        assert profile_by_name["WhseGroup"]["row_count"] == 0

        classification_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "table_classification.json"
        )
        classifications = client.get(
            f"/api/artifacts/{classification_artifact['id']}"
        ).json()["content"]
        classification_by_name = {
            table["name"]: table["classification"]
            for table in classifications["tables"]
        }
        assert classification_by_name["SerialNo"] == "empty_but_relevant"
        assert classification_by_name["WhseGroup"] == "empty_but_relevant"
