from __future__ import annotations

import asyncio
import io
import json
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

import duckdb
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import select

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
from app.sample_erp.catalog import ALL_ERP_TABLES, TABLE_BY_NAME
from app.sample_erp.data_preview import preview_model_table, preview_source_table
from app.sample_erp.duckdb_queries import DuckDBQueryTimeoutError
from app.sample_erp.seed import (
    get_catalog,
    read_table_metadata,
    seed_sample_database,
)
from app.sample_erp.sql_generation import generate_sql_assets, validate_sql_assets
from app.schemas.api import (
    ApprovalDecisionRequest,
    ProjectCreate,
    ProjectScope,
    ScopeUpdate,
    SQLValidationRequest,
    table_names_for_scope,
)
from app.workflows.demo import (
    WORKFLOW_EDGES,
    WORKFLOW_NODES,
    execute_run,
    resume_run,
    retry_failed_node,
)

router = APIRouter(prefix="/api")
TERMINAL_RUN_STATUSES = {"completed", "failed", "cancelled"}
SEED_LOCK = asyncio.Lock()


def _project_dict(project: Project) -> dict[str, Any]:
    return {
        "id": project.id,
        "name": project.name,
        "scope": json.loads(project.scope_json),
        "created_at": project.created_at.isoformat(),
    }


def _run_dict(run: WorkflowRun) -> dict[str, Any]:
    return {
        "id": run.id,
        "project_id": run.project_id,
        "status": run.status,
        "scope": json.loads(run.scope_json),
        "error": run.error,
        "created_at": run.created_at.isoformat(),
        "updated_at": run.updated_at.isoformat(),
    }


def _approval_dict(
    approval: ApprovalRequest,
    decision: ApprovalDecision | None = None,
) -> dict[str, Any]:
    request_payload = json.loads(approval.request_json)
    request_payload.update(
        {
            "id": approval.id,
            "run_id": approval.run_id,
            "node_id": approval.node_id,
            "status": approval.status,
            "risk_level": approval.risk_level,
            "title": approval.title,
            "summary": approval.summary,
            "artifact_id": approval.artifact_id,
            "artifact_version": approval.artifact_version,
            "evaluation_cycle": approval.evaluation_cycle,
            "created_at": approval.created_at.isoformat(),
            "updated_at": approval.updated_at.isoformat(),
        }
    )
    if decision is not None:
        request_payload["decision"] = {
            "id": decision.id,
            "approver": decision.approver,
            "action": decision.action,
            "alternative": decision.alternative,
            "comment": decision.comment,
            "artifact_version": decision.artifact_version,
            "resulting_state": json.loads(decision.resulting_state_json),
            "created_at": decision.created_at.isoformat(),
        }
    return request_payload


def _require_project(session: Any, project_id: str) -> Project:
    project = session.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def _validate_scope(scope: ProjectScope) -> list[str]:
    table_names = table_names_for_scope(scope)
    if not table_names:
        raise HTTPException(status_code=422, detail="Scope selected no ERP tables")
    if not set(table_names).issubset(set(ALL_ERP_TABLES)):
        raise HTTPException(status_code=422, detail="Scope contains unknown ERP table")
    return table_names


def _schedule_run_task(app_state: Any, run_id: str, coroutine: Any) -> asyncio.Task[Any]:
    task = asyncio.create_task(coroutine, name=f"workflow:{run_id}")
    app_state.run_tasks.add(task)
    app_state.run_tasks_by_id[run_id] = task

    def remove_task(completed_task: asyncio.Task[Any]) -> None:
        app_state.run_tasks.discard(completed_task)
        if app_state.run_tasks_by_id.get(run_id) is completed_task:
            del app_state.run_tasks_by_id[run_id]

    task.add_done_callback(remove_task)
    return task


@router.get("/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "mode": "sample_erp",
        "environment": settings.environment,
        "sample_database_seeded": Path(settings.duckdb_sample_path).exists(),
    }


@router.get("/sample-erp/catalog")
async def sample_erp_catalog() -> dict[str, Any]:
    try:
        return get_catalog(settings.duckdb_sample_path)
    except (OSError, duckdb.Error, KeyError) as error:
        raise HTTPException(
            status_code=500, detail=f"Unable to read sample catalog: {error}"
        ) from error


@router.get("/sample-erp/tables/{table_name}/rows")
async def sample_erp_table_rows(
    table_name: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=200),
) -> dict[str, Any]:
    if table_name not in TABLE_BY_NAME:
        raise HTTPException(status_code=404, detail=f"Unknown ERP table: {table_name}")
    if not Path(settings.duckdb_sample_path).exists():
        raise HTTPException(status_code=409, detail="Sample ERP database is not seeded")
    try:
        return await asyncio.to_thread(
            preview_source_table,
            settings.duckdb_sample_path,
            table_name,
            page=page,
            page_size=page_size,
        )
    except FileNotFoundError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except DuckDBQueryTimeoutError as error:
        raise HTTPException(status_code=504, detail=str(error)) from error
    except (OSError, duckdb.Error) as error:
        raise HTTPException(
            status_code=500, detail=f"Unable to query source table rows: {error}"
        ) from error


@router.post("/sample-erp/reseed")
async def reseed_sample_erp() -> dict[str, Any]:
    async with SEED_LOCK:
        with SessionLocal() as session:
            active_runs = session.scalar(
                select(WorkflowRun.id)
                .where(
                    WorkflowRun.status.in_(
                        ("queued", "running", "waiting_for_approval")
                    )
                )
                .limit(1)
            )
        if active_runs:
            raise HTTPException(
                status_code=409,
                detail="Cannot reseed while a workflow run is active",
            )
        try:
            result = await asyncio.to_thread(
                seed_sample_database, settings.duckdb_sample_path
            )
        except (OSError, RuntimeError, ValueError, duckdb.Error) as error:
            raise HTTPException(
                status_code=500, detail=f"Sample ERP reseed failed: {error}"
            ) from error
    return {"status": "seeded", **result}


@router.post("/projects", status_code=201)
async def create_project(payload: ProjectCreate) -> dict[str, Any]:
    scope = payload.scope
    _validate_scope(scope)
    project = Project(
        name=payload.name.strip(),
        scope_json=scope.model_dump_json(),
    )
    with SessionLocal() as session:
        session.add(project)
        session.commit()
        session.refresh(project)
        return _project_dict(project)


@router.get("/projects")
async def list_projects() -> list[dict[str, Any]]:
    with SessionLocal() as session:
        projects = session.scalars(
            select(Project).order_by(Project.created_at.desc())
        ).all()
        return [_project_dict(project) for project in projects]


@router.get("/projects/{project_id}")
async def get_project(project_id: str) -> dict[str, Any]:
    with SessionLocal() as session:
        return _project_dict(_require_project(session, project_id))


@router.put("/projects/{project_id}/scope")
async def update_project_scope(project_id: str, payload: ScopeUpdate) -> dict[str, Any]:
    _validate_scope(payload)
    with SessionLocal() as session:
        project = _require_project(session, project_id)
        project.scope_json = payload.model_dump_json()
        session.commit()
        session.refresh(project)
        return _project_dict(project)


@router.get("/projects/{project_id}/sources/tables")
async def list_project_tables(project_id: str) -> dict[str, Any]:
    with SessionLocal() as session:
        project = _require_project(session, project_id)
        scope = ProjectScope.model_validate_json(project.scope_json)
    names = _validate_scope(scope)
    catalog = get_catalog(settings.duckdb_sample_path)
    catalog["tables"] = [
        table for table in catalog["tables"] if table["name"] in set(names)
    ]
    return catalog


@router.get("/projects/{project_id}/sources/tables/{table_name}")
async def get_project_table(project_id: str, table_name: str) -> dict[str, Any]:
    with SessionLocal() as session:
        project = _require_project(session, project_id)
        scope = ProjectScope.model_validate_json(project.scope_json)
    if table_name not in table_names_for_scope(scope):
        raise HTTPException(status_code=404, detail="Table is outside project scope")
    if not Path(settings.duckdb_sample_path).exists():
        raise HTTPException(status_code=409, detail="Sample ERP database is not seeded")
    try:
        return read_table_metadata(
            settings.duckdb_sample_path,
            [table_name],
            scope.use_ice_metadata,
        )["tables"][0]
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@router.post("/projects/{project_id}/runs", status_code=202)
async def create_run(project_id: str, request: Request) -> dict[str, Any]:
    async with SEED_LOCK:
        if not Path(settings.duckdb_sample_path).exists():
            raise HTTPException(
                status_code=409,
                detail="Sample ERP database is not seeded. Call POST /api/sample-erp/reseed first.",
            )
        with SessionLocal() as session:
            project = _require_project(session, project_id)
            scope = ProjectScope.model_validate_json(project.scope_json)
            _validate_scope(scope)
            run = WorkflowRun(
                id=str(uuid4()),
                project_id=project_id,
                status="queued",
                scope_json=scope.model_dump_json(),
            )
            session.add(run)
            session.commit()
            session.refresh(run)
            run_id = run.id

        with SessionLocal() as session:
            session.add(
                WorkflowEvent(
                    run_id=run_id,
                    event_type="run_status",
                    payload_json=json.dumps({"status": "queued"}),
                )
            )
            session.commit()

    _schedule_run_task(
        request.app.state,
        run_id,
        execute_run(run_id, request.app.state.workflow_graph),
    )
    return {
        "run_id": run_id,
        "status": "queued",
        "events_url": f"/api/runs/{run_id}/events",
    }


@router.get("/runs/{run_id}")
async def get_run(run_id: str) -> dict[str, Any]:
    with SessionLocal() as session:
        run = session.get(WorkflowRun, run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="Workflow run not found")
        return _run_dict(run)


@router.post("/runs/{run_id}/cancel", status_code=202)
async def cancel_run(run_id: str, request: Request) -> dict[str, Any]:
    task = request.app.state.run_tasks_by_id.get(run_id)
    with SessionLocal() as session:
        run = session.get(WorkflowRun, run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="Workflow run not found")
        if run.status in TERMINAL_RUN_STATUSES:
            raise HTTPException(
                status_code=409,
                detail=f"Workflow is already {run.status}",
            )

        if run.status == "waiting_for_approval":
            approval = session.scalar(
                select(ApprovalRequest)
                .where(
                    ApprovalRequest.run_id == run_id,
                    ApprovalRequest.status == "pending",
                )
                .order_by(ApprovalRequest.created_at.desc())
                .limit(1)
            )
            if approval is not None:
                approval.status = "cancelled"
                for node_id in (
                    "await_model_approval",
                    *json.loads(approval.request_json).get(
                        "blocked_downstream_nodes", []
                    ),
                ):
                    session.add(
                        WorkflowEvent(
                            run_id=run_id,
                            event_type="node_status",
                            payload_json=json.dumps(
                                {"node_id": node_id, "status": "cancelled"}
                            ),
                        )
                    )
            run.status = "cancelled"
            run.updated_at = datetime.now(UTC)
            session.add(
                WorkflowEvent(
                    run_id=run_id,
                    event_type="run_status",
                    payload_json=json.dumps({"status": "cancelled"}),
                )
            )
            session.commit()
            return {"run_id": run_id, "status": "cancelled"}

        session.add(
            WorkflowEvent(
                run_id=run_id,
                event_type="run_cancellation_requested",
                payload_json=json.dumps({"status": run.status}),
            )
        )
        session.commit()

    if task is not None and not task.done() and task.cancel():
        return {"run_id": run_id, "status": "cancellation_requested"}

    with SessionLocal() as session:
        run = session.get(WorkflowRun, run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="Workflow run not found")
        if run.status in TERMINAL_RUN_STATUSES:
            return {"run_id": run_id, "status": run.status}
        run.status = "cancelled"
        run.error = "Workflow worker is no longer active."
        run.updated_at = datetime.now(UTC)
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
            if payload["node_id"] not in latest_status:
                latest_status[payload["node_id"]] = payload["status"]
        for node_id, status in latest_status.items():
            if status in {"running", "queued"}:
                session.add(
                    WorkflowEvent(
                        run_id=run_id,
                        event_type="node_status",
                        payload_json=json.dumps(
                            {"node_id": node_id, "status": "cancelled"}
                        ),
                    )
                )
        session.add(
            WorkflowEvent(
                run_id=run_id,
                event_type="run_status",
                payload_json=json.dumps(
                    {"status": "cancelled", "error": run.error}
                ),
            )
        )
        session.commit()
        return {"run_id": run_id, "status": "cancelled"}


@router.get("/runs")
async def list_runs(limit: int = Query(default=5, ge=1, le=50)) -> list[dict[str, Any]]:
    with SessionLocal() as session:
        runs = session.scalars(
            select(WorkflowRun).order_by(WorkflowRun.created_at.desc()).limit(limit)
        ).all()
        return [_run_dict(run) for run in runs]


@router.get("/approvals")
async def list_approvals(
    status: str = Query(
        default="pending",
        pattern="^(pending|approved|rejected|alternative_selected|cancelled|all)$",
    ),
    limit: int = Query(default=50, ge=1, le=100),
    run_id: str | None = None,
) -> list[dict[str, Any]]:
    with SessionLocal() as session:
        statement = select(ApprovalRequest).order_by(ApprovalRequest.created_at.desc())
        if status != "all":
            statement = statement.where(ApprovalRequest.status == status)
        if run_id is not None:
            statement = statement.where(ApprovalRequest.run_id == run_id)
        approvals = session.scalars(statement.limit(limit)).all()
        return [
            _approval_dict(
                approval,
                session.scalar(
                    select(ApprovalDecision).where(
                        ApprovalDecision.approval_request_id == approval.id
                    )
                ),
            )
            for approval in approvals
        ]


@router.get("/approvals/{approval_id}")
async def get_approval(approval_id: str) -> dict[str, Any]:
    with SessionLocal() as session:
        approval = session.get(ApprovalRequest, approval_id)
        if approval is None:
            raise HTTPException(status_code=404, detail="Approval request not found")
        decision = session.scalar(
            select(ApprovalDecision).where(
                ApprovalDecision.approval_request_id == approval_id
            )
        )
        return _approval_dict(approval, decision)


@router.post("/approvals/{approval_id}/decision", status_code=202)
async def decide_approval(
    approval_id: str,
    payload: ApprovalDecisionRequest,
    request: Request,
) -> dict[str, Any]:
    with SessionLocal() as session:
        approval = session.get(ApprovalRequest, approval_id)
        if approval is None:
            raise HTTPException(status_code=404, detail="Approval request not found")
        if approval.status != "pending":
            raise HTTPException(
                status_code=409,
                detail="Approval request has already been resolved",
            )
        run = session.get(WorkflowRun, approval.run_id)
        if run is None:
            raise HTTPException(status_code=409, detail="Approval run no longer exists")
        if run.status != "waiting_for_approval":
            raise HTTPException(
                status_code=409,
                detail="Workflow is not paused for this approval",
            )
        approval.status = {
            "approve": "approved",
            "reject": "rejected",
            "choose_alternative": "alternative_selected",
        }[payload.action]
        decision = ApprovalDecision(
            approval_request_id=approval.id,
            approver=payload.approver,
            action=payload.action,
            alternative=payload.alternative,
            comment=payload.comment,
            artifact_version=approval.artifact_version,
            resulting_state_json=json.dumps({"status": "resume_queued"}),
        )
        session.add(decision)
        session.commit()
        decision_id = decision.id
        run_id = approval.run_id
        decision_event = {
            "approval_request_id": approval.id,
            "decision_id": decision_id,
            "action": payload.action,
            "alternative": payload.alternative,
            "approver": payload.approver,
            "artifact_version": approval.artifact_version,
            "status": "recorded",
        }

    with SessionLocal() as session:
        session.add(
            WorkflowEvent(
                run_id=run_id,
                event_type="approval_decision",
                payload_json=json.dumps(decision_event),
            )
        )
        session.commit()

    _schedule_run_task(
        request.app.state,
        run_id,
        resume_run(
            run_id,
            request.app.state.workflow_graph,
            decision_id,
            {
                "approval_request_id": approval_id,
                "action": payload.action,
                "alternative": payload.alternative,
                "approver": payload.approver,
                "comment": payload.comment,
                "artifact_version": decision_event["artifact_version"],
            },
        ),
    )
    return {
        "approval_request_id": approval_id,
        "decision_id": decision_id,
        "decision_status": "recorded",
        "workflow_status": "waiting_for_approval",
        "resume_status": "queued",
    }


@router.post("/approvals/{approval_id}/cancel")
async def cancel_approval_run(approval_id: str) -> dict[str, Any]:
    with SessionLocal() as session:
        approval = session.get(ApprovalRequest, approval_id)
        if approval is None:
            raise HTTPException(status_code=404, detail="Approval request not found")
        if approval.status != "pending":
            raise HTTPException(
                status_code=409,
                detail="Only a pending approval can be cancelled",
            )
        run = session.get(WorkflowRun, approval.run_id)
        if run is None or run.status != "waiting_for_approval":
            raise HTTPException(
                status_code=409,
                detail="Workflow is not paused for this approval",
            )
        approval.status = "cancelled"
        run.status = "cancelled"
        run.updated_at = datetime.now(UTC)
        for node_id in (
            "await_model_approval",
            "apply_model_decision",
            "generate_sql_assets",
            "validate_sql_assets",
            "package_workflow",
            "workflow_end",
        ):
            session.add(
                WorkflowEvent(
                    run_id=run.id,
                    event_type="node_status",
                    payload_json=json.dumps(
                        {"node_id": node_id, "status": "cancelled"}
                    ),
                )
            )
        session.add(
            WorkflowEvent(
                run_id=run.id,
                event_type="run_status",
                payload_json=json.dumps({"status": "cancelled"}),
            )
        )
        session.commit()
        return {
            "approval_request_id": approval.id,
            "run_id": run.id,
            "status": "cancelled",
        }


@router.get("/runs/{run_id}/workflow")
async def get_run_workflow(run_id: str) -> dict[str, Any]:
    with SessionLocal() as session:
        run = session.get(WorkflowRun, run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="Workflow run not found")
        events = session.scalars(
            select(WorkflowEvent)
            .where(
                WorkflowEvent.run_id == run_id,
                WorkflowEvent.event_type == "node_status",
            )
            .order_by(WorkflowEvent.id)
        ).all()
    latest_status: dict[str, str] = {}
    for event in events:
        payload = json.loads(event.payload_json)
        latest_status[payload["node_id"]] = payload["status"]
    return {
        "run_id": run_id,
        "status": run.status,
        "nodes": [
            {**node, "status": latest_status.get(node["id"], "not_started")}
            for node in WORKFLOW_NODES
        ],
        "edges": list(WORKFLOW_EDGES),
    }


@router.get("/runs/{run_id}/history")
async def get_run_history(
    run_id: str,
    after_event_id: int = Query(default=0, ge=0),
    limit: int = Query(default=500, ge=1, le=1000),
) -> dict[str, Any]:
    with SessionLocal() as session:
        run = session.get(WorkflowRun, run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="Workflow run not found")
        page = session.scalars(
            select(WorkflowEvent)
            .where(
                WorkflowEvent.run_id == run_id,
                WorkflowEvent.id > after_event_id,
            )
            .order_by(WorkflowEvent.id)
            .limit(limit + 1)
        ).all()
    has_more = len(page) > limit
    page = page[:limit]
    serialized = [
        {
            "event_id": event.id,
            "type": event.event_type,
            "payload": json.loads(event.payload_json),
            "created_at": event.created_at.isoformat(),
        }
        for event in page
    ]
    return {
        "run": _run_dict(run),
        "events": serialized,
        "next_after_event_id": serialized[-1]["event_id"]
        if serialized
        else after_event_id,
        "has_more": has_more,
    }


@router.post("/runs/{run_id}/nodes/{node_id}/retry", status_code=202)
async def retry_run_node(
    run_id: str,
    node_id: str,
    request: Request,
) -> dict[str, Any]:
    if node_id not in {node["id"] for node in WORKFLOW_NODES}:
        raise HTTPException(status_code=404, detail="Workflow node not found")

    with SessionLocal() as session:
        run = session.get(WorkflowRun, run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="Workflow run not found")
        if run.status != "failed":
            raise HTTPException(
                status_code=409,
                detail="Only a failed workflow run can retry a node",
            )
        events = session.scalars(
            select(WorkflowEvent)
            .where(
                WorkflowEvent.run_id == run_id,
                WorkflowEvent.event_type == "node_status",
            )
            .order_by(WorkflowEvent.id.desc())
        ).all()
        latest_node_status: dict[str, str] = {}
        for event in events:
            payload = json.loads(event.payload_json)
            if payload["node_id"] not in latest_node_status:
                latest_node_status[payload["node_id"]] = payload["status"]
        if latest_node_status.get(node_id) != "failed":
            raise HTTPException(
                status_code=409,
                detail="The requested node is not the latest failed checkpoint.",
            )
        history = session.scalars(
            select(WorkflowEvent)
            .where(
                WorkflowEvent.run_id == run_id,
                WorkflowEvent.event_type == "node_retry_requested",
            )
            .order_by(WorkflowEvent.id)
        ).all()
        retry_count = sum(
            json.loads(event.payload_json).get("node_id") == node_id
            for event in history
        ) + 1
        if retry_count > settings.max_node_retries:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Retry limit reached for {node_id} "
                    f"({settings.max_node_retries})."
                ),
            )
        run.status = "queued"
        run.error = None
        run.updated_at = datetime.now(UTC)
        session.add(
            WorkflowEvent(
                run_id=run_id,
                event_type="node_retry_requested",
                payload_json=json.dumps(
                    {
                        "node_id": node_id,
                        "retry_count": retry_count,
                        "max_retries": settings.max_node_retries,
                    }
                ),
            )
        )
        session.add(
            WorkflowEvent(
                run_id=run_id,
                event_type="node_status",
                payload_json=json.dumps(
                    {"node_id": node_id, "status": "queued", "retry_count": retry_count}
                ),
            )
        )
        session.add(
            WorkflowEvent(
                run_id=run_id,
                event_type="run_status",
                payload_json=json.dumps(
                    {"status": "queued", "retry_node": node_id, "retry_count": retry_count}
                ),
            )
        )
        session.commit()

    _schedule_run_task(
        request.app.state,
        run_id,
        retry_failed_node(
            run_id,
            request.app.state.workflow_graph,
            node_id,
            retry_count,
        ),
    )
    return {
        "run_id": run_id,
        "node_id": node_id,
        "status": "queued",
        "retry_count": retry_count,
        "max_retries": settings.max_node_retries,
    }


@router.get("/runs/{run_id}/events")
async def stream_run_events(
    run_id: str,
    request: Request,
    after_event_id: int | None = Query(default=None, ge=0),
) -> StreamingResponse:
    with SessionLocal() as session:
        run = session.get(WorkflowRun, run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="Workflow run not found")
    last_event_id = request.headers.get("last-event-id")
    if last_event_id is None:
        last_event_id = str(after_event_id or 0)
    try:
        cursor = int(last_event_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Last-Event-ID must be an integer")
    if cursor < 0:
        raise HTTPException(status_code=400, detail="Last-Event-ID cannot be negative")

    async def event_generator():
        nonlocal cursor
        yield "retry: 2000\n: connected\n\n"
        while True:
            if await request.is_disconnected():
                break
            with SessionLocal() as session:
                events = session.scalars(
                    select(WorkflowEvent)
                    .where(WorkflowEvent.run_id == run_id, WorkflowEvent.id > cursor)
                    .order_by(WorkflowEvent.id)
                    .limit(200)
                ).all()
                run_status = session.scalar(
                    select(WorkflowRun.status).where(WorkflowRun.id == run_id)
                )
                serialized = [
                    {
                        "event_id": event.id,
                        "type": event.event_type,
                        "payload": json.loads(event.payload_json),
                        "created_at": event.created_at.isoformat(),
                    }
                    for event in events
                ]
            for event in serialized:
                cursor = event["event_id"]
                yield f"id: {cursor}\ndata: {json.dumps(event)}\n\n"
            if run_status in TERMINAL_RUN_STATUSES and not serialized:
                break
            if not serialized:
                yield ": keepalive\n\n"
                await asyncio.sleep(0.4)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/runs/{run_id}/artifacts")
async def list_run_artifacts(run_id: str) -> list[dict[str, Any]]:
    with SessionLocal() as session:
        if session.get(WorkflowRun, run_id) is None:
            raise HTTPException(status_code=404, detail="Workflow run not found")
        artifacts = session.scalars(
            select(Artifact)
            .where(Artifact.run_id == run_id)
            .order_by(Artifact.created_at, Artifact.name)
        ).all()
        return [
            {
                "id": item.id,
                "run_id": item.run_id,
                "name": item.name,
                "version": item.version,
                "producer_node": item.producer_node,
                "content_type": item.content_type,
                "created_at": item.created_at.isoformat(),
            }
            for item in artifacts
        ]


@router.get("/artifacts/{artifact_id}")
async def get_artifact(artifact_id: str) -> dict[str, Any]:
    with SessionLocal() as session:
        artifact = session.get(Artifact, artifact_id)
        if artifact is None:
            raise HTTPException(status_code=404, detail="Artifact not found")
        return {
            "id": artifact.id,
            "run_id": artifact.run_id,
            "name": artifact.name,
            "version": artifact.version,
            "producer_node": artifact.producer_node,
            "content_type": artifact.content_type,
            "created_at": artifact.created_at.isoformat(),
            "content": json.loads(artifact.content_json),
        }


@router.get("/artifacts/{artifact_id}/download")
async def download_artifact(artifact_id: str) -> Response:
    with SessionLocal() as session:
        artifact = session.get(Artifact, artifact_id)
        if artifact is None:
            raise HTTPException(status_code=404, detail="Artifact not found")
        filename = Path(artifact.name).name
        content = json.loads(artifact.content_json)
        if artifact.content_type == "application/json":
            body = json.dumps(content, indent=2, default=str)
        elif isinstance(content, str):
            body = content
        else:
            body = json.dumps(content, indent=2, default=str)
        return Response(
            content=body,
            media_type=artifact.content_type,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )


def _latest_artifacts_for_run(
    session: Any,
    run_id: str,
) -> dict[str, Artifact]:
    artifacts = session.scalars(
        select(Artifact)
        .where(Artifact.run_id == run_id)
        .order_by(Artifact.version, Artifact.created_at)
    ).all()
    latest: dict[str, Artifact] = {}
    for artifact in artifacts:
        current = latest.get(artifact.name)
        if current is None or artifact.version > current.version:
            latest[artifact.name] = artifact
    return latest


def _model_artifact_or_404(session: Any, model_id: str) -> Artifact:
    artifact = session.get(Artifact, model_id)
    if artifact is None or artifact.name != "dimensional_model.json":
        raise HTTPException(status_code=404, detail="Dimensional model not found")
    return artifact


@router.get("/projects/{project_id}/models")
async def list_project_models(project_id: str) -> list[dict[str, Any]]:
    with SessionLocal() as session:
        project = session.get(Project, project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="Project not found")
        artifacts = session.scalars(
            select(Artifact)
            .join(WorkflowRun, Artifact.run_id == WorkflowRun.id)
            .where(
                WorkflowRun.project_id == project_id,
                Artifact.name == "dimensional_model.json",
            )
            .order_by(Artifact.created_at.desc(), Artifact.version.desc())
        ).all()
        return [
            {
                "id": artifact.id,
                "run_id": artifact.run_id,
                "version": artifact.version,
                "created_at": artifact.created_at.isoformat(),
                "model": json.loads(artifact.content_json),
                "execution_status": "generated_not_executed",
            }
            for artifact in artifacts
        ]


@router.get("/models/{model_id}")
async def get_model(model_id: str) -> dict[str, Any]:
    with SessionLocal() as session:
        model_artifact = _model_artifact_or_404(session, model_id)
        latest = _latest_artifacts_for_run(session, model_artifact.run_id)
        validation = latest.get("sql_validation_report.json")
        return {
            "id": model_artifact.id,
            "run_id": model_artifact.run_id,
            "version": model_artifact.version,
            "model": json.loads(model_artifact.content_json),
            "assets": [
                {
                    "id": artifact.id,
                    "name": artifact.name,
                    "version": artifact.version,
                    "content_type": artifact.content_type,
                }
                for artifact in latest.values()
                if artifact.name
                in {
                    "create_tables.sql",
                    "transformations.sql",
                    "model_documentation.md",
                    "source_to_target_mapping.json",
                    "sql_validation_report.json",
                }
            ],
            "validation": json.loads(validation.content_json) if validation else None,
            "execution_status": "generated_not_executed",
        }


@router.get("/models/{model_id}/tables/{table_name}/preview")
async def get_model_table_preview(
    model_id: str,
    table_name: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=200),
) -> dict[str, Any]:
    with SessionLocal() as session:
        model_artifact = _model_artifact_or_404(session, model_id)
        latest = _latest_artifacts_for_run(session, model_artifact.run_id)
        model = json.loads(model_artifact.content_json)
        metadata_artifact = latest.get("metadata_catalog.json")
        metadata_catalog = (
            json.loads(metadata_artifact.content_json)
            if metadata_artifact is not None
            else None
        )
    if not Path(settings.duckdb_sample_path).exists():
        raise HTTPException(status_code=409, detail="Sample ERP database is not seeded")
    try:
        return await asyncio.to_thread(
            preview_model_table,
            settings.duckdb_sample_path,
            model,
            metadata_catalog,
            model_id,
            table_name,
            page=page,
            page_size=page_size,
        )
    except FileNotFoundError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except DuckDBQueryTimeoutError as error:
        raise HTTPException(status_code=504, detail=str(error)) from error
    except (OSError, duckdb.Error) as error:
        raise HTTPException(
            status_code=500, detail=f"Unable to preview modelled table: {error}"
        ) from error


@router.get("/models/{model_id}/sql")
async def get_model_sql(model_id: str) -> dict[str, Any]:
    with SessionLocal() as session:
        model_artifact = _model_artifact_or_404(session, model_id)
        latest = _latest_artifacts_for_run(session, model_artifact.run_id)
        sql_assets = {
            name: json.loads(latest[name].content_json)
            for name in ("create_tables.sql", "transformations.sql")
            if name in latest
        }
        if not sql_assets:
            raise HTTPException(status_code=404, detail="Generated SQL is not available")
        validation = latest.get("sql_validation_report.json")
        return {
            "model_id": model_id,
            "execution_status": "generated_not_executed",
            "sql": sql_assets,
            "validation": json.loads(validation.content_json) if validation else None,
        }


@router.post("/models/{model_id}/validate")
async def validate_model_sql(
    model_id: str,
    request: SQLValidationRequest | None = None,
) -> dict[str, Any]:
    with SessionLocal() as session:
        model_artifact = _model_artifact_or_404(session, model_id)
        latest = _latest_artifacts_for_run(session, model_artifact.run_id)
        required = (
            "metadata_catalog.json",
            "table_profiles.json",
            "create_tables.sql",
            "transformations.sql",
        )
        missing = [name for name in required if name not in latest]
        if missing:
            raise HTTPException(
                status_code=409,
                detail=f"SQL validation inputs are missing: {', '.join(missing)}",
            )
        model = json.loads(model_artifact.content_json)
        metadata_catalog = json.loads(latest["metadata_catalog.json"].content_json)
        table_profiles = json.loads(latest["table_profiles.json"].content_json)
        assets = generate_sql_assets(
            model,
            metadata_catalog,
            model_artifact.run_id,
        )
        for name in ("create_tables.sql", "transformations.sql"):
            assets["files"][name]["content"] = json.loads(
                latest[name].content_json
            )
        edited_assets = {
            "create_tables.sql": request.create_tables_sql
            if request
            else None,
            "transformations.sql": request.transformations_sql
            if request
            else None,
        }
        for name, content in edited_assets.items():
            if content is None:
                continue
            previous = latest.get(name)
            asset = Artifact(
                id=str(uuid4()),
                run_id=model_artifact.run_id,
                name=name,
                version=(previous.version if previous else 0) + 1,
                producer_node="validate_sql_assets",
                content_type="application/sql",
                content_json=json.dumps(content),
            )
            session.add(asset)
            latest[name] = asset
            assets["files"][name]["content"] = content
        report = validate_sql_assets(
            settings.duckdb_sample_path,
            model,
            metadata_catalog,
            table_profiles,
            assets,
        )
        previous = latest.get("sql_validation_report.json")
        validation_artifact = Artifact(
            id=str(uuid4()),
            run_id=model_artifact.run_id,
            name="sql_validation_report.json",
            version=(previous.version if previous else 0) + 1,
            producer_node="validate_sql_assets",
            content_type="application/json",
            content_json=json.dumps(report, default=str),
        )
        session.add(validation_artifact)
        session.add(
            WorkflowEvent(
                run_id=model_artifact.run_id,
                event_type="sql_validation_completed",
                payload_json=json.dumps(
                    {
                        "artifact_id": validation_artifact.id,
                        "validation_status": report["overall_status"],
                        "edited_assets": [
                            name
                            for name, content in edited_assets.items()
                            if content is not None
                        ],
                    }
                ),
            )
        )
        session.commit()
        return {
            "artifact_id": validation_artifact.id,
            "version": validation_artifact.version,
            "report": report,
        }


@router.get("/models/{model_id}/export")
async def export_model_package(model_id: str) -> Response:
    with SessionLocal() as session:
        model_artifact = _model_artifact_or_404(session, model_id)
        latest = _latest_artifacts_for_run(session, model_artifact.run_id)
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
            for name, artifact in sorted(latest.items()):
                content = json.loads(artifact.content_json)
                if artifact.content_type == "application/json":
                    body = json.dumps(content, indent=2, default=str)
                elif isinstance(content, str):
                    body = content
                else:
                    body = json.dumps(content, indent=2, default=str)
                bundle.writestr(Path(name).name, body)
        filename = f"modelcraft_{model_artifact.run_id}.zip"
        return Response(
            content=buffer.getvalue(),
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
