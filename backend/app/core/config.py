from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

REPOSITORY_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    app_name: str = "ModelCraft"
    environment: str = "development"
    api_prefix: str = "/api"
    cors_origins: list[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
    ]
    duckdb_sample_path: Path = REPOSITORY_ROOT / "backend/data/epicor_sample.duckdb"
    sqlite_app_state_path: Path = REPOSITORY_ROOT / "backend/data/app_state.db"
    workflow_timeout_seconds: int = Field(default=300, gt=0, le=3600)
    duckdb_query_timeout_seconds: int = Field(default=30, gt=0, le=600)
    max_node_retries: int = Field(default=3, ge=0, le=10)

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
