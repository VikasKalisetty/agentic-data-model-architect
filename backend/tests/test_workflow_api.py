import io
import json
import time
import zipfile

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app


def _wait_for_status(client: TestClient, run_id: str, statuses: set[str]) -> dict:
    deadline = time.monotonic() + 30
    run = client.get(f"/api/runs/{run_id}").json()
    while run["status"] not in statuses and time.monotonic() < deadline:
        time.sleep(0.05)
        run = client.get(f"/api/runs/{run_id}").json()
    assert run["status"] in statuses, run
    return run


def _read_events(
    client: TestClient,
    run_id: str,
    *,
    last_event_id: int = 0,
    stop_status: str | None = None,
) -> list[dict]:
    headers = {"Last-Event-ID": str(last_event_id)} if last_event_id else {}
    events = []
    with client.stream(
        "GET",
        f"/api/runs/{run_id}/events",
        headers=headers,
    ) as response:
        assert response.status_code == 200
        for line in response.iter_lines():
            if not line.startswith("data: "):
                continue
            event = json.loads(line.removeprefix("data: "))
            events.append(event)
            if (
                stop_status
                and event["type"] == "run_status"
                and event["payload"]["status"] == stop_status
            ):
                break
    return events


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
        preflight = client.options(
            "/api/health",
            headers={
                "Origin": "http://localhost:3001",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert (
            preflight.headers["access-control-allow-origin"] == "http://localhost:3001"
        )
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

        run = _wait_for_status(
            client,
            run_id,
            {"waiting_for_approval", "completed", "failed"},
        )
        assert run["status"] == "waiting_for_approval", run.get("error")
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
        assert node_statuses["classify_table_grains"] == "completed"
        assert node_statuses["design_dimensional_model"] == "completed"
        assert node_statuses["validate_join_model"] == "completed"
        assert node_statuses["publish_model_preview"] == "completed"
        assert node_statuses["model_review_policy"] == "completed"
        assert node_statuses["await_model_approval"] == "waiting_for_approval"
        assert node_statuses["apply_model_decision"] == "blocked"
        assert node_statuses["generate_sql_assets"] == "blocked"
        assert node_statuses["validate_sql_assets"] == "blocked"
        assert node_statuses["package_workflow"] == "blocked"
        assert node_statuses["workflow_end"] == "blocked"
        selected_node = (
            "discover_with_ice" if use_ice_metadata else "discover_without_ice"
        )
        skipped_node = (
            "discover_without_ice" if use_ice_metadata else "discover_with_ice"
        )
        assert node_statuses[selected_node] == "completed"
        assert node_statuses[skipped_node] == "skipped"

        events = _read_events(
            client,
            run_id,
            stop_status="waiting_for_approval",
        )
        assert any(event["type"] == "node_status" for event in events)
        branch_event = next(
            event for event in events if event["type"] == "branch_selected"
        )
        assert branch_event["payload"]["selected_node"] == selected_node
        approval_event = next(
            event for event in events if event["type"] == "HITL_REQUIRED"
        )
        assert approval_event["payload"]["status"] == "waiting_for_approval"
        assert any(
            event["type"] == "run_status"
            and event["payload"]["status"] == "waiting_for_approval"
            for event in events
        )
        replay_from = events[2]["event_id"]
        replayed_events = _read_events(
            client,
            run_id,
            last_event_id=replay_from,
            stop_status="waiting_for_approval",
        )
        assert replayed_events
        assert all(event["event_id"] > replay_from for event in replayed_events)

        pending_approvals = client.get("/api/approvals").json()
        assert len(pending_approvals) == 1
        approval = pending_approvals[0]
        assert approval["run_id"] == run_id
        assert approval["risk_level"] == "high"
        assert approval["reason_code"] == "CROSS_FACT_FANOUT_RISK"
        assert approval["blocked_downstream_nodes"] == [
            "apply_model_decision",
            "generate_sql_assets",
            "validate_sql_assets",
            "package_workflow",
            "workflow_end",
        ]
        approval_detail = client.get(f"/api/approvals/{approval['id']}")
        assert approval_detail.status_code == 200
        assert approval_detail.json()["artifact_version"] == 1
        invalid_alternative = client.post(
            f"/api/approvals/{approval['id']}/decision",
            json={"action": "choose_alternative"},
        )
        assert invalid_alternative.status_code == 422

        decision = (
            {
                "action": "choose_alternative",
                "alternative": "aggregate_independent_facts",
                "approver": "test_reviewer",
                "comment": "Aggregate each fact to the shared PO-line grain.",
            }
            if not use_ice_metadata
            else {
                "action": "approve",
                "approver": "test_reviewer",
                "comment": "Keep independent facts separate.",
            }
        )
        decision_response = client.post(
            f"/api/approvals/{approval['id']}/decision",
            json=decision,
        )
        assert decision_response.status_code == 202
        assert decision_response.json()["workflow_status"] == "waiting_for_approval"
        run = _wait_for_status(client, run_id, {"completed", "failed"})
        assert run["status"] == "completed", run.get("error")
        resolved_approval = client.get(f"/api/approvals/{approval['id']}").json()
        assert resolved_approval["status"] == (
            "alternative_selected" if not use_ice_metadata else "approved"
        )
        assert resolved_approval["decision"]["action"] == decision["action"]
        assert resolved_approval["decision"]["resulting_state"]["status"] == "completed"
        duplicate_decision = client.post(
            f"/api/approvals/{approval['id']}/decision",
            json={"action": "approve"},
        )
        assert duplicate_decision.status_code == 409

        final_workflow = client.get(f"/api/runs/{run_id}/workflow").json()
        final_node_statuses = {
            node["id"]: node["status"] for node in final_workflow["nodes"]
        }
        assert final_node_statuses["await_model_approval"] == "completed"
        assert final_node_statuses["apply_model_decision"] == "completed"
        assert final_node_statuses["generate_sql_assets"] == "completed"
        assert final_node_statuses["validate_sql_assets"] == "completed"
        assert final_node_statuses["package_workflow"] == "completed"
        assert final_node_statuses["workflow_end"] == "completed"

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
            "table_grains.json",
            "dimensional_model.json",
            "join_validation_report.json",
            "model_preview.json",
            "model_review.json",
            "approval_decision.json",
            "model_review_outcome.json",
            "sql_generation_manifest.json",
            "create_tables.sql",
            "transformations.sql",
            "model_documentation.md",
            "source_to_target_mapping.json",
            "sql_validation_report.json",
            "workflow_manifest.json",
        }
        validation_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "join_validation_report.json"
        )
        validation = client.get(f"/api/artifacts/{validation_artifact['id']}").json()[
            "content"
        ]
        assert validation["summary"]["high_risk_findings"] > 0
        assert validation["summary"]["cross_fact_pairs_checked"] > 0
        assert any(
            check["expected_cardinality"] == "N:1"
            and check["child_to_parent_fan_out_ratio"] == 1.0
            for check in validation["direct_relationship_checks"]
        )
        release_receipt_pair = next(
            simulation
            for simulation in validation["cross_fact_simulations"]
            if {simulation["left_table"], simulation["right_table"]}
            == {"PORel", "RcvDtl"}
        )
        assert release_receipt_pair["risk_level"] == "high"
        assert release_receipt_pair["fan_out_ratio"] > 1
        assert any(
            item["left_measure_changed"]
            for item in release_receipt_pair["measure_reconciliation"]
        )
        completed_events = client.get(f"/api/runs/{run_id}/events").text
        completed_payloads = [
            json.loads(line.removeprefix("data: "))
            for line in completed_events.splitlines()
            if line.startswith("data: ")
        ]
        assert (
            sum(
                event["type"] == "node_status"
                and event["payload"].get("node_id") == "design_dimensional_model"
                and event["payload"].get("status") == "completed"
                for event in completed_payloads
            )
            == 1
        )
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
        completeness_edges = {
            (item["parent_table"], item["child_table"]): item
            for item in completeness["relationships"]
        }
        assert completeness["summary"]["missing_porrel_parent_rows"] > 0
        assert (
            completeness["summary"]["missing_porrel_parent_rows"]
            == completeness_edges[("PODetail", "PORel")]["parent_without_children"]
        )
        assert completeness["summary"]["orphan_records_by_child_table"] == {
            "RcvDtl": completeness_edges[("PODetail", "RcvDtl")]["orphan_child_rows"],
            "APInvDtl": completeness_edges[("PODetail", "APInvDtl")]["orphan_child_rows"],
        }
        grain_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "table_grains.json"
        )
        table_grains = client.get(f"/api/artifacts/{grain_artifact['id']}").json()[
            "content"
        ]
        grains_by_table = {table["name"]: table for table in table_grains["tables"]}
        assert grains_by_table["PODetail"]["grain_category"] == "purchase_order_line"
        assert grains_by_table["PODetail"]["grain_verified"] is True
        assert {
            "PORel",
            "RcvDtl",
            "APInvDtl",
        }.issubset(
            set(
                next(
                    item
                    for item in table_grains["independent_child_processes"]
                    if item["parent_table"] == "PODetail"
                )["child_tables"]
            )
        )

        model_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "dimensional_model.json"
        )
        dimensional_model = client.get(f"/api/artifacts/{model_artifact['id']}").json()[
            "content"
        ]
        assert dimensional_model["execution_status"] == "design_only_not_materialized"
        facts_by_name = {fact["name"]: fact for fact in dimensional_model["facts"]}
        assert set(facts_by_name) == {
            "fct_purchase_order_line",
            "fct_purchase_order_release",
            "fct_purchase_receipt",
            "fct_ap_invoice_line",
            "fct_inventory_transaction",
            "fct_inventory_bin_snapshot",
        }
        assert all(
            fact["grain"] and fact["source_business_key_columns"]
            for fact in facts_by_name.values()
        )
        assert facts_by_name["fct_purchase_order_line"][
            "source_business_key_columns"
        ] == [
            "Company",
            "PONum",
            "POLine",
        ]
        line_dimension_names = {
            dimension["name"]
            for dimension in facts_by_name["fct_purchase_order_line"]["dimensions"]
        }
        assert "dim_purchase_order" in line_dimension_names
        assert "dim_vendor" in line_dimension_names
        assert "dim_part" not in line_dimension_names
        assert {
            role["label"] for role in dimensional_model["role_playing_dimensions"]
        } == {
            "Order Date",
            "Due Date",
            "Receipt Date",
            "Invoice Date",
            "Transaction Date",
        }
        assert {
            source["fact_name"]
            for source in dimensional_model["common_grain_reconciliation"][
                "fact_sources"
            ]
        } == {
            "fct_purchase_order_line",
            "fct_purchase_order_release",
            "fct_purchase_receipt",
            "fct_ap_invoice_line",
        }
        assert any(
            item["mapping"] == "role_playing_date_lookup"
            for item in facts_by_name["fct_ap_invoice_line"]["source_to_target_lineage"]
        )
        line_children = {
            child["child_table"]: child
            for child in facts_by_name["fct_purchase_order_line"][
                "optional_child_findings"
            ]
        }
        assert (
            line_children["PORel"]["parent_without_children"]
            == completeness["summary"]["missing_porrel_parent_rows"]
        )
        assert (
            dimensional_model["common_grain_reconciliation"][
                "preserves_parent_rows_without_children"
            ]
            is True
        )
        assert "dim_date" in {
            dimension["name"] for dimension in dimensional_model["dimensions"]
        }
        manifest_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "workflow_manifest.json"
        )
        manifest = client.get(f"/api/artifacts/{manifest_artifact['id']}").json()[
            "content"
        ]
        assert manifest["workflow_version"] == "1.5.0"
        assert "relationship_completeness.json" in manifest["artifacts_available"]
        assert "dimensional_model.json" in manifest["artifacts_available"]
        assert "join_validation_report.json" in manifest["artifacts_available"]
        assert "sql_validation_report.json" in manifest["artifacts_available"]

        model_list = client.get(f"/api/projects/{project_id}/models")
        assert model_list.status_code == 200
        models = model_list.json()
        model_id = next(
            artifact["id"]
            for artifact in artifacts
            if artifact["name"] == "dimensional_model.json"
        )
        assert models[0]["id"] == model_id
        model_sql = client.get(f"/api/models/{model_id}/sql")
        assert model_sql.status_code == 200
        assert model_sql.json()["execution_status"] == "generated_not_executed"
        assert model_sql.json()["sql"]["create_tables.sql"].startswith(
            "-- Generated T-SQL."
        )

        sql_validation_artifact = next(
            artifact
            for artifact in artifacts
            if artifact["name"] == "sql_validation_report.json"
        )
        sql_validation = client.get(
            f"/api/artifacts/{sql_validation_artifact['id']}"
        ).json()["content"]
        assert sql_validation["static_tsql_validation"]["status"] == "passed"
        assert sql_validation["generated_tsql_executed_on_sql_server"] is False
        assert (
            sql_validation["duckdb_reconciliation"]["common_grain_reconciliation"][
                "status"
            ]
            == "warnings"
        )

        download = client.get(
            f"/api/artifacts/{next(item for item in artifacts if item['name'] == 'create_tables.sql')['id']}/download"
        )
        assert download.status_code == 200
        assert download.text.startswith("-- Generated T-SQL.")
        assert not download.text.startswith('"')

        unsafe_sql = (
            model_sql.json()["sql"]["transformations.sql"]
            + "\nSELECT * FROM [Erp].[Vendor];"
        )
        edited_validation = client.post(
            f"/api/models/{model_id}/validate",
            json={"transformations_sql": unsafe_sql},
        )
        assert edited_validation.status_code == 200
        edited_report = edited_validation.json()["report"]["static_tsql_validation"]
        assert edited_report["status"] == "failed"
        assert any(item["type"] == "select_star" for item in edited_report["findings"])

        restored_validation = client.post(
            f"/api/models/{model_id}/validate",
            json={"transformations_sql": model_sql.json()["sql"]["transformations.sql"]},
        )
        assert restored_validation.status_code == 200
        assert restored_validation.json()["report"]["static_tsql_validation"][
            "status"
        ] == "passed"
        export = client.get(f"/api/models/{model_id}/export")
        assert export.status_code == 200
        with zipfile.ZipFile(io.BytesIO(export.content)) as bundle:
            exported_names = set(bundle.namelist())
            assert {
                "create_tables.sql",
                "transformations.sql",
                "model_documentation.md",
                "source_to_target_mapping.json",
                "sql_validation_report.json",
                "dimensional_model.json",
            }.issubset(exported_names)
            assert bundle.read("create_tables.sql").startswith(
                b"-- Generated T-SQL."
            )


def test_rejected_approval_re_evaluates_without_restarting_upstream(
    tmp_path, monkeypatch
) -> None:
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
                "name": "Phase 6 rejection path",
                "scope": {"preset": "p1_core", "use_ice_metadata": True},
            },
        )
        started = client.post(f"/api/projects/{project.json()['id']}/runs")
        run_id = started.json()["run_id"]
        run = _wait_for_status(client, run_id, {"waiting_for_approval", "failed"})
        assert run["status"] == "waiting_for_approval", run.get("error")
        first_approval = client.get("/api/approvals").json()[0]

        rejected = client.post(
            f"/api/approvals/{first_approval['id']}/decision",
            json={
                "action": "reject",
                "approver": "test_reviewer",
                "comment": "Recheck the proposed grain and independent-fact handling.",
            },
        )
        assert rejected.status_code == 202
        run = _wait_for_status(client, run_id, {"waiting_for_approval", "failed"})
        assert run["status"] == "waiting_for_approval", run.get("error")

        second_approval = client.get("/api/approvals").json()[0]
        assert second_approval["id"] != first_approval["id"]
        assert second_approval["evaluation_cycle"] == 2
        assert (
            client.get(f"/api/approvals/{first_approval['id']}").json()["status"]
            == "rejected"
        )

        artifacts = client.get(f"/api/runs/{run_id}/artifacts").json()
        validation_versions = sorted(
            artifact["version"]
            for artifact in artifacts
            if artifact["name"] == "join_validation_report.json"
        )
        assert validation_versions == [1, 2]
        assert (
            sum(artifact["name"] == "candidate_keys.json" for artifact in artifacts)
            == 1
        )
        assert (
            sum(artifact["name"] == "dimensional_model.json" for artifact in artifacts)
            == 1
        )

        approved = client.post(
            f"/api/approvals/{second_approval['id']}/decision",
            json={"action": "approve", "approver": "test_reviewer"},
        )
        assert approved.status_code == 202
        run = _wait_for_status(client, run_id, {"completed", "failed"})
        assert run["status"] == "completed", run.get("error")
        events = client.get(f"/api/runs/{run_id}/events").text
        payloads = [
            json.loads(line.removeprefix("data: "))
            for line in events.splitlines()
            if line.startswith("data: ")
        ]
        assert (
            sum(
                event["type"] == "node_status"
                and event["payload"].get("node_id") == "validate_join_model"
                and event["payload"].get("status") == "completed"
                for event in payloads
            )
            == 2
        )
        assert (
            sum(
                event["type"] == "node_status"
                and event["payload"].get("node_id") == "design_dimensional_model"
                and event["payload"].get("status") == "completed"
                for event in payloads
            )
            == 1
        )


def test_cancel_paused_approval_run(tmp_path, monkeypatch) -> None:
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
                "name": "Phase 6 cancellation path",
                "scope": {"preset": "p1_core", "use_ice_metadata": True},
            },
        )
        started = client.post(f"/api/projects/{project.json()['id']}/runs")
        run_id = started.json()["run_id"]
        run = _wait_for_status(client, run_id, {"waiting_for_approval", "failed"})
        assert run["status"] == "waiting_for_approval", run.get("error")
        approval = client.get("/api/approvals").json()[0]

        cancelled = client.post(f"/api/approvals/{approval['id']}/cancel")
        assert cancelled.status_code == 200
        assert cancelled.json()["status"] == "cancelled"
        assert client.get(f"/api/runs/{run_id}").json()["status"] == "cancelled"
        assert (
            client.get(f"/api/approvals/{approval['id']}").json()["status"]
            == "cancelled"
        )
        workflow = client.get(f"/api/runs/{run_id}/workflow").json()
        statuses = {node["id"]: node["status"] for node in workflow["nodes"]}
        assert statuses["await_model_approval"] == "cancelled"
        assert statuses["apply_model_decision"] == "cancelled"
        assert statuses["package_workflow"] == "cancelled"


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

        run = _wait_for_status(
            client,
            run_id,
            {"waiting_for_approval", "completed", "failed"},
        )
        assert run["status"] == "waiting_for_approval", run.get("error")
        approval = client.get("/api/approvals").json()[0]
        decision = client.post(
            f"/api/approvals/{approval['id']}/decision",
            json={"action": "approve", "approver": "full_scope_reviewer"},
        )
        assert decision.status_code == 202
        run = _wait_for_status(client, run_id, {"completed", "failed"})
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
