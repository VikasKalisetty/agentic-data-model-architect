import asyncio
import json
import time

import duckdb
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine

from app.core.config import settings
from app.db import session as db_session
from app.db.models import Base
from app.main import app
from app.sample_erp.duckdb_queries import (
    DuckDBQueryTimeoutError,
    TimedDuckDBConnection,
)


@pytest.fixture(autouse=True)
def isolate_database(tmp_path, monkeypatch):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'app_state.db'}",
        connect_args={"check_same_thread": False},
    )
    original_bind = db_session.SessionLocal.kw["bind"]
    monkeypatch.setattr(db_session, "engine", engine)
    monkeypatch.setattr(
        settings,
        "duckdb_sample_path",
        tmp_path / "epicor_sample.duckdb",
    )
    monkeypatch.setattr(
        settings,
        "sqlite_app_state_path",
        tmp_path / "app_state.db",
    )
    db_session.SessionLocal.configure(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield
    db_session.SessionLocal.configure(bind=original_bind)
    engine.dispose()


def _wait_for_status(client: TestClient, run_id: str, statuses: set[str]) -> dict:
    deadline = time.monotonic() + 10
    run = client.get(f"/api/runs/{run_id}").json()
    while run["status"] not in statuses and time.monotonic() < deadline:
        time.sleep(0.02)
        run = client.get(f"/api/runs/{run_id}").json()
    assert run["status"] in statuses, run
    return run


class SlowGraph:
    async def ainvoke(self, graph_input, config):
        await asyncio.sleep(5)


def test_duckdb_query_timeout_interrupts_query_and_emits_event(monkeypatch) -> None:
    monkeypatch.setattr(settings, "duckdb_query_timeout_seconds", 0.02)
    connection = TimedDuckDBConnection(duckdb.connect(":memory:"))
    from app.workflows import demo

    events = []
    monkeypatch.setattr(
        demo,
        "_emit_event",
        lambda run_id, event_type, payload: events.append((event_type, payload)),
    )

    def run_long_query(_state):
        connection.execute(
            "SELECT SUM(i) FROM range(1000000000000) AS values_table(i)"
        ).fetchone()
        return {}, {}

    try:
        with pytest.raises(DuckDBQueryTimeoutError, match="query exceeded"):
            demo._node({"run_id": "query-timeout-test"}, "profile_tables", run_long_query)
    finally:
        connection.close()
    assert any(event[0] == "duckdb_query_timeout" for event in events)


def _create_p1_project(client: TestClient) -> str:
    assert client.post("/api/sample-erp/reseed").status_code == 200
    project = client.post(
        "/api/projects",
        json={
            "name": "Phase 8 reliability",
            "scope": {"preset": "p1_core", "use_ice_metadata": False},
        },
    )
    assert project.status_code == 201
    return project.json()["id"]


def _start_run(client: TestClient, project_id: str) -> str:
    started = client.post(f"/api/projects/{project_id}/runs")
    assert started.status_code == 202
    return started.json()["run_id"]


def _create_p1_run(client: TestClient) -> str:
    return _start_run(client, _create_p1_project(client))


def test_active_run_cancellation_is_persisted(tmp_path, monkeypatch) -> None:
    with TestClient(app) as client:
        project_id = _create_p1_project(client)
        graph = client.app.state.workflow_graph
        client.app.state.workflow_graph = SlowGraph()
        try:
            run_id = _start_run(client, project_id)
            _wait_for_status(client, run_id, {"running"})
            cancelled = client.post(f"/api/runs/{run_id}/cancel")
            assert cancelled.status_code == 202
            assert cancelled.json()["status"] == "cancellation_requested"
            run = _wait_for_status(client, run_id, {"cancelled"})
            assert run["status"] == "cancelled"
            history = client.get(f"/api/runs/{run_id}/history").json()
            assert any(
                event["type"] == "run_cancellation_requested"
                for event in history["events"]
            )
        finally:
            client.app.state.workflow_graph = graph


def test_workflow_timeout_sets_failed_status_and_history(
    tmp_path, monkeypatch
) -> None:
    monkeypatch.setattr(settings, "workflow_timeout_seconds", 0.02)
    with TestClient(app) as client:
        project_id = _create_p1_project(client)
        graph = client.app.state.workflow_graph
        client.app.state.workflow_graph = SlowGraph()
        try:
            run_id = _start_run(client, project_id)
            run = _wait_for_status(client, run_id, {"failed"})
            assert "timeout" in run["error"].lower()
            history = client.get(f"/api/runs/{run_id}/history").json()
            assert any(event["type"] == "workflow_timeout" for event in history["events"])
            assert history["run"]["status"] == "failed"
        finally:
            client.app.state.workflow_graph = graph


def test_failed_node_retries_from_checkpoint_and_history_paginates(
    tmp_path, monkeypatch
) -> None:
    from app.workflows import demo

    original_validate_scope = demo._validate_scope
    calls = 0

    def fail_once(state):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RuntimeError("Injected transient scope failure")
        return original_validate_scope(state)

    monkeypatch.setattr(demo, "_validate_scope", fail_once)
    with TestClient(app) as client:
        run_id = _create_p1_run(client)
        failed = _wait_for_status(client, run_id, {"failed"})
        assert "transient" in failed["error"]
        retry = client.post(
            f"/api/runs/{run_id}/nodes/validate_scope/retry"
        )
        assert retry.status_code == 202
        assert retry.json()["retry_count"] == 1
        final = _wait_for_status(
            client,
            run_id,
            {"waiting_for_approval", "completed", "failed"},
        )
        assert final["status"] == "waiting_for_approval", final.get("error")
        assert calls == 2

        pages = []
        cursor = 0
        while True:
            response = client.get(
                f"/api/runs/{run_id}/history",
                params={"after_event_id": cursor, "limit": 7},
            )
            assert response.status_code == 200
            page = response.json()
            pages.extend(page["events"])
            if not page["has_more"]:
                break
            cursor = page["next_after_event_id"]
        event_ids = [event["event_id"] for event in pages]
        assert event_ids == sorted(event_ids)
        assert len(event_ids) == len(set(event_ids))
        assert any(
            event["type"] == "node_retry_requested"
            and event["payload"]["node_id"] == "validate_scope"
            for event in pages
        )
        assert sum(
            event["type"] == "node_status"
            and event["payload"].get("node_id") == "workflow_start"
            and event["payload"].get("status") == "completed"
            for event in pages
        ) == 1


def test_node_retry_limit_is_enforced(tmp_path, monkeypatch) -> None:
    from app.workflows import demo

    def fail_scope(state):
        raise RuntimeError("Injected node failure")

    monkeypatch.setattr(settings, "max_node_retries", 0)
    monkeypatch.setattr(demo, "_validate_scope", fail_scope)
    with TestClient(app) as client:
        run_id = _create_p1_run(client)
        _wait_for_status(client, run_id, {"failed"})
        retry = client.post(
            f"/api/runs/{run_id}/nodes/validate_scope/retry"
        )
        assert retry.status_code == 409
        assert "Retry limit reached" in retry.json()["detail"]
        history = client.get(f"/api/runs/{run_id}/history").json()
        assert not any(
            event["type"] == "node_retry_requested"
            for event in history["events"]
        )


def test_sse_supports_query_cursor_for_reconnect(tmp_path, monkeypatch) -> None:
    with TestClient(app) as client:
        run_id = _create_p1_run(client)
        _wait_for_status(client, run_id, {"waiting_for_approval"})
        first_page = client.get(
            f"/api/runs/{run_id}/history",
            params={"limit": 1},
        ).json()
        cursor = first_page["next_after_event_id"]
        invalid_cursor = client.get(
            f"/api/runs/{run_id}/events",
            headers={"Last-Event-ID": "-1"},
        )
        assert invalid_cursor.status_code == 400
        with client.stream(
            "GET",
            f"/api/runs/{run_id}/events",
            params={"after_event_id": cursor},
        ) as response:
            assert response.status_code == 200
            event_ids = []
            for line in response.iter_lines():
                if line.startswith("id: "):
                    event_ids.append(int(line.removeprefix("id: ")))
                if line.startswith("data: "):
                    event = json.loads(line.removeprefix("data: "))
                    if (
                        event["type"] == "run_status"
                        and event["payload"]["status"] == "waiting_for_approval"
                    ):
                        break
        assert event_ids
        assert min(event_ids) > cursor
