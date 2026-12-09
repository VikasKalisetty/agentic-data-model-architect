"use client";

import {
  Activity,
  AlertTriangle,
  Boxes,
  Check,
  CircleAlert,
  Database,
  Download,
  FileCode2,
  GitBranch,
  Home as HomeIcon,
  Layers3,
  PanelRightClose,
  Play,
  RefreshCw,
  Search,
  Settings,
  ScrollText,
  Table2,
  Workflow,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PaginatedDataPreview } from "@/components/paginated-data-preview";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";

const MonacoEditor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
});

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8000"
).replace(/\/$/, "");

type TableInfo = {
  schema: string;
  name: string;
  module: string;
  priority: number;
  description: string;
  grain: string;
  row_count: number | null;
};

type Catalog = {
  seeded: boolean;
  erp_table_count: number;
  ice_table_count: number;
  tables: TableInfo[];
};

type ColumnProfile = {
  name: string;
  data_type: string;
  is_nullable: boolean;
  is_system_column: boolean;
  row_count: number;
  null_count: number;
  null_percent: number;
  non_null_count: number;
  distinct_count: number;
  duplicate_count: number;
  observed_unique: boolean;
  min_value: string | number | boolean | null;
  max_value: string | number | boolean | null;
  sample_values: Array<string | number | boolean>;
};
type TableProfile = {
  schema: string;
  name: string;
  row_count: number;
  duplicate_row_count: number;
  columns: ColumnProfile[];
};
type TableClassification = {
  schema: string;
  name: string;
  module: string;
  priority: number;
  row_count: number | null;
  classification:
    | "active_relevant"
    | "empty_but_relevant"
    | "possibly_irrelevant"
    | "uncertain";
  rationale: string;
};
type KeyEvidence = {
  columns: string[];
  row_count: number;
  duplicate_count: number;
  null_count: number;
  uniqueness_sql: string;
  null_sql: string;
  outcome: string;
  is_business_key: boolean;
  rationale: string;
  minimal_subset?: string[];
};
type CandidateKeyTable = {
  schema: string;
  name: string;
  module: string;
  priority: number;
  row_count: number;
  declared_database_keys: {
    primary_keys: Array<{ name: string; columns: string[] }>;
    unique_constraints: Array<{ name: string; columns: string[] }>;
  };
  observed_unique_columns: Array<{
    column: string;
    null_count: number;
    duplicate_count: number;
    is_system_column: boolean;
  }>;
  business_keys: Array<{
    columns: string[];
    row_count: number;
    duplicate_count: number;
    null_count: number;
    rationale: string;
  }>;
  sql_evidence: KeyEvidence[];
};
type Relationship = {
  id: string;
  parent_table: string;
  child_table: string;
  parent_module: string;
  child_module: string;
  parent_priority: number;
  child_priority: number;
  columns: string[];
  cardinality: "1:1" | "1:N";
  child_to_parent_cardinality: "1:1" | "N:1";
  referential_match_percent: number;
  complete_reference_match_percent: number;
  confidence: "high" | "medium" | "low";
  evidence: {
    child_row_count: number;
    incomplete_reference_rows: number;
    matching_child_rows: number;
    orphan_child_rows: number;
    parent_key_count: number;
    matched_parent_count: number;
    parent_without_children: number;
    max_child_rows_per_parent: number;
    duplicate_child_rows: number;
    sql: string;
  };
};
type RelationshipGraph = {
  relationships: Relationship[];
  summary: {
    confirmed_relationships: number;
    rejected_no_overlap: number;
    one_to_one: number;
    one_to_many: number;
  };
};
type RelationshipCompleteness = {
  relationship_id: string;
  parent_table: string;
  child_table: string;
  columns: string[];
  optionality: "mandatory" | "optional" | "conditional" | "unknown";
  child_row_count: number;
  matching_child_rows: number;
  incomplete_reference_rows: number;
  orphan_child_rows: number;
  parent_key_count: number;
  matched_parent_count: number;
  parent_without_children: number;
  referential_match_percent: number;
  safe_strategy: string;
  sql_evidence: string;
};
type RelationshipCompletenessArtifact = {
  relationships: RelationshipCompleteness[];
  summary: {
    relationship_count: number;
    optionality_counts: Record<RelationshipCompleteness["optionality"], number>;
    missing_porrel_parent_rows: number | null;
    missing_porrel_status: "verified" | "unverified" | "not_in_scope";
    orphan_records_by_child_table: Record<string, number | null>;
    orphan_analysis_status_by_child_table: Record<
      string,
      "verified" | "unverified" | "not_in_scope"
    >;
  };
};
type RelationshipCompletenessSummary =
  RelationshipCompletenessArtifact["summary"];
type GrainTable = {
  schema: string;
  name: string;
  module: string | null;
  priority: number | null;
  row_count: number | null;
  grain: string | null;
  grain_category: string;
  business_key: string[] | null;
  grain_verified: boolean;
  confidence: string;
  warnings: string[];
};
type TableGrainsArtifact = {
  tables: GrainTable[];
  independent_child_processes: Array<{
    parent_table: string;
    child_tables: string[];
    relationship_ids: string[];
  }>;
  warnings: Array<{ type: string; message: string }>;
  summary: {
    tables_classified: number;
    verified_grains: number;
    unverified_grains: number;
    grain_warnings: number;
  };
};
type ModelWarning = {
  type: string;
  model_object?: string;
  message: string;
};
type ModelFactDimension = {
  name: string;
  role: string;
  source_table: string;
  source_column?: string;
  lookup_path: Array<{ from_table: string; to_table: string }>;
  surrogate_key?: string;
};
type ModelMeasure = {
  name: string;
  source_column?: string;
  source_expression?: string;
  aggregation: string;
  additivity: string;
  weight_column?: string;
};
type ModelFact = {
  name: string;
  source_table: string;
  status: string;
  grain: string | null;
  grain_category: string;
  grain_verified: boolean;
  source_business_key_columns: string[] | null;
  surrogate_key: { name: string; data_type: string; generation: string };
  measures: ModelMeasure[];
  dimensions: ModelFactDimension[];
  degenerate_dimensions: string[];
  optional_child_findings: Array<{
    child_table: string;
    optionality: string;
    parent_without_children: number;
    orphan_child_rows: number;
    safe_strategy: string;
  }>;
  preservation_policy: string;
  source_to_target_lineage: Array<Record<string, unknown>>;
};
type ModelDimension = {
  name: string;
  source_table: string | null;
  status: string;
  grain: string;
  business_key_columns: string[];
  surrogate_key: { name: string; data_type: string; generation: string };
  scd_strategy: string;
  scd_attributes: string[];
  source_columns: string[];
  role_playing_roles?: Array<{
    fact_name: string;
    role: string;
    label: string;
    source_table: string;
    source_column: string;
    date_key: string;
  }>;
  conformed: boolean;
};
type DimensionalModel = {
  model_name: string;
  model_version: string;
  execution_status: string;
  facts: ModelFact[];
  dimensions: ModelDimension[];
  out_of_scope_facts: Array<{ name: string; source_table: string; status: string }>;
  out_of_scope_dimensions: Array<{
    name: string;
    source_table: string;
    status: string;
  }>;
  role_playing_dimensions: Array<{
    fact_name: string;
    role: string;
    label: string;
    source_table: string;
    source_column: string;
    lookup_path: Array<{ from_table: string; to_table: string }>;
  }>;
  constellation_edges: Array<{
    fact_name: string;
    dimension_name: string;
    role: string;
    lookup_path: Array<{ from_table: string; to_table: string }>;
  }>;
  common_grain_reconciliation: {
    status: string;
    grain: string | null;
    key_columns: string[];
    fact_sources: Array<{
      fact_name: string;
      source_table: string;
      group_by: string[];
      measures: string[];
      already_at_common_grain: boolean;
    }>;
    strategy: string;
    preserves_parent_rows_without_children: boolean;
    no_child_rows_are_synthesized: boolean;
  };
  warnings: ModelWarning[];
  summary: {
    fact_count: number;
    dimension_count: number;
    role_playing_date_count: number;
    warning_count: number;
    separate_fact_processes: number;
  };
};
type JoinRelationshipCheck = {
  id: string;
  parent_table: string;
  child_table: string;
  expected_cardinality: string;
  parent_is_unique: boolean;
  matching_child_rows: number;
  unmatched_child_rows: number;
  parent_without_children: number;
  child_to_parent_fan_out_ratio: number | null;
  parent_to_child_fan_out_ratio: number | null;
  risk_level: "low" | "medium" | "high";
  risk_summary: string;
  sql: string;
};
type CrossFactSimulation = {
  id: string;
  left_fact: string;
  right_fact: string;
  left_table: string;
  right_table: string;
  join_columns: string[];
  input_row_count: number;
  right_input_row_count: number;
  joined_row_count: number;
  matched_join_row_count: number;
  fan_out_ratio: number | null;
  distinct_grain_key_count_after: number;
  duplicate_key_groups: Record<string, number>;
  unmatched_records: Record<string, number>;
  many_to_many: boolean;
  risk_level: "low" | "medium" | "high";
  risk_summary: string;
  measure_reconciliation: Array<{
    left_measure: string;
    left_source_total: number | null;
    left_joined_total: number | null;
    left_measure_changed: boolean;
    right_measure: string;
    right_source_total: number | null;
    right_joined_total: number | null;
    right_measure_changed: boolean;
  }>;
  sql: string;
};
type JoinValidationReport = {
  source: string;
  status: string;
  design_only: boolean;
  direct_relationship_checks: JoinRelationshipCheck[];
  cross_fact_simulations: CrossFactSimulation[];
  findings: Array<{
    id: string;
    type: string;
    risk_level: string;
    message: string;
    left_fact?: string;
    right_fact?: string;
  }>;
  summary: {
    direct_relationships_checked: number;
    cross_fact_pairs_checked: number;
    high_risk_findings: number;
    medium_risk_checks: number;
    many_to_many_pairs: number;
    fanout_pairs: number;
  };
};
type ApprovalRequestSummary = {
  id: string;
  run_id: string;
  node_id: string;
  status: string;
  risk_level: "low" | "medium" | "high";
  title: string;
  summary: string;
  reason_code: string;
  blocked_downstream_nodes: string[];
  proposed_action: string;
  alternatives: Array<{ id: string; label: string; impact: string }>;
  finding_ids: string[];
  artifact_id: string | null;
  artifact_version: number;
  evaluation_cycle: number;
  created_at: string;
  decision?: {
    id: string;
    action: string;
    alternative: string | null;
    approver: string;
    comment: string;
    resulting_state: Record<string, unknown>;
  };
};
type ModelCanvasNodeData = { label: string; kind: "fact" | "dimension" };
type ModelCanvasNode = Node<ModelCanvasNodeData>;

type DiscoveredTableMetadata = {
  description?: string;
  grain_hint: string;
  column_descriptions?: Array<{
    column: string;
    description: string;
    declared_key_hint: boolean;
    system_column: boolean;
  }>;
  declared_constraints?: {
    primary_keys: Array<{ name: string; columns: string[] }>;
    foreign_keys: Array<{
      name: string;
      columns: string[];
      referenced_table: string;
      referenced_columns: string[];
    }>;
    unique_constraints: Array<{ name: string; columns: string[] }>;
  };
};

type ScopePreset = "p1_core" | "p1_p2" | "full" | "custom";
type RunStatus =
  | "queued"
  | "running"
  | "waiting_for_approval"
  | "completed"
  | "failed"
  | "cancelled";
type WorkflowNodeData = { label: string; status: string };
type WorkflowFlowNode = Node<WorkflowNodeData>;
type ActivityEvent = {
  event_id?: number;
  type: string;
  payload: Record<string, unknown>;
  created_at?: string;
};
type ArtifactSummary = {
  id: string;
  name: string;
  producer_node: string;
  version: number;
};
type ArtifactDetail = ArtifactSummary & {
  content: Record<string, unknown> | string;
  created_at: string;
};
type ProjectSummary = { id: string; name: string; created_at: string };
type RunSummary = {
  id: string;
  project_id: string;
  status: RunStatus;
  created_at: string;
  scope: {
    preset: ScopePreset;
    selected_tables?: string[] | null;
    use_ice_metadata: boolean;
  };
};
type InspectorSelection =
  | { kind: "node"; id: string; label: string }
  | { kind: "edge"; id: string; source: string; target: string };
type InspectorTab = "Input" | "Output" | "Execution" | "Logs";
type NavigationItem = {
  id: string;
  label: string;
  icon: typeof HomeIcon;
  anchor?: string;
  phase?: string;
};

const presetOptions: { value: ScopePreset; label: string; detail: string }[] = [
  { value: "p1_core", label: "Priority 1 · Core", detail: "16 P2P & inventory tables" },
  { value: "p1_p2", label: "Priority 1 + 2", detail: "35 operational tables" },
  { value: "full", label: "Full sample ERP", detail: "All 47 ERP tables" },
  { value: "custom", label: "Custom selection", detail: "Choose tables below" },
];

const initialNodes: WorkflowFlowNode[] = [
  {
    id: "workflow_start",
    type: "event",
    position: { x: 180, y: 0 },
    data: { label: "Start", status: "not_started" },
  },
  {
    id: "validate_scope",
    type: "task",
    position: { x: 160, y: 90 },
    data: { label: "Validate sample scope", status: "not_started" },
  },
  {
    id: "route_metadata",
    type: "gateway",
    position: { x: 190, y: 195 },
    data: { label: "Use Ice metadata?", status: "not_started" },
  },
  {
    id: "discover_with_ice",
    type: "agent",
    position: { x: 5, y: 310 },
    data: { label: "Discover with Ice enrichment", status: "not_started" },
  },
  {
    id: "discover_without_ice",
    type: "agent",
    position: { x: 375, y: 310 },
    data: { label: "Discover catalog only", status: "not_started" },
  },
  {
    id: "profile_tables",
    type: "agent",
    position: { x: 160, y: 435 },
    data: { label: "Profile selected tables", status: "not_started" },
  },
  {
    id: "classify_tables",
    type: "agent",
    position: { x: 160, y: 545 },
    data: { label: "Classify table relevance", status: "not_started" },
  },
  {
    id: "discover_candidate_keys",
    type: "agent",
    position: { x: 160, y: 655 },
    data: { label: "Discover candidate keys", status: "not_started" },
  },
  {
    id: "infer_relationships",
    type: "agent",
    position: { x: 160, y: 765 },
    data: { label: "Verify relationships", status: "not_started" },
  },
  {
    id: "analyze_optionality",
    type: "agent",
    position: { x: 160, y: 875 },
    data: { label: "Analyze completeness & optionality", status: "not_started" },
  },
  {
    id: "classify_table_grains",
    type: "agent",
    position: { x: 160, y: 985 },
    data: { label: "Classify table grains", status: "not_started" },
  },
  {
    id: "design_dimensional_model",
    type: "agent",
    position: { x: 160, y: 1095 },
    data: { label: "Design dimensional model", status: "not_started" },
  },
  {
    id: "validate_join_model",
    type: "agent",
    position: { x: 20, y: 1215 },
    data: { label: "Validate joins & fan-out", status: "not_started" },
  },
  {
    id: "publish_model_preview",
    type: "task",
    position: { x: 410, y: 1215 },
    data: { label: "Publish independent preview", status: "not_started" },
  },
  {
    id: "model_review_policy",
    type: "gateway",
    position: { x: 20, y: 1325 },
    data: { label: "Apply risk policy", status: "not_started" },
  },
  {
    id: "await_model_approval",
    type: "approval",
    position: { x: 20, y: 1435 },
    data: { label: "Human model review", status: "not_started" },
  },
  {
    id: "apply_model_decision",
    type: "task",
    position: { x: 220, y: 1545 },
    data: { label: "Record review outcome", status: "not_started" },
  },
  {
    id: "generate_sql_assets",
    type: "agent",
    position: { x: 430, y: 1665 },
    data: { label: "Generate T-SQL assets", status: "not_started" },
  },
  {
    id: "validate_sql_assets",
    type: "agent",
    position: { x: 430, y: 1775 },
    data: { label: "Validate T-SQL & reconcile", status: "not_started" },
  },
  {
    id: "package_workflow",
    type: "task",
    position: { x: 430, y: 1885 },
    data: { label: "Package scope artifacts", status: "not_started" },
  },
  {
    id: "workflow_end",
    type: "event",
    position: { x: 455, y: 1995 },
    data: { label: "Complete", status: "not_started" },
  },
];

const initialEdges: Edge[] = [
  {
    id: "start-to-scope",
    source: "workflow_start",
    target: "validate_scope",
    type: "smoothstep",
  },
  {
    id: "scope-to-metadata-gateway",
    source: "validate_scope",
    target: "route_metadata",
    type: "smoothstep",
  },
  {
    id: "metadata-on",
    source: "route_metadata",
    target: "discover_with_ice",
    label: "Enrichment on",
    type: "smoothstep",
  },
  {
    id: "metadata-off",
    source: "route_metadata",
    target: "discover_without_ice",
    label: "Enrichment off",
    type: "smoothstep",
  },
  {
    id: "ice-catalog-to-profile",
    source: "discover_with_ice",
    target: "profile_tables",
    type: "smoothstep",
  },
  {
    id: "plain-catalog-to-profile",
    source: "discover_without_ice",
    target: "profile_tables",
    type: "smoothstep",
  },
  {
    id: "profile-to-classification",
    source: "profile_tables",
    target: "classify_tables",
    type: "smoothstep",
  },
  {
    id: "classification-to-keys",
    source: "classify_tables",
    target: "discover_candidate_keys",
    type: "smoothstep",
  },
  {
    id: "keys-to-relationships",
    source: "discover_candidate_keys",
    target: "infer_relationships",
    type: "smoothstep",
  },
  {
    id: "relationships-to-optionality",
    source: "infer_relationships",
    target: "analyze_optionality",
    type: "smoothstep",
  },
  {
    id: "optionality-to-grains",
    source: "analyze_optionality",
    target: "classify_table_grains",
    type: "smoothstep",
  },
  {
    id: "grains-to-model",
    source: "classify_table_grains",
    target: "design_dimensional_model",
    type: "smoothstep",
  },
  {
    id: "model-to-join-validation",
    source: "design_dimensional_model",
    target: "validate_join_model",
    type: "smoothstep",
  },
  {
    id: "model-to-preview",
    source: "design_dimensional_model",
    target: "publish_model_preview",
    type: "smoothstep",
  },
  {
    id: "validation-to-policy",
    source: "validate_join_model",
    target: "model_review_policy",
    type: "smoothstep",
  },
  {
    id: "policy-to-approval",
    source: "model_review_policy",
    target: "await_model_approval",
    label: "High risk",
    type: "smoothstep",
  },
  {
    id: "policy-to-decision",
    source: "model_review_policy",
    target: "apply_model_decision",
    label: "Within policy",
    type: "smoothstep",
  },
  {
    id: "approval-to-reevaluation",
    source: "await_model_approval",
    target: "validate_join_model",
    label: "Reject & re-evaluate",
    type: "smoothstep",
  },
  {
    id: "approval-to-decision",
    source: "await_model_approval",
    target: "apply_model_decision",
    label: "Approve / alternative",
    type: "smoothstep",
  },
  {
    id: "preview-to-sql-generation",
    source: "publish_model_preview",
    target: "generate_sql_assets",
    type: "smoothstep",
  },
  {
    id: "decision-to-sql-generation",
    source: "apply_model_decision",
    target: "generate_sql_assets",
    type: "smoothstep",
  },
  {
    id: "sql-generation-to-validation",
    source: "generate_sql_assets",
    target: "validate_sql_assets",
    type: "smoothstep",
  },
  {
    id: "sql-validation-to-package",
    source: "validate_sql_assets",
    target: "package_workflow",
    type: "smoothstep",
  },
  {
    id: "package-to-end",
    source: "package_workflow",
    target: "workflow_end",
    type: "smoothstep",
  },
];

function WorkflowNode({ data, type }: NodeProps<WorkflowFlowNode>) {
  const statusStyles: Record<string, string> = {
    completed: "border-[#1a7f37]/40 bg-[#dafbe1] text-[#1a7f37]",
    running: "border-[#1f2328] bg-[#f6f8fa] text-[#1f2328]",
    failed: "border-[#cf222e]/40 bg-[#ffebe9] text-[#cf222e]",
    warning: "border-[#d4a72c]/60 bg-[#fff8c5] text-[#9a6700]",
    waiting_for_approval: "border-[#9a6700] bg-[#fff8c5] text-[#9a6700]",
    queued: "border-[#1f2328]/40 bg-[#f6f8fa] text-[#1f2328]",
    skipped: "border-[#d0d7de] bg-[#f6f8fa] text-[#59636e]",
    blocked: "border-[#d4a72c]/50 bg-[#fff8c5]/60 text-[#9a6700]",
    cancelled: "border-[#d0d7de] bg-[#f6f8fa] text-[#59636e]",
    not_started: "border-[#d0d7de] bg-white text-[#59636e]",
  };
  const statusColor: Record<string, string> = {
    completed: "bg-[#1a7f37]",
    running: "bg-[#1f2328]",
    failed: "bg-[#cf222e]",
    warning: "bg-[#bf8700]",
    waiting_for_approval: "bg-[#bf8700]",
    queued: "bg-[#1f2328]",
    skipped: "bg-[#8c959f]",
    blocked: "bg-amber-500",
    cancelled: "bg-[#8c959f]",
    not_started: "bg-[#656d76]",
  };
  const isGateway = type === "gateway";
  const isEvent = type === "event";
  const isApproval = type === "approval";
  return (
    <div className={`relative flex min-h-14 items-center gap-3 border px-3 py-2.5 shadow-sm shadow-black/5 ${
      isGateway ? "w-[190px] rotate-0 rounded-lg border-dashed" :
      isEvent ? "w-[155px] rounded-full" : "w-[220px] rounded-xl"
    } ${isApproval ? "border-[#d4a72c]/60" : ""} ${statusStyles[data.status] ?? statusStyles.not_started}`}>
      <Handle type="target" position={Position.Left} className="!size-2 !border-0 !bg-[#8c959f]" />
      {isGateway ? <GitBranch size={15} className="shrink-0 text-[#9a6700]" /> :
        isApproval ? <AlertTriangle size={15} className="shrink-0 text-[#9a6700]" /> :
          isEvent ? <span className="size-2 shrink-0 rounded-full bg-[#1f2328]" /> :
            <span className={`size-2 shrink-0 rounded-full ${statusColor[data.status] ?? statusColor.not_started}`} />}
      <div className="min-w-0">
        <p className="text-xs font-semibold text-[#1f2328]">{data.label}</p>
        <p className="mt-1 text-[10px] capitalize text-[#59636e]">{data.status.replaceAll("_", " ")}</p>
      </div>
      <Handle type="source" position={Position.Right} className="!size-2 !border-0 !bg-[#8c959f]" />
    </div>
  );
}

const workflowNodeTypes = {
  task: WorkflowNode,
  agent: WorkflowNode,
  gateway: WorkflowNode,
  event: WorkflowNode,
  approval: WorkflowNode,
};

const navigationItems: NavigationItem[] = [
  { id: "overview", label: "Overview", icon: HomeIcon, anchor: "overview" },
  { id: "scope", label: "Projects & Scope", icon: Boxes, anchor: "projects-scope" },
  { id: "runs", label: "Workflow Runs", icon: Workflow, anchor: "workflow-runs" },
  { id: "source", label: "Source Explorer", icon: Table2, anchor: "source-explorer" },
  { id: "relationships", label: "Keys & Relationships", icon: GitBranch, anchor: "keys-relationships" },
  { id: "models", label: "Dimensional Models", icon: Layers3, anchor: "dimensional-models" },
  { id: "approvals", label: "Human Approvals", icon: AlertTriangle, anchor: "approval-center" },
  { id: "validation", label: "Join Validation", icon: CircleAlert, anchor: "join-model-validation" },
  { id: "sql", label: "SQL & Exports", icon: FileCode2, anchor: "sql-exports" },
  { id: "settings", label: "Settings", icon: Settings, phase: "Later" },
];

const inspectorTabs: InspectorTab[] = ["Input", "Output", "Execution", "Logs"];

export default function Home() {
  const [activeNavigation, setActiveNavigation] = useState("overview");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [preset, setPreset] = useState<ScopePreset>("p1_core");
  const [selectedTables, setSelectedTables] = useState<string[]>([]);
  const [useIceMetadata, setUseIceMetadata] = useState(true);
  const [projectName, setProjectName] = useState("Epicor Procurement Demo");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [runStatus, setRunStatus] = useState<RunStatus | null>(null);
  const [runActionBusy, setRunActionBusy] = useState(false);
  const [runActionMessage, setRunActionMessage] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [recentRuns, setRecentRuns] = useState<RunSummary[]>([]);
  const [tableProfiles, setTableProfiles] = useState<Record<string, TableProfile>>({});
  const [tableClassifications, setTableClassifications] =
    useState<Record<string, TableClassification>>({});
  const [discoveredMetadata, setDiscoveredMetadata] =
    useState<Record<string, DiscoveredTableMetadata>>({});
  const [candidateKeyTables, setCandidateKeyTables] =
    useState<Record<string, CandidateKeyTable>>({});
  const [relationshipGraph, setRelationshipGraph] =
    useState<RelationshipGraph | null>(null);
  const [relationshipCompleteness, setRelationshipCompleteness] =
    useState<Record<string, RelationshipCompleteness>>({});
  const [relationshipSummary, setRelationshipSummary] =
    useState<RelationshipCompletenessSummary | null>(null);
  const [tableGrains, setTableGrains] = useState<TableGrainsArtifact | null>(null);
  const [dimensionalModel, setDimensionalModel] =
    useState<DimensionalModel | null>(null);
  const [joinValidation, setJoinValidation] =
    useState<JoinValidationReport | null>(null);
  const [sqlAssetContents, setSqlAssetContents] = useState<Record<string, string>>({});
  const [selectedSqlAsset, setSelectedSqlAsset] = useState("create_tables.sql");
  const [sqlValidationReport, setSqlValidationReport] =
    useState<Record<string, unknown> | null>(null);
  const [sqlValidationBusy, setSqlValidationBusy] = useState(false);
  const [sqlValidationError, setSqlValidationError] = useState<string | null>(null);
  const [approvalRequests, setApprovalRequests] =
    useState<ApprovalRequestSummary[]>([]);
  const [selectedApprovalId, setSelectedApprovalId] = useState<string | null>(null);
  const [approvalEvidence, setApprovalEvidence] = useState<{
    artifactId: string;
    report: JoinValidationReport;
  } | null>(null);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalMessage, setApprovalMessage] = useState<string | null>(null);
  const [relationshipModule, setRelationshipModule] = useState("all");
  const [relationshipPriority, setRelationshipPriority] = useState("all");
  const [sourceSearch, setSourceSearch] = useState("");
  const [sourceModule, setSourceModule] = useState("all");
  const [sourcePriority, setSourcePriority] = useState("all");
  const [sourceClassification, setSourceClassification] = useState("all");
  const [selectedSourceTable, setSelectedSourceTable] = useState<string | null>(null);
  const [sourceDrawerTab, setSourceDrawerTab] = useState<"raw" | "profile">("raw");
  const [catalogRefreshToken, setCatalogRefreshToken] = useState(0);
  const [selectedPreviewModelTable, setSelectedPreviewModelTable] = useState<string | null>(null);
  const [warningsPanelOpen, setWarningsPanelOpen] = useState(false);
  const modelPreviewRef = useRef<HTMLDivElement | null>(null);
  const warningsMenuRef = useRef<HTMLDivElement | null>(null);
  const [selectedBranches, setSelectedBranches] = useState<Record<string, string>>({});
  const [nodes, setNodes] = useState<WorkflowFlowNode[]>(
    initialNodes.map((node) => ({ ...node, data: { ...node.data } })),
  );
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [artifacts, setArtifacts] = useState<ArtifactSummary[]>([]);
  const [artifactRefs, setArtifactRefs] = useState<Record<string, string>>({});
  const [inspectorSelection, setInspectorSelection] =
    useState<InspectorSelection | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("Input");
  const [inspectorLoading, setInspectorLoading] = useState(false);
  const [inspectorError, setInspectorError] = useState<string | null>(null);
  const [inspectorInput, setInspectorInput] = useState<ArtifactDetail | null>(null);
  const [inspectorOutput, setInspectorOutput] = useState<ArtifactDetail | null>(null);
  const sourceRef = useRef<EventSource | null>(null);
  const workflowRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!warningsPanelOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        warningsMenuRef.current &&
        !warningsMenuRef.current.contains(event.target as globalThis.Node)
      ) {
        setWarningsPanelOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setWarningsPanelOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [warningsPanelOpen]);

  const fetchCatalog = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/sample-erp/catalog`);
      if (!response.ok) throw new Error(`Catalog request failed (${response.status})`);
      setCatalog((await response.json()) as Catalog);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not reach the API");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const fetchDashboardData = async () => {
      try {
        const [
          catalogResponse,
          projectsResponse,
          runsResponse,
          approvalsResponse,
        ] = await Promise.all([
          fetch(`${API_BASE_URL}/api/sample-erp/catalog`, { signal: controller.signal }),
          fetch(`${API_BASE_URL}/api/projects`, { signal: controller.signal }),
          fetch(`${API_BASE_URL}/api/runs?limit=5`, { signal: controller.signal }),
          fetch(`${API_BASE_URL}/api/approvals?status=all&limit=100`, {
            signal: controller.signal,
          }),
        ]);
        if (
          !catalogResponse.ok ||
          !projectsResponse.ok ||
          !runsResponse.ok ||
          !approvalsResponse.ok
        ) {
          throw new Error("Unable to load ModelCraft workspace data");
        }
        const [catalogData, projectsData, runsData, approvalData] = await Promise.all([
          catalogResponse.json() as Promise<Catalog>,
          projectsResponse.json() as Promise<ProjectSummary[]>,
          runsResponse.json() as Promise<RunSummary[]>,
          approvalsResponse.json() as Promise<ApprovalRequestSummary[]>,
        ]);
        if (active) {
          setCatalog(catalogData);
          setProjects(projectsData);
          setRecentRuns(runsData);
          setApprovalRequests(approvalData);
          setSelectedApprovalId(
            approvalData.find((approval) => approval.status === "pending")?.id ??
              approvalData[0]?.id ??
              null,
          );
        }
      } catch (reason) {
        if (active && reason instanceof Error && reason.name !== "AbortError") {
          setError(reason.message);
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void fetchDashboardData();
    return () => {
      active = false;
      controller.abort();
      sourceRef.current?.close();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const sourceNames = new Set([
        "metadata_catalog.json",
        "table_profiles.json",
        "table_classification.json",
        "candidate_keys.json",
        "relationship_graph.json",
        "relationship_completeness.json",
        "table_grains.json",
        "dimensional_model.json",
        "join_validation_report.json",
        "create_tables.sql",
        "transformations.sql",
        "model_documentation.md",
        "source_to_target_mapping.json",
        "sql_validation_report.json",
      ]);
    const latestByName = new Map<string, ArtifactSummary>();
    for (const artifact of artifacts) {
      if (!sourceNames.has(artifact.name)) continue;
      const current = latestByName.get(artifact.name);
      if (!current || artifact.version > current.version) {
        latestByName.set(artifact.name, artifact);
      }
    }
    const sourceArtifacts = Array.from(latestByName.values());
    if (!runId || sourceArtifacts.length === 0) {
      return () => {
        active = false;
        controller.abort();
      };
    }

    const readArtifact = async (artifact: ArtifactSummary) => {
      const response = await fetch(`${API_BASE_URL}/api/artifacts/${artifact.id}`, {
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Could not load ${artifact.name} (${response.status})`);
      }
      return {
        name: artifact.name,
        content: (await response.json() as ArtifactDetail).content,
      };
    };
    void Promise.all(sourceArtifacts.map(readArtifact))
      .then((loaded) => {
        if (!active) return;
        for (const artifact of loaded) {
          if (artifact.name === "metadata_catalog.json") {
            const content = artifact.content as { tables: Array<TableInfo & DiscoveredTableMetadata> };
            setDiscoveredMetadata(
              Object.fromEntries(content.tables.map((table) => [table.name, table])),
            );
          } else if (artifact.name === "table_profiles.json") {
            const content = artifact.content as { tables: TableProfile[] };
            setTableProfiles(
              Object.fromEntries(content.tables.map((table) => [table.name, table])),
            );
          } else if (artifact.name === "table_classification.json") {
            const content = artifact.content as { tables: TableClassification[] };
            setTableClassifications(
              Object.fromEntries(
                content.tables.map((table) => [table.name, table]),
              ),
            );
          } else if (artifact.name === "candidate_keys.json") {
            const content = artifact.content as { tables: CandidateKeyTable[] };
            setCandidateKeyTables(
              Object.fromEntries(content.tables.map((table) => [table.name, table])),
            );
          } else if (artifact.name === "relationship_graph.json") {
            setRelationshipGraph(artifact.content as RelationshipGraph);
          } else if (artifact.name === "relationship_completeness.json") {
            const content = artifact.content as RelationshipCompletenessArtifact;
            setRelationshipSummary(content.summary);
            setRelationshipCompleteness(
              Object.fromEntries(
                content.relationships.map((relationship) => [
                  relationship.relationship_id,
                  relationship,
                ]),
              ),
            );
          } else if (artifact.name === "table_grains.json") {
            setTableGrains(artifact.content as TableGrainsArtifact);
          } else if (artifact.name === "dimensional_model.json") {
            setDimensionalModel(artifact.content as DimensionalModel);
          } else if (artifact.name === "join_validation_report.json") {
            setJoinValidation(artifact.content as JoinValidationReport);
          } else if (
            artifact.name === "create_tables.sql" ||
            artifact.name === "transformations.sql" ||
            artifact.name === "model_documentation.md"
          ) {
            setSqlAssetContents((current) => ({
              ...current,
              [artifact.name]: String(artifact.content),
            }));
          } else if (artifact.name === "source_to_target_mapping.json") {
            setSqlAssetContents((current) => ({
              ...current,
              [artifact.name]: JSON.stringify(artifact.content, null, 2),
            }));
          } else if (artifact.name === "sql_validation_report.json") {
            setSqlValidationReport(artifact.content as Record<string, unknown>);
          }
        }
      })
      .catch((reason: Error) => {
        if (active && reason.name !== "AbortError") setError(reason.message);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [artifacts, runId]);

  const selectedApproval =
    approvalRequests.find((approval) => approval.id === selectedApprovalId) ??
    approvalRequests.find((approval) => approval.status === "pending") ??
    approvalRequests[0] ??
    null;
  const pendingApprovals = approvalRequests.filter(
    (approval) => approval.status === "pending",
  );
  const currentApprovalEvidence =
    approvalEvidence &&
    approvalEvidence.artifactId === selectedApproval?.artifact_id
      ? approvalEvidence.report
      : null;
  const currentApprovalHighRiskFindings =
    currentApprovalEvidence?.findings.filter(
      (finding) => finding.risk_level === "high",
    ) ?? [];

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const evidenceArtifactId = selectedApproval?.artifact_id;
    if (!evidenceArtifactId) {
      return () => {
        active = false;
        controller.abort();
      };
    }
    void fetch(
      `${API_BASE_URL}/api/artifacts/${selectedApproval.artifact_id}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Could not load approval evidence (${response.status})`);
        }
        return (await response.json()) as ArtifactDetail;
      })
      .then((artifact) => {
        if (active) {
          setApprovalEvidence({
            artifactId: evidenceArtifactId,
            report: artifact.content as JoinValidationReport,
          });
        }
      })
      .catch((reason: Error) => {
        if (active && reason.name !== "AbortError") {
          setApprovalMessage(reason.message);
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [selectedApproval?.artifact_id]);

  const selectedTableCount = useMemo(() => {
    if (preset === "p1_core") return catalog?.tables.filter((table) => table.priority === 1).length ?? 16;
    if (preset === "p1_p2") return catalog?.tables.filter((table) => table.priority <= 2).length ?? 35;
    if (preset === "full") return catalog?.tables.length ?? 47;
    return selectedTables.length;
  }, [catalog?.tables, preset, selectedTables.length]);

  const edges = useMemo(
    () => {
      const selectedEdge = inspectorSelection?.kind === "edge" ? inspectorSelection.id : null;
      return initialEdges.map((edge) => {
        const source = nodes.find((node) => node.id === edge.source);
        const target = nodes.find((node) => node.id === edge.target);
        const isConditionalBranch = [
          "route_metadata",
          "model_review_policy",
          "await_model_approval",
        ].includes(edge.source);
        const selectedBranch = selectedBranches[edge.source];
        const selectedBranchEdge =
          isConditionalBranch &&
          ((selectedBranch === edge.target) ||
            (!selectedBranch &&
              source?.data.status === "completed" &&
              target?.data.status === "completed"));
        const skippedBranch =
          target?.data.status === "skipped" ||
          (isConditionalBranch && Boolean(selectedBranch) && selectedBranch !== edge.target);
        const isCompleted = target?.data.status === "completed" && !skippedBranch;
        const isActive =
          source?.data.status === "completed" &&
          !isCompleted &&
          (!isConditionalBranch || selectedBranchEdge);
        const color = skippedBranch
          ? "#d0d7de"
          : isCompleted || selectedBranchEdge
            ? "#1a7f37"
            : isActive
              ? "#1f2328"
              : "#8c959f";
        return {
          ...edge,
          animated: isActive && !isCompleted,
          selected: selectedEdge === edge.id,
          labelStyle: { fill: "#59636e", fontSize: 10 },
          labelBgStyle: { fill: "#ffffff", fillOpacity: 0.9 },
          markerEnd: { type: MarkerType.ArrowClosed, color },
          style: {
            stroke: color,
            strokeWidth: selectedEdge === edge.id ? 3 : 2,
            strokeDasharray: skippedBranch ? "5 5" : undefined,
          },
        };
      });
    },
    [inspectorSelection, nodes, selectedBranches],
  );
  const nodeTypes = useMemo(() => workflowNodeTypes, []);
  const flowNodes = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        selected:
          inspectorSelection?.kind === "node" &&
          inspectorSelection.id === node.id,
      })),
    [inspectorSelection, nodes],
  );

  const selectedTableRows = useMemo(() => {
    if (!catalog) return 0;
    const tables =
      preset === "custom"
        ? catalog.tables.filter((table) => selectedTables.includes(table.name))
        : catalog.tables.filter((table) =>
            preset === "p1_core"
              ? table.priority === 1
              : preset === "p1_p2"
                ? table.priority <= 2
                : true,
          );
    return tables.reduce((count, table) => count + (table.row_count ?? 0), 0);
  }, [catalog, preset, selectedTables]);

  const filteredSourceTables = useMemo(() => {
    const query = sourceSearch.trim().toLowerCase();
    return (catalog?.tables ?? []).filter((table) => {
      const classification = tableClassifications[table.name]?.classification ?? "pending";
      return (
        (!query || `${table.schema}.${table.name} ${table.description} ${table.module}`.toLowerCase().includes(query)) &&
        (sourceModule === "all" || table.module === sourceModule) &&
        (sourcePriority === "all" || String(table.priority) === sourcePriority) &&
        (sourceClassification === "all" || classification === sourceClassification)
      );
    });
  }, [
    catalog?.tables,
    sourceClassification,
    sourceModule,
    sourcePriority,
    sourceSearch,
    tableClassifications,
  ]);
  const selectedSourceProfile = selectedSourceTable
    ? tableProfiles[selectedSourceTable]
    : undefined;
  const selectedSourceMetadata = selectedSourceTable
    ? discoveredMetadata[selectedSourceTable]
    : undefined;
  const sourceModules = useMemo(
    () => [...new Set((catalog?.tables ?? []).map((table) => table.module))].sort(),
    [catalog?.tables],
  );
  const relationshipModules = useMemo(
    () =>
      [
        ...new Set([
          ...sourceModules,
          ...Object.values(candidateKeyTables).map((table) => table.module),
        ]),
      ].sort(),
    [candidateKeyTables, sourceModules],
  );
  const selectedSourceCatalog = selectedSourceTable
    ? catalog?.tables.find((table) => table.name === selectedSourceTable)
    : undefined;
  const selectedSourceClassification = selectedSourceTable
    ? tableClassifications[selectedSourceTable]?.classification
    : undefined;
  const selectedSourceDescription = selectedSourceMetadata
    ? selectedSourceMetadata.description ??
      "Ice semantic enrichment was excluded from this run."
    : selectedSourceCatalog?.description;
  const filteredCandidateKeyTables = useMemo(
    () =>
      Object.values(candidateKeyTables).filter(
        (table) =>
          (relationshipModule === "all" || table.module === relationshipModule) &&
          (relationshipPriority === "all" ||
            String(table.priority) === relationshipPriority),
      ),
    [candidateKeyTables, relationshipModule, relationshipPriority],
  );
  const filteredRelationships = useMemo(
    () =>
      (relationshipGraph?.relationships ?? []).filter(
        (relationship) =>
          (relationshipModule === "all" ||
            relationship.parent_module === relationshipModule ||
            relationship.child_module === relationshipModule) &&
          (relationshipPriority === "all" ||
            String(relationship.parent_priority) === relationshipPriority ||
            String(relationship.child_priority) === relationshipPriority),
      ),
    [relationshipGraph, relationshipModule, relationshipPriority],
  );
  const relationshipFlowNodes = useMemo(() => {
    const tableNames = [
      ...new Set(
        filteredRelationships.flatMap((relationship) => [
          relationship.parent_table,
          relationship.child_table,
        ]),
      ),
    ].sort();
    return tableNames.map((name, index) => ({
      id: name,
      position: {
        x: (index % 3) * 230,
        y: Math.floor(index / 3) * 105,
      },
      data: { label: `Erp.${name}` },
      style: {
        background: "#ffffff",
        border: "1px solid #d0d7de",
        borderRadius: 10,
        color: "#1f2328",
        fontSize: 11,
        padding: 10,
      },
    }));
  }, [filteredRelationships]);
  const relationshipFlowEdges = useMemo(
    () =>
      filteredRelationships.map((relationship) => ({
        id: relationship.id,
        source: relationship.parent_table,
        target: relationship.child_table,
        type: "smoothstep" as const,
        label: `${relationship.cardinality} · ${relationship.referential_match_percent}%`,
        labelStyle: { fill: "#59636e", fontSize: 9 },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.9 },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#1f2328" },
        style: { stroke: "#1f2328", strokeWidth: 1.5 },
      })),
    [filteredRelationships],
  );
  const modelFlowNodes = useMemo<ModelCanvasNode[]>(() => {
    if (!dimensionalModel) return [];
    const factNodes: ModelCanvasNode[] = dimensionalModel.facts.map(
      (fact, index) => ({
        id: fact.name,
        position: {
          x: (index % 3) * 250,
          y: 30 + Math.floor(index / 3) * 115,
        },
        data: { label: `${fact.name}\n${fact.grain ?? "Grain unverified"}`, kind: "fact" },
        style: {
          width: 220,
          whiteSpace: "pre-line",
          background: "#ffffff",
          border: "1.5px solid #1f2328",
          borderRadius: 12,
          color: "#1f2328",
          fontSize: 10,
          padding: 10,
        },
      }),
    );
    const dimensionNodes: ModelCanvasNode[] = dimensionalModel.dimensions.map(
      (dimension, index) => ({
        id: dimension.name,
        position: {
          x: (index % 4) * 205,
          y: 290 + Math.floor(index / 4) * 105,
        },
        data: {
          label: `${dimension.name}\n${dimension.source_table ?? "Calendar"}`,
          kind: "dimension",
        },
        style: {
          width: 175,
          whiteSpace: "pre-line",
          background: "#f6f8fa",
          border: "1px solid #8c959f",
          borderRadius: 12,
          color: "#1f2328",
          fontSize: 10,
          padding: 10,
        },
      }),
    );
    return [...factNodes, ...dimensionNodes];
  }, [dimensionalModel]);
  const modelFlowEdges = useMemo<Edge[]>(
    () =>
      (dimensionalModel?.constellation_edges ?? []).map((edge) => ({
        id: `${edge.dimension_name}-${edge.fact_name}-${edge.role}`,
        source: edge.dimension_name,
        target: edge.fact_name,
        type: "smoothstep",
        label: edge.role,
        labelStyle: { fill: "#59636e", fontSize: 8 },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.9 },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#59636e" },
        style: { stroke: "#59636e", strokeWidth: 1.5 },
      })),
    [dimensionalModel],
  );

  const inspectorNodeId =
    inspectorSelection?.kind === "node"
      ? inspectorSelection.id
      : inspectorSelection?.kind === "edge"
        ? inspectorSelection.source
        : null;
  const inspectorNode = nodes.find((node) => node.id === inspectorNodeId);
  const inspectorOutputId = inspectorNodeId
    ? artifactRefs[inspectorNodeId]
    : undefined;
  const inspectorInputNodeId = inspectorNodeId
    ? initialEdges.find((edge) => edge.target === inspectorNodeId)?.source
    : undefined;
  const inspectorInputId =
    inspectorSelection?.kind === "edge"
      ? artifactRefs[inspectorSelection.source]
      : inspectorInputNodeId
        ? artifactRefs[inspectorInputNodeId]
        : undefined;

  useEffect(() => {
    if (!inspectorSelection) return;
    let active = true;
    const controller = new AbortController();
    const readArtifact = async (id: string | undefined) => {
      if (!id) return null;
      const response = await fetch(`${API_BASE_URL}/api/artifacts/${id}`, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Could not load artifact (${response.status})`);
      return (await response.json()) as ArtifactDetail;
    };
    Promise.all([readArtifact(inspectorInputId), readArtifact(inspectorOutputId)])
      .then(([input, output]) => {
        if (active) {
          setInspectorInput(input);
          setInspectorOutput(output);
        }
      })
      .catch((reason: Error) => {
        if (active && reason.name !== "AbortError") setInspectorError(reason.message);
      })
      .finally(() => {
        if (active) setInspectorLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [inspectorInputId, inspectorOutputId, inspectorSelection]);

  async function seedDataset() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/api/sample-erp/reseed`, {
        method: "POST",
      });
      const result = (await response.json()) as { detail?: string };
      if (!response.ok) throw new Error(result.detail ?? "Sample seed failed");
      await fetchCatalog();
      setCatalogRefreshToken((current) => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sample seed failed");
    } finally {
      setBusy(false);
    }
  }

  async function validateSqlAssets() {
    const modelArtifact = artifacts.find(
      (artifact) => artifact.name === "dimensional_model.json",
    );
    if (!modelArtifact) {
      setSqlValidationError("Select a completed run with a persisted model first.");
      return;
    }
    setSqlValidationBusy(true);
    setSqlValidationError(null);
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/models/${modelArtifact.id}/validate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            create_tables_sql: sqlAssetContents["create_tables.sql"],
            transformations_sql: sqlAssetContents["transformations.sql"],
          }),
        },
      );
      const result = (await response.json()) as {
        report?: Record<string, unknown>;
        detail?: string;
      };
      if (!response.ok || !result.report) {
        throw new Error(result.detail ?? "SQL validation failed");
      }
      setSqlValidationReport(result.report);
      if (runId) {
        const artifactsResponse = await fetch(
          `${API_BASE_URL}/api/runs/${runId}/artifacts`,
        );
        if (!artifactsResponse.ok) {
          throw new Error("Validation completed but artifacts could not be refreshed.");
        }
        setArtifacts((await artifactsResponse.json()) as ArtifactSummary[]);
      }
    } catch (reason) {
      setSqlValidationError(
        reason instanceof Error ? reason.message : "SQL validation failed",
      );
    } finally {
      setSqlValidationBusy(false);
    }
  }

  async function startRun() {
    setBusy(true);
    setError(null);
    setActivity([]);
    setArtifacts([]);
    setArtifactRefs({});
    setTableProfiles({});
    setTableClassifications({});
    setDiscoveredMetadata({});
    setCandidateKeyTables({});
    setRelationshipGraph(null);
    setRelationshipCompleteness({});
    setRelationshipSummary(null);
    setTableGrains(null);
    setDimensionalModel(null);
    setJoinValidation(null);
    setSqlAssetContents({});
    setSqlValidationReport(null);
    setSqlValidationError(null);
    setSelectedSourceTable(null);
    setSelectedPreviewModelTable(null);
    setWarningsPanelOpen(false);
    setSelectedBranches({});
    setInspectorSelection(null);
    setNodes(initialNodes.map((node) => ({ ...node, data: { ...node.data } })));
    sourceRef.current?.close();
    try {
      const scope = {
        preset,
        selected_tables: preset === "custom" ? selectedTables : null,
        use_ice_metadata: useIceMetadata,
      };
      const projectResponse = await fetch(`${API_BASE_URL}/api/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: projectName, scope }),
      });
      const project = (await projectResponse.json()) as {
        id?: string;
        detail?: string;
      };
      if (!projectResponse.ok || !project.id) {
        throw new Error(project.detail ?? "Could not create project");
      }

      const runResponse = await fetch(
        `${API_BASE_URL}/api/projects/${project.id}/runs`,
        { method: "POST" },
      );
      const run = (await runResponse.json()) as {
        run_id?: string;
        detail?: string;
        events_url?: string;
      };
      if (!runResponse.ok || !run.run_id || !run.events_url) {
        throw new Error(run.detail ?? "Could not start workflow");
      }
      setRunId(run.run_id);
      setSqlAssetContents({});
      setSqlValidationReport(null);
      setSqlValidationError(null);
      setRunStatus("queued");
      setActiveNavigation("runs");
      window.setTimeout(
        () => workflowRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
        0,
      );
      void Promise.all([
        fetch(`${API_BASE_URL}/api/projects`).then((response) =>
          response.ok ? (response.json() as Promise<ProjectSummary[]>) : [],
        ),
        fetch(`${API_BASE_URL}/api/runs?limit=5`).then((response) =>
          response.ok ? (response.json() as Promise<RunSummary[]>) : [],
        ),
        fetch(`${API_BASE_URL}/api/approvals?status=all&limit=100`).then((response) =>
          response.ok
            ? (response.json() as Promise<ApprovalRequestSummary[]>)
            : [],
        ),
      ]).then(([projectData, runData, approvalData]) => {
        setProjects(projectData);
        setRecentRuns(runData);
        setApprovalRequests(approvalData);
      });
      const eventSource = new EventSource(`${API_BASE_URL}${run.events_url}`);
      sourceRef.current = eventSource;
      eventSource.onmessage = (message) => {
        const event = JSON.parse(message.data) as ActivityEvent & {
          event_id: number;
          created_at?: string;
        };
        applyWorkflowEvent(event, run.run_id);
      };
      eventSource.onerror = () => {
        if (eventSource.readyState === EventSource.CLOSED) {
          setError("Workflow event stream disconnected.");
        }
      };
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not start workflow");
    } finally {
      setBusy(false);
    }
  }

  function navigateTo(item: NavigationItem) {
    if (!item.anchor) return;
    setActiveNavigation(item.id);
    document.getElementById(item.anchor)?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }

  function applyWorkflowEvent(event: ActivityEvent, targetRunId?: string) {
    setActivity((current) => [...current, event]);
    if (event.type === "node_status") {
      const nodeId = String(event.payload.node_id);
      const status = String(event.payload.status);
      const artifactId =
        typeof event.payload.artifact_id === "string"
          ? event.payload.artifact_id
          : undefined;
      if (artifactId) {
        setArtifactRefs((current) => ({ ...current, [nodeId]: artifactId }));
      }
      setNodes((current) =>
        current.map((node) =>
          node.id === nodeId
            ? { ...node, data: { ...node.data, status } }
            : node,
        ),
      );
    }
    if (event.type === "artifact_created") {
      const artifact = {
        id: String(event.payload.artifact_id),
        name: String(event.payload.name ?? "artifact"),
        producer_node: String(event.payload.producer_node ?? ""),
        version: Number(event.payload.version ?? 1),
      };
      setArtifacts((current) => [...current, artifact]);
      if (artifact.producer_node) {
        setArtifactRefs((current) => ({
          ...current,
          [artifact.producer_node]: artifact.id,
        }));
      }
    }
    if (event.type === "branch_selected") {
      const gateway = String(event.payload.gateway_node);
      setSelectedBranches((current) => ({
        ...current,
        [gateway]: String(event.payload.selected_node),
      }));
    }
    if (event.type === "HITL_REQUIRED") {
      const approvalId = String(event.payload.id ?? "");
      if (approvalId) {
        setSelectedApprovalId(approvalId);
        if (targetRunId) {
          void refreshRunApprovals(targetRunId).catch((reason: Error) => {
            setApprovalMessage(reason.message);
          });
        }
      }
    }
    if (event.type === "approval_decision" && targetRunId) {
      void refreshRunApprovals(targetRunId).catch((reason: Error) => {
        setApprovalMessage(reason.message);
      });
    }
    if (event.type === "run_status") {
      const status = String(event.payload.status) as RunStatus;
      setRunStatus(status);
      if (targetRunId) {
        setRecentRuns((current) =>
          current.map((run) =>
            run.id === targetRunId ? { ...run, status } : run,
          ),
        );
      }
      if (status === "completed" || status === "failed" || status === "cancelled") {
        window.setTimeout(() => sourceRef.current?.close(), 200);
      }
    }
  }

  async function refreshRunApprovals(targetRunId: string) {
    const response = await fetch(
      `${API_BASE_URL}/api/approvals?status=all&limit=100&run_id=${encodeURIComponent(targetRunId)}`,
    );
    if (!response.ok) {
      throw new Error(`Could not refresh approvals (${response.status})`);
    }
    const runApprovals = (await response.json()) as ApprovalRequestSummary[];
    setApprovalRequests((current) => [
      ...current.filter((approval) => approval.run_id !== targetRunId),
      ...runApprovals,
    ]);
  }

  async function submitApprovalDecision(
    approval: ApprovalRequestSummary,
    action: "approve" | "reject" | "choose_alternative",
    alternative?: string,
  ) {
    setApprovalBusy(true);
    setApprovalMessage(null);
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/approvals/${approval.id}/decision`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            ...(alternative ? { alternative } : {}),
            approver: "local_reviewer",
            comment:
              action === "reject"
                ? "Rejected for re-evaluation from the Human Approval Center."
                : "",
          }),
        },
      );
      const result = (await response.json()) as { detail?: string };
      if (!response.ok) {
        throw new Error(result.detail ?? "Could not record approval decision");
      }
      setApprovalMessage(
        "Decision recorded. Waiting for the backend checkpoint to resume.",
      );
      await refreshRunApprovals(approval.run_id);
    } catch (reason) {
      setApprovalMessage(
        reason instanceof Error ? reason.message : "Could not record decision",
      );
    } finally {
      setApprovalBusy(false);
    }
  }

  async function cancelApprovalRun(approval: ApprovalRequestSummary) {
    setApprovalBusy(true);
    setApprovalMessage(null);
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/approvals/${approval.id}/cancel`,
        { method: "POST" },
      );
      const result = (await response.json()) as { detail?: string };
      if (!response.ok) {
        throw new Error(result.detail ?? "Could not cancel paused workflow");
      }
      setApprovalMessage("The paused workflow was cancelled by the backend.");
      await refreshRunApprovals(approval.run_id);
    } catch (reason) {
      setApprovalMessage(
        reason instanceof Error ? reason.message : "Could not cancel workflow",
      );
    } finally {
      setApprovalBusy(false);
    }
  }

  async function loadRunEventHistory(targetRunId: string) {
    let afterEventId = 0;
    let hasMore = true;
    let run: RunSummary | null = null;
    const events: ActivityEvent[] = [];

    while (hasMore) {
      const response = await fetch(
        `${API_BASE_URL}/api/runs/${targetRunId}/history?after_event_id=${afterEventId}&limit=500`,
      );
      if (!response.ok) {
        throw new Error("Unable to load workflow event history");
      }
      const page = (await response.json()) as {
        run: RunSummary;
        events: ActivityEvent[];
        next_after_event_id: number;
        has_more: boolean;
      };
      run = page.run;
      events.push(...page.events);
      hasMore = page.has_more;
      if (hasMore && page.next_after_event_id === afterEventId) {
        throw new Error("Workflow event history pagination did not advance");
      }
      afterEventId = page.next_after_event_id;
    }

    if (!run) {
      throw new Error("Workflow event history did not include run details");
    }
    return { run, events, afterEventId };
  }

  async function cancelCurrentRun() {
    if (!runId) return;
    setRunActionBusy(true);
    setRunActionMessage(null);
    try {
      const response = await fetch(`${API_BASE_URL}/api/runs/${runId}/cancel`, {
        method: "POST",
      });
      const result = (await response.json()) as {
        status?: string;
        detail?: string;
      };
      if (!response.ok) {
        throw new Error(result.detail ?? "Could not cancel workflow");
      }
      setRunActionMessage(
        result.status === "cancellation_requested"
          ? "Cancellation requested; waiting for the workflow to stop."
          : "Workflow cancelled.",
      );
      await refreshRunApprovals(runId);
      const runsResponse = await fetch(`${API_BASE_URL}/api/runs?limit=5`);
      if (runsResponse.ok) {
        setRecentRuns((await runsResponse.json()) as RunSummary[]);
      }
    } catch (reason) {
      setRunActionMessage(
        reason instanceof Error ? reason.message : "Could not cancel workflow",
      );
    } finally {
      setRunActionBusy(false);
    }
  }

  async function retryFailedNode() {
    if (!runId) return;
    const failedNode = nodes.find((node) => node.data.status === "failed");
    if (!failedNode) return;
    setRunActionBusy(true);
    setRunActionMessage(null);
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/runs/${runId}/nodes/${failedNode.id}/retry`,
        { method: "POST" },
      );
      const result = (await response.json()) as { detail?: string };
      if (!response.ok) {
        throw new Error(result.detail ?? "Could not retry failed node");
      }
      const runResponse = await fetch(`${API_BASE_URL}/api/runs/${runId}`);
      if (!runResponse.ok) {
        throw new Error("Retry was queued, but the workflow could not be reloaded.");
      }
      await loadRun((await runResponse.json()) as RunSummary);
      setRunActionMessage(`Retry queued for ${failedNode.data.label}.`);
    } catch (reason) {
      setRunActionMessage(
        reason instanceof Error ? reason.message : "Could not retry failed node",
      );
    } finally {
      setRunActionBusy(false);
    }
  }

  async function loadRun(run: RunSummary) {
    sourceRef.current?.close();
    setRunId(run.id);
    setRunStatus(run.status);
    setPreset(run.scope.preset);
    setSelectedTables(run.scope.selected_tables ?? []);
    setUseIceMetadata(run.scope.use_ice_metadata);
    setInspectorSelection(null);
    setActivity([]);
    setArtifacts([]);
    setArtifactRefs({});
    setTableProfiles({});
    setTableClassifications({});
    setDiscoveredMetadata({});
    setCandidateKeyTables({});
    setRelationshipGraph(null);
    setRelationshipCompleteness({});
    setRelationshipSummary(null);
    setTableGrains(null);
    setDimensionalModel(null);
    setJoinValidation(null);
    setSqlAssetContents({});
    setSqlValidationReport(null);
    setSqlValidationError(null);
    setSelectedSourceTable(null);
    setSelectedPreviewModelTable(null);
    setWarningsPanelOpen(false);
    setSelectedBranches({});
    setError(null);
    setApprovalMessage(null);
    setRunActionMessage(null);
    setNodes(initialNodes.map((node) => ({ ...node, data: { ...node.data } })));
    setActiveNavigation("runs");
    window.setTimeout(
      () => workflowRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      0,
    );

    try {
      const [workflowResponse, artifactsResponse, approvalsResponse] =
        await Promise.all([
        fetch(`${API_BASE_URL}/api/runs/${run.id}/workflow`),
        fetch(`${API_BASE_URL}/api/runs/${run.id}/artifacts`),
        fetch(
          `${API_BASE_URL}/api/approvals?status=all&limit=100&run_id=${encodeURIComponent(run.id)}`,
        ),
      ]);
      if (
        !workflowResponse.ok ||
        !artifactsResponse.ok ||
        !approvalsResponse.ok
      ) {
        throw new Error("Unable to load persisted workflow run");
      }
      const workflow = (await workflowResponse.json()) as {
        nodes: Array<{ id: string; status: string }>;
      };
      const runArtifacts = (await artifactsResponse.json()) as ArtifactSummary[];
      const runApprovals =
        (await approvalsResponse.json()) as ApprovalRequestSummary[];
      const history = await loadRunEventHistory(run.id);
      setRunStatus(history.run.status);
      setApprovalRequests((current) => [
        ...current.filter((approval) => approval.run_id !== run.id),
        ...runApprovals,
      ]);
      const pendingApproval = runApprovals.find(
        (approval) => approval.status === "pending",
      );
      setSelectedApprovalId(pendingApproval?.id ?? runApprovals[0]?.id ?? null);
      setNodes((current) =>
        current.map((node) => ({
          ...node,
          data: {
            ...node.data,
            status:
              workflow.nodes.find((item) => item.id === node.id)?.status ??
              "not_started",
          },
        })),
      );
      setArtifacts(runArtifacts);
      setArtifactRefs(
        Object.fromEntries(
          runArtifacts.map((artifact) => [artifact.producer_node, artifact.id]),
        ),
      );

      setActivity(history.events);
      setSelectedBranches(
        Object.fromEntries(
          history.events
            .filter((event) => event.type === "branch_selected")
            .map((event) => [
              String(event.payload.gateway_node),
              String(event.payload.selected_node),
            ]),
        ),
      );

      if (
        history.run.status !== "completed" &&
        history.run.status !== "failed" &&
        history.run.status !== "cancelled"
      ) {
        const eventSource = new EventSource(
          `${API_BASE_URL}/api/runs/${run.id}/events?after_event_id=${history.afterEventId}`,
        );
        sourceRef.current = eventSource;
        eventSource.onmessage = (message) => {
          applyWorkflowEvent(JSON.parse(message.data) as ActivityEvent, run.id);
        };
        eventSource.onerror = () => {
          if (eventSource.readyState === EventSource.CLOSED) {
            setError("Workflow event stream disconnected.");
          }
        };
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load workflow run");
    }
  }

  function selectWorkflowNode(node: WorkflowFlowNode) {
    setSelectedSourceTable(null);
    setInspectorTab("Input");
    setInspectorError(null);
    setInspectorLoading(true);
    setInspectorInput(null);
    setInspectorOutput(null);
    setInspectorSelection({
      kind: "node",
      id: node.id,
      label: node.data.label,
    });
  }

  function selectWorkflowEdge(edge: Edge) {
    setSelectedSourceTable(null);
    setInspectorTab("Input");
    setInspectorError(null);
    setInspectorLoading(true);
    setInspectorInput(null);
    setInspectorOutput(null);
    setInspectorSelection({
      kind: "edge",
      id: edge.id,
      source: edge.source,
      target: edge.target,
    });
  }

  const totalRows = catalog?.tables.reduce(
    (total, table) => total + (table.row_count ?? 0),
    0,
  );
  const modelArtifact = artifacts
    .filter((artifact) => artifact.name === "dimensional_model.json")
    .reduce<ArtifactSummary | undefined>(
      (latest, item) => (!latest || item.version > latest.version ? item : latest),
      undefined,
    );
  const modelPreviewTables = useMemo(() => {
    if (!dimensionalModel) return [];
    return [
      ...dimensionalModel.facts.map((fact) => ({
        name: fact.name,
        kind: "fact" as const,
        sourceTable: fact.source_table,
        grain: fact.grain,
      })),
      ...dimensionalModel.dimensions.map((dimension) => ({
        name: dimension.name,
        kind: "dimension" as const,
        sourceTable: dimension.source_table,
        grain: dimension.grain,
      })),
    ];
  }, [dimensionalModel]);
  const activePreviewModelTable =
    selectedPreviewModelTable &&
    modelPreviewTables.some((table) => table.name === selectedPreviewModelTable)
      ? selectedPreviewModelTable
      : (modelPreviewTables[0]?.name ?? null);
  const activePreviewModelMeta = activePreviewModelTable
    ? modelPreviewTables.find((table) => table.name === activePreviewModelTable)
    : undefined;
  const selectedAssetArtifact = artifacts.find(
    (artifact) => artifact.name === selectedSqlAsset,
  );
  const sqlValidationStatus =
    typeof sqlValidationReport?.overall_status === "string"
      ? sqlValidationReport.overall_status
      : null;
  const staticValidation = sqlValidationReport?.static_tsql_validation as
    | Record<string, unknown>
    | undefined;
  const duckdbReconciliation = sqlValidationReport?.duckdb_reconciliation as
    | Record<string, unknown>
    | undefined;
  const failedNode = nodes.find((node) => node.data.status === "failed");
  const modelWarningItems = useMemo(() => {
    const items: Array<{ id: string; category: string; message: string }> = [];
    dimensionalModel?.warnings.forEach((warning, index) => {
      items.push({
        id: `model-${warning.type}-${warning.model_object ?? ""}-${index}`,
        category: "Model warning",
        message: warning.message,
      });
    });
    tableGrains?.warnings.forEach((warning, index) => {
      items.push({
        id: `grain-${warning.type}-${index}`,
        category: "Grain note",
        message: warning.message,
      });
    });
    dimensionalModel?.out_of_scope_dimensions.forEach((dimension) => {
      items.push({
        id: `scope-${dimension.name}`,
        category: "Scope limit",
        message: `${dimension.name} is not included because source table Erp.${dimension.source_table} is outside this run's scope.`,
      });
    });
    return items;
  }, [dimensionalModel, tableGrains]);
  const workflowPhaseState = useMemo(() => {
    const approvalNodeStatus = nodes.find(
      (node) => node.id === "await_model_approval",
    )?.data.status;
    const hitlRequired =
      runStatus === "waiting_for_approval" ||
      approvalNodeStatus === "waiting_for_approval";
    if (!runId || !runStatus) {
      return {
        label: "Phase · Ready",
        hitlRequired: false,
        tone: "idle" as const,
      };
    }
    if (hitlRequired) {
      return {
        label: "Phase 6 · HITL Required",
        hitlRequired: true,
        tone: "hitl" as const,
      };
    }
    if (runStatus === "completed") {
      return {
        label: "Phase 8 · Completed",
        hitlRequired: false,
        tone: "completed" as const,
      };
    }
    if (runStatus === "failed") {
      return {
        label: "Workflow · Failed",
        hitlRequired: false,
        tone: "failed" as const,
      };
    }
    if (runStatus === "cancelled") {
      return {
        label: "Workflow · Cancelled",
        hitlRequired: false,
        tone: "idle" as const,
      };
    }
    const activeNode =
      nodes.find((node) => node.data.status === "running") ??
      [...nodes].reverse().find((node) => node.data.status === "completed") ??
      nodes.find((node) => node.data.status === "queued");
    const phaseByNode: Record<string, string> = {
      workflow_start: "Phase 1–2 · Scope",
      validate_scope: "Phase 1–2 · Scope",
      route_metadata: "Phase 1–2 · Discovery",
      discover_with_ice: "Phase 1–2 · Discovery",
      discover_without_ice: "Phase 1–2 · Discovery",
      profile_tables: "Phase 3 · Profiling",
      classify_tables: "Phase 3 · Profiling",
      discover_candidate_keys: "Phase 4 · Keys & Joins",
      infer_relationships: "Phase 4 · Keys & Joins",
      analyze_optionality: "Phase 4 · Keys & Joins",
      classify_table_grains: "Phase 5 · Modeling",
      design_dimensional_model: "Phase 5 · Modeling",
      validate_join_model: "Phase 6 · Join Validation",
      publish_model_preview: "Phase 6 · Join Validation",
      model_review_policy: "Phase 6 · Risk Policy",
      await_model_approval: "Phase 6 · HITL Review",
      apply_model_decision: "Phase 6 · Resuming",
      generate_sql_assets: "Phase 7 · SQL Assets",
      validate_sql_assets: "Phase 7 · SQL Validation",
      package_workflow: "Phase 8 · Packaging",
      workflow_end: "Phase 8 · Completed",
    };
    return {
      label:
        (activeNode ? phaseByNode[activeNode.id] : undefined) ??
        "Workflow · Running",
      hitlRequired: false,
      tone: "active" as const,
    };
  }, [nodes, runId, runStatus]);
  const canCancelRun =
    runStatus === "queued" ||
    runStatus === "running" ||
    runStatus === "waiting_for_approval";

  return (
    <main className="min-h-screen bg-[#f6f8fa] text-[#1f2328]">
      <div className="mx-auto flex min-h-screen max-w-[1680px]">
        <aside className="sticky top-0 hidden h-screen w-[238px] shrink-0 border-r border-[#d0d7de] bg-white px-4 py-6 lg:flex lg:flex-col">
          <div className="flex items-center gap-3 px-2">
            <div className="flex size-9 items-center justify-center rounded-xl border border-[#d0d7de] bg-[#f6f8fa] text-[#1f2328]">
              <Boxes size={18} />
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#1f2328]">ModelCraft</p>
              <p className="mt-1 text-[11px] text-[#59636e]">Data Model Architect</p>
            </div>
          </div>
          <p className="mb-2 mt-9 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#656d76]">
            Workspace
          </p>
          <nav aria-label="Main navigation" className="space-y-1">
            {navigationItems.map((item) => {
              const Icon = item.icon;
              const isAvailable = Boolean(item.anchor);
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!isAvailable}
                  onClick={() => navigateTo(item)}
                  aria-current={activeNavigation === item.id ? "page" : undefined}
                  title={item.phase ? `Planned for ${item.phase}` : item.label}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-xs transition ${
                    activeNavigation === item.id
                      ? "bg-[#f6f8fa] font-medium text-[#1f2328]"
                      : isAvailable
                        ? "text-[#59636e] hover:bg-[#f6f8fa] hover:text-[#1f2328]"
                        : "cursor-not-allowed text-[#656d76]"
                  }`}
                >
                  <Icon size={15} />
                  <span className="flex-1">{item.label}</span>
                  {item.phase && <span className="text-[9px] text-[#656d76]">{item.phase}</span>}
                </button>
              );
            })}
          </nav>
          <div className="mt-auto rounded-xl border border-[#d0d7de] bg-white p-3">
            <p className="flex items-center gap-2 text-[10px] font-medium text-[#1a7f37]">
              <span className="size-1.5 rounded-full bg-[#1a7f37]" />
              Local demo workspace
            </p>
            <p className="mt-2 text-[10px] leading-4 text-[#59636e]">
              Synthetic Epicor-style data. No live ERP connection.
            </p>
          </div>
        </aside>

        <div className="min-w-0 flex-1 px-5 py-6 sm:px-8">
        <header className="sticky top-0 z-20 -mx-5 flex flex-wrap items-center justify-between gap-4 border-b border-[#d0d7de] bg-white/95 px-5 pb-5 pt-1 backdrop-blur sm:-mx-8 sm:px-8">
          <div className="flex items-center gap-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#59636e]">Workspace / Sample ERP</p>
              <h1 className="mt-1 text-lg font-semibold sm:text-xl">Agentic Data Model Architect</h1>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#aceebb] bg-[#dafbe1] px-3 py-1.5 text-xs text-[#1a7f37]">
              <span className="size-1.5 rounded-full bg-[#1a7f37]" />
              Sample ERP Mode · Local DuckDB
            </span>
            <button
              type="button"
              onClick={() => {
                const targetId = workflowPhaseState.hitlRequired
                  ? "approval-center"
                  : "workflow-runs";
                setActiveNavigation(
                  workflowPhaseState.hitlRequired ? "approvals" : "runs",
                );
                document
                  .getElementById(targetId)
                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              title={
                workflowPhaseState.hitlRequired
                  ? "Human-in-the-loop input required — click to review"
                  : "Current workflow phase"
              }
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                workflowPhaseState.hitlRequired
                  ? "animate-hitl-blink border-[#9a6700] bg-[#fff8c5] text-[#9a6700] hover:bg-[#fae17d]/70"
                  : workflowPhaseState.tone === "completed"
                    ? "border-[#aceebb] bg-[#dafbe1] text-[#1a7f37] hover:bg-[#aceebb]/60"
                    : workflowPhaseState.tone === "failed"
                      ? "border-[#ff8182]/60 bg-[#ffebe9] text-[#cf222e] hover:bg-[#ffcecb]"
                      : workflowPhaseState.tone === "active"
                        ? "border-[#1f2328] bg-[#1f2328] text-white hover:bg-[#09090b]"
                        : "border-[#d0d7de] bg-[#f6f8fa] text-[#59636e] hover:bg-[#eaeef2] hover:text-[#1f2328]"
              }`}
            >
              <span
                className={`size-1.5 rounded-full ${
                  workflowPhaseState.hitlRequired
                    ? "animate-ping bg-[#9a6700]"
                    : workflowPhaseState.tone === "completed"
                      ? "bg-[#1a7f37]"
                      : workflowPhaseState.tone === "failed"
                        ? "bg-[#cf222e]"
                        : workflowPhaseState.tone === "active"
                          ? "bg-white"
                          : "bg-[#8c959f]"
                }`}
              />
              <span>{workflowPhaseState.label}</span>
            </button>
            <div className="relative" ref={warningsMenuRef}>
              <button
                type="button"
                aria-label={`Model warnings and scope limits (${modelWarningItems.length})`}
                aria-expanded={warningsPanelOpen}
                onClick={() => setWarningsPanelOpen((open) => !open)}
                title="Model warnings and scope limits"
                className={`relative inline-flex size-8 items-center justify-center rounded-lg border text-xs font-bold transition ${
                  modelWarningItems.length > 0
                    ? "border-[#d4a72c]/60 bg-[#fff8c5] text-[#9a6700] hover:bg-[#fae17d]/60"
                    : "border-[#d0d7de] bg-white text-[#59636e] hover:bg-[#eaeef2] hover:text-[#1f2328]"
                }`}
              >
                <span>!</span>
                {modelWarningItems.length > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 inline-flex min-w-4 items-center justify-center rounded-full bg-[#1f2328] px-1 text-[9px] font-semibold leading-4 text-white">
                    {modelWarningItems.length}
                  </span>
                )}
              </button>
              {warningsPanelOpen && (
                <div
                  role="dialog"
                  aria-label="Model warnings and scope limits"
                  className="absolute right-0 top-full z-50 mt-2 w-[min(440px,calc(100vw-2rem))] rounded-xl border border-[#d0d7de] bg-white p-4 shadow-xl shadow-black/10"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[#d0d7de] pb-2.5">
                    <h3 className="flex items-center gap-2 text-xs font-semibold text-[#1f2328]">
                      <AlertTriangle size={14} className="text-[#9a6700]" />
                      Model warnings &amp; scope limits
                    </h3>
                    <button
                      type="button"
                      onClick={() => setWarningsPanelOpen(false)}
                      className="rounded-md border border-[#d0d7de] px-2 py-0.5 text-[10px] text-[#59636e] hover:bg-[#eaeef2] hover:text-[#1f2328]"
                    >
                      Close
                    </button>
                  </div>
                  {modelWarningItems.length === 0 ? (
                    <p className="mt-3 text-xs text-[#59636e]">
                      {dimensionalModel
                        ? "No model warnings or scope limits for the current run."
                        : "Start or load a workflow run to view model warnings and scope limits."}
                    </p>
                  ) : (
                    <ul className="mt-3 max-h-72 space-y-2 overflow-auto pr-1 text-[11px] leading-5 text-[#24292f]">
                      {modelWarningItems.map((item) => (
                        <li
                          key={item.id}
                          className="rounded-lg border border-[#d0d7de] bg-[#f6f8fa] px-3 py-2"
                        >
                          <span className="inline-block rounded border border-[#d4a72c]/50 bg-[#fff8c5] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#9a6700]">
                            {item.category}
                          </span>
                          <p className="mt-1 text-[11px] leading-4 text-[#24292f]">
                            {item.message}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
            <button
              aria-label="Refresh sample catalog"
              onClick={() => {
                setLoading(true);
                setError(null);
                void fetchCatalog();
              }}
              className="rounded-lg border border-[#d0d7de] p-2 text-[#59636e] transition hover:bg-[#eaeef2] hover:text-[#1f2328]"
            >
              <RefreshCw size={16} />
            </button>
          </div>
        </header>

        <section id="overview" className="scroll-mt-24 pt-7">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#59636e]">Overview</p>
              <h2 className="mt-2 text-2xl font-semibold">Procurement data workspace</h2>
              <p className="mt-2 text-sm text-[#59636e]">
                Inspect the sample ERP catalog and launch an observable discovery workflow.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => navigateTo(navigationItems[1])}
                className="rounded-lg border border-[#d0d7de] px-3 py-2.5 text-xs font-medium text-[#24292f] transition hover:bg-[#eaeef2]"
              >
                Configure sample scope
              </button>
              <button
                type="button"
                disabled={!catalog?.seeded || busy}
                onClick={() => void startRun()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#1f2328] px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-[#09090b] disabled:opacity-50"
              >
                <Play size={14} />
                Launch P1 Core demo
              </button>
            </div>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {[
              { label: "Sample tables", value: catalog?.seeded ? `${catalog.erp_table_count} + ${catalog.ice_table_count}` : "Not seeded", detail: "Erp + Ice schemas", icon: Database },
              { label: "Sample rows", value: catalog?.seeded ? (totalRows ?? 0).toLocaleString() : "—", detail: "Read from embedded DuckDB", icon: Table2 },
              { label: "Selected scope", value: `${selectedTableCount} tables`, detail: `${selectedTableRows.toLocaleString()} rows at current scope`, icon: Search },
              { label: "Pending approvals", value: String(pendingApprovals.length), detail: "Persisted high-risk reviews", icon: AlertTriangle },
              { label: "Recent runs", value: String(recentRuns.length), detail: recentRuns[0] ? `Latest: ${recentRuns[0].status}` : "No runs yet", icon: Activity },
            ].map((metric) => {
              const Icon = metric.icon;
              return (
                <div key={metric.label} className="rounded-xl border border-[#d0d7de] bg-white p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-[#59636e]">{metric.label}</p>
                    <Icon size={15} className="text-[#1f2328]" />
                  </div>
                  <p className="mt-3 text-xl font-semibold text-[#1f2328]">{metric.value}</p>
                  <p className="mt-1 text-[10px] text-[#59636e]">{metric.detail}</p>
                </div>
              );
            })}
          </div>

          <div className="mt-5 grid gap-4 xl:grid-cols-[1fr_1fr]">
            <div className="rounded-xl border border-[#d0d7de] bg-white p-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold">Recent projects</h3>
                  <p className="mt-1 text-[10px] text-[#59636e]">Persisted in the application metadata store</p>
                </div>
                <button type="button" onClick={() => navigateTo(navigationItems[1])} className="text-[10px] text-[#1f2328] hover:text-[#1f2328]">Manage scope</button>
              </div>
              <div className="mt-3 space-y-2">
                {projects.slice(0, 3).map((project) => (
                  <div key={project.id} className="flex items-center justify-between rounded-lg bg-[#f6f8fa] px-3 py-2">
                    <span className="truncate text-xs text-[#24292f]">{project.name}</span>
                    <span className="ml-3 text-[10px] text-[#656d76]">{new Date(project.created_at).toLocaleDateString()}</span>
                  </div>
                ))}
                {projects.length === 0 && <p className="py-2 text-xs text-[#656d76]">Projects appear here after you start a run.</p>}
              </div>
            </div>
            <div className="rounded-xl border border-[#d0d7de] bg-white p-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold">Recent workflow runs</h3>
                  <p className="mt-1 text-[10px] text-[#59636e]">Current run state from persisted backend records</p>
                </div>
                <button type="button" onClick={() => navigateTo(navigationItems[2])} className="text-[10px] text-[#1f2328] hover:text-[#1f2328]">View workflow</button>
              </div>
              <div className="mt-3 space-y-2">
                {recentRuns.slice(0, 3).map((run) => (
                  <button
                    type="button"
                    key={run.id}
                    onClick={() => void loadRun(run)}
                    className="flex w-full items-center justify-between rounded-lg bg-[#f6f8fa] px-3 py-2 text-left"
                  >
                    <span className="truncate font-mono text-[10px] text-[#59636e]">{run.id}</span>
                    <span className={`ml-3 text-[10px] capitalize ${
                      run.status === "completed" ? "text-[#1a7f37]" :
                      run.status === "failed" ? "text-[#cf222e]" :
                      run.status === "waiting_for_approval" ? "text-[#9a6700]" :
                      run.status === "cancelled" ? "text-[#59636e]" : "text-[#1f2328]"
                    }`}>{run.status.replaceAll("_", " ")}</span>
                  </button>
                ))}
                {recentRuns.length === 0 && <p className="py-2 text-xs text-[#656d76]">No workflow runs yet.</p>}
              </div>
            </div>
          </div>
        </section>

        <div id="projects-scope" className="mt-7 scroll-mt-24 grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(390px,0.85fr)]">
          <section className="space-y-6">
            <div className="rounded-2xl border border-[#d0d7de] bg-white p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#59636e]">
                    Sample ERP dataset
                  </p>
                  <h2 className="mt-2 text-xl font-semibold">Configure discovery scope</h2>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-[#59636e]">
                    Choose an Epicor-style sample scope. Profiling and workflow execution
                    run against local DuckDB; no external database connection is used.
                  </p>
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-[#d0d7de] bg-[#f6f8fa] px-3 py-2 text-xs">
                  <Database size={15} className="text-[#1f2328]" />
                  <span className={catalog?.seeded ? "text-[#1a7f37]" : "text-[#9a6700]"}>
                    {loading ? "Checking dataset" : catalog?.seeded ? "49 tables ready" : "Dataset not seeded"}
                  </span>
                </div>
              </div>

              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                {presetOptions.map((option) => (
                  <button
                    key={option.value}
                    onClick={() => setPreset(option.value)}
                    className={`rounded-xl border p-4 text-left transition ${
                      preset === option.value
                        ? "border-[#1f2328] bg-[#f6f8fa]"
                        : "border-[#d0d7de] bg-[#f6f8fa] hover:border-[#8c959f]"
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-[#1f2328]">{option.label}</span>
                      {preset === option.value && <Check size={16} className="text-[#1f2328]" />}
                    </span>
                    <span className="mt-1 block text-xs text-[#59636e]">{option.detail}</span>
                  </button>
                ))}
              </div>

              {preset === "custom" && (
                <div className="mt-4 max-h-56 overflow-auto rounded-xl border border-[#d0d7de] bg-[#f6f8fa] p-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    {catalog?.tables.map((table) => (
                      <label key={table.name} className="flex items-center gap-2 text-xs text-[#24292f]">
                        <input
                          type="checkbox"
                          checked={selectedTables.includes(table.name)}
                          onChange={(event) =>
                            setSelectedTables((current) =>
                              event.target.checked
                                ? [...current, table.name]
                                : current.filter((name) => name !== table.name),
                            )
                          }
                          className="accent-[#1f2328]"
                        />
                        Erp.{table.name}
                        <span className="ml-auto text-[#656d76]">P{table.priority}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-5 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
                <label className="block">
                  <span className="text-xs font-medium text-[#59636e]">Project name</span>
                  <input
                    value={projectName}
                    onChange={(event) => setProjectName(event.target.value)}
                    className="mt-2 w-full rounded-lg border border-[#d0d7de] bg-[#f6f8fa] px-3 py-2.5 text-sm outline-none transition focus:border-[#1f2328]"
                  />
                </label>
                <label className="flex items-center gap-2 pb-2 text-sm text-[#24292f]">
                  <input
                    type="checkbox"
                    checked={useIceMetadata}
                    onChange={(event) => setUseIceMetadata(event.target.checked)}
                    className="accent-[#1f2328]"
                  />
                  Enrich with Ice metadata
                </label>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#d0d7de] pt-5">
                <p className="text-xs text-[#59636e]">
                  Scope: <span className="text-[#24292f]">{selectedTableCount} Erp tables</span>
                  {catalog?.seeded && <> · {selectedTableRows.toLocaleString()} sample rows</>}
                </p>
                <div className="flex gap-2">
                  <button
                    disabled={busy}
                    onClick={() => void seedDataset()}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#d0d7de] px-3 py-2.5 text-xs font-medium text-[#24292f] transition hover:bg-[#eaeef2] disabled:opacity-50"
                  >
                    <RefreshCw size={14} />
                    {catalog?.seeded ? "Reseed sample data" : "Seed sample data"}
                  </button>
                  <button
                    disabled={busy || loading || !catalog?.seeded || !projectName.trim() || selectedTableCount === 0}
                    onClick={() => void startRun()}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#1f2328] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#09090b] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play size={14} />
                    Start discovery run
                  </button>
                </div>
              </div>
              {error && (
                <p role="alert" className="mt-4 flex items-center gap-2 text-xs text-[#cf222e]">
                  <CircleAlert size={14} />
                  {error}
                </p>
              )}
            </div>

            <div id="source-explorer" className="scroll-mt-24 rounded-2xl border border-[#d0d7de] bg-white p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#59636e]">
                    DuckDB source explorer
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">
                    Tables and profiles{" "}
                    <span className="text-[#59636e]">
                      · {filteredSourceTables.length} of {catalog?.tables.length ?? 47}
                    </span>
                  </h2>
                  <p className="mt-1 text-[10px] text-[#59636e]">
                    Profiles are exact DuckDB results persisted by the selected workflow run.
                  </p>
                </div>
                <span className="rounded-md border border-[#d0d7de] px-2 py-1 text-[11px] text-[#59636e]">
                  {runId ? `Run ${runId.slice(0, 8)} · ${runStatus ?? "loading"}` : "No discovery run"}
                </span>
              </div>
              <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                <label className="relative block sm:col-span-2 xl:col-span-1">
                  <span className="sr-only">Search source tables</span>
                  <Search size={14} className="absolute left-3 top-2.5 text-[#59636e]" />
                  <input
                    value={sourceSearch}
                    onChange={(event) => setSourceSearch(event.target.value)}
                    placeholder="Search tables or modules"
                    className="w-full rounded-lg border border-[#d0d7de] bg-[#f6f8fa] py-2 pl-9 pr-3 text-xs text-[#1f2328] outline-none focus:border-[#1f2328]"
                  />
                </label>
                <label>
                  <span className="sr-only">Filter by module</span>
                  <select
                    value={sourceModule}
                    onChange={(event) => setSourceModule(event.target.value)}
                    className="w-full rounded-lg border border-[#d0d7de] bg-[#f6f8fa] px-3 py-2 text-xs text-[#24292f]"
                  >
                    <option value="all">All modules</option>
                    {sourceModules.map((module) => <option key={module} value={module}>{module}</option>)}
                  </select>
                </label>
                <label>
                  <span className="sr-only">Filter by priority</span>
                  <select
                    value={sourcePriority}
                    onChange={(event) => setSourcePriority(event.target.value)}
                    className="w-full rounded-lg border border-[#d0d7de] bg-[#f6f8fa] px-3 py-2 text-xs text-[#24292f]"
                  >
                    <option value="all">All priorities</option>
                    <option value="1">Priority 1</option>
                    <option value="2">Priority 2</option>
                    <option value="3">Priority 3</option>
                  </select>
                </label>
                <label>
                  <span className="sr-only">Filter by classification</span>
                  <select
                    value={sourceClassification}
                    onChange={(event) => setSourceClassification(event.target.value)}
                    className="w-full rounded-lg border border-[#d0d7de] bg-[#f6f8fa] px-3 py-2 text-xs text-[#24292f]"
                  >
                    <option value="all">All classifications</option>
                    <option value="active_relevant">Active relevant</option>
                    <option value="empty_but_relevant">Empty but relevant</option>
                    <option value="possibly_irrelevant">Possibly irrelevant</option>
                    <option value="uncertain">Uncertain</option>
                  </select>
                </label>
              </div>
              <div className="mt-4 max-h-[360px] overflow-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-white text-[#59636e]">
                    <tr className="border-b border-[#d0d7de]">
                      <th className="py-2 font-medium">Table</th>
                      <th className="py-2 font-medium">Module</th>
                      <th className="py-2 font-medium">Priority</th>
                      <th className="py-2 font-medium">Classification</th>
                      <th className="py-2 text-right font-medium">Rows</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSourceTables.map((table) => {
                      const classification =
                        tableClassifications[table.name]?.classification;
                      const color =
                        classification === "active_relevant"
                          ? "text-[#1a7f37]"
                          : classification === "empty_but_relevant"
                            ? "text-[#9a6700]"
                            : classification
                              ? "text-[#24292f]"
                              : "text-[#656d76]";
                      return (
                        <tr
                          key={table.name}
                          className={`border-b border-[#eaeef2] text-[#24292f] ${selectedSourceTable === table.name ? "bg-[#eaeef2]" : ""}`}
                        >
                          <td className="py-2.5 font-mono">
                            <button
                              type="button"
                              aria-label={`Inspect Erp.${table.name}`}
                              onClick={() =>
                                {
                                  setInspectorSelection(null);
                                  setSelectedSourceTable((current) =>
                                    current === table.name ? null : table.name,
                                  );
                                }
                              }
                              className="text-left hover:text-[#1f2328]"
                            >
                              Erp.{table.name}
                            </button>
                          </td>
                          <td className="py-2.5 text-[#59636e]">{table.module}</td>
                          <td className="py-2.5">
                            <span className="rounded bg-[#eaeef2] px-1.5 py-1 text-[10px] text-[#59636e]">
                              P{table.priority}
                            </span>
                          </td>
                          <td className={`py-2.5 text-[10px] ${color}`}>
                            {classification?.replaceAll("_", " ") ?? "Not profiled"}
                          </td>
                          <td className="py-2.5 text-right tabular-nums text-[#59636e]">
                            {(tableProfiles[table.name]?.row_count ?? table.row_count)?.toLocaleString() ?? "—"}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredSourceTables.length === 0 && (
                      <tr>
                        <td className="py-5 text-center text-[#59636e]" colSpan={5}>
                          {catalog ? "No tables match these filters." : loading ? "Loading source catalog…" : "No catalog available."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {selectedSourceTable && selectedSourceCatalog && (
                <aside
                  aria-label={`Details for Erp.${selectedSourceTable}`}
                  className={`fixed bottom-4 right-4 top-4 z-40 flex flex-col overflow-y-auto rounded-2xl border border-[#d0d7de] bg-white p-5 shadow-2xl shadow-black/15 ${
                    sourceDrawerTab === "raw"
                      ? "w-[min(860px,calc(100vw-2rem))]"
                      : "w-[min(680px,calc(100vw-2rem))]"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-mono text-sm font-semibold text-[#1f2328]">
                        Erp.{selectedSourceTable}
                      </h3>
                      <p className="mt-1 text-xs text-[#59636e]">
                        {selectedSourceDescription}
                      </p>
                      <p className="mt-1 text-[10px] text-[#656d76]">
                        Grain: {selectedSourceMetadata?.grain_hint ?? selectedSourceCatalog.grain}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedSourceTable(null)}
                      aria-label="Close table details"
                      className="rounded-md border border-[#d0d7de] px-2 py-1 text-[10px] text-[#59636e] hover:bg-[#eaeef2]"
                    >
                      Close
                    </button>
                  </div>
                  {selectedSourceMetadata?.declared_constraints && (
                    <div className="mt-3 flex flex-wrap gap-2 text-[10px]">
                      {[
                        ...selectedSourceMetadata.declared_constraints.primary_keys.map((item) => `PK ${item.columns.join(" + ")}`),
                        ...selectedSourceMetadata.declared_constraints.unique_constraints.map((item) => `UNIQUE ${item.columns.join(" + ")}`),
                        ...selectedSourceMetadata.declared_constraints.foreign_keys.map((item) => `FK ${item.columns.join(" + ")} → ${item.referenced_table}`),
                      ].map((constraint) => (
                        <span key={constraint} className="rounded border border-[#d0d7de] px-2 py-1 text-[#59636e]">{constraint}</span>
                      ))}
                      {Object.values(selectedSourceMetadata.declared_constraints).every((items) => items.length === 0) && (
                        <span className="text-[#656d76]">No declared PK, FK, or UNIQUE constraints in DuckDB.</span>
                      )}
                    </div>
                  )}
                  <div className="mt-4 flex items-center gap-2 border-b border-[#d0d7de] pb-2">
                    <button
                      type="button"
                      onClick={() => setSourceDrawerTab("raw")}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        sourceDrawerTab === "raw"
                          ? "bg-[#1f2328] text-white"
                          : "text-[#59636e] hover:bg-[#eaeef2] hover:text-[#1f2328]"
                      }`}
                    >
                      Raw data
                      {selectedSourceCatalog.row_count !== null && (
                        <span className={`ml-1.5 text-[10px] ${sourceDrawerTab === "raw" ? "text-white/75" : "text-[#59636e]"}`}>
                          ({selectedSourceCatalog.row_count.toLocaleString()})
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSourceDrawerTab("profile")}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        sourceDrawerTab === "profile"
                          ? "bg-[#1f2328] text-white"
                          : "text-[#59636e] hover:bg-[#eaeef2] hover:text-[#1f2328]"
                      }`}
                    >
                      Column profile
                    </button>
                  </div>
                  {sourceDrawerTab === "raw" ? (
                    <div className="mt-4">
                      <PaginatedDataPreview
                        key={`source-${selectedSourceTable}`}
                        fetchUrlBase={`${API_BASE_URL}/api/sample-erp/tables/${encodeURIComponent(selectedSourceTable)}/rows`}
                        refreshToken={catalogRefreshToken}
                        emptyMessage={`Erp.${selectedSourceTable} is an empty relevant table (0 rows).`}
                        maxHeightClassName="max-h-[calc(100vh-18rem)]"
                        ariaLabel={`Raw rows for Erp.${selectedSourceTable}`}
                      />
                    </div>
                  ) : !selectedSourceProfile ? (
                    <p className="mt-4 rounded-lg border border-dashed border-[#d0d7de] p-3 text-xs text-[#59636e]">
                      {runId ? "This table is outside the current run's scope or its profile is still being generated." : "Start a discovery run to generate persisted DuckDB profiles for the selected scope."}
                    </p>
                  ) : (
                    <>
                      <div className="mt-3 flex flex-wrap gap-3 text-[10px] text-[#59636e]">
                        <span>{selectedSourceProfile.row_count.toLocaleString()} rows</span>
                        <span>{selectedSourceProfile.columns.length} columns</span>
                        <span>{selectedSourceProfile.duplicate_row_count.toLocaleString()} duplicate rows</span>
                        <span className={
                          selectedSourceClassification === "active_relevant"
                            ? "text-[#1a7f37]"
                            : selectedSourceClassification === "empty_but_relevant"
                              ? "text-[#9a6700]"
                              : "text-[#24292f]"
                        }>
                          {selectedSourceClassification?.replaceAll("_", " ") ?? "Classification pending"}
                        </span>
                      </div>
                      <div className="mt-3 max-h-[360px] overflow-auto rounded-lg border border-[#d8dee4]">
                        <table className="w-full border-collapse text-left text-[10px]">
                          <thead className="sticky top-0 bg-white text-[#59636e]">
                            <tr className="border-b border-[#d0d7de]">
                              <th className="px-2 py-2">Column</th>
                              <th className="px-2 py-2">Type</th>
                              <th className="px-2 py-2 text-right">Nulls</th>
                              <th className="px-2 py-2 text-right">Distinct</th>
                              <th className="px-2 py-2 text-right">Duplicates</th>
                              <th className="px-2 py-2">Min / max</th>
                              <th className="px-2 py-2">Sample values</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selectedSourceProfile.columns.map((column) => {
                              const description = selectedSourceMetadata?.column_descriptions?.find(
                                (item) => item.column === column.name,
                              );
                              return (
                                <tr key={column.name} className="border-b border-[#eaeef2] align-top text-[#24292f]">
                                  <td className="px-2 py-2">
                                    <span className="font-mono">{column.name}</span>
                                    {description?.system_column && <span className="ml-1 text-[9px] text-[#656d76]">system</span>}
                                    {column.observed_unique && <span className="ml-1 text-[9px] text-[#1a7f37]">observed unique</span>}
                                    {description?.declared_key_hint && <span className="ml-1 text-[9px] text-[#1f2328]">Ice key hint</span>}
                                    {description?.description && <span className="mt-1 block max-w-48 text-[9px] leading-4 text-[#656d76]">{description.description}</span>}
                                  </td>
                                  <td className="px-2 py-2 text-[#59636e]">{column.data_type}{column.is_nullable ? " · nullable" : ""}</td>
                                  <td className="px-2 py-2 text-right tabular-nums">{column.null_count.toLocaleString()} · {column.null_percent}%</td>
                                  <td className="px-2 py-2 text-right tabular-nums">{column.distinct_count.toLocaleString()}</td>
                                  <td className="px-2 py-2 text-right tabular-nums">{column.duplicate_count.toLocaleString()}</td>
                                  <td className="max-w-36 break-all px-2 py-2 text-[#59636e]">
                                    {column.min_value === null ? "—" : String(column.min_value)}
                                    {" / "}
                                    {column.max_value === null ? "—" : String(column.max_value)}
                                  </td>
                                  <td className="max-w-48 break-all px-2 py-2 text-[#59636e]">
                                    {column.sample_values.map(String).join(", ") || "—"}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </aside>
              )}
            </div>
            <section
              id="keys-relationships"
              className="scroll-mt-24 rounded-2xl border border-[#d0d7de] bg-white p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#59636e]">
                    Phase 4 · deterministic DuckDB analysis
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Keys &amp; relationships</h2>
                  <p className="mt-1 max-w-2xl text-[10px] leading-5 text-[#59636e]">
                    Candidate keys are tested with grouped SQL and null counts. Relationship
                    edges are shown only after value overlap is verified against the sample.
                  </p>
                </div>
                <span className="rounded-md border border-[#d0d7de] px-2 py-1 text-[11px] text-[#59636e]">
                  {candidateKeyTables && Object.keys(candidateKeyTables).length
                    ? `${Object.keys(candidateKeyTables).length} tables analyzed`
                    : "Run-backed analysis"}
                </span>
              </div>

              <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                <label>
                  <span className="sr-only">Filter relationships by module</span>
                  <select
                    aria-label="Filter relationships by module"
                    value={relationshipModule}
                    onChange={(event) => setRelationshipModule(event.target.value)}
                    className="w-full rounded-lg border border-[#d0d7de] bg-[#f6f8fa] px-3 py-2 text-xs text-[#24292f]"
                  >
                    <option value="all">All modules</option>
                    {relationshipModules.map((module) => (
                      <option key={module} value={module}>{module}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="sr-only">Filter relationships by priority</span>
                  <select
                    aria-label="Filter relationships by priority"
                    value={relationshipPriority}
                    onChange={(event) => setRelationshipPriority(event.target.value)}
                    className="w-full rounded-lg border border-[#d0d7de] bg-[#f6f8fa] px-3 py-2 text-xs text-[#24292f]"
                  >
                    <option value="all">All priorities</option>
                    <option value="1">Priority 1</option>
                    <option value="2">Priority 2</option>
                    <option value="3">Priority 3</option>
                  </select>
                </label>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-3">
                  <p className="text-[10px] text-[#59636e]">Verified relationships</p>
                  <p className="mt-1 text-lg font-semibold text-[#1f2328]">
                    {relationshipGraph?.summary.confirmed_relationships ?? "—"}
                  </p>
                </div>
                <div className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-3">
                  <p className="text-[10px] text-[#59636e]">PODetail rows without PORel</p>
                  <p className="mt-1 text-lg font-semibold text-[#9a6700]">
                    {relationshipSummary?.missing_porrel_parent_rows ?? "—"}
                  </p>
                  <p className="mt-1 text-[9px] text-[#656d76]">
                    {relationshipSummary?.missing_porrel_status ?? "not analyzed"}
                  </p>
                </div>
                <div className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-3">
                  <p className="text-[10px] text-[#59636e]">Orphan RcvDtl → PODetail</p>
                  <p className="mt-1 text-lg font-semibold text-[#cf222e]">
                    {relationshipSummary?.orphan_records_by_child_table.RcvDtl ?? "—"}
                  </p>
                  <p className="mt-1 text-[9px] text-[#656d76]">
                    {relationshipSummary?.orphan_analysis_status_by_child_table.RcvDtl ?? "not analyzed"}
                  </p>
                </div>
                <div className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-3">
                  <p className="text-[10px] text-[#59636e]">Orphan APInvDtl → PODetail</p>
                  <p className="mt-1 text-lg font-semibold text-[#cf222e]">
                    {relationshipSummary?.orphan_records_by_child_table.APInvDtl ?? "—"}
                  </p>
                  <p className="mt-1 text-[9px] text-[#656d76]">
                    {relationshipSummary?.orphan_analysis_status_by_child_table.APInvDtl ?? "not analyzed"}
                  </p>
                </div>
              </div>

              {!runId ? (
                <p className="mt-4 rounded-lg border border-dashed border-[#d0d7de] px-3 py-5 text-center text-xs text-[#59636e]">
                  Start a discovery run to generate candidate-key and relationship evidence.
                </p>
              ) : (
                <>
                  <div className="mt-5">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#1f2328]">Candidate keys</h3>
                      <p className="text-[10px] text-[#59636e]">
                        Declared constraints, observed unique values, and minimal business keys remain distinct.
                      </p>
                    </div>
                    <div className="space-y-2">
                      {filteredCandidateKeyTables.map((table) => (
                        <details
                          key={table.name}
                          className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] px-3 py-2.5"
                        >
                          <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs text-[#24292f]">
                            <span className="font-mono">Erp.{table.name}</span>
                            <span className="rounded bg-[#eaeef2] px-1.5 py-1 text-[9px] text-[#59636e]">
                              P{table.priority} · {table.module}
                            </span>
                            <span className="ml-auto text-[10px] text-[#59636e]">
                              {table.business_keys.length} minimal business key{table.business_keys.length === 1 ? "" : "s"}
                            </span>
                          </summary>
                          <div className="mt-3 space-y-3 border-t border-[#d8dee4] pt-3">
                            <div>
                              <p className="mb-1 text-[10px] font-medium text-[#59636e]">Minimal SQL-verified business keys</p>
                              {table.business_keys.length ? (
                                <div className="space-y-1">
                                  {table.business_keys.map((key) => (
                                    <div key={key.columns.join("+")} className="rounded bg-[#dafbe1]/60 px-2 py-1.5 text-[10px]">
                                      <span className="font-mono text-[#1a7f37]">{key.columns.join(" + ")}</span>
                                      <span className="ml-2 text-[#59636e]">{key.row_count.toLocaleString()} rows · {key.duplicate_count} duplicates · {key.null_count} nulls</span>
                                      <p className="mt-1 leading-4 text-[#59636e]">{key.rationale}</p>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-[10px] text-[#59636e]">No minimal business key was verified within the configured search bounds.</p>
                              )}
                            </div>
                            <p className="text-[10px] text-[#59636e]">
                              Declared database keys: {[
                                ...table.declared_database_keys.primary_keys.map((key) => `PK ${key.columns.join(" + ")}`),
                                ...table.declared_database_keys.unique_constraints.map((key) => `UNIQUE ${key.columns.join(" + ")}`),
                              ].join(" · ") || "none"}
                              {" · "}Observed unique columns: {table.observed_unique_columns.map((column) => `${column.column}${column.is_system_column ? " (system)" : ""}`).join(", ") || "none"}
                            </p>
                            <details>
                              <summary className="cursor-pointer text-[10px] text-[#1f2328]">
                                SQL evidence · {table.sql_evidence.length} bounded candidates tested
                              </summary>
                              <div className="mt-2 max-h-72 space-y-2 overflow-auto">
                                {table.sql_evidence
                                  .filter((item) => item.outcome !== "rejected_duplicates" || item.columns.length === 1)
                                  .map((item, index) => (
                                    <details key={`${item.outcome}-${item.columns.join("+")}-${index}`} className="rounded border border-[#d8dee4] p-2">
                                      <summary className="cursor-pointer text-[9px] text-[#59636e]">
                                        {item.columns.join(" + ")} · {item.outcome.replaceAll("_", " ")} · {item.duplicate_count} duplicate rows · {item.null_count} null rows
                                        {item.minimal_subset ? ` · minimal subset: ${item.minimal_subset.join(" + ")}` : ""}
                                      </summary>
                                      <p className="mt-2 text-[9px] leading-4 text-[#59636e]">{item.rationale}</p>
                                      <pre className="mt-2 overflow-auto whitespace-pre-wrap break-all rounded bg-[#f6f8fa] p-2 text-[9px] leading-4 text-[#59636e]">{item.uniqueness_sql}{"\n"}{item.null_sql}</pre>
                                    </details>
                                  ))}
                              </div>
                            </details>
                          </div>
                        </details>
                      ))}
                      {filteredCandidateKeyTables.length === 0 && (
                        <p className="rounded-lg border border-dashed border-[#d0d7de] px-3 py-5 text-center text-xs text-[#59636e]">
                          Candidate-key evidence is loading or no tables match these filters.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-6">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#1f2328]">Verified relationship graph</h3>
                      <span className="text-[10px] text-[#59636e]">
                        {filteredRelationships.length} verified edges · unmatched name candidates are excluded
                      </span>
                    </div>
                    {filteredRelationships.length ? (
                      <div className="h-[420px] overflow-hidden rounded-lg border border-[#d8dee4] bg-[#f6f8fa]">
                        <ReactFlow
                          nodes={relationshipFlowNodes}
                          edges={relationshipFlowEdges}
                          fitView
                          minZoom={0.25}
                          maxZoom={1.5}
                          nodesDraggable={false}
                          nodesConnectable={false}
                          elementsSelectable
                        >
                          <Background color="#d0d7de" gap={20} />
                          <Controls />
                          <MiniMap
                            pannable
                            zoomable
                            nodeColor={() => "#1f2328"}
                            maskColor="rgb(246 248 250 / 75%)"
                          />
                        </ReactFlow>
                      </div>
                    ) : (
                      <p className="rounded-lg border border-dashed border-[#d0d7de] px-3 py-5 text-center text-xs text-[#59636e]">
                        Relationship graph is loading or no verified edge matches these filters.
                      </p>
                    )}
                    <div className="mt-3 space-y-2">
                      {filteredRelationships.map((relationship) => {
                        const completeness = relationshipCompleteness[relationship.id];
                        return (
                          <details key={relationship.id} className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] px-3 py-2.5">
                            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-[10px] text-[#24292f]">
                              <span className="font-mono">{relationship.parent_table} → {relationship.child_table}</span>
                              <span className="rounded bg-[#f6f8fa] px-1.5 py-1 text-[#1f2328]">{relationship.cardinality} · {relationship.referential_match_percent}% match</span>
                              <span className="ml-auto text-[#59636e]">{completeness?.optionality ?? "loading"} · {relationship.confidence} confidence</span>
                            </summary>
                            <div className="mt-2 grid gap-2 border-t border-[#d8dee4] pt-2 text-[9px] text-[#59636e] sm:grid-cols-2 xl:grid-cols-4">
                              <span>Join columns: <span className="font-mono text-[#24292f]">{relationship.columns.join(" + ")}</span></span>
                              <span>Matching child rows: {relationship.evidence.matching_child_rows.toLocaleString()}</span>
                              <span>Parent rows without child: {relationship.evidence.parent_without_children.toLocaleString()}</span>
                              <span>Orphan child rows: {relationship.evidence.orphan_child_rows.toLocaleString()}</span>
                              <span>Incomplete references: {relationship.evidence.incomplete_reference_rows.toLocaleString()}</span>
                              <span>Duplicate child rows per parent: {relationship.evidence.duplicate_child_rows.toLocaleString()}</span>
                              {completeness && <span className="sm:col-span-2 xl:col-span-4">{completeness.safe_strategy}</span>}
                            </div>
                            <details className="mt-2">
                              <summary className="cursor-pointer text-[9px] text-[#1f2328]">SQL overlap and cardinality evidence</summary>
                              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-[#f6f8fa] p-2 text-[9px] leading-4 text-[#59636e]">{relationship.evidence.sql}</pre>
                            </details>
                          </details>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </section>
            <section
              id="dimensional-models"
              className="scroll-mt-24 rounded-2xl border border-[#d0d7de] bg-white p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#59636e]">
                    Phase 5 · deterministic grain and model proposal
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Dimensional model workspace</h2>
                  <p className="mt-1 max-w-2xl text-[10px] leading-5 text-[#59636e]">
                    Fact processes stay at their verified source grains. Dimension lookups
                    use verified many-to-one paths; warehouse objects are proposals, not
                    materialized tables.
                  </p>
                </div>
                <span className="rounded-md border border-[#d0d7de] px-2 py-1 text-[11px] text-[#59636e]">
                  {dimensionalModel
                    ? `${dimensionalModel.summary.fact_count} facts · ${dimensionalModel.summary.dimension_count} dimensions`
                    : "Run-backed model"}
                </span>
              </div>

              {!runId ? (
                <p className="mt-4 rounded-lg border border-dashed border-[#d0d7de] px-3 py-5 text-center text-xs text-[#59636e]">
                  Start a discovery run to classify source grains and design the dimensional model.
                </p>
              ) : !dimensionalModel ? (
                <p className="mt-4 rounded-lg border border-dashed border-[#d0d7de] px-3 py-5 text-center text-xs text-[#59636e]">
                  The model artifacts are being loaded or were not produced by this run.
                </p>
              ) : (
                <>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <div className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-3">
                      <p className="text-[10px] text-[#59636e]">Separate fact processes</p>
                      <p className="mt-1 text-lg font-semibold text-[#1f2328]">
                        {dimensionalModel.summary.fact_count}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-3">
                      <p className="text-[10px] text-[#59636e]">Conformed dimensions</p>
                      <p className="mt-1 text-lg font-semibold text-[#1a7f37]">
                        {dimensionalModel.summary.dimension_count}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-3">
                      <p className="text-[10px] text-[#59636e]">Role-playing date roles</p>
                      <p className="mt-1 text-lg font-semibold text-[#1f2328]">
                        {dimensionalModel.summary.role_playing_date_count}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWarningsPanelOpen(true)}
                      className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-3 text-left transition hover:border-[#8c959f]"
                    >
                      <p className="text-[10px] text-[#59636e]">Model warnings</p>
                      <p className={`mt-1 text-lg font-semibold ${
                        dimensionalModel.summary.warning_count ? "text-[#9a6700]" : "text-[#1a7f37]"
                      }`}>
                        {dimensionalModel.summary.warning_count}
                      </p>
                    </button>
                  </div>

                  <div className="mt-5">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#1f2328]">Fact constellation</h3>
                      <span className="text-[10px] text-[#59636e]">
                        Black-bordered white nodes: facts · gray-bordered nodes: dimensions · edges: roles
                      </span>
                    </div>
                    {modelFlowNodes.length ? (
                      <div className="h-[540px] overflow-hidden rounded-lg border border-[#d8dee4] bg-[#f6f8fa]">
                        <ReactFlow
                          nodes={modelFlowNodes}
                          edges={modelFlowEdges}
                          fitView
                          fitViewOptions={{ padding: 0.16 }}
                          minZoom={0.25}
                          maxZoom={1.5}
                          nodesDraggable={false}
                          nodesConnectable={false}
                          elementsSelectable
                        >
                          <Background color="#d0d7de" gap={20} />
                          <Controls />
                          <MiniMap
                            pannable
                            zoomable
                            nodeColor={(node) =>
                              (node.data as ModelCanvasNodeData).kind === "fact"
                                ? "#1f2328"
                                : "#8c959f"
                            }
                            maskColor="rgb(246 248 250 / 75%)"
                          />
                        </ReactFlow>
                      </div>
                    ) : (
                      <p className="rounded-lg border border-dashed border-[#d0d7de] px-3 py-5 text-center text-xs text-[#59636e]">
                        No in-scope fact and dimension relationships were verified.
                      </p>
                    )}
                  </div>

                  <div className="mt-5 grid gap-4 xl:grid-cols-2">
                    <div>
                      <h3 className="mb-2 text-sm font-semibold text-[#1f2328]">Fact tables</h3>
                      <div className="space-y-2">
                        {dimensionalModel.facts.map((fact) => (
                          <details
                            key={fact.name}
                            className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] px-3 py-2.5"
                          >
                            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs text-[#24292f]">
                              <span className="font-mono">{fact.name}</span>
                              <span className="rounded bg-[#f6f8fa] px-1.5 py-1 text-[9px] text-[#1f2328]">
                                Erp.{fact.source_table}
                              </span>
                              <span className="ml-auto text-[9px] text-[#59636e]">
                                {fact.grain_verified ? "verified grain" : "grain needs review"}
                              </span>
                            </summary>
                            <div className="mt-3 space-y-3 border-t border-[#d8dee4] pt-3 text-[10px]">
                              <p className="leading-5 text-[#24292f]">
                                <span className="text-[#59636e]">Grain: </span>
                                {fact.grain ?? "No metadata grain hint"}
                                {" · "}
                                <span className="font-mono text-[#59636e]">
                                  {fact.source_business_key_columns?.join(" + ") || "No verified business key"}
                                </span>
                              </p>
                              <p className="leading-5 text-[#59636e]">
                                <span className="text-[#59636e]">Surrogate key: </span>
                                <span className="font-mono">{fact.surrogate_key.name}</span>
                                {" · "}
                                {fact.surrogate_key.generation}
                              </p>
                              <div>
                                <p className="mb-1 text-[#59636e]">Measures</p>
                                <div className="flex flex-wrap gap-1.5">
                                  {fact.measures.map((measure) => (
                                    <span
                                      key={measure.name}
                                      className="rounded bg-[#f6f8fa] px-2 py-1 text-[#24292f]"
                                    >
                                      {measure.name} · {measure.aggregation}
                                      {measure.source_column ? ` · ${measure.source_column}` : ""}
                                    </span>
                                  ))}
                                </div>
                              </div>
                              <p className="leading-5 text-[#59636e]">
                                <span className="text-[#59636e]">Dimensions: </span>
                                {fact.dimensions.map((dimension) =>
                                  `${dimension.name} (${dimension.role})`,
                                ).join(" · ") || "No verified dimension lookup in scope"}
                              </p>
                              {fact.degenerate_dimensions.length > 0 && (
                                <p className="text-[#59636e]">
                                  Degenerate attributes: <span className="font-mono">{fact.degenerate_dimensions.join(", ")}</span>
                                </p>
                              )}
                              {fact.optional_child_findings.length > 0 && (
                                <div className="rounded border border-[#d4a72c]/40 bg-[#fff8c5]/60 p-2 text-[#59636e]">
                                  <p className="mb-1 font-medium text-[#9a6700]">Optional child findings</p>
                                  {fact.optional_child_findings.map((child) => (
                                    <p key={child.child_table} className="leading-5">
                                      {child.child_table}: {child.optionality} · {child.parent_without_children.toLocaleString()} parent rows without children · {child.orphan_child_rows.toLocaleString()} orphans
                                    </p>
                                  ))}
                                  <p className="mt-1 leading-5">{fact.preservation_policy}</p>
                                </div>
                              )}
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <details className="flex-1">
                                  <summary className="cursor-pointer text-[#1f2328]">Source-to-target lineage</summary>
                                  <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded bg-[#f6f8fa] p-2 text-[9px] leading-4 text-[#59636e]">
                                    {JSON.stringify(fact.source_to_target_lineage, null, 2)}
                                  </pre>
                                </details>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedPreviewModelTable(fact.name);
                                    modelPreviewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                                  }}
                                  className="rounded-md border border-[#1f2328]/30 bg-[#f6f8fa] px-2.5 py-1 text-[10px] font-medium text-[#1f2328] hover:bg-[#09090b]"
                                >
                                  Preview sample data
                                </button>
                              </div>
                            </div>
                          </details>
                        ))}
                      </div>
                    </div>
                    <div>
                      <h3 className="mb-2 text-sm font-semibold text-[#1f2328]">Conformed dimensions</h3>
                      <div className="space-y-2">
                        {dimensionalModel.dimensions.map((dimension) => (
                          <details
                            key={dimension.name}
                            className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] px-3 py-2.5"
                          >
                            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs text-[#24292f]">
                              <span className="font-mono">{dimension.name}</span>
                              <span className="rounded bg-[#dafbe1] px-1.5 py-1 text-[9px] text-[#1a7f37]">
                                {dimension.source_table ? `Erp.${dimension.source_table}` : "Generated calendar"}
                              </span>
                              <span className="ml-auto text-[9px] text-[#59636e]">{dimension.scd_strategy}</span>
                            </summary>
                            <div className="mt-3 space-y-2 border-t border-[#d8dee4] pt-3 text-[10px] leading-5 text-[#59636e]">
                              <p>
                                <span className="text-[#59636e]">Business key: </span>
                                <span className="font-mono">{dimension.business_key_columns.join(" + ") || "Generated"}</span>
                                {" · "}
                                <span className="text-[#59636e]">Surrogate: </span>
                                <span className="font-mono">{dimension.surrogate_key.name}</span>
                              </p>
                              <p>
                                <span className="text-[#59636e]">SCD attributes: </span>
                                {dimension.scd_attributes.join(", ") || "Generated calendar attributes"}
                              </p>
                              {dimension.role_playing_roles?.map((role) => (
                                <p key={`${role.fact_name}-${role.role}`} className="text-[#1f2328]">
                                  {role.label}: {role.fact_name} ← {role.source_table}.{role.source_column}
                                </p>
                              ))}
                              <div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedPreviewModelTable(dimension.name);
                                    modelPreviewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                                  }}
                                  className="rounded-md border border-[#aceebb] bg-[#dafbe1] px-2.5 py-1 text-[10px] font-medium text-[#1a7f37] hover:bg-[#1a7f37]/20"
                                >
                                  Preview sample data
                                </button>
                              </div>
                            </div>
                          </details>
                        ))}
                      </div>
                    </div>
                  </div>

                  {modelArtifact && activePreviewModelTable && (
                    <div
                      id="model-data-preview"
                      ref={modelPreviewRef}
                      className="mt-5 scroll-mt-24 rounded-lg border border-[#d0d7de] bg-[#f6f8fa] p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="text-sm font-semibold text-[#1f2328]">
                            Modelled table sample data
                          </h3>
                          <p className="mt-1 text-[10px] text-[#59636e]">
                            {activePreviewModelMeta?.kind === "fact" ? "Fact" : "Dimension"}:{" "}
                            <span className="font-mono text-[#1f2328]">{activePreviewModelTable}</span>
                            {activePreviewModelMeta?.sourceTable
                              ? ` · Source Erp.${activePreviewModelMeta.sourceTable}`
                              : " · Generated calendar"}
                            {activePreviewModelMeta?.grain
                              ? ` · ${activePreviewModelMeta.grain}`
                              : ""}
                          </p>
                        </div>
                        <label className="flex items-center gap-2 text-[10px] text-[#59636e]">
                          <span>Table</span>
                          <select
                            aria-label="Select modelled table to preview"
                            value={activePreviewModelTable}
                            onChange={(event) => setSelectedPreviewModelTable(event.target.value)}
                            className="rounded-md border border-[#d0d7de] bg-white px-2.5 py-1.5 font-mono text-xs text-[#1f2328] outline-none focus:border-[#1f2328]"
                          >
                            <optgroup label="Fact tables">
                              {dimensionalModel.facts.map((fact) => (
                                <option key={fact.name} value={fact.name}>
                                  {fact.name}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="Dimensions">
                              {dimensionalModel.dimensions.map((dimension) => (
                                <option key={dimension.name} value={dimension.name}>
                                  {dimension.name}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </label>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {modelPreviewTables.map((table) => {
                          const isSelected = table.name === activePreviewModelTable;
                          return (
                            <button
                              key={table.name}
                              type="button"
                              onClick={() => setSelectedPreviewModelTable(table.name)}
                              className={`rounded-md border px-2 py-1 font-mono text-[10px] transition ${
                                isSelected
                                  ? "border-[#1f2328] bg-[#1f2328] text-white"
                                  : "border-[#d0d7de] bg-white text-[#59636e] hover:border-[#8c959f] hover:text-[#1f2328]"
                              }`}
                            >
                              {table.name}
                            </button>
                          );
                        })}
                      </div>
                      <div className="mt-4">
                        <PaginatedDataPreview
                          key={`model-${modelArtifact.id}-${activePreviewModelTable}`}
                          fetchUrlBase={`${API_BASE_URL}/api/models/${modelArtifact.id}/tables/${encodeURIComponent(activePreviewModelTable)}/preview`}
                          refreshToken={catalogRefreshToken}
                          emptyMessage={`No preview rows available for ${activePreviewModelTable}.`}
                          maxHeightClassName="max-h-[420px]"
                          ariaLabel={`Sample rows for ${activePreviewModelTable}`}
                        />
                      </div>
                    </div>
                  )}

                  <div className="mt-5 rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-3">
                    <h3 className="text-sm font-semibold text-[#1f2328]">Common-grain reconciliation</h3>
                    <p className="mt-2 text-[10px] leading-5 text-[#59636e]">
                      {dimensionalModel.common_grain_reconciliation.strategy}
                    </p>
                    {dimensionalModel.common_grain_reconciliation.fact_sources.length > 0 && (
                      <p className="mt-2 font-mono text-[9px] text-[#59636e]">
                        Target grain: {dimensionalModel.common_grain_reconciliation.key_columns.join(" + ")}
                        {" · "}
                        {dimensionalModel.common_grain_reconciliation.fact_sources.map((source) => source.fact_name).join(" · ")}
                      </p>
                    )}
                    <p className="mt-2 text-[9px] text-[#59636e]">
                      No child rows are synthesized · bridge tables proposed: 0 · model status: design only
                    </p>
                  </div>

                  {tableGrains && (
                    <details className="mt-5 rounded-lg border border-[#d8dee4] bg-[#f6f8fa] px-3 py-2.5">
                      <summary className="cursor-pointer text-xs font-semibold text-[#1f2328]">
                        Source grain evidence · {tableGrains.summary.verified_grains}/{tableGrains.summary.tables_classified} verified
                      </summary>
                      <div className="mt-3 max-h-80 overflow-auto">
                        <table className="w-full border-collapse text-left text-[9px]">
                          <thead className="sticky top-0 bg-[#f6f8fa] text-[#59636e]">
                            <tr>
                              <th className="px-2 py-2">Source table</th>
                              <th className="px-2 py-2">Declared grain</th>
                              <th className="px-2 py-2">SQL-verified key</th>
                              <th className="px-2 py-2">Confidence</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tableGrains.tables.map((table) => (
                              <tr key={table.name} className="border-t border-[#eaeef2] text-[#59636e]">
                                <td className="px-2 py-2 font-mono">{table.name}</td>
                                <td className="px-2 py-2">{table.grain ?? "—"}</td>
                                <td className="px-2 py-2 font-mono">{table.business_key?.join(" + ") ?? "Unverified"}</td>
                                <td className="px-2 py-2">{table.confidence}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  )}
                </>
              )}
            </section>
            <section
              id="approval-center"
              className="scroll-mt-24 rounded-2xl border border-[#d4a72c]/50 bg-white p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#9a6700]">
                    Phase 6 · human-in-the-loop
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Human Approval Center</h2>
                  <p className="mt-1 max-w-2xl text-[10px] leading-5 text-[#59636e]">
                    Decisions are persisted in SQLite and resume the existing LangGraph
                    checkpoint. The workflow status changes only when the backend emits it.
                  </p>
                </div>
                <span className="rounded-md border border-[#d4a72c]/50 bg-[#fff8c5] px-2 py-1 text-[10px] text-[#9a6700]">
                  {pendingApprovals.length} pending
                </span>
              </div>

              {approvalMessage && (
                <p className="mt-4 rounded-lg border border-[#d0d7de] bg-[#f6f8fa] px-3 py-2 text-[10px] text-[#1f2328]">
                  {approvalMessage}
                </p>
              )}
              <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(220px,0.75fr)_minmax(0,1.25fr)]">
                <div className="space-y-2">
                  {pendingApprovals.map((approval) => (
                    <button
                      type="button"
                      key={approval.id}
                      onClick={() => setSelectedApprovalId(approval.id)}
                      className={`w-full rounded-lg border p-3 text-left transition ${
                        selectedApproval?.id === approval.id
                          ? "border-[#9a6700] bg-[#fff8c5]"
                          : "border-[#d8dee4] bg-[#f6f8fa] hover:border-[#d0d7de]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold text-[#9a6700]">
                          {approval.risk_level.toUpperCase()} RISK
                        </span>
                        <span className="text-[9px] text-[#59636e]">
                          Review {approval.evaluation_cycle}
                        </span>
                      </div>
                      <p className="mt-2 text-xs font-medium text-[#1f2328]">
                        {approval.title}
                      </p>
                      <p className="mt-1 line-clamp-2 text-[10px] leading-4 text-[#59636e]">
                        {approval.summary}
                      </p>
                      <p className="mt-2 break-all font-mono text-[9px] text-[#656d76]">
                        Run {approval.run_id}
                      </p>
                    </button>
                  ))}
                  {pendingApprovals.length === 0 && (
                    <p className="rounded-lg border border-dashed border-[#d0d7de] px-3 py-5 text-center text-xs text-[#59636e]">
                      No pending approval requests.
                    </p>
                  )}
                  {approvalRequests.some((approval) => approval.status !== "pending") && (
                    <details className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] px-3 py-2">
                      <summary className="cursor-pointer text-[10px] text-[#59636e]">
                        Resolved approval history
                      </summary>
                      <div className="mt-2 space-y-1.5">
                        {approvalRequests
                          .filter((approval) => approval.status !== "pending")
                          .slice(0, 10)
                          .map((approval) => (
                            <button
                              type="button"
                              key={approval.id}
                              onClick={() => setSelectedApprovalId(approval.id)}
                              className="flex w-full items-center justify-between gap-2 text-left text-[9px] text-[#59636e] hover:text-[#24292f]"
                            >
                              <span className="truncate">{approval.title}</span>
                              <span>{approval.status.replaceAll("_", " ")}</span>
                            </button>
                          ))}
                      </div>
                    </details>
                  )}
                </div>

                {selectedApproval ? (
                  <div className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-[#9a6700]">
                          {selectedApproval.reason_code} · {selectedApproval.risk_level} risk
                        </p>
                        <h3 className="mt-1 text-sm font-semibold text-[#1f2328]">
                          {selectedApproval.title}
                        </h3>
                      </div>
                      <span className="rounded bg-[#eaeef2] px-2 py-1 text-[9px] capitalize text-[#59636e]">
                        {selectedApproval.status.replaceAll("_", " ")}
                      </span>
                    </div>
                    <p className="mt-2 text-[10px] leading-5 text-[#59636e]">
                      {selectedApproval.summary}
                    </p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      <div className="rounded bg-[#f6f8fa] p-2">
                        <p className="text-[9px] text-[#656d76]">Affected node</p>
                        <p className="mt-1 font-mono text-[10px] text-[#24292f]">
                          {selectedApproval.node_id}
                        </p>
                      </div>
                      <div className="rounded bg-[#f6f8fa] p-2">
                        <p className="text-[9px] text-[#656d76]">Evidence artifact</p>
                        <p className="mt-1 font-mono text-[10px] text-[#24292f]">
                          {selectedApproval.artifact_id ?? "Unavailable"} · v
                          {selectedApproval.artifact_version}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3">
                      <p className="text-[9px] font-semibold uppercase tracking-wider text-[#59636e]">
                        Blocked downstream nodes
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {selectedApproval.blocked_downstream_nodes.map((node) => (
                          <span
                            key={node}
                            className="rounded bg-[#fff8c5] px-2 py-1 font-mono text-[9px] text-[#9a6700]"
                          >
                            {node}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="mt-4">
                      <p className="text-[9px] font-semibold uppercase tracking-wider text-[#59636e]">
                        Validation evidence
                      </p>
                      {currentApprovalEvidence ? (
                        <>
                          <div className="mt-2 grid gap-2 sm:grid-cols-3">
                            <div className="rounded bg-[#f6f8fa] p-2">
                              <p className="text-[9px] text-[#656d76]">High-risk findings</p>
                              <p className="mt-1 text-sm font-semibold text-[#cf222e]">
                                {currentApprovalEvidence.summary.high_risk_findings}
                              </p>
                            </div>
                            <div className="rounded bg-[#f6f8fa] p-2">
                              <p className="text-[9px] text-[#656d76]">Fact pairs checked</p>
                              <p className="mt-1 text-sm font-semibold text-[#1f2328]">
                                {currentApprovalEvidence.summary.cross_fact_pairs_checked}
                              </p>
                            </div>
                            <div className="rounded bg-[#f6f8fa] p-2">
                              <p className="text-[9px] text-[#656d76]">Fan-out pairs</p>
                              <p className="mt-1 text-sm font-semibold text-[#9a6700]">
                                {currentApprovalEvidence.summary.fanout_pairs}
                              </p>
                            </div>
                          </div>
                          <div className="mt-3 rounded-lg border border-[#ff8182]/50 bg-[#ffebe9] p-3">
                            <p className="text-[10px] font-semibold text-rose-100">
                              Why the workflow paused
                            </p>
                            <p className="mt-1 text-[10px] leading-5 text-[#59636e]">
                              This is a data-model safety warning, not a backend error.
                              Diagnostic joins between raw fact tables can multiply rows
                              and inflate measures. These checks are not proposed model
                              joins; keep facts separate, or aggregate each fact to a
                              shared grain before comparing them.
                            </p>
                            <div className="mt-2 space-y-2">
                              {currentApprovalHighRiskFindings.map((finding) => {
                                const simulation =
                                  currentApprovalEvidence.cross_fact_simulations.find(
                                    (item) => item.id === finding.id,
                                  );
                                return (
                                  <div
                                    key={finding.id}
                                    className="rounded bg-[#f6f8fa] p-2"
                                  >
                                    <p className="text-[10px] font-medium text-[#1f2328]">
                                      {simulation
                                        ? `${simulation.left_table} (${simulation.left_fact}) × ${simulation.right_table} (${simulation.right_fact})`
                                        : `${finding.left_fact ?? "Fact"} × ${finding.right_fact ?? "fact"}`}
                                    </p>
                                    <p className="mt-1 text-[9px] leading-4 text-[#59636e]">
                                      {finding.message}
                                      {simulation &&
                                        ` Joined on ${simulation.join_columns.join(" + ")}, ${simulation.input_row_count.toLocaleString()} ${simulation.left_table} rows and ${simulation.right_input_row_count.toLocaleString()} ${simulation.right_table} rows produced ${simulation.joined_row_count.toLocaleString()} joined rows (${simulation.fan_out_ratio ?? "n/a"}×).`}
                                    </p>
                                    {simulation?.measure_reconciliation.map(
                                      (measure) => (
                                        <p
                                          key={`${finding.id}-${measure.left_measure}-${measure.right_measure}`}
                                          className="mt-1 text-[9px] text-[#9a6700]"
                                        >
                                          Measure totals changed:{" "}
                                          {measure.left_measure}{" "}
                                          {measure.left_source_total?.toLocaleString(
                                            undefined,
                                            { maximumFractionDigits: 4 },
                                          ) ?? "n/a"}{" "}
                                          →{" "}
                                          {measure.left_joined_total?.toLocaleString(
                                            undefined,
                                            { maximumFractionDigits: 4 },
                                          ) ?? "n/a"}
                                          {" · "}
                                          {measure.right_measure}{" "}
                                          {measure.right_source_total?.toLocaleString(
                                            undefined,
                                            { maximumFractionDigits: 4 },
                                          ) ?? "n/a"}{" "}
                                          →{" "}
                                          {measure.right_joined_total?.toLocaleString(
                                            undefined,
                                            { maximumFractionDigits: 4 },
                                          ) ?? "n/a"}
                                        </p>
                                      ),
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                            <a
                              href="#join-model-validation"
                              className="mt-3 inline-flex text-[10px] font-medium text-[#1f2328] underline decoration-[#8c959f] underline-offset-2 hover:text-[#1f2328]"
                            >
                              View all join validation details
                            </a>
                          </div>
                        </>
                      ) : (
                        <p className="mt-2 text-[10px] text-[#59636e]">
                          {selectedApproval.artifact_id
                            ? "Loading the persisted validation artifact…"
                            : "No validation artifact is attached."}
                        </p>
                      )}
                    </div>

                    {selectedApproval.status === "pending" && (
                      <div className="mt-4 space-y-2 border-t border-[#d8dee4] pt-3">
                        <p className="text-[9px] font-semibold uppercase tracking-wider text-[#59636e]">
                          Recommended: {selectedApproval.proposed_action.replaceAll("_", " ")}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={approvalBusy}
                            onClick={() =>
                              void submitApprovalDecision(selectedApproval, "approve")
                            }
                            className="rounded-md bg-[#dafbe1] px-3 py-2 text-[10px] font-medium text-[#1a7f37] hover:bg-[#aceebb] disabled:opacity-50"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={approvalBusy}
                            onClick={() =>
                              void submitApprovalDecision(selectedApproval, "reject")
                            }
                            className="rounded-md bg-[#ffebe9] px-3 py-2 text-[10px] font-medium text-[#cf222e] hover:bg-[#ffcecb] disabled:opacity-50"
                          >
                            Reject & re-evaluate
                          </button>
                          <button
                            type="button"
                            disabled={approvalBusy}
                            onClick={() => void cancelApprovalRun(selectedApproval)}
                            className="rounded-md border border-[#d0d7de] px-3 py-2 text-[10px] text-[#59636e] hover:bg-[#eaeef2] disabled:opacity-50"
                          >
                            Cancel run
                          </button>
                        </div>
                        <div className="space-y-2">
                          {selectedApproval.alternatives.map((alternative) => (
                            <div
                              key={alternative.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#f6f8fa] p-2"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-[10px] text-[#24292f]">
                                  {alternative.label}
                                </p>
                                <p className="mt-1 text-[9px] leading-4 text-[#656d76]">
                                  {alternative.impact}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={approvalBusy}
                                onClick={() =>
                                  void submitApprovalDecision(
                                    selectedApproval,
                                    "choose_alternative",
                                    alternative.id,
                                  )
                                }
                                className="rounded border border-[#d0d7de] px-2 py-1.5 text-[9px] text-[#1f2328] hover:bg-[#eaeef2] disabled:opacity-50"
                              >
                                Choose alternative
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-[#d0d7de] px-3 py-5 text-center text-xs text-[#59636e]">
                    Approval details appear here when a risk policy creates a review request.
                  </p>
                )}
              </div>
            </section>
            <section
              id="join-model-validation"
              className="scroll-mt-24 rounded-2xl border border-[#d0d7de] bg-white p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#59636e]">
                    Phase 6 · DuckDB join simulations
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Join & Model Validation</h2>
                  <p className="mt-1 max-w-2xl text-[10px] leading-5 text-[#59636e]">
                    Real read-only DuckDB checks compare verified dimension joins and
                    diagnostic raw independent-fact joins. Fan-out above one is evidence
                    to interpret against grain, not an automatic failure.
                  </p>
                </div>
                <span className={`rounded-md border px-2 py-1 text-[10px] capitalize ${
                  joinValidation?.status === "high_risk_findings"
                    ? "border-[#ff8182]/50 bg-[#ffebe9] text-[#cf222e]"
                    : joinValidation?.status === "passed"
                      ? "border-[#aceebb] bg-[#dafbe1] text-[#1a7f37]"
                      : "border-[#d4a72c]/50 bg-[#fff8c5] text-[#9a6700]"
                }`}>
                  {joinValidation?.status.replaceAll("_", " ") ?? "Awaiting run"}
                </span>
              </div>
              {joinValidation ? (
                <>
                  <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-6">
                    {[
                      ["Direct joins", joinValidation.summary.direct_relationships_checked],
                      ["Fact pairs", joinValidation.summary.cross_fact_pairs_checked],
                      ["High risk", joinValidation.summary.high_risk_findings],
                      ["Warnings", joinValidation.summary.medium_risk_checks],
                      ["M:N pairs", joinValidation.summary.many_to_many_pairs],
                      ["Fan-out pairs", joinValidation.summary.fanout_pairs],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-2.5">
                        <p className="text-[9px] text-[#59636e]">{label}</p>
                        <p className={`mt-1 text-sm font-semibold ${
                          label === "High risk" && value ? "text-[#cf222e]" : "text-[#1f2328]"
                        }`}>{value}</p>
                      </div>
                    ))}
                  </div>
                  <div className="mt-5">
                    <h3 className="mb-2 text-xs font-semibold text-[#1f2328]">
                      Verified dimension joins
                    </h3>
                    <div className="space-y-2">
                      {joinValidation.direct_relationship_checks.map((check) => (
                        <details
                          key={check.id}
                          className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] px-3 py-2.5"
                        >
                          <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-[10px] text-[#24292f]">
                            <span className="font-mono">{check.child_table} → {check.parent_table}</span>
                            <span className="rounded bg-[#eaeef2] px-1.5 py-1 text-[#1f2328]">
                              {check.expected_cardinality} · child-to-parent fan-out{" "}
                              {check.child_to_parent_fan_out_ratio ?? "n/a"}
                            </span>
                            <span className={`ml-auto capitalize ${
                              check.risk_level === "high" ? "text-[#cf222e]" :
                              check.risk_level === "medium" ? "text-[#9a6700]" : "text-[#1a7f37]"
                            }`}>{check.risk_level}</span>
                          </summary>
                          <div className="mt-2 grid gap-2 border-t border-[#d8dee4] pt-2 text-[9px] text-[#59636e] sm:grid-cols-2 xl:grid-cols-4">
                            <span>Parent key unique: {check.parent_is_unique ? "yes" : "no"}</span>
                            <span>Matching child rows: {check.matching_child_rows.toLocaleString()}</span>
                            <span>Unmatched child rows: {check.unmatched_child_rows.toLocaleString()}</span>
                            <span>Parents without children: {check.parent_without_children.toLocaleString()}</span>
                            <span className="sm:col-span-2 xl:col-span-4">{check.risk_summary}</span>
                          </div>
                          <details className="mt-2">
                            <summary className="cursor-pointer text-[9px] text-[#1f2328]">
                              Executed DuckDB SQL
                            </summary>
                            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded bg-[#f6f8fa] p-2 text-[9px] leading-4 text-[#59636e]">
                              {check.sql}
                            </pre>
                          </details>
                        </details>
                      ))}
                    </div>
                  </div>
                  <div className="mt-5">
                    <h3 className="mb-2 text-xs font-semibold text-[#1f2328]">
                      Diagnostic raw fact-pair simulations
                    </h3>
                    <div className="space-y-2">
                      {joinValidation.cross_fact_simulations.map((simulation) => (
                        <details
                          key={simulation.id}
                          className="rounded-lg border border-[#d8dee4] bg-[#f6f8fa] px-3 py-2.5"
                        >
                          <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-[10px] text-[#24292f]">
                            <span className="font-mono">{simulation.left_table} × {simulation.right_table}</span>
                            <span className="rounded bg-[#eaeef2] px-1.5 py-1 text-[#59636e]">
                              {simulation.join_columns.join(" + ")}
                            </span>
                            <span className={`ml-auto capitalize ${
                              simulation.risk_level === "high" ? "text-[#cf222e]" :
                              simulation.risk_level === "medium" ? "text-[#9a6700]" : "text-[#1a7f37]"
                            }`}>
                              {simulation.risk_level} · {simulation.fan_out_ratio ?? "n/a"}×
                            </span>
                          </summary>
                          <div className="mt-2 grid gap-2 border-t border-[#d8dee4] pt-2 text-[9px] text-[#59636e] sm:grid-cols-2 xl:grid-cols-4">
                            <span>{simulation.left_table} input: {simulation.input_row_count.toLocaleString()}</span>
                            <span>{simulation.right_table} input: {simulation.right_input_row_count.toLocaleString()}</span>
                            <span>Joined rows: {simulation.joined_row_count.toLocaleString()}</span>
                            <span>Matched rows: {simulation.matched_join_row_count.toLocaleString()}</span>
                            <span>Distinct shared-grain groups after join: {simulation.distinct_grain_key_count_after.toLocaleString()}</span>
                            <span>M:N: {simulation.many_to_many ? "detected" : "not detected"}</span>
                            <span className="sm:col-span-2 xl:col-span-4">{simulation.risk_summary}</span>
                          </div>
                          {simulation.measure_reconciliation.map((measure, index) => (
                            <p key={`${simulation.id}-measure-${index}`} className="mt-2 text-[9px] text-[#59636e]">
                              {measure.left_measure}: {measure.left_source_total ?? "n/a"} → {measure.left_joined_total ?? "n/a"}
                              {measure.left_measure_changed ? " (changed)" : ""}
                              {" · "}
                              {measure.right_measure}: {measure.right_source_total ?? "n/a"} → {measure.right_joined_total ?? "n/a"}
                              {measure.right_measure_changed ? " (changed)" : ""}
                            </p>
                          ))}
                          <details className="mt-2">
                            <summary className="cursor-pointer text-[9px] text-[#1f2328]">
                              Executed DuckDB SQL
                            </summary>
                            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded bg-[#f6f8fa] p-2 text-[9px] leading-4 text-[#59636e]">
                              {simulation.sql}
                            </pre>
                          </details>
                        </details>
                      ))}
                    </div>
                  </div>
                  <p className="mt-4 text-[9px] leading-4 text-[#656d76]">
                    Source: {joinValidation.source} · diagnostic raw-fact joins are not
                    proposed model relationships · generated SQL was not executed against SQL Server.
                  </p>
                </>
              ) : (
                <p className="mt-4 rounded-lg border border-dashed border-[#d0d7de] px-3 py-5 text-center text-xs text-[#59636e]">
                  Start a run to inspect persisted join-cardinality and measure-reconciliation evidence.
                </p>
              )}
            </section>
            <section
              id="sql-exports"
              className="scroll-mt-24 rounded-2xl border border-[#d0d7de] bg-white p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#59636e]">
                    Phase 7 · SQL generation and export
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">SQL &amp; exports</h2>
                  <p className="mt-1 max-w-2xl text-[10px] leading-5 text-[#59636e]">
                    Edit generated assets, validate SQL against the static T-SQL
                    contract, and reconcile source measures with read-only DuckDB checks.
                  </p>
                </div>
                <span className="rounded-md border border-[#d4a72c]/50 bg-[#fff8c5] px-2.5 py-1.5 text-[10px] font-medium text-[#9a6700]">
                  Generated (Not Executed on Live SQL Server)
                </span>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {[
                  "create_tables.sql",
                  "transformations.sql",
                  "model_documentation.md",
                  "source_to_target_mapping.json",
                ].map((assetName) => (
                  <button
                    key={assetName}
                    type="button"
                    onClick={() => setSelectedSqlAsset(assetName)}
                    className={`rounded-md border px-2.5 py-1.5 font-mono text-[9px] transition ${
                      selectedSqlAsset === assetName
                        ? "border-[#1f2328] bg-[#1f2328] text-white"
                        : "border-[#d0d7de] bg-white text-[#59636e] hover:bg-[#f6f8fa] hover:text-[#1f2328]"
                    }`}
                  >
                    {assetName}
                  </button>
                ))}
                <div className="ml-auto flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={sqlValidationBusy || !modelArtifact}
                    onClick={() => void validateSqlAssets()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#d0d7de] bg-[#f6f8fa] px-3 py-1.5 text-[10px] text-[#1f2328] hover:bg-[#eaeef2] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <RefreshCw size={12} className={sqlValidationBusy ? "animate-spin" : ""} />
                    {sqlValidationBusy ? "Validating..." : "Validate & save SQL"}
                  </button>
                  {selectedAssetArtifact && (
                    <a
                      href={`${API_BASE_URL}/api/artifacts/${selectedAssetArtifact.id}/download`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#d0d7de] px-3 py-1.5 text-[10px] text-[#24292f] hover:bg-[#f6f8fa]"
                    >
                      <Download size={12} /> Download file
                    </a>
                  )}
                  {modelArtifact && (
                    <a
                      href={`${API_BASE_URL}/api/models/${modelArtifact.id}/export`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#aceebb] bg-[#dafbe1] px-3 py-1.5 text-[10px] text-[#1a7f37] hover:bg-[#aceebb]"
                    >
                      <Download size={12} /> Download ZIP
                    </a>
                  )}
                </div>
              </div>
              <div className="mt-3 overflow-hidden rounded-xl border border-[#d0d7de]">
                <MonacoEditor
                  height="520px"
                  theme="light"
                  language={
                    selectedSqlAsset.endsWith(".json")
                      ? "json"
                      : selectedSqlAsset.endsWith(".md")
                        ? "markdown"
                        : "sql"
                  }
                  value={sqlAssetContents[selectedSqlAsset] ?? ""}
                  onChange={(value) =>
                    setSqlAssetContents((current) => ({
                      ...current,
                      [selectedSqlAsset]: value ?? "",
                    }))
                  }
                  options={{
                    automaticLayout: true,
                    fontSize: 12,
                    minimap: { enabled: false },
                    readOnly: !sqlAssetContents[selectedSqlAsset],
                    scrollBeyondLastLine: false,
                    wordWrap: "on",
                  }}
                />
              </div>
              {!modelArtifact && (
                <p className="mt-3 rounded-lg border border-dashed border-[#d0d7de] px-3 py-3 text-center text-xs text-[#59636e]">
                  Complete a workflow run to generate model SQL and exports.
                </p>
              )}
              {sqlValidationError && (
                <p role="alert" className="mt-3 text-xs text-[#cf222e]">
                  {sqlValidationError}
                </p>
              )}
              {sqlValidationStatus && (
                <div className="mt-4 rounded-lg border border-[#d8dee4] bg-[#f6f8fa] p-3">
                  <div className="flex flex-wrap items-center gap-3 text-[10px]">
                    <span className="font-semibold uppercase tracking-wider text-[#59636e]">
                      Validation
                    </span>
                    <span className="capitalize text-[#1f2328]">{sqlValidationStatus}</span>
                    <span className="text-[#59636e]">
                      Static T-SQL: {String(staticValidation?.status ?? "unknown")}
                    </span>
                    <span className="text-[#59636e]">
                      Local DuckDB: {String(duckdbReconciliation?.status ?? "unknown")}
                    </span>
                  </div>
                  <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[9px] leading-4 text-[#59636e]">
                    {JSON.stringify(sqlValidationReport, null, 2)}
                  </pre>
                </div>
              )}
              <p className="mt-3 text-[9px] leading-4 text-[#656d76]">
                T-SQL is parsed statically; reconciliation queries run read-only against
                the embedded DuckDB sample. No generated SQL is executed on SQL Server.
              </p>
            </section>
          </section>

          <aside id="workflow-runs" ref={workflowRef} className="scroll-mt-24 space-y-6">
            <div className="rounded-2xl border border-[#d0d7de] bg-white p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#59636e]">
                    Workflow run
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Discovery spine</h2>
                </div>
                <Activity className="text-[#1f2328]" size={18} />
              </div>
              <div className="mt-4 rounded-lg border border-[#d0d7de] bg-[#f6f8fa] px-3 py-2.5">
                <p className="text-[10px] uppercase tracking-wider text-[#656d76]">Run ID</p>
                <p className="mt-1 break-all font-mono text-xs text-[#24292f]">{runId ?? "No run started"}</p>
              </div>
              <div className="workflow-canvas mt-4 h-[330px] overflow-hidden rounded-xl border border-[#d0d7de] bg-[#f6f8fa]">
                <ReactFlow
                  nodes={flowNodes}
                  edges={edges}
                  nodeTypes={nodeTypes}
                  fitView
                  fitViewOptions={{ padding: 0.18 }}
                  nodesConnectable={false}
                  nodesDraggable={false}
                  onNodeClick={(_, node) => selectWorkflowNode(node)}
                  onEdgeClick={(_, edge) => selectWorkflowEdge(edge)}
                  onPaneClick={() => setInspectorSelection(null)}
                >
                  <Background color="#d0d7de" gap={20} size={1} />
                  <Controls position="bottom-left" />
                  <MiniMap
                    position="bottom-right"
                    style={{ width: 180, height: 135 }}
                    pannable
                    zoomable
                    nodeColor={(node) => {
                      const status = (node.data as WorkflowNodeData).status;
                      return status === "completed"
                        ? "#1a7f37"
                        : status === "running"
                          ? "#1f2328"
                          : status === "waiting_for_approval" || status === "warning"
                            ? "#bf8700"
                          : status === "failed"
                            ? "#cf222e"
                            : "#8c959f";
                    }}
                    maskColor="rgb(246 248 250 / 75%)"
                  />
                </ReactFlow>
              </div>
              <div className="mt-3 flex flex-wrap gap-4 text-[10px] text-[#59636e]">
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-[#656d76]" />Not started</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-[#1f2328]" />Running</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-[#1a7f37]" />Completed</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-[#bf8700]" />Warning / approval</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-amber-700" />Blocked</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-[#cf222e]" />Failed</span>
              </div>
              {runStatus && (
                <div className="mt-5 flex items-center justify-between border-t border-[#d0d7de] pt-4 text-xs">
                  <span className="text-[#59636e]">Run status</span>
                  <span className={`font-medium ${
                    runStatus === "completed" ? "text-[#1a7f37]" :
                    runStatus === "failed" ? "text-[#cf222e]" :
                    runStatus === "waiting_for_approval" ? "text-[#9a6700]" :
                    runStatus === "cancelled" ? "text-[#59636e]" : "text-[#1f2328]"
                  }`}>{runStatus.replaceAll("_", " ")}</span>
                </div>
              )}
              {runId && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {canCancelRun && (
                    <button
                      type="button"
                      onClick={() => void cancelCurrentRun()}
                      disabled={runActionBusy}
                      className="rounded-lg border border-[#ff8182]/50 bg-[#ffebe9] px-3 py-2 text-xs font-medium text-[#cf222e] transition hover:bg-[#ffcecb] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Cancel run
                    </button>
                  )}
                  {runStatus === "failed" && failedNode && (
                    <button
                      type="button"
                      onClick={() => void retryFailedNode()}
                      disabled={runActionBusy}
                      className="rounded-lg border border-[#d0d7de] bg-[#f6f8fa] px-3 py-2 text-xs font-medium text-[#1f2328] transition hover:bg-[#09090b] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Retry {failedNode.data.label}
                    </button>
                  )}
                  {runActionMessage && (
                    <p className="text-xs text-[#59636e]" role="status">
                      {runActionMessage}
                    </p>
                  )}
                </div>
              )}
              {artifacts.length > 0 && (
                <div className="mt-4 border-t border-[#d0d7de] pt-4">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[#59636e]">
                    Persisted artifacts
                  </p>
                  <div className="space-y-2">
                    {artifacts.map((artifact) => (
                      <button
                        key={artifact.id}
                        type="button"
                        onClick={() => {
                          const producer = nodes.find((node) => node.id === artifact.producer_node);
                          if (producer) selectWorkflowNode(producer);
                        }}
                        className="flex items-center gap-2 font-mono text-xs text-[#24292f] hover:text-[#1f2328]"
                      >
                        <ScrollText size={13} className="text-[#1f2328]" />
                        {artifact.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#d0d7de] bg-white p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#59636e]">
                    Event stream
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Backend activity</h2>
                </div>
                <span className="size-2 rounded-full bg-[#656d76]" />
              </div>
              <div className="mt-4 max-h-[280px] space-y-2 overflow-auto">
                {activity.length === 0 && (
                  <p className="rounded-lg border border-dashed border-[#d0d7de] px-3 py-5 text-center text-xs text-[#656d76]">
                    Start a run to view persisted workflow events.
                  </p>
                )}
                {[...activity].reverse().map((event, index) => (
                  <div key={`${event.type}-${index}`} className="rounded-lg bg-[#f6f8fa] px-3 py-2.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#1f2328]">
                      {event.type.replaceAll("_", " ")}
                    </p>
                    <p className="mt-1 text-xs text-[#59636e]">
                      {String(event.payload.summary ?? event.payload.node_id ?? event.payload.name ?? event.payload.status ?? "")}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      </div>
      </div>
      {inspectorSelection && (
        <aside
          aria-label="Agent inspector"
          className="fixed bottom-4 right-4 top-4 z-40 flex w-[min(460px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-[#d0d7de] bg-white shadow-2xl shadow-black/15"
        >
          <div className="flex items-start justify-between border-b border-[#d0d7de] px-5 py-4">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#1f2328]">
                {inspectorSelection.kind === "node" ? "Agent / task inspector" : "Artifact handoff"}
              </p>
              <h2 className="mt-1 truncate text-sm font-semibold text-[#1f2328]">
                {inspectorSelection.kind === "node"
                  ? inspectorNode?.data.label ?? inspectorSelection.label
                  : `${nodes.find((node) => node.id === inspectorSelection.source)?.data.label ?? inspectorSelection.source} → ${nodes.find((node) => node.id === inspectorSelection.target)?.data.label ?? inspectorSelection.target}`}
              </h2>
              <p className="mt-1 text-[10px] text-[#59636e]">
                {inspectorSelection.kind === "node"
                  ? `Node ID: ${inspectorSelection.id}`
                  : `Edge ID: ${inspectorSelection.id}`}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close agent inspector"
              onClick={() => setInspectorSelection(null)}
              className="rounded-lg p-2 text-[#59636e] hover:bg-[#eaeef2] hover:text-[#1f2328]"
            >
              <PanelRightClose size={16} />
            </button>
          </div>
          <div role="tablist" aria-label="Inspector details" className="grid grid-cols-4 border-b border-[#d0d7de] px-3">
            {inspectorTabs.map((tab) => (
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === tab}
                key={tab}
                onClick={() => setInspectorTab(tab)}
                className={`border-b-2 px-2 py-3 text-[11px] transition ${
                  inspectorTab === tab
                    ? "border-[#1f2328] text-[#1f2328]"
                    : "border-transparent text-[#59636e] hover:text-[#24292f]"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-5">
            {inspectorError && (
              <p role="alert" className="mb-3 flex items-center gap-2 text-xs text-[#cf222e]">
                <CircleAlert size={14} /> {inspectorError}
              </p>
            )}
            {inspectorTab === "Input" && (
              <div className="space-y-4">
                {inspectorNodeId === "workflow_start" || inspectorNodeId === "validate_scope" ? (
                  <div>
                    <p className="mb-2 text-xs font-medium text-[#24292f]">Run configuration</p>
                    <pre className="overflow-auto rounded-lg border border-[#d0d7de] bg-[#f6f8fa] p-3 text-[10px] leading-5 text-[#59636e]">
                      {JSON.stringify({
                        run_id: runId,
                        scope_preset: preset,
                        selected_tables: preset === "custom" ? selectedTables : `${selectedTableCount} ERP tables`,
                        use_ice_metadata: useIceMetadata,
                      }, null, 2)}
                    </pre>
                  </div>
                ) : inspectorInput ? (
                  <ArtifactPanel title="Upstream artifact" artifact={inspectorInput} />
                ) : (
                  <p className="rounded-lg border border-dashed border-[#d0d7de] p-4 text-xs leading-5 text-[#59636e]">
                    {inspectorLoading ? "Loading upstream artifact…" : "No persisted upstream artifact is available for this node yet."}
                  </p>
                )}
                {inspectorSelection.kind === "edge" && (
                  <div className="rounded-lg border border-[#d0d7de] bg-[#f6f8fa] p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#1f2328]">Handoff contract</p>
                    <p className="mt-2 text-xs leading-5 text-[#59636e]">
                      This edge carries the persisted output artifact from its source node to its target node. Select Output to inspect the exact artifact payload.
                    </p>
                  </div>
                )}
              </div>
            )}
            {inspectorTab === "Output" && (
              inspectorOutput ? (
                <div>
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[#1f2328]">{inspectorOutput.name}</p>
                      <p className="mt-1 text-[10px] text-[#59636e]">
                        v{inspectorOutput.version} · {inspectorOutput.producer_node}
                      </p>
                    </div>
                    <a
                      href={`${API_BASE_URL}/api/artifacts/${inspectorOutput.id}/download`}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#d0d7de] px-2 py-1.5 text-[10px] text-[#24292f] hover:bg-[#eaeef2]"
                    >
                      <Download size={12} /> Download
                    </a>
                  </div>
                  <p className="mb-2 text-[10px] text-[#656d76]">Artifact ID: {inspectorOutput.id}</p>
                  <pre className="max-h-[65vh] overflow-auto rounded-lg border border-[#d0d7de] bg-[#f6f8fa] p-3 text-[10px] leading-5 text-[#24292f]">
                    {JSON.stringify(inspectorOutput.content, null, 2)}
                  </pre>
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-[#d0d7de] p-4 text-xs leading-5 text-[#59636e]">
                  {inspectorLoading ? "Loading persisted output…" : "This node has not produced an artifact in the current run."}
                </p>
              )
            )}
            {inspectorTab === "Execution" && (
              <div className="space-y-4">
                <div className="rounded-lg border border-[#d0d7de] bg-white p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#59636e]">Purpose</p>
                  <p className="mt-2 text-xs leading-5 text-[#24292f]">
                    {inspectorSelection.kind === "node"
                      ? inspectorNode?.data.label
                      : "Pass the source node's versioned artifact to the downstream workflow node."}
                  </p>
                </div>
                <div className="rounded-lg border border-[#d0d7de] bg-white p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#59636e]">Current execution state</p>
                  <p className="mt-2 text-xs capitalize text-[#24292f]">
                    {inspectorNode?.data.status.replaceAll("_", " ") ?? "No node state"}
                  </p>
                  <p className="mt-2 text-[10px] leading-5 text-[#59636e]">
                    This workflow performs deterministic DuckDB profiling, grouped candidate-key checks,
                    relationship overlap/cardinality analysis, completeness reporting, grain
                    classification, dimensional model proposals, and real DuckDB join/fan-out
                    simulations. High-risk findings pause at a persisted LangGraph approval checkpoint.
                  </p>
                </div>
                {inspectorOutput && (
                  <div className="rounded-lg border border-[#d0d7de] bg-white p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#59636e]">Artifact provenance</p>
                    <p className="mt-2 text-[10px] leading-5 text-[#59636e]">
                      Produced by {inspectorOutput.producer_node} · version {inspectorOutput.version} · {new Date(inspectorOutput.created_at).toLocaleString()}
                    </p>
                  </div>
                )}
              </div>
            )}
            {inspectorTab === "Logs" && (
              <div className="space-y-2">
                {activity
                  .filter((event) => {
                    if (inspectorSelection.kind === "edge") {
                      return event.payload.node_id === inspectorSelection.source ||
                        event.payload.node_id === inspectorSelection.target ||
                        event.payload.selected_node === inspectorSelection.target;
                    }
                    return event.payload.node_id === inspectorSelection.id ||
                      event.payload.gateway_node === inspectorSelection.id;
                  })
                  .slice()
                  .reverse()
                  .map((event, index) => (
                    <div key={`${event.event_id ?? index}-${event.type}`} className="rounded-lg border border-[#d8dee4] bg-white p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-[#1f2328]">{event.type.replaceAll("_", " ")}</p>
                        <time className="text-[9px] text-[#656d76]">
                          {event.created_at ? new Date(event.created_at).toLocaleTimeString() : "—"}
                        </time>
                      </div>
                      <pre className="mt-2 whitespace-pre-wrap break-words text-[10px] leading-4 text-[#59636e]">
                        {JSON.stringify(event.payload, null, 2)}
                      </pre>
                    </div>
                  ))}
                {activity.length === 0 && (
                  <p className="rounded-lg border border-dashed border-[#d0d7de] p-4 text-xs text-[#59636e]">No workflow events recorded yet.</p>
                )}
              </div>
            )}
          </div>
        </aside>
      )}
    </main>
  );
}

function ArtifactPanel({
  title,
  artifact,
}: {
  title: string;
  artifact: ArtifactDetail;
}) {
  return (
    <div>
      <p className="mb-2 text-xs font-medium text-[#24292f]">{title}</p>
      <div className="rounded-lg border border-[#d0d7de] bg-white p-3">
        <p className="text-[10px] font-medium text-[#1f2328]">{artifact.name}</p>
        <p className="mt-1 text-[10px] text-[#59636e]">
          v{artifact.version} · {artifact.producer_node}
        </p>
        <pre className="mt-3 max-h-[45vh] overflow-auto rounded-md bg-[#f6f8fa] p-3 text-[10px] leading-5 text-[#24292f]">
          {JSON.stringify(artifact.content, null, 2)}
        </pre>
      </div>
    </div>
  );
}
