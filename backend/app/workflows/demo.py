from __future__ import annotations

import asyncio
import json
import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, TypedDict
from uuid import uuid4

import duckdb
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import settings
from app.db.models import (
    ApprovalDecision,
    ApprovalRequest,
    Artifact,
    Project,
    WorkflowEvent,
    WorkflowRun,
)
from app.db.session import SessionLocal
from app.sample_erp.duckdb_queries import DuckDBQueryTimeoutError
from app.sample_erp.join_validation import validate_model_joins
from app.sample_erp.keys_relationships import (
    analyze_relationship_completeness,
    discover_candidate_keys,
    infer_relationships,
)
from app.sample_erp.modeling import (
    build_dimensional_model,
    classify_table_grains,
)
from app.sample_erp.profiling import classify_tables, profile_tables
from app.sample_erp.seed import read_table_metadata
from app.sample_erp.sql_generation import generate_sql_assets, validate_sql_assets
from app.schemas.api import ProjectScope, table_names_for_scope

WORKFLOW_VERSION = "1.5.0"
WORKFLOW_NODES = (
    {"id": "workflow_start", "label": "Start", "type": "event"},
    {"id": "validate_scope", "label": "Validate Sample Scope", "type": "task"},
    {"id": "route_metadata", "label": "Use Ice metadata?", "type": "gateway"},
    {
        "id": "discover_with_ice",
        "label": "Discover with Ice enrichment",
        "type": "agent",
    },
    {"id": "discover_without_ice", "label": "Discover catalog only", "type": "agent"},
    {"id": "profile_tables", "label": "Profile selected tables", "type": "agent"},
    {"id": "classify_tables", "label": "Classify table relevance", "type": "agent"},
    {
        "id": "discover_candidate_keys",
        "label": "Discover candidate keys",
        "type": "agent",
    },
    {"id": "infer_relationships", "label": "Verify relationships", "type": "agent"},
    {
        "id": "analyze_optionality",
        "label": "Analyze completeness & optionality",
        "type": "agent",
    },
    {
        "id": "classify_table_grains",
        "label": "Classify table grains",
        "type": "agent",
    },
    {
        "id": "design_dimensional_model",
        "label": "Design dimensional model",
        "type": "agent",
    },
    {
        "id": "validate_join_model",
        "label": "Validate join cardinality & fan-out",
        "type": "agent",
    },
    {
        "id": "publish_model_preview",
        "label": "Publish independent model preview",
        "type": "task",
    },
    {
        "id": "model_review_policy",
        "label": "Apply model risk policy",
        "type": "gateway",
    },
    {
        "id": "await_model_approval",
        "label": "Human model review",
        "type": "approval",
    },
    {
        "id": "apply_model_decision",
        "label": "Record model review outcome",
        "type": "task",
    },
    {
        "id": "generate_sql_assets",
        "label": "Generate T-SQL and model assets",
        "type": "agent",
    },
    {
        "id": "validate_sql_assets",
        "label": "Validate T-SQL and reconcile DuckDB",
        "type": "agent",
    },
    {"id": "package_workflow", "label": "Package Scope Artifacts", "type": "task"},
    {"id": "workflow_end", "label": "Complete", "type": "event"},
)
WORKFLOW_EDGES = (
    {
        "id": "start-to-scope",
        "source": "workflow_start",
        "target": "validate_scope",
    },
    {
        "id": "scope-to-metadata-gateway",
        "source": "validate_scope",
        "target": "route_metadata",
    },
    {
        "id": "metadata-on",
        "source": "route_metadata",
        "target": "discover_with_ice",
        "label": "Enrichment on",
    },
    {
        "id": "metadata-off",
        "source": "route_metadata",
        "target": "discover_without_ice",
        "label": "Enrichment off",
    },
    {
        "id": "ice-catalog-to-profile",
        "source": "discover_with_ice",
        "target": "profile_tables",
    },
    {
        "id": "plain-catalog-to-profile",
        "source": "discover_without_ice",
        "target": "profile_tables",
    },
    {
        "id": "profile-to-classification",
        "source": "profile_tables",
        "target": "classify_tables",
    },
    {
        "id": "classification-to-keys",
        "source": "classify_tables",
        "target": "discover_candidate_keys",
    },
    {
        "id": "keys-to-relationships",
        "source": "discover_candidate_keys",
        "target": "infer_relationships",
    },
    {
        "id": "relationships-to-optionality",
        "source": "infer_relationships",
        "target": "analyze_optionality",
    },
    {
        "id": "optionality-to-grains",
        "source": "analyze_optionality",
        "target": "classify_table_grains",
    },
    {
        "id": "grains-to-model",
        "source": "classify_table_grains",
        "target": "design_dimensional_model",
    },
    {
        "id": "model-to-join-validation",
        "source": "design_dimensional_model",
        "target": "validate_join_model",
    },
    {
        "id": "model-to-preview",
        "source": "design_dimensional_model",
        "target": "publish_model_preview",
    },
    {
        "id": "validation-to-policy",
        "source": "validate_join_model",
        "target": "model_review_policy",
    },
    {
        "id": "policy-to-approval",
        "source": "model_review_policy",
        "target": "await_model_approval",
        "label": "High risk",
    },
    {
        "id": "policy-to-decision",
        "source": "model_review_policy",
        "target": "apply_model_decision",
        "label": "Within policy",
    },
    {
        "id": "approval-to-reevaluation",
        "source": "await_model_approval",
        "target": "validate_join_model",
        "label": "Reject & re-evaluate",
    },
    {
        "id": "approval-to-decision",
        "source": "await_model_approval",
        "target": "apply_model_decision",
        "label": "Approve / alternative",
    },
    {
        "id": "preview-to-sql-generation",
        "source": "publish_model_preview",
        "target": "generate_sql_assets",
    },
    {
        "id": "decision-to-sql-generation",
        "source": "apply_model_decision",
        "target": "generate_sql_assets",
    },
    {
        "id": "sql-generation-to-validation",
        "source": "generate_sql_assets",
        "target": "validate_sql_assets",
    },
    {
        "id": "sql-validation-to-package",
        "source": "validate_sql_assets",
        "target": "package_workflow",
    },
    {
        "id": "package-to-end",
        "source": "package_workflow",
        "target": "workflow_end",
    },
)


class DemoState(TypedDict, total=False):
    run_id: str
    project_id: str
    scope: dict[str, Any]
    table_names: list[str]
    catalog_artifact_id: str
    manifest_artifact_id: str
    metadata_path: str
    metadata_catalog: dict[str, Any]
    table_profiles: dict[str, Any]
    table_classification: dict[str, Any]
    candidate_keys: dict[str, Any]
    relationship_graph: dict[str, Any]
    relationship_completeness: dict[str, Any]
    table_grains: dict[str, Any]
    dimensional_model: dict[str, Any]
    validate_join_model_artifact_id: str
    join_validation_report: dict[str, Any]
    model_review: dict[str, Any]
    approval_request_id: str
    approval_required: bool
    approval_decision: dict[str, Any]
    review_round: int
    review_feedback: str
    model_preview: dict[str, Any]
    model_review_outcome: dict[str, Any]
    sql_assets: dict[str, Any]
    sql_validation_report: dict[str, Any]


def _emit_event(run_id: str, event_type: str, payload: dict[str, Any]) -> None:
    with SessionLocal() as session:
        session.add(
            WorkflowEvent(
                run_id=run_id,
                event_type=event_type,
                payload_json=json.dumps(payload, default=str),
            )
        )
        session.commit()


def _write_artifact(
    run_id: str,
    node_id: str,
    name: str,
    content: Any,
    content_type: str = "application/json",
) -> str:
    artifact_id = str(uuid4())
    with SessionLocal() as session:
        latest_version = session.scalar(
            select(Artifact.version)
            .where(Artifact.run_id == run_id, Artifact.name == name)
            .order_by(Artifact.version.desc())
            .limit(1)
        )
        version = (latest_version or 0) + 1
        session.add(
            Artifact(
                id=artifact_id,
                run_id=run_id,
                name=name,
                version=version,
                producer_node=node_id,
                content_type=content_type,
                content_json=json.dumps(content, default=str),
            )
        )
        session.commit()
    _emit_event(
        run_id,
        "artifact_created",
        {
            "artifact_id": artifact_id,
            "name": name,
            "version": version,
            "producer_node": node_id,
        },
    )
    return artifact_id


def _mark_node(run_id: str, node_id: str, status: str, **details: Any) -> None:
    _emit_event(
        run_id,
        "node_status",
        {"node_id": node_id, "status": status, **details},
    )


def _node(
    state: DemoState,
    node_id: str,
    operation: Any,
) -> dict[str, Any]:
    run_id = state["run_id"]
    _mark_node(run_id, node_id, "running")
    try:
        output, state_patch = operation(state)
        artifact_specs = output.get("artifacts", [output])
        artifact_ids = {
            artifact["name"]: _write_artifact(
                run_id,
                node_id,
                artifact["name"],
                artifact["content"],
                artifact.get("content_type", "application/json"),
            )
            for artifact in artifact_specs
        }
        artifact_id = artifact_ids.get(output["name"], next(iter(artifact_ids.values())))
        _mark_node(
            run_id,
            node_id,
            "completed",
            artifact_id=artifact_id,
            artifacts=[
                {"name": name, "artifact_id": artifact_id}
                for name, artifact_id in artifact_ids.items()
            ],
            summary=output["summary"],
        )
        result = {**state_patch, f"{node_id}_artifact_id": artifact_id}
        artifact_ids_state_key = output.get("artifact_ids_state_key")
        if artifact_ids_state_key:
            result[artifact_ids_state_key] = artifact_ids
        if output["name"] == "metadata_catalog.json":
            result["catalog_artifact_id"] = artifact_id
        return result
    except DuckDBQueryTimeoutError as error:
        _mark_node(run_id, node_id, "failed", error=str(error))
        _emit_event(
            run_id,
            "duckdb_query_timeout",
            {"node_id": node_id, "error": str(error)},
        )
        raise
    except (
        RuntimeError,
        ValueError,
        OSError,
        TypeError,
        KeyError,
        duckdb.Error,
        sqlite3.Error,
        SQLAlchemyError,
    ) as error:
        _mark_node(run_id, node_id, "failed", error=str(error))
        raise


def _validate_scope(state: DemoState) -> tuple[dict[str, Any], dict[str, Any]]:
    table_names = state["table_names"]
    if not table_names:
        raise ValueError("Selected scope contains no ERP tables")
    if not Path(settings.duckdb_sample_path).exists():
        raise FileNotFoundError("Sample ERP database is not seeded")
    scope = ProjectScope.model_validate(state["scope"])
    output = {
        "name": "scope_validation.json",
        "summary": f"Validated {len(table_names)} selected ERP tables.",
        "content": {
            "preset": scope.preset,
            "selected_table_count": len(table_names),
            "selected_tables": table_names,
            "use_ice_metadata": scope.use_ice_metadata,
        },
    }
    return output, {}


def _discover_catalog(
    state: DemoState, include_ice_metadata: bool
) -> tuple[dict[str, Any], dict[str, Any]]:
    catalog = read_table_metadata(
        settings.duckdb_sample_path,
        state["table_names"],
        include_ice_metadata,
    )
    output = {
        "name": "metadata_catalog.json",
        "summary": (
            f"Read catalog metadata for {len(catalog['tables'])} tables"
            + (
                " with Ice enrichment."
                if include_ice_metadata
                else " without Ice enrichment."
            )
        ),
        "content": catalog,
    }
    return output, {
        "catalog_table_count": len(catalog["tables"]),
        "metadata_catalog": catalog,
    }


def _profile_selected_tables(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    profiles = profile_tables(settings.duckdb_sample_path, state["table_names"])
    return (
        {
            "name": "table_profiles.json",
            "summary": (
                f"Profiled {len(profiles['tables'])} selected ERP tables "
                "using exact DuckDB aggregates."
            ),
            "content": profiles,
        },
        {"table_profiles": profiles},
    )


def _classify_selected_tables(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    metadata_catalog = state.get("metadata_catalog")
    profiles = state.get("table_profiles")
    if metadata_catalog is None or profiles is None:
        raise ValueError("Classification requires metadata and profiling artifacts")
    classifications = classify_tables(metadata_catalog, profiles)
    return (
        {
            "name": "table_classification.json",
            "summary": (
                f"Classified {len(classifications['tables'])} selected ERP tables; "
                "empty and uncertain tables are retained."
            ),
            "content": classifications,
        },
        {"table_classification": classifications},
    )


def _discover_candidate_keys(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    metadata_catalog = state.get("metadata_catalog")
    profiles = state.get("table_profiles")
    if metadata_catalog is None or profiles is None:
        raise ValueError(
            "Candidate key discovery requires metadata and profiling artifacts"
        )
    candidate_keys = discover_candidate_keys(
        settings.duckdb_sample_path,
        state["table_names"],
        metadata_catalog,
        profiles,
    )
    return (
        {
            "name": "candidate_keys.json",
            "summary": (
                f"Tested {candidate_keys['summary']['sql_candidates_tested']} bounded "
                f"SQL candidates and found "
                f"{candidate_keys['summary']['minimal_business_keys']} minimal business keys."
            ),
            "content": candidate_keys,
        },
        {"candidate_keys": candidate_keys},
    )


def _infer_relationships(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    candidate_keys = state.get("candidate_keys")
    metadata_catalog = state.get("metadata_catalog")
    if candidate_keys is None or metadata_catalog is None:
        raise ValueError("Relationship discovery requires candidate keys and metadata")
    relationship_graph = infer_relationships(
        settings.duckdb_sample_path,
        state["table_names"],
        candidate_keys,
        metadata_catalog,
    )
    return (
        {
            "name": "relationship_graph.json",
            "summary": (
                f"Verified {relationship_graph['summary']['confirmed_relationships']} "
                "relationships with SQL value-overlap evidence."
            ),
            "content": relationship_graph,
        },
        {"relationship_graph": relationship_graph},
    )


def _analyze_optionality(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    relationship_graph = state.get("relationship_graph")
    if relationship_graph is None:
        raise ValueError("Completeness analysis requires a verified relationship graph")
    completeness = analyze_relationship_completeness(relationship_graph)
    release_summary = (
        f"Measured {completeness['summary']['missing_porrel_parent_rows']} "
        "PO detail rows without releases"
        if completeness["summary"]["missing_porrel_status"] == "verified"
        else "PO release completeness is unverified for this scope"
    )
    return (
        {
            "name": "relationship_completeness.json",
            "summary": f"{release_summary}; quantified in-scope child orphan status.",
            "content": completeness,
        },
        {"relationship_completeness": completeness},
    )


def _classify_selected_grains(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    metadata_catalog = state.get("metadata_catalog")
    profiles = state.get("table_profiles")
    candidate_keys = state.get("candidate_keys")
    relationship_graph = state.get("relationship_graph")
    completeness = state.get("relationship_completeness")
    if any(
        value is None
        for value in (
            metadata_catalog,
            profiles,
            candidate_keys,
            relationship_graph,
            completeness,
        )
    ):
        raise ValueError(
            "Grain classification requires metadata, profiles, keys, "
            "relationships, and completeness artifacts"
        )
    table_grains = classify_table_grains(
        metadata_catalog,
        profiles,
        candidate_keys,
        relationship_graph,
        completeness,
    )
    return (
        {
            "name": "table_grains.json",
            "summary": (
                f"Classified {table_grains['summary']['tables_classified']} table grains; "
                f"{table_grains['summary']['verified_grains']} have verified keys."
            ),
            "content": table_grains,
        },
        {"table_grains": table_grains},
    )


def _design_dimensional_model(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    metadata_catalog = state.get("metadata_catalog")
    profiles = state.get("table_profiles")
    candidate_keys = state.get("candidate_keys")
    relationship_graph = state.get("relationship_graph")
    completeness = state.get("relationship_completeness")
    table_grains = state.get("table_grains")
    if any(
        value is None
        for value in (
            metadata_catalog,
            profiles,
            candidate_keys,
            relationship_graph,
            completeness,
            table_grains,
        )
    ):
        raise ValueError(
            "Dimensional modeling requires completed grain and relationship artifacts"
        )
    dimensional_model = build_dimensional_model(
        metadata_catalog,
        profiles,
        candidate_keys,
        relationship_graph,
        completeness,
        table_grains,
    )
    return (
        {
            "name": "dimensional_model.json",
            "summary": (
                f"Designed {dimensional_model['summary']['fact_count']} separate facts "
                f"and {dimensional_model['summary']['dimension_count']} dimensions; "
                "warehouse objects remain proposals."
            ),
            "content": dimensional_model,
        },
        {"dimensional_model": dimensional_model},
    )


def _validate_join_model(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    metadata_catalog = state.get("metadata_catalog")
    candidate_keys = state.get("candidate_keys")
    relationship_graph = state.get("relationship_graph")
    dimensional_model = state.get("dimensional_model")
    if any(
        value is None
        for value in (
            metadata_catalog,
            candidate_keys,
            relationship_graph,
            dimensional_model,
        )
    ):
        raise ValueError(
            "Join validation requires metadata, keys, relationships, and model artifacts"
        )
    report = validate_model_joins(
        settings.duckdb_sample_path,
        metadata_catalog,
        candidate_keys,
        relationship_graph,
        dimensional_model,
    )
    report["review_cycle"] = state.get("review_round", 1)
    if state.get("review_feedback"):
        report["review_feedback"] = state["review_feedback"]
    return (
        {
            "name": "join_validation_report.json",
            "summary": (
                f"Simulated {report['summary']['direct_relationships_checked']} "
                f"dimension joins and {report['summary']['cross_fact_pairs_checked']} "
                f"independent fact pairs; found "
                f"{report['summary']['high_risk_findings']} high-risk findings."
            ),
            "content": report,
        },
        {"join_validation_report": report},
    )


def _publish_model_preview(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    dimensional_model = state.get("dimensional_model")
    if dimensional_model is None:
        raise ValueError("Model preview requires a dimensional model")
    preview = {
        "status": "ready_for_review",
        "execution_status": dimensional_model["execution_status"],
        "fact_count": dimensional_model["summary"]["fact_count"],
        "dimension_count": dimensional_model["summary"]["dimension_count"],
        "fact_names": [fact["name"] for fact in dimensional_model["facts"]],
        "dimension_names": [
            dimension["name"] for dimension in dimensional_model["dimensions"]
        ],
        "completed_independently_of_join_review": True,
    }
    return (
        {
            "name": "model_preview.json",
            "summary": "Prepared the model preview while join-risk review proceeds.",
            "content": preview,
        },
        {"model_preview": preview},
    )


def _review_model_policy(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    report = state.get("join_validation_report")
    if report is None:
        raise ValueError("Model risk policy requires a join-validation report")
    high_risk_findings = [
        finding for finding in report["findings"] if finding["risk_level"] == "high"
    ]
    review_round = state.get("review_round", 1)
    approval_request_id: str | None = None
    review = {
        "risk_level": "high"
        if high_risk_findings
        else "medium"
        if report["summary"]["medium_risk_checks"]
        else "low",
        "approval_required": bool(high_risk_findings),
        "review_cycle": review_round,
        "finding_ids": [finding["id"] for finding in high_risk_findings],
        "findings": high_risk_findings,
        "recommended_action": "keep_facts_separate",
    }

    if high_risk_findings:
        evidence_artifact_id = state.get("validate_join_model_artifact_id")
        if evidence_artifact_id is None:
            raise ValueError("Join validation evidence artifact is missing")
        alternatives = [
            {
                "id": "keep_facts_separate",
                "label": "Keep independent facts separate",
                "impact": (
                    "Preserves each fact at its verified source grain and avoids "
                    "raw-row multiplication."
                ),
            },
            {
                "id": "aggregate_independent_facts",
                "label": "Compare only after aggregation to the common grain",
                "impact": (
                    "Allows comparison after separately aggregating each fact to "
                    "Company + PONum + POLine."
                ),
            },
        ]
        request_payload = {
            "reason_code": "CROSS_FACT_FANOUT_RISK",
            "risk_level": "high",
            "title": "Review independent-fact join fan-out",
            "summary": (
                f"{len(high_risk_findings)} high-risk finding(s) show that raw "
                "independent fact joins can multiply rows."
            ),
            "affected_node": "validate_join_model",
            "blocked_downstream_nodes": [
                "apply_model_decision",
                "generate_sql_assets",
                "validate_sql_assets",
                "package_workflow",
                "workflow_end",
            ],
            "proposed_action": "keep_facts_separate",
            "alternatives": alternatives,
            "finding_ids": review["finding_ids"],
            "evidence_artifact_id": evidence_artifact_id,
            "evidence_artifact_version": 1,
            "review_cycle": review_round,
        }
        with SessionLocal() as session:
            evidence = session.get(Artifact, evidence_artifact_id)
            if evidence is None:
                raise ValueError("Join-validation evidence artifact was not persisted")
            request_payload["evidence_artifact_version"] = evidence.version
            approval_request = ApprovalRequest(
                run_id=state["run_id"],
                node_id="validate_join_model",
                status="pending",
                risk_level="high",
                title=request_payload["title"],
                summary=request_payload["summary"],
                artifact_id=evidence.id,
                artifact_version=evidence.version,
                evaluation_cycle=review_round,
                request_json=json.dumps(request_payload),
            )
            session.add(approval_request)
            session.commit()
            approval_request_id = approval_request.id
        request_payload["id"] = approval_request_id
        review["approval_request_id"] = approval_request_id

    return (
        {
            "name": "model_review.json",
            "summary": (
                "High-risk findings require approval."
                if high_risk_findings
                else "Join findings are within automatic review policy."
            ),
            "content": review,
        },
        {
            "model_review": review,
            "approval_request_id": approval_request_id or "",
            "approval_required": bool(high_risk_findings),
        },
    )


def _route_model_review(state: DemoState) -> str:
    run_id = state["run_id"]
    approval_required = state.get("approval_required", False)
    selected_node = (
        "await_model_approval" if approval_required else "apply_model_decision"
    )
    skipped_node = "await_model_approval" if not approval_required else None
    _emit_event(
        run_id,
        "branch_selected",
        {
            "gateway_node": "model_review_policy",
            "selected_node": selected_node,
            "skipped_node": skipped_node,
        },
    )
    if skipped_node:
        _mark_node(
            run_id,
            skipped_node,
            "skipped",
            reason="No high-risk findings require human approval.",
        )
    return "approval" if approval_required else "continue"


def _await_model_approval(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    request_id = state.get("approval_request_id")
    if not request_id:
        raise ValueError("Approval checkpoint has no persisted approval request")
    decision = interrupt(
        {
            "approval_request_id": request_id,
            "run_id": state["run_id"],
            "required_action": ["approve", "reject", "choose_alternative"],
        }
    )
    if not isinstance(decision, dict) or decision.get("action") not in {
        "approve",
        "reject",
        "choose_alternative",
    }:
        raise ValueError("Approval checkpoint received an invalid decision")
    return (
        {
            "name": "approval_decision.json",
            "summary": f"Human reviewer selected {decision['action']}.",
            "content": decision,
        },
        {
            "approval_decision": decision,
            "review_round": state.get("review_round", 1)
            + (1 if decision["action"] == "reject" else 0),
            "review_feedback": decision["comment"]
            if decision["action"] == "reject"
            else state.get("review_feedback", ""),
        },
    )


def _route_approval_decision(state: DemoState) -> str:
    decision = state.get("approval_decision")
    if decision is None:
        raise ValueError("Approval checkpoint resumed without a decision")
    rejected = decision["action"] == "reject"
    selected_node = "validate_join_model" if rejected else "apply_model_decision"
    _emit_event(
        state["run_id"],
        "branch_selected",
        {
            "gateway_node": "await_model_approval",
            "selected_node": selected_node,
            "skipped_node": "apply_model_decision" if rejected else None,
        },
    )
    if rejected:
        return "reevaluate"
    return "apply"


def _apply_model_decision(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    decision = state.get("approval_decision")
    if decision is None:
        outcome = {
            "status": "automatic",
            "strategy": "keep_facts_separate",
            "summary": "No high-risk findings required a human decision.",
        }
    elif decision["action"] == "choose_alternative":
        outcome = {
            "status": "approved_with_alternative",
            "action": decision["action"],
            "strategy": decision["alternative"],
            "approver": decision["approver"],
            "comment": decision["comment"],
        }
    else:
        outcome = {
            "status": "approved",
            "action": decision["action"],
            "strategy": "keep_facts_separate",
            "approver": decision["approver"],
            "comment": decision["comment"],
        }
    return (
        {
            "name": "model_review_outcome.json",
            "summary": outcome["summary"]
            if "summary" in outcome
            else f"Review outcome: {outcome['status']}.",
            "content": outcome,
        },
        {"model_review_outcome": outcome},
    )


def _mark_workflow_event(state: DemoState, node_id: str) -> dict[str, Any]:
    run_id = state["run_id"]
    _mark_node(run_id, node_id, "running")
    _mark_node(run_id, node_id, "completed")
    return {}


def _route_metadata(state: DemoState) -> dict[str, Any]:
    run_id = state["run_id"]
    scope = ProjectScope.model_validate(state["scope"])
    selected_node = (
        "discover_with_ice" if scope.use_ice_metadata else "discover_without_ice"
    )
    skipped_node = (
        "discover_without_ice" if scope.use_ice_metadata else "discover_with_ice"
    )
    _mark_node(run_id, "route_metadata", "running")
    _mark_node(
        run_id,
        "route_metadata",
        "completed",
        selected_path=selected_node,
    )
    _emit_event(
        run_id,
        "branch_selected",
        {
            "gateway_node": "route_metadata",
            "selected_node": selected_node,
            "skipped_node": skipped_node,
        },
    )
    _mark_node(
        run_id,
        skipped_node,
        "skipped",
        reason="The selected project scope chose the alternative metadata path.",
    )
    return {"metadata_path": "with_ice" if scope.use_ice_metadata else "without_ice"}


def _package_workflow(state: DemoState) -> tuple[dict[str, Any], dict[str, Any]]:
    manifest = {
        "workflow_id": "epicor_sample_discovery",
        "workflow_version": WORKFLOW_VERSION,
        "run_id": state["run_id"],
        "project_id": state["project_id"],
        "nodes": list(WORKFLOW_NODES),
        "edges": list(WORKFLOW_EDGES),
        "artifacts_available": [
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
        ],
        "execution_mode": "local_duckdb_sample",
        "generated_tsql_executed": False,
    }
    output = {
        "name": "workflow_manifest.json",
        "summary": "Packaged workflow graph and artifact handoffs.",
        "content": manifest,
    }
    return output, {}


def _generate_sql_assets(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    model = state.get("dimensional_model")
    metadata_catalog = state.get("metadata_catalog")
    if model is None or metadata_catalog is None:
        raise ValueError("SQL generation requires a dimensional model and source catalog")
    assets = generate_sql_assets(model, metadata_catalog, state["run_id"])
    manifest = {
        "workflow_run_id": state["run_id"],
        "model_artifact_id": state.get("design_dimensional_model_artifact_id"),
        "execution_status": "generated_not_executed",
        "asset_names": list(assets["files"]),
        "common_grain_sql_available": assets["common_grain_sql_available"],
    }
    artifact_specs = [
        {
            "name": name,
            "content": asset["content"],
            "content_type": asset["content_type"],
        }
        for name, asset in assets["files"].items()
    ]
    artifact_specs.append(
        {
            "name": "sql_generation_manifest.json",
            "content": manifest,
            "content_type": "application/json",
        }
    )
    return (
        {
            "name": "sql_generation_manifest.json",
            "summary": (
                f"Generated {len(assets['files'])} versioned SQL and documentation assets; "
                "T-SQL was not executed."
            ),
            "content": manifest,
            "artifacts": artifact_specs,
            "artifact_ids_state_key": "sql_asset_artifact_ids",
        },
        {"sql_assets": assets, "sql_generation_manifest": manifest},
    )


def _validate_sql_assets(
    state: DemoState,
) -> tuple[dict[str, Any], dict[str, Any]]:
    model = state.get("dimensional_model")
    metadata_catalog = state.get("metadata_catalog")
    table_profiles = state.get("table_profiles")
    assets = state.get("sql_assets")
    if any(value is None for value in (model, metadata_catalog, table_profiles, assets)):
        raise ValueError(
            "SQL validation requires generated assets, a dimensional model, "
            "source catalog, and table profiles"
        )
    report = validate_sql_assets(
        settings.duckdb_sample_path,
        model,
        metadata_catalog,
        table_profiles,
        assets,
    )
    return (
        {
            "name": "sql_validation_report.json",
            "summary": (
                f"Static T-SQL validation and local DuckDB reconciliation "
                f"{report['overall_status']}."
            ),
            "content": report,
        },
        {"sql_validation_report": report},
    )


def create_demo_graph(checkpointer: AsyncSqliteSaver):
    graph = StateGraph(DemoState)
    graph.add_node(
        "workflow_start",
        lambda state: _mark_workflow_event(state, "workflow_start"),
    )
    graph.add_node(
        "validate_scope",
        lambda state: _node(state, "validate_scope", _validate_scope),
    )
    graph.add_node("route_metadata", _route_metadata)
    graph.add_node(
        "discover_with_ice",
        lambda state: _node(
            state,
            "discover_with_ice",
            lambda node_state: _discover_catalog(node_state, True),
        ),
    )
    graph.add_node(
        "discover_without_ice",
        lambda state: _node(
            state,
            "discover_without_ice",
            lambda node_state: _discover_catalog(node_state, False),
        ),
    )
    graph.add_node(
        "profile_tables",
        lambda state: _node(
            state,
            "profile_tables",
            _profile_selected_tables,
        ),
    )
    graph.add_node(
        "classify_tables",
        lambda state: _node(
            state,
            "classify_tables",
            _classify_selected_tables,
        ),
    )
    graph.add_node(
        "discover_candidate_keys",
        lambda state: _node(
            state,
            "discover_candidate_keys",
            _discover_candidate_keys,
        ),
    )
    graph.add_node(
        "infer_relationships",
        lambda state: _node(
            state,
            "infer_relationships",
            _infer_relationships,
        ),
    )
    graph.add_node(
        "analyze_optionality",
        lambda state: _node(
            state,
            "analyze_optionality",
            _analyze_optionality,
        ),
    )
    graph.add_node(
        "classify_table_grains",
        lambda state: _node(
            state,
            "classify_table_grains",
            _classify_selected_grains,
        ),
    )
    graph.add_node(
        "design_dimensional_model",
        lambda state: _node(
            state,
            "design_dimensional_model",
            _design_dimensional_model,
        ),
    )
    graph.add_node(
        "validate_join_model",
        lambda state: _node(
            state,
            "validate_join_model",
            _validate_join_model,
        ),
    )
    graph.add_node(
        "publish_model_preview",
        lambda state: _node(
            state,
            "publish_model_preview",
            _publish_model_preview,
        ),
    )
    graph.add_node(
        "model_review_policy",
        lambda state: _node(
            state,
            "model_review_policy",
            _review_model_policy,
        ),
    )
    graph.add_node(
        "await_model_approval",
        lambda state: _node(
            state,
            "await_model_approval",
            _await_model_approval,
        ),
    )
    graph.add_node(
        "apply_model_decision",
        lambda state: _node(
            state,
            "apply_model_decision",
            _apply_model_decision,
        ),
    )
    graph.add_node(
        "generate_sql_assets",
        lambda state: _node(
            state,
            "generate_sql_assets",
            _generate_sql_assets,
        ),
    )
    graph.add_node(
        "validate_sql_assets",
        lambda state: _node(
            state,
            "validate_sql_assets",
            _validate_sql_assets,
        ),
    )
    graph.add_node(
        "package_workflow",
        lambda state: _node(state, "package_workflow", _package_workflow),
    )
    graph.add_node(
        "workflow_end",
        lambda state: _mark_workflow_event(state, "workflow_end"),
    )
    graph.add_edge(START, "workflow_start")
    graph.add_edge("workflow_start", "validate_scope")
    graph.add_edge("validate_scope", "route_metadata")
    graph.add_conditional_edges(
        "route_metadata",
        lambda state: state["metadata_path"],
        {
            "with_ice": "discover_with_ice",
            "without_ice": "discover_without_ice",
        },
    )
    graph.add_edge("discover_with_ice", "profile_tables")
    graph.add_edge("discover_without_ice", "profile_tables")
    graph.add_edge("profile_tables", "classify_tables")
    graph.add_edge("classify_tables", "discover_candidate_keys")
    graph.add_edge("discover_candidate_keys", "infer_relationships")
    graph.add_edge("infer_relationships", "analyze_optionality")
    graph.add_edge("analyze_optionality", "classify_table_grains")
    graph.add_edge("classify_table_grains", "design_dimensional_model")
    graph.add_edge("design_dimensional_model", "validate_join_model")
    graph.add_edge("design_dimensional_model", "publish_model_preview")
    graph.add_edge("validate_join_model", "model_review_policy")
    graph.add_conditional_edges(
        "model_review_policy",
        _route_model_review,
        {
            "approval": "await_model_approval",
            "continue": "apply_model_decision",
        },
    )
    graph.add_conditional_edges(
        "await_model_approval",
        _route_approval_decision,
        {
            "reevaluate": "validate_join_model",
            "apply": "apply_model_decision",
        },
    )
    graph.add_edge(
        ["publish_model_preview", "apply_model_decision"], "generate_sql_assets"
    )
    graph.add_edge("generate_sql_assets", "validate_sql_assets")
    graph.add_edge("validate_sql_assets", "package_workflow")
    graph.add_edge("package_workflow", "workflow_end")
    graph.add_edge("workflow_end", END)
    return graph.compile(checkpointer=checkpointer)


def _set_run_status(run_id: str, status: str, error: str | None = None) -> None:
    with SessionLocal() as session:
        run = session.get(WorkflowRun, run_id)
        if run is None:
            raise LookupError(f"Workflow run {run_id} does not exist")
        run.status = status
        run.error = error
        run.updated_at = datetime.now(UTC)
        session.commit()


def _pause_if_approval_pending(run_id: str) -> bool:
    with SessionLocal() as session:
        approval = session.scalar(
            select(ApprovalRequest)
            .where(
                ApprovalRequest.run_id == run_id,
                ApprovalRequest.status == "pending",
            )
            .order_by(ApprovalRequest.created_at.desc())
            .limit(1)
        )
        if approval is None:
            return False
        request_payload = json.loads(approval.request_json)
        request_payload["id"] = approval.id
        request_payload["status"] = approval.status
        request_payload["created_at"] = approval.created_at.isoformat()

    _set_run_status(run_id, "waiting_for_approval")
    _mark_node(
        run_id,
        "await_model_approval",
        "waiting_for_approval",
        approval_request_id=approval.id,
    )
    for node_id in request_payload["blocked_downstream_nodes"]:
        _mark_node(
            run_id,
            node_id,
            "blocked",
            approval_request_id=approval.id,
        )
    _emit_event(
        run_id,
        "HITL_REQUIRED",
        {
            **request_payload,
            "artifact_ids": [approval.artifact_id] if approval.artifact_id else [],
            "status": "waiting_for_approval",
        },
    )
    _emit_event(run_id, "run_status", {"status": "waiting_for_approval"})
    return True


def _update_decision_result(decision_id: str, result: dict[str, Any]) -> None:
    with SessionLocal() as session:
        decision = session.get(ApprovalDecision, decision_id)
        if decision is None:
            raise LookupError(f"Approval decision {decision_id} does not exist")
        decision.resulting_state_json = json.dumps(result, default=str)
        session.commit()


def _interrupted_node_ids(run_id: str) -> list[str]:
    with SessionLocal() as session:
        events = session.scalars(
            select(WorkflowEvent)
            .where(
                WorkflowEvent.run_id == run_id,
                WorkflowEvent.event_type == "node_status",
            )
            .order_by(WorkflowEvent.id.desc())
        ).all()
    latest_status: dict[str, str] = {}
    for event in events:
        payload = json.loads(event.payload_json)
        node_id = payload["node_id"]
        if node_id not in latest_status:
            latest_status[node_id] = payload["status"]
    return [
        node_id
        for node_id, status in latest_status.items()
        if status in {"running", "queued"}
    ]


def _finish_interrupted_run(
    run_id: str,
    status: str,
    error: str | None = None,
    timeout_event_type: str | None = None,
) -> None:
    for node_id in _interrupted_node_ids(run_id):
        _mark_node(
            run_id,
            node_id,
            "cancelled" if status == "cancelled" else "failed",
            error=error,
        )
    _set_run_status(run_id, status, error)
    if timeout_event_type is not None:
        _emit_event(run_id, timeout_event_type, {"error": error})
    _emit_event(run_id, "run_status", {"status": status, "error": error})


async def _invoke_graph(
    graph: Any,
    graph_input: Any,
    run_id: str,
) -> Any:
    return await asyncio.wait_for(
        graph.ainvoke(
            graph_input,
            config={"configurable": {"thread_id": run_id}},
        ),
        timeout=settings.workflow_timeout_seconds,
    )


async def resume_run(
    run_id: str,
    graph: Any,
    decision_id: str,
    resume_value: dict[str, Any],
) -> None:
    _set_run_status(run_id, "running")
    _emit_event(run_id, "run_status", {"status": "running"})
    try:
        await _invoke_graph(graph, Command(resume=resume_value), run_id)
    except asyncio.CancelledError:
        _finish_interrupted_run(run_id, "cancelled", "Workflow was cancelled.")
        _update_decision_result(decision_id, {"status": "cancelled"})
        return
    except TimeoutError:
        error = (
            f"Workflow exceeded the {settings.workflow_timeout_seconds}-second timeout."
        )
        _finish_interrupted_run(
            run_id,
            "failed",
            error,
            timeout_event_type="workflow_timeout",
        )
        _update_decision_result(decision_id, {"status": "failed", "error": error})
        return
    except (
        RuntimeError,
        ValueError,
        OSError,
        TypeError,
        KeyError,
        duckdb.Error,
        sqlite3.Error,
        SQLAlchemyError,
    ) as error:
        _finish_interrupted_run(run_id, "failed", str(error))
        _update_decision_result(
            decision_id,
            {"status": "failed", "error": str(error)},
        )
        return

    if _pause_if_approval_pending(run_id):
        with SessionLocal() as session:
            next_approval_id = session.scalar(
                select(ApprovalRequest.id)
                .where(
                    ApprovalRequest.run_id == run_id,
                    ApprovalRequest.status == "pending",
                )
                .order_by(ApprovalRequest.created_at.desc())
                .limit(1)
            )
        _update_decision_result(
            decision_id,
            {
                "status": "waiting_for_approval",
                "next_approval_request_id": next_approval_id,
            },
        )
        return

    _set_run_status(run_id, "completed")
    _update_decision_result(decision_id, {"status": "completed"})
    _emit_event(run_id, "run_status", {"status": "completed"})


async def execute_run(run_id: str, graph: Any) -> None:
    with SessionLocal() as session:
        run = session.get(WorkflowRun, run_id)
        if run is None:
            return
        project = session.get(Project, run.project_id)
        if project is None:
            raise LookupError(f"Project {run.project_id} does not exist")
        scope_dict = json.loads(run.scope_json)
        table_names = table_names_for_scope(ProjectScope.model_validate(scope_dict))
        state: DemoState = {
            "run_id": run_id,
            "project_id": project.id,
            "scope": scope_dict,
            "table_names": table_names,
        }

    _set_run_status(run_id, "running")
    _emit_event(run_id, "run_status", {"status": "running"})
    try:
        await _invoke_graph(graph, state, run_id)
    except asyncio.CancelledError:
        _finish_interrupted_run(run_id, "cancelled", "Workflow was cancelled.")
        return
    except TimeoutError:
        error = (
            f"Workflow exceeded the {settings.workflow_timeout_seconds}-second timeout."
        )
        _finish_interrupted_run(
            run_id,
            "failed",
            error,
            timeout_event_type="workflow_timeout",
        )
        return
    except (
        RuntimeError,
        ValueError,
        OSError,
        TypeError,
        KeyError,
        duckdb.Error,
        sqlite3.Error,
        SQLAlchemyError,
    ) as error:
        _finish_interrupted_run(run_id, "failed", str(error))
        return

    if _pause_if_approval_pending(run_id):
        return

    _set_run_status(run_id, "completed")
    _emit_event(run_id, "run_status", {"status": "completed"})


async def retry_failed_node(
    run_id: str,
    graph: Any,
    node_id: str,
    retry_count: int,
) -> None:
    _set_run_status(run_id, "running")
    _emit_event(
        run_id,
        "run_status",
        {"status": "running", "retry_node": node_id, "retry_count": retry_count},
    )
    try:
        await _invoke_graph(graph, None, run_id)
    except asyncio.CancelledError:
        _finish_interrupted_run(run_id, "cancelled", "Workflow retry was cancelled.")
        return
    except TimeoutError:
        error = (
            f"Workflow exceeded the {settings.workflow_timeout_seconds}-second timeout."
        )
        _finish_interrupted_run(
            run_id,
            "failed",
            error,
            timeout_event_type="workflow_timeout",
        )
        return
    except (
        RuntimeError,
        ValueError,
        OSError,
        TypeError,
        KeyError,
        duckdb.Error,
        sqlite3.Error,
        SQLAlchemyError,
    ) as error:
        _finish_interrupted_run(run_id, "failed", str(error))
        return

    if _pause_if_approval_pending(run_id):
        return
    _set_run_status(run_id, "completed")
    _emit_event(
        run_id,
        "run_status",
        {"status": "completed", "retried_node": node_id, "retry_count": retry_count},
    )
