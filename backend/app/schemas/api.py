from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.sample_erp.catalog import (
    ALL_ERP_TABLES,
    PRIORITY_1_2_TABLES,
    PRIORITY_1_TABLES,
    TABLES,
)

ScopePreset = Literal["p1_core", "p1_p2", "full", "custom"]


class ProjectScope(BaseModel):
    preset: ScopePreset = "p1_core"
    selected_tables: list[str] | None = None
    modules: list[str] | None = None
    use_ice_metadata: bool = True

    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def validate_custom_scope(self) -> "ProjectScope":
        if self.preset == "custom" and not self.selected_tables and not self.modules:
            raise ValueError("Custom scope requires selected_tables or modules")
        allowed = set(ALL_ERP_TABLES)
        if self.selected_tables and not set(self.selected_tables).issubset(allowed):
            raise ValueError("Scope contains unknown ERP table names")
        if self.selected_tables:
            self.selected_tables = list(dict.fromkeys(self.selected_tables))
        return self


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    scope: ProjectScope = Field(default_factory=ProjectScope)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Project name cannot be blank")
        return normalized


class ScopeUpdate(ProjectScope):
    pass


class SQLValidationRequest(BaseModel):
    create_tables_sql: str | None = None
    transformations_sql: str | None = None


def table_names_for_scope(scope: ProjectScope) -> list[str]:
    if scope.preset == "p1_core":
        names = list(PRIORITY_1_TABLES)
    elif scope.preset == "p1_p2":
        names = list(PRIORITY_1_2_TABLES)
    elif scope.preset == "full":
        names = list(ALL_ERP_TABLES)
    else:
        names = scope.selected_tables or []
    if scope.modules:
        selected_modules = set(scope.modules)
        names = [
            name
            for name in names
            if next(table for table in TABLES if table.name == name).module
            in selected_modules
        ]
    return names


class HealthResponse(BaseModel):
    status: str
    mode: str
    environment: str
    sample_database_seeded: bool


class RunCreate(BaseModel):
    pass


class ApprovalDecisionRequest(BaseModel):
    action: Literal["approve", "reject", "choose_alternative"]
    approver: str = Field(default="local_reviewer", min_length=1, max_length=120)
    alternative: (
        Literal[
            "keep_facts_separate",
            "aggregate_independent_facts",
        ]
        | None
    ) = None
    comment: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def validate_decision(self) -> "ApprovalDecisionRequest":
        self.approver = self.approver.strip()
        if not self.approver:
            raise ValueError("Approver cannot be blank")
        if self.action == "choose_alternative" and self.alternative is None:
            raise ValueError("Choose an alternative before submitting this action")
        if self.action != "choose_alternative" and self.alternative is not None:
            raise ValueError("Alternative is only valid for choose_alternative")
        return self
