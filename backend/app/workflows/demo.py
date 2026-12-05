from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, TypedDict
from uuid import uuid4

import duckdb
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from langgraph.graph import END, START, StateGraph
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import settings
from app.db.models import Artifact, Project, WorkflowEvent, WorkflowRun
from app.db.session import SessionLocal
from app.sample_erp.seed import read_table_metadata
from app.schemas.api import ProjectScope, table_names_for_scope

WORKFLOW_NODES = (
    {"id": "validate_scope", "label": "Validate Sample Scope", "type": "task"},
    {"id": "discover_catalog", "label": "Discover ERP Catalog", "type": "agent"},
    {"id": "package_workflow", "label": "Package Scope Artifacts", "type": "task"},
)
WORKFLOW_EDGES = (
    {
        "id": "scope-to-catalog",
        "source": "validate_scope",
        "target": "discover_catalog",
    },
    {
        "id": "catalog-to-package",
        "source": "discover_catalog",
        "target": "package_workflow",
    },
)


class DemoState(TypedDict, total=False):
    run_id: str
    project_id: str
    scope: dict[str, Any]
    table_names: list[str]
    catalog_artifact_id: str
    manifest_artifact_id: str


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
    run_id: str, node_id: str, name: str, content: dict[str, Any]
) -> str:
    artifact_id = str(uuid4())
    with SessionLocal() as session:
        session.add(
            Artifact(
                id=artifact_id,
                run_id=run_id,
                name=name,
                version=1,
                producer_node=node_id,
                content_type="application/json",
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
            "version": 1,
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
        artifact_id = _write_artifact(
            run_id, node_id, output["name"], output["content"]
        )
        _mark_node(
            run_id,
            node_id,
            "completed",
            artifact_id=artifact_id,
            summary=output["summary"],
        )
        return {**state_patch, f"{node_id}_artifact_id": artifact_id}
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


def _discover_catalog(state: DemoState) -> tuple[dict[str, Any], dict[str, Any]]:
    scope = ProjectScope.model_validate(state["scope"])
    catalog = read_table_metadata(
        settings.duckdb_sample_path,
        state["table_names"],
        scope.use_ice_metadata,
    )
    output = {
        "name": "metadata_catalog.json",
        "summary": (
            f"Read catalog metadata for {len(catalog['tables'])} tables"
            + (
                " with Ice enrichment."
                if scope.use_ice_metadata
                else " without Ice enrichment."
            )
        ),
        "content": catalog,
    }
    return output, {"catalog_table_count": len(catalog["tables"])}


def _package_workflow(state: DemoState) -> tuple[dict[str, Any], dict[str, Any]]:
    manifest = {
        "workflow_id": "epicor_sample_discovery",
        "workflow_version": "1.0.0",
        "run_id": state["run_id"],
        "project_id": state["project_id"],
        "nodes": list(WORKFLOW_NODES),
        "edges": list(WORKFLOW_EDGES),
        "artifacts_available": ["scope_validation.json", "metadata_catalog.json"],
        "execution_mode": "local_duckdb_sample",
        "generated_tsql_executed": False,
    }
    output = {
        "name": "workflow_manifest.json",
        "summary": "Packaged workflow graph and artifact handoffs.",
        "content": manifest,
    }
    return output, {}


def create_demo_graph(checkpointer: AsyncSqliteSaver):
    graph = StateGraph(DemoState)
    graph.add_node(
        "validate_scope",
        lambda state: _node(state, "validate_scope", _validate_scope),
    )
    graph.add_node(
        "discover_catalog",
        lambda state: _node(state, "discover_catalog", _discover_catalog),
    )
    graph.add_node(
        "package_workflow",
        lambda state: _node(state, "package_workflow", _package_workflow),
    )
    graph.add_edge(START, "validate_scope")
    graph.add_edge("validate_scope", "discover_catalog")
    graph.add_edge("discover_catalog", "package_workflow")
    graph.add_edge("package_workflow", END)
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
        await graph.ainvoke(
            state,
            config={"configurable": {"thread_id": run_id}},
        )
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
        _set_run_status(run_id, "failed", str(error))
        _emit_event(run_id, "run_status", {"status": "failed", "error": str(error)})
        return

    _set_run_status(run_id, "completed")
    _emit_event(run_id, "run_status", {"status": "completed"})
