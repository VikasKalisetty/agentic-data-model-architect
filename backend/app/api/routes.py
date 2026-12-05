from __future__ import annotations

import asyncio
import json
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
from app.sample_erp.catalog import ALL_ERP_TABLES
from app.sample_erp.seed import (
    get_catalog,
    read_table_metadata,
    seed_sample_database,
)
from app.schemas.api import (
    ApprovalDecisionRequest,
    ProjectCreate,
    ProjectScope,
    ScopeUpdate,
    table_names_for_scope,
)
from app.workflows.demo import (
    WORKFLOW_EDGES,
    WORKFLOW_NODES,
    execute_run,
    resume_run,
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

    task = asyncio.create_task(execute_run(run_id, request.app.state.workflow_graph))
    request.app.state.run_tasks.add(task)
    task.add_done_callback(request.app.state.run_tasks.discard)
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

    task = asyncio.create_task(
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
        )
    )
    request.app.state.run_tasks.add(task)
    task.add_done_callback(request.app.state.run_tasks.discard)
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


@router.get("/runs/{run_id}/events")
async def stream_run_events(run_id: str, request: Request) -> StreamingResponse:
    with SessionLocal() as session:
        run = session.get(WorkflowRun, run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="Workflow run not found")
    last_event_id = request.headers.get("last-event-id", "0")
    try:
        cursor = max(0, int(last_event_id))
    except ValueError:
        raise HTTPException(status_code=400, detail="Last-Event-ID must be an integer")

    async def event_generator():
        nonlocal cursor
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
        return Response(
            content=artifact.content_json,
            media_type=artifact.content_type,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
