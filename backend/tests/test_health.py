from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_endpoint_reports_sample_erp_mode() -> None:
    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.json()["mode"] == "sample_erp"
    assert response.json()["environment"] == "development"
    assert isinstance(response.json()["sample_database_seeded"], bool)
