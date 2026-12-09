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
    completed: "border-emerald-400/40 bg-emerald-400/[0.08] text-emerald-300",
    running: "border-blue-400/50 bg-blue-400/[0.08] text-blue-200",
    failed: "border-red-400/40 bg-red-400/[0.08] text-red-300",
    warning: "border-amber-400/40 bg-amber-400/[0.08] text-amber-200",
    waiting_for_approval: "border-amber-300/60 bg-amber-300/10 text-amber-100",
    queued: "border-blue-300/30 bg-blue-300/[0.04] text-blue-200",
    skipped: "border-slate-500/30 bg-slate-500/[0.05] text-slate-500",
    blocked: "border-amber-500/30 bg-amber-500/[0.04] text-amber-200",
    cancelled: "border-slate-500/30 bg-slate-500/[0.05] text-slate-500",
    not_started: "border-white/10 bg-[#101827] text-slate-400",
  };
  const statusColor: Record<string, string> = {
    completed: "bg-emerald-400",
    running: "bg-blue-400",
    failed: "bg-red-400",
    warning: "bg-amber-400",
    waiting_for_approval: "bg-amber-300",
    queued: "bg-blue-300",
    skipped: "bg-slate-500",
    blocked: "bg-amber-500",
    cancelled: "bg-slate-500",
    not_started: "bg-slate-600",
  };
  const isGateway = type === "gateway";
  const isEvent = type === "event";
  const isApproval = type === "approval";
  return (
    <div className={`relative flex min-h-14 items-center gap-3 border px-3 py-2.5 shadow-xl shadow-black/20 ${
      isGateway ? "w-[190px] rotate-0 rounded-lg border-dashed" :
      isEvent ? "w-[155px] rounded-full" : "w-[220px] rounded-xl"
    } ${isApproval ? "border-amber-400/40" : ""} ${statusStyles[data.status] ?? statusStyles.not_started}`}>
      <Handle type="target" position={Position.Left} className="!size-2 !border-0 !bg-slate-500" />
      {isGateway ? <GitBranch size={15} className="shrink-0 text-amber-300" /> :
        isApproval ? <AlertTriangle size={15} className="shrink-0 text-amber-300" /> :
          isEvent ? <span className="size-2 shrink-0 rounded-full bg-blue-300" /> :
            <span className={`size-2 shrink-0 rounded-full ${statusColor[data.status] ?? statusColor.not_started}`} />}
      <div className="min-w-0">
        <p className="text-xs font-semibold text-slate-100">{data.label}</p>
        <p className="mt-1 text-[10px] capitalize text-slate-400">{data.status.replaceAll("_", " ")}</p>
      </div>
      <Handle type="source" position={Position.Right} className="!size-2 !border-0 !bg-slate-500" />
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
  const modelPreviewRef = useRef<HTMLDivElement | null>(null);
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
          ? "#334155"
          : isCompleted || selectedBranchEdge
            ? "#34d399"
            : isActive
              ? "#60a5fa"
              : "#475569";
        return {
          ...edge,
          animated: isActive && !isCompleted,
          selected: selectedEdge === edge.id,
          labelStyle: { fill: "#94a3b8", fontSize: 10 },
          labelBgStyle: { fill: "#0b1220", fillOpacity: 0.9 },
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
        background: "#101827",
        border: "1px solid rgba(148, 163, 184, 0.35)",
        borderRadius: 10,
        color: "#e2e8f0",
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
        labelStyle: { fill: "#94a3b8", fontSize: 9 },
        labelBgStyle: { fill: "#0b1220", fillOpacity: 0.9 },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#60a5fa" },
        style: { stroke: "#60a5fa", strokeWidth: 1.5 },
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
          background: "#14233b",
          border: "1px solid rgba(96, 165, 250, 0.55)",
          borderRadius: 12,
          color: "#dbeafe",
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
          background: "#102a25",
          border: "1px solid rgba(52, 211, 153, 0.45)",
          borderRadius: 12,
          color: "#d1fae5",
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
        labelStyle: { fill: "#94a3b8", fontSize: 8 },
        labelBgStyle: { fill: "#0b1220", fillOpacity: 0.9 },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#34d399" },
        style: { stroke: "#34d399", strokeWidth: 1.5 },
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
  const canCancelRun =
    runStatus === "queued" ||
    runStatus === "running" ||
    runStatus === "waiting_for_approval";

  return (
    <main className="min-h-screen bg-[#090e1a] text-slate-100">
      <div className="mx-auto flex min-h-screen max-w-[1680px]">
        <aside className="sticky top-0 hidden h-screen w-[238px] shrink-0 border-r border-white/10 bg-[#0c1320] px-4 py-6 lg:flex lg:flex-col">
          <div className="flex items-center gap-3 px-2">
            <div className="flex size-9 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-400/10 text-blue-300">
              <Boxes size={18} />
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-blue-300">ModelCraft</p>
              <p className="mt-1 text-[11px] text-slate-500">Data Model Architect</p>
            </div>
          </div>
          <p className="mb-2 mt-9 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-600">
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
                      ? "bg-blue-400/10 font-medium text-blue-200"
                      : isAvailable
                        ? "text-slate-400 hover:bg-white/[0.04] hover:text-slate-200"
                        : "cursor-not-allowed text-slate-600"
                  }`}
                >
                  <Icon size={15} />
                  <span className="flex-1">{item.label}</span>
                  {item.phase && <span className="text-[9px] text-slate-600">{item.phase}</span>}
                </button>
              );
            })}
          </nav>
          <div className="mt-auto rounded-xl border border-white/10 bg-[#101827] p-3">
            <p className="flex items-center gap-2 text-[10px] font-medium text-emerald-300">
              <span className="size-1.5 rounded-full bg-emerald-400" />
              Local demo workspace
            </p>
            <p className="mt-2 text-[10px] leading-4 text-slate-500">
              Synthetic Epicor-style data. No live ERP connection.
            </p>
          </div>
        </aside>

        <div className="min-w-0 flex-1 px-5 py-6 sm:px-8">
        <header className="sticky top-0 z-20 -mx-5 flex flex-wrap items-center justify-between gap-4 border-b border-white/10 bg-[#090e1a]/95 px-5 pb-5 pt-1 backdrop-blur sm:-mx-8 sm:px-8">
          <div className="flex items-center gap-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Workspace / Sample ERP</p>
              <h1 className="mt-1 text-lg font-semibold sm:text-xl">Agentic Data Model Architect</h1>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/5 px-3 py-1.5 text-xs text-emerald-300">
              <span className="size-1.5 rounded-full bg-emerald-400" />
              Sample ERP Mode · Local DuckDB
            </span>
            <button
              aria-label="Refresh sample catalog"
              onClick={() => {
                setLoading(true);
                setError(null);
                void fetchCatalog();
              }}
              className="rounded-lg border border-white/10 p-2 text-slate-400 transition hover:bg-white/5 hover:text-white"
            >
              <RefreshCw size={16} />
            </button>
          </div>
        </header>

        <section id="overview" className="scroll-mt-24 pt-7">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Overview</p>
              <h2 className="mt-2 text-2xl font-semibold">Procurement data workspace</h2>
              <p className="mt-2 text-sm text-slate-400">
                Inspect the sample ERP catalog and launch an observable discovery workflow.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => navigateTo(navigationItems[1])}
                className="rounded-lg border border-white/10 px-3 py-2.5 text-xs font-medium text-slate-300 transition hover:bg-white/5"
              >
                Configure sample scope
              </button>
              <button
                type="button"
                disabled={!catalog?.seeded || busy}
                onClick={() => void startRun()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-500 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-400 disabled:opacity-50"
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
                <div key={metric.label} className="rounded-xl border border-white/10 bg-[#101827] p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-slate-500">{metric.label}</p>
                    <Icon size={15} className="text-blue-300" />
                  </div>
                  <p className="mt-3 text-xl font-semibold text-slate-100">{metric.value}</p>
                  <p className="mt-1 text-[10px] text-slate-500">{metric.detail}</p>
                </div>
              );
            })}
          </div>

          <div className="mt-5 grid gap-4 xl:grid-cols-[1fr_1fr]">
            <div className="rounded-xl border border-white/10 bg-[#101827] p-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold">Recent projects</h3>
                  <p className="mt-1 text-[10px] text-slate-500">Persisted in the application metadata store</p>
                </div>
                <button type="button" onClick={() => navigateTo(navigationItems[1])} className="text-[10px] text-blue-300 hover:text-blue-200">Manage scope</button>
              </div>
              <div className="mt-3 space-y-2">
                {projects.slice(0, 3).map((project) => (
                  <div key={project.id} className="flex items-center justify-between rounded-lg bg-[#0b1220] px-3 py-2">
                    <span className="truncate text-xs text-slate-300">{project.name}</span>
                    <span className="ml-3 text-[10px] text-slate-600">{new Date(project.created_at).toLocaleDateString()}</span>
                  </div>
                ))}
                {projects.length === 0 && <p className="py-2 text-xs text-slate-600">Projects appear here after you start a run.</p>}
              </div>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#101827] p-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold">Recent workflow runs</h3>
                  <p className="mt-1 text-[10px] text-slate-500">Current run state from persisted backend records</p>
                </div>
                <button type="button" onClick={() => navigateTo(navigationItems[2])} className="text-[10px] text-blue-300 hover:text-blue-200">View workflow</button>
              </div>
              <div className="mt-3 space-y-2">
                {recentRuns.slice(0, 3).map((run) => (
                  <button
                    type="button"
                    key={run.id}
                    onClick={() => void loadRun(run)}
                    className="flex w-full items-center justify-between rounded-lg bg-[#0b1220] px-3 py-2 text-left"
                  >
                    <span className="truncate font-mono text-[10px] text-slate-400">{run.id}</span>
                    <span className={`ml-3 text-[10px] capitalize ${
                      run.status === "completed" ? "text-emerald-300" :
                      run.status === "failed" ? "text-red-300" :
                      run.status === "waiting_for_approval" ? "text-amber-200" :
                      run.status === "cancelled" ? "text-slate-500" : "text-blue-300"
                    }`}>{run.status.replaceAll("_", " ")}</span>
                  </button>
                ))}
                {recentRuns.length === 0 && <p className="py-2 text-xs text-slate-600">No workflow runs yet.</p>}
              </div>
            </div>
          </div>
        </section>

        <div id="projects-scope" className="mt-7 scroll-mt-24 grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(390px,0.85fr)]">
          <section className="space-y-6">
            <div className="rounded-2xl border border-white/10 bg-[#101827] p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                    Sample ERP dataset
                  </p>
                  <h2 className="mt-2 text-xl font-semibold">Configure discovery scope</h2>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
                    Choose an Epicor-style sample scope. Profiling and workflow execution
                    run against local DuckDB; no external database connection is used.
                  </p>
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#0b1220] px-3 py-2 text-xs">
                  <Database size={15} className="text-blue-300" />
                  <span className={catalog?.seeded ? "text-emerald-300" : "text-amber-300"}>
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
                        ? "border-blue-400/50 bg-blue-400/[0.08]"
                        : "border-white/10 bg-[#0c1321] hover:border-white/20"
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-100">{option.label}</span>
                      {preset === option.value && <Check size={16} className="text-blue-300" />}
                    </span>
                    <span className="mt-1 block text-xs text-slate-500">{option.detail}</span>
                  </button>
                ))}
              </div>

              {preset === "custom" && (
                <div className="mt-4 max-h-56 overflow-auto rounded-xl border border-white/10 bg-[#0b1220] p-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    {catalog?.tables.map((table) => (
                      <label key={table.name} className="flex items-center gap-2 text-xs text-slate-300">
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
                          className="accent-blue-400"
                        />
                        Erp.{table.name}
                        <span className="ml-auto text-slate-600">P{table.priority}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-5 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
                <label className="block">
                  <span className="text-xs font-medium text-slate-400">Project name</span>
                  <input
                    value={projectName}
                    onChange={(event) => setProjectName(event.target.value)}
                    className="mt-2 w-full rounded-lg border border-white/10 bg-[#0b1220] px-3 py-2.5 text-sm outline-none transition focus:border-blue-400/50"
                  />
                </label>
                <label className="flex items-center gap-2 pb-2 text-sm text-slate-300">
                  <input
                    type="checkbox"
                    checked={useIceMetadata}
                    onChange={(event) => setUseIceMetadata(event.target.checked)}
                    className="accent-blue-400"
                  />
                  Enrich with Ice metadata
                </label>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5">
                <p className="text-xs text-slate-500">
                  Scope: <span className="text-slate-300">{selectedTableCount} Erp tables</span>
                  {catalog?.seeded && <> · {selectedTableRows.toLocaleString()} sample rows</>}
                </p>
                <div className="flex gap-2">
                  <button
                    disabled={busy}
                    onClick={() => void seedDataset()}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2.5 text-xs font-medium text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
                  >
                    <RefreshCw size={14} />
                    {catalog?.seeded ? "Reseed sample data" : "Seed sample data"}
                  </button>
                  <button
                    disabled={busy || loading || !catalog?.seeded || !projectName.trim() || selectedTableCount === 0}
                    onClick={() => void startRun()}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-500 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play size={14} />
                    Start discovery run
                  </button>
                </div>
              </div>
              {error && (
                <p role="alert" className="mt-4 flex items-center gap-2 text-xs text-red-300">
                  <CircleAlert size={14} />
                  {error}
                </p>
              )}
            </div>

            <div id="source-explorer" className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101827] p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                    DuckDB source explorer
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">
                    Tables and profiles{" "}
                    <span className="text-slate-500">
                      · {filteredSourceTables.length} of {catalog?.tables.length ?? 47}
                    </span>
                  </h2>
                  <p className="mt-1 text-[10px] text-slate-500">
                    Profiles are exact DuckDB results persisted by the selected workflow run.
                  </p>
                </div>
                <span className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-slate-500">
                  {runId ? `Run ${runId.slice(0, 8)} · ${runStatus ?? "loading"}` : "No discovery run"}
                </span>
              </div>
              <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                <label className="relative block sm:col-span-2 xl:col-span-1">
                  <span className="sr-only">Search source tables</span>
                  <Search size={14} className="absolute left-3 top-2.5 text-slate-500" />
                  <input
                    value={sourceSearch}
                    onChange={(event) => setSourceSearch(event.target.value)}
                    placeholder="Search tables or modules"
                    className="w-full rounded-lg border border-white/10 bg-[#0b1220] py-2 pl-9 pr-3 text-xs text-slate-200 outline-none focus:border-blue-400/50"
                  />
                </label>
                <label>
                  <span className="sr-only">Filter by module</span>
                  <select
                    value={sourceModule}
                    onChange={(event) => setSourceModule(event.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#0b1220] px-3 py-2 text-xs text-slate-300"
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
                    className="w-full rounded-lg border border-white/10 bg-[#0b1220] px-3 py-2 text-xs text-slate-300"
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
                    className="w-full rounded-lg border border-white/10 bg-[#0b1220] px-3 py-2 text-xs text-slate-300"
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
                  <thead className="sticky top-0 bg-[#101827] text-slate-500">
                    <tr className="border-b border-white/10">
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
                          ? "text-emerald-300"
                          : classification === "empty_but_relevant"
                            ? "text-amber-300"
                            : classification
                              ? "text-slate-300"
                              : "text-slate-600";
                      return (
                        <tr
                          key={table.name}
                          className={`border-b border-white/[0.05] text-slate-300 ${selectedSourceTable === table.name ? "bg-blue-400/[0.06]" : ""}`}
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
                              className="text-left hover:text-blue-200"
                            >
                              Erp.{table.name}
                            </button>
                          </td>
                          <td className="py-2.5 text-slate-500">{table.module}</td>
                          <td className="py-2.5">
                            <span className="rounded bg-white/5 px-1.5 py-1 text-[10px] text-slate-400">
                              P{table.priority}
                            </span>
                          </td>
                          <td className={`py-2.5 text-[10px] ${color}`}>
                            {classification?.replaceAll("_", " ") ?? "Not profiled"}
                          </td>
                          <td className="py-2.5 text-right tabular-nums text-slate-400">
                            {(tableProfiles[table.name]?.row_count ?? table.row_count)?.toLocaleString() ?? "—"}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredSourceTables.length === 0 && (
                      <tr>
                        <td className="py-5 text-center text-slate-500" colSpan={5}>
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
                  className={`fixed bottom-4 right-4 top-4 z-40 flex flex-col overflow-y-auto rounded-2xl border border-white/10 bg-[#0d1523] p-5 shadow-2xl shadow-black/60 ${
                    sourceDrawerTab === "raw"
                      ? "w-[min(860px,calc(100vw-2rem))]"
                      : "w-[min(680px,calc(100vw-2rem))]"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-mono text-sm font-semibold text-slate-100">
                        Erp.{selectedSourceTable}
                      </h3>
                      <p className="mt-1 text-xs text-slate-400">
                        {selectedSourceDescription}
                      </p>
                      <p className="mt-1 text-[10px] text-slate-600">
                        Grain: {selectedSourceMetadata?.grain_hint ?? selectedSourceCatalog.grain}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedSourceTable(null)}
                      aria-label="Close table details"
                      className="rounded-md border border-white/10 px-2 py-1 text-[10px] text-slate-400 hover:bg-white/5"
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
                        <span key={constraint} className="rounded border border-white/10 px-2 py-1 text-slate-400">{constraint}</span>
                      ))}
                      {Object.values(selectedSourceMetadata.declared_constraints).every((items) => items.length === 0) && (
                        <span className="text-slate-600">No declared PK, FK, or UNIQUE constraints in DuckDB.</span>
                      )}
                    </div>
                  )}
                  <div className="mt-4 flex items-center gap-2 border-b border-white/10 pb-2">
                    <button
                      type="button"
                      onClick={() => setSourceDrawerTab("raw")}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        sourceDrawerTab === "raw"
                          ? "bg-blue-400/15 text-blue-200 ring-1 ring-blue-400/30"
                          : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
                      }`}
                    >
                      Raw data
                      {selectedSourceCatalog.row_count !== null && (
                        <span className="ml-1.5 text-[10px] text-slate-400">
                          ({selectedSourceCatalog.row_count.toLocaleString()})
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSourceDrawerTab("profile")}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        sourceDrawerTab === "profile"
                          ? "bg-blue-400/15 text-blue-200 ring-1 ring-blue-400/30"
                          : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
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
                    <p className="mt-4 rounded-lg border border-dashed border-white/10 p-3 text-xs text-slate-500">
                      {runId ? "This table is outside the current run's scope or its profile is still being generated." : "Start a discovery run to generate persisted DuckDB profiles for the selected scope."}
                    </p>
                  ) : (
                    <>
                      <div className="mt-3 flex flex-wrap gap-3 text-[10px] text-slate-500">
                        <span>{selectedSourceProfile.row_count.toLocaleString()} rows</span>
                        <span>{selectedSourceProfile.columns.length} columns</span>
                        <span>{selectedSourceProfile.duplicate_row_count.toLocaleString()} duplicate rows</span>
                        <span className={
                          selectedSourceClassification === "active_relevant"
                            ? "text-emerald-300"
                            : selectedSourceClassification === "empty_but_relevant"
                              ? "text-amber-300"
                              : "text-slate-300"
                        }>
                          {selectedSourceClassification?.replaceAll("_", " ") ?? "Classification pending"}
                        </span>
                      </div>
                      <div className="mt-3 max-h-[360px] overflow-auto rounded-lg border border-white/[0.06]">
                        <table className="w-full border-collapse text-left text-[10px]">
                          <thead className="sticky top-0 bg-[#101827] text-slate-500">
                            <tr className="border-b border-white/10">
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
                                <tr key={column.name} className="border-b border-white/[0.04] align-top text-slate-300">
                                  <td className="px-2 py-2">
                                    <span className="font-mono">{column.name}</span>
                                    {description?.system_column && <span className="ml-1 text-[9px] text-slate-600">system</span>}
                                    {column.observed_unique && <span className="ml-1 text-[9px] text-emerald-400">observed unique</span>}
                                    {description?.declared_key_hint && <span className="ml-1 text-[9px] text-blue-300">Ice key hint</span>}
                                    {description?.description && <span className="mt-1 block max-w-48 text-[9px] leading-4 text-slate-600">{description.description}</span>}
                                  </td>
                                  <td className="px-2 py-2 text-slate-500">{column.data_type}{column.is_nullable ? " · nullable" : ""}</td>
                                  <td className="px-2 py-2 text-right tabular-nums">{column.null_count.toLocaleString()} · {column.null_percent}%</td>
                                  <td className="px-2 py-2 text-right tabular-nums">{column.distinct_count.toLocaleString()}</td>
                                  <td className="px-2 py-2 text-right tabular-nums">{column.duplicate_count.toLocaleString()}</td>
                                  <td className="max-w-36 break-all px-2 py-2 text-slate-500">
                                    {column.min_value === null ? "—" : String(column.min_value)}
                                    {" / "}
                                    {column.max_value === null ? "—" : String(column.max_value)}
                                  </td>
                                  <td className="max-w-48 break-all px-2 py-2 text-slate-500">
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
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101827] p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                    Phase 4 · deterministic DuckDB analysis
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Keys &amp; relationships</h2>
                  <p className="mt-1 max-w-2xl text-[10px] leading-5 text-slate-500">
                    Candidate keys are tested with grouped SQL and null counts. Relationship
                    edges are shown only after value overlap is verified against the sample.
                  </p>
                </div>
                <span className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-slate-500">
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
                    className="w-full rounded-lg border border-white/10 bg-[#0b1220] px-3 py-2 text-xs text-slate-300"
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
                    className="w-full rounded-lg border border-white/10 bg-[#0b1220] px-3 py-2 text-xs text-slate-300"
                  >
                    <option value="all">All priorities</option>
                    <option value="1">Priority 1</option>
                    <option value="2">Priority 2</option>
                    <option value="3">Priority 3</option>
                  </select>
                </label>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-lg border border-white/[0.06] bg-[#0b1220] p-3">
                  <p className="text-[10px] text-slate-500">Verified relationships</p>
                  <p className="mt-1 text-lg font-semibold text-slate-100">
                    {relationshipGraph?.summary.confirmed_relationships ?? "—"}
                  </p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b1220] p-3">
                  <p className="text-[10px] text-slate-500">PODetail rows without PORel</p>
                  <p className="mt-1 text-lg font-semibold text-amber-200">
                    {relationshipSummary?.missing_porrel_parent_rows ?? "—"}
                  </p>
                  <p className="mt-1 text-[9px] text-slate-600">
                    {relationshipSummary?.missing_porrel_status ?? "not analyzed"}
                  </p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b1220] p-3">
                  <p className="text-[10px] text-slate-500">Orphan RcvDtl → PODetail</p>
                  <p className="mt-1 text-lg font-semibold text-rose-200">
                    {relationshipSummary?.orphan_records_by_child_table.RcvDtl ?? "—"}
                  </p>
                  <p className="mt-1 text-[9px] text-slate-600">
                    {relationshipSummary?.orphan_analysis_status_by_child_table.RcvDtl ?? "not analyzed"}
                  </p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b1220] p-3">
                  <p className="text-[10px] text-slate-500">Orphan APInvDtl → PODetail</p>
                  <p className="mt-1 text-lg font-semibold text-rose-200">
                    {relationshipSummary?.orphan_records_by_child_table.APInvDtl ?? "—"}
                  </p>
                  <p className="mt-1 text-[9px] text-slate-600">
                    {relationshipSummary?.orphan_analysis_status_by_child_table.APInvDtl ?? "not analyzed"}
                  </p>
                </div>
              </div>

              {!runId ? (
                <p className="mt-4 rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs text-slate-500">
                  Start a discovery run to generate candidate-key and relationship evidence.
                </p>
              ) : (
                <>
                  <div className="mt-5">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-200">Candidate keys</h3>
                      <p className="text-[10px] text-slate-500">
                        Declared constraints, observed unique values, and minimal business keys remain distinct.
                      </p>
                    </div>
                    <div className="space-y-2">
                      {filteredCandidateKeyTables.map((table) => (
                        <details
                          key={table.name}
                          className="rounded-lg border border-white/[0.06] bg-[#0b1220] px-3 py-2.5"
                        >
                          <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs text-slate-300">
                            <span className="font-mono">Erp.{table.name}</span>
                            <span className="rounded bg-white/5 px-1.5 py-1 text-[9px] text-slate-500">
                              P{table.priority} · {table.module}
                            </span>
                            <span className="ml-auto text-[10px] text-slate-500">
                              {table.business_keys.length} minimal business key{table.business_keys.length === 1 ? "" : "s"}
                            </span>
                          </summary>
                          <div className="mt-3 space-y-3 border-t border-white/[0.06] pt-3">
                            <div>
                              <p className="mb-1 text-[10px] font-medium text-slate-400">Minimal SQL-verified business keys</p>
                              {table.business_keys.length ? (
                                <div className="space-y-1">
                                  {table.business_keys.map((key) => (
                                    <div key={key.columns.join("+")} className="rounded bg-emerald-400/[0.04] px-2 py-1.5 text-[10px]">
                                      <span className="font-mono text-emerald-200">{key.columns.join(" + ")}</span>
                                      <span className="ml-2 text-slate-500">{key.row_count.toLocaleString()} rows · {key.duplicate_count} duplicates · {key.null_count} nulls</span>
                                      <p className="mt-1 leading-4 text-slate-500">{key.rationale}</p>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-[10px] text-slate-500">No minimal business key was verified within the configured search bounds.</p>
                              )}
                            </div>
                            <p className="text-[10px] text-slate-500">
                              Declared database keys: {[
                                ...table.declared_database_keys.primary_keys.map((key) => `PK ${key.columns.join(" + ")}`),
                                ...table.declared_database_keys.unique_constraints.map((key) => `UNIQUE ${key.columns.join(" + ")}`),
                              ].join(" · ") || "none"}
                              {" · "}Observed unique columns: {table.observed_unique_columns.map((column) => `${column.column}${column.is_system_column ? " (system)" : ""}`).join(", ") || "none"}
                            </p>
                            <details>
                              <summary className="cursor-pointer text-[10px] text-blue-200">
                                SQL evidence · {table.sql_evidence.length} bounded candidates tested
                              </summary>
                              <div className="mt-2 max-h-72 space-y-2 overflow-auto">
                                {table.sql_evidence
                                  .filter((item) => item.outcome !== "rejected_duplicates" || item.columns.length === 1)
                                  .map((item, index) => (
                                    <details key={`${item.outcome}-${item.columns.join("+")}-${index}`} className="rounded border border-white/[0.06] p-2">
                                      <summary className="cursor-pointer text-[9px] text-slate-400">
                                        {item.columns.join(" + ")} · {item.outcome.replaceAll("_", " ")} · {item.duplicate_count} duplicate rows · {item.null_count} null rows
                                        {item.minimal_subset ? ` · minimal subset: ${item.minimal_subset.join(" + ")}` : ""}
                                      </summary>
                                      <p className="mt-2 text-[9px] leading-4 text-slate-500">{item.rationale}</p>
                                      <pre className="mt-2 overflow-auto whitespace-pre-wrap break-all rounded bg-black/20 p-2 text-[9px] leading-4 text-slate-400">{item.uniqueness_sql}{"\n"}{item.null_sql}</pre>
                                    </details>
                                  ))}
                              </div>
                            </details>
                          </div>
                        </details>
                      ))}
                      {filteredCandidateKeyTables.length === 0 && (
                        <p className="rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs text-slate-500">
                          Candidate-key evidence is loading or no tables match these filters.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-6">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-200">Verified relationship graph</h3>
                      <span className="text-[10px] text-slate-500">
                        {filteredRelationships.length} verified edges · unmatched name candidates are excluded
                      </span>
                    </div>
                    {filteredRelationships.length ? (
                      <div className="h-[420px] overflow-hidden rounded-lg border border-white/[0.06] bg-[#0b1220]">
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
                          <Background color="#1e293b" gap={20} />
                          <Controls />
                          <MiniMap
                            pannable
                            zoomable
                            nodeColor={() => "#1e3a8a"}
                            maskColor="rgb(9 14 26 / 70%)"
                          />
                        </ReactFlow>
                      </div>
                    ) : (
                      <p className="rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs text-slate-500">
                        Relationship graph is loading or no verified edge matches these filters.
                      </p>
                    )}
                    <div className="mt-3 space-y-2">
                      {filteredRelationships.map((relationship) => {
                        const completeness = relationshipCompleteness[relationship.id];
                        return (
                          <details key={relationship.id} className="rounded-lg border border-white/[0.06] bg-[#0b1220] px-3 py-2.5">
                            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-[10px] text-slate-300">
                              <span className="font-mono">{relationship.parent_table} → {relationship.child_table}</span>
                              <span className="rounded bg-blue-400/[0.08] px-1.5 py-1 text-blue-200">{relationship.cardinality} · {relationship.referential_match_percent}% match</span>
                              <span className="ml-auto text-slate-500">{completeness?.optionality ?? "loading"} · {relationship.confidence} confidence</span>
                            </summary>
                            <div className="mt-2 grid gap-2 border-t border-white/[0.06] pt-2 text-[9px] text-slate-500 sm:grid-cols-2 xl:grid-cols-4">
                              <span>Join columns: <span className="font-mono text-slate-300">{relationship.columns.join(" + ")}</span></span>
                              <span>Matching child rows: {relationship.evidence.matching_child_rows.toLocaleString()}</span>
                              <span>Parent rows without child: {relationship.evidence.parent_without_children.toLocaleString()}</span>
                              <span>Orphan child rows: {relationship.evidence.orphan_child_rows.toLocaleString()}</span>
                              <span>Incomplete references: {relationship.evidence.incomplete_reference_rows.toLocaleString()}</span>
                              <span>Duplicate child rows per parent: {relationship.evidence.duplicate_child_rows.toLocaleString()}</span>
                              {completeness && <span className="sm:col-span-2 xl:col-span-4">{completeness.safe_strategy}</span>}
                            </div>
                            <details className="mt-2">
                              <summary className="cursor-pointer text-[9px] text-blue-200">SQL overlap and cardinality evidence</summary>
                              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-black/20 p-2 text-[9px] leading-4 text-slate-400">{relationship.evidence.sql}</pre>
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
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101827] p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                    Phase 5 · deterministic grain and model proposal
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Dimensional model workspace</h2>
                  <p className="mt-1 max-w-2xl text-[10px] leading-5 text-slate-500">
                    Fact processes stay at their verified source grains. Dimension lookups
                    use verified many-to-one paths; warehouse objects are proposals, not
                    materialized tables.
                  </p>
                </div>
                <span className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-slate-500">
                  {dimensionalModel
                    ? `${dimensionalModel.summary.fact_count} facts · ${dimensionalModel.summary.dimension_count} dimensions`
                    : "Run-backed model"}
                </span>
              </div>

              {!runId ? (
                <p className="mt-4 rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs text-slate-500">
                  Start a discovery run to classify source grains and design the dimensional model.
                </p>
              ) : !dimensionalModel ? (
                <p className="mt-4 rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs text-slate-500">
                  The model artifacts are being loaded or were not produced by this run.
                </p>
              ) : (
                <>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <div className="rounded-lg border border-white/[0.06] bg-[#0b1220] p-3">
                      <p className="text-[10px] text-slate-500">Separate fact processes</p>
                      <p className="mt-1 text-lg font-semibold text-blue-200">
                        {dimensionalModel.summary.fact_count}
                      </p>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-[#0b1220] p-3">
                      <p className="text-[10px] text-slate-500">Conformed dimensions</p>
                      <p className="mt-1 text-lg font-semibold text-emerald-200">
                        {dimensionalModel.summary.dimension_count}
                      </p>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-[#0b1220] p-3">
                      <p className="text-[10px] text-slate-500">Role-playing date roles</p>
                      <p className="mt-1 text-lg font-semibold text-slate-100">
                        {dimensionalModel.summary.role_playing_date_count}
                      </p>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-[#0b1220] p-3">
                      <p className="text-[10px] text-slate-500">Model warnings</p>
                      <p className={`mt-1 text-lg font-semibold ${
                        dimensionalModel.summary.warning_count ? "text-amber-200" : "text-emerald-200"
                      }`}>
                        {dimensionalModel.summary.warning_count}
                      </p>
                    </div>
                  </div>

                  <div className="mt-5">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-200">Fact constellation</h3>
                      <span className="text-[10px] text-slate-500">
                        Green nodes: dimensions · blue nodes: facts · edges: roles
                      </span>
                    </div>
                    {modelFlowNodes.length ? (
                      <div className="h-[540px] overflow-hidden rounded-lg border border-white/[0.06] bg-[#0b1220]">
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
                          <Background color="#1e293b" gap={20} />
                          <Controls />
                          <MiniMap
                            pannable
                            zoomable
                            nodeColor={(node) =>
                              (node.data as ModelCanvasNodeData).kind === "fact"
                                ? "#2563eb"
                                : "#059669"
                            }
                            maskColor="rgb(9 14 26 / 70%)"
                          />
                        </ReactFlow>
                      </div>
                    ) : (
                      <p className="rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs text-slate-500">
                        No in-scope fact and dimension relationships were verified.
                      </p>
                    )}
                  </div>

                  <div className="mt-5 grid gap-4 xl:grid-cols-2">
                    <div>
                      <h3 className="mb-2 text-sm font-semibold text-slate-200">Fact tables</h3>
                      <div className="space-y-2">
                        {dimensionalModel.facts.map((fact) => (
                          <details
                            key={fact.name}
                            className="rounded-lg border border-white/[0.06] bg-[#0b1220] px-3 py-2.5"
                          >
                            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs text-slate-300">
                              <span className="font-mono">{fact.name}</span>
                              <span className="rounded bg-blue-400/[0.08] px-1.5 py-1 text-[9px] text-blue-200">
                                Erp.{fact.source_table}
                              </span>
                              <span className="ml-auto text-[9px] text-slate-500">
                                {fact.grain_verified ? "verified grain" : "grain needs review"}
                              </span>
                            </summary>
                            <div className="mt-3 space-y-3 border-t border-white/[0.06] pt-3 text-[10px]">
                              <p className="leading-5 text-slate-300">
                                <span className="text-slate-500">Grain: </span>
                                {fact.grain ?? "No metadata grain hint"}
                                {" · "}
                                <span className="font-mono text-slate-400">
                                  {fact.source_business_key_columns?.join(" + ") || "No verified business key"}
                                </span>
                              </p>
                              <p className="leading-5 text-slate-400">
                                <span className="text-slate-500">Surrogate key: </span>
                                <span className="font-mono">{fact.surrogate_key.name}</span>
                                {" · "}
                                {fact.surrogate_key.generation}
                              </p>
                              <div>
                                <p className="mb-1 text-slate-500">Measures</p>
                                <div className="flex flex-wrap gap-1.5">
                                  {fact.measures.map((measure) => (
                                    <span
                                      key={measure.name}
                                      className="rounded bg-white/[0.04] px-2 py-1 text-slate-300"
                                    >
                                      {measure.name} · {measure.aggregation}
                                      {measure.source_column ? ` · ${measure.source_column}` : ""}
                                    </span>
                                  ))}
                                </div>
                              </div>
                              <p className="leading-5 text-slate-400">
                                <span className="text-slate-500">Dimensions: </span>
                                {fact.dimensions.map((dimension) =>
                                  `${dimension.name} (${dimension.role})`,
                                ).join(" · ") || "No verified dimension lookup in scope"}
                              </p>
                              {fact.degenerate_dimensions.length > 0 && (
                                <p className="text-slate-400">
                                  Degenerate attributes: <span className="font-mono">{fact.degenerate_dimensions.join(", ")}</span>
                                </p>
                              )}
                              {fact.optional_child_findings.length > 0 && (
                                <div className="rounded border border-amber-400/15 bg-amber-400/[0.03] p-2 text-slate-400">
                                  <p className="mb-1 font-medium text-amber-200">Optional child findings</p>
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
                                  <summary className="cursor-pointer text-blue-200">Source-to-target lineage</summary>
                                  <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded bg-black/20 p-2 text-[9px] leading-4 text-slate-400">
                                    {JSON.stringify(fact.source_to_target_lineage, null, 2)}
                                  </pre>
                                </details>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedPreviewModelTable(fact.name);
                                    modelPreviewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                                  }}
                                  className="rounded-md border border-blue-400/25 bg-blue-400/10 px-2.5 py-1 text-[10px] font-medium text-blue-200 hover:bg-blue-400/20"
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
                      <h3 className="mb-2 text-sm font-semibold text-slate-200">Conformed dimensions</h3>
                      <div className="space-y-2">
                        {dimensionalModel.dimensions.map((dimension) => (
                          <details
                            key={dimension.name}
                            className="rounded-lg border border-white/[0.06] bg-[#0b1220] px-3 py-2.5"
                          >
                            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs text-slate-300">
                              <span className="font-mono">{dimension.name}</span>
                              <span className="rounded bg-emerald-400/[0.08] px-1.5 py-1 text-[9px] text-emerald-200">
                                {dimension.source_table ? `Erp.${dimension.source_table}` : "Generated calendar"}
                              </span>
                              <span className="ml-auto text-[9px] text-slate-500">{dimension.scd_strategy}</span>
                            </summary>
                            <div className="mt-3 space-y-2 border-t border-white/[0.06] pt-3 text-[10px] leading-5 text-slate-400">
                              <p>
                                <span className="text-slate-500">Business key: </span>
                                <span className="font-mono">{dimension.business_key_columns.join(" + ") || "Generated"}</span>
                                {" · "}
                                <span className="text-slate-500">Surrogate: </span>
                                <span className="font-mono">{dimension.surrogate_key.name}</span>
                              </p>
                              <p>
                                <span className="text-slate-500">SCD attributes: </span>
                                {dimension.scd_attributes.join(", ") || "Generated calendar attributes"}
                              </p>
                              {dimension.role_playing_roles?.map((role) => (
                                <p key={`${role.fact_name}-${role.role}`} className="text-blue-200">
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
                                  className="rounded-md border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-1 text-[10px] font-medium text-emerald-200 hover:bg-emerald-400/20"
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
                      className="mt-5 scroll-mt-24 rounded-lg border border-white/[0.08] bg-[#0b1220] p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-200">
                            Modelled table sample data
                          </h3>
                          <p className="mt-1 text-[10px] text-slate-400">
                            {activePreviewModelMeta?.kind === "fact" ? "Fact" : "Dimension"}:{" "}
                            <span className="font-mono text-slate-200">{activePreviewModelTable}</span>
                            {activePreviewModelMeta?.sourceTable
                              ? ` · Source Erp.${activePreviewModelMeta.sourceTable}`
                              : " · Generated calendar"}
                            {activePreviewModelMeta?.grain
                              ? ` · ${activePreviewModelMeta.grain}`
                              : ""}
                          </p>
                        </div>
                        <label className="flex items-center gap-2 text-[10px] text-slate-400">
                          <span>Table</span>
                          <select
                            aria-label="Select modelled table to preview"
                            value={activePreviewModelTable}
                            onChange={(event) => setSelectedPreviewModelTable(event.target.value)}
                            className="rounded-md border border-white/10 bg-[#101827] px-2.5 py-1.5 font-mono text-xs text-slate-200 outline-none focus:border-blue-400/50"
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
                                  ? table.kind === "fact"
                                    ? "border-blue-400/40 bg-blue-400/15 text-blue-200"
                                    : "border-emerald-400/40 bg-emerald-400/15 text-emerald-200"
                                  : "border-white/10 bg-[#101827] text-slate-400 hover:border-white/20 hover:text-slate-200"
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

                  <div className="mt-5 rounded-lg border border-white/[0.06] bg-[#0b1220] p-3">
                    <h3 className="text-sm font-semibold text-slate-200">Common-grain reconciliation</h3>
                    <p className="mt-2 text-[10px] leading-5 text-slate-400">
                      {dimensionalModel.common_grain_reconciliation.strategy}
                    </p>
                    {dimensionalModel.common_grain_reconciliation.fact_sources.length > 0 && (
                      <p className="mt-2 font-mono text-[9px] text-slate-500">
                        Target grain: {dimensionalModel.common_grain_reconciliation.key_columns.join(" + ")}
                        {" · "}
                        {dimensionalModel.common_grain_reconciliation.fact_sources.map((source) => source.fact_name).join(" · ")}
                      </p>
                    )}
                    <p className="mt-2 text-[9px] text-slate-500">
                      No child rows are synthesized · bridge tables proposed: 0 · model status: design only
                    </p>
                  </div>

                  {(dimensionalModel.warnings.length > 0 ||
                    dimensionalModel.out_of_scope_dimensions.length > 0 ||
                    (tableGrains?.warnings.length ?? 0) > 0) && (
                    <div className="mt-5 rounded-lg border border-amber-400/15 bg-amber-400/[0.03] p-3">
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-200">
                        <AlertTriangle size={14} /> Model warnings and scope limits
                      </h3>
                      <ul className="mt-2 space-y-1.5 text-[10px] leading-5 text-slate-400">
                        {dimensionalModel.warnings.map((warning, index) => (
                          <li key={`${warning.type}-${warning.model_object ?? ""}-${index}`}>
                            {warning.message}
                          </li>
                        ))}
                        {tableGrains?.warnings.map((warning, index) => (
                          <li key={`grain-${warning.type}-${index}`}>{warning.message}</li>
                        ))}
                        {dimensionalModel.out_of_scope_dimensions.map((dimension) => (
                          <li key={dimension.name}>
                            {dimension.name} is not included because source table Erp.{dimension.source_table} is outside this run&apos;s scope.
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {tableGrains && (
                    <details className="mt-5 rounded-lg border border-white/[0.06] bg-[#0b1220] px-3 py-2.5">
                      <summary className="cursor-pointer text-xs font-semibold text-slate-200">
                        Source grain evidence · {tableGrains.summary.verified_grains}/{tableGrains.summary.tables_classified} verified
                      </summary>
                      <div className="mt-3 max-h-80 overflow-auto">
                        <table className="w-full border-collapse text-left text-[9px]">
                          <thead className="sticky top-0 bg-[#0b1220] text-slate-500">
                            <tr>
                              <th className="px-2 py-2">Source table</th>
                              <th className="px-2 py-2">Declared grain</th>
                              <th className="px-2 py-2">SQL-verified key</th>
                              <th className="px-2 py-2">Confidence</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tableGrains.tables.map((table) => (
                              <tr key={table.name} className="border-t border-white/[0.04] text-slate-400">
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
              className="scroll-mt-24 rounded-2xl border border-amber-400/20 bg-[#101827] p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-300">
                    Phase 6 · human-in-the-loop
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Human Approval Center</h2>
                  <p className="mt-1 max-w-2xl text-[10px] leading-5 text-slate-500">
                    Decisions are persisted in SQLite and resume the existing LangGraph
                    checkpoint. The workflow status changes only when the backend emits it.
                  </p>
                </div>
                <span className="rounded-md border border-amber-300/20 bg-amber-300/[0.04] px-2 py-1 text-[10px] text-amber-200">
                  {pendingApprovals.length} pending
                </span>
              </div>

              {approvalMessage && (
                <p className="mt-4 rounded-lg border border-blue-300/15 bg-blue-300/[0.04] px-3 py-2 text-[10px] text-blue-200">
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
                          ? "border-amber-300/35 bg-amber-300/[0.06]"
                          : "border-white/[0.06] bg-[#0b1220] hover:border-white/15"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold text-amber-200">
                          {approval.risk_level.toUpperCase()} RISK
                        </span>
                        <span className="text-[9px] text-slate-500">
                          Review {approval.evaluation_cycle}
                        </span>
                      </div>
                      <p className="mt-2 text-xs font-medium text-slate-200">
                        {approval.title}
                      </p>
                      <p className="mt-1 line-clamp-2 text-[10px] leading-4 text-slate-500">
                        {approval.summary}
                      </p>
                      <p className="mt-2 break-all font-mono text-[9px] text-slate-600">
                        Run {approval.run_id}
                      </p>
                    </button>
                  ))}
                  {pendingApprovals.length === 0 && (
                    <p className="rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs text-slate-500">
                      No pending approval requests.
                    </p>
                  )}
                  {approvalRequests.some((approval) => approval.status !== "pending") && (
                    <details className="rounded-lg border border-white/[0.06] bg-[#0b1220] px-3 py-2">
                      <summary className="cursor-pointer text-[10px] text-slate-400">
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
                              className="flex w-full items-center justify-between gap-2 text-left text-[9px] text-slate-500 hover:text-slate-300"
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
                  <div className="rounded-lg border border-white/[0.06] bg-[#0b1220] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-200">
                          {selectedApproval.reason_code} · {selectedApproval.risk_level} risk
                        </p>
                        <h3 className="mt-1 text-sm font-semibold text-slate-100">
                          {selectedApproval.title}
                        </h3>
                      </div>
                      <span className="rounded bg-white/5 px-2 py-1 text-[9px] capitalize text-slate-400">
                        {selectedApproval.status.replaceAll("_", " ")}
                      </span>
                    </div>
                    <p className="mt-2 text-[10px] leading-5 text-slate-400">
                      {selectedApproval.summary}
                    </p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      <div className="rounded bg-black/15 p-2">
                        <p className="text-[9px] text-slate-600">Affected node</p>
                        <p className="mt-1 font-mono text-[10px] text-slate-300">
                          {selectedApproval.node_id}
                        </p>
                      </div>
                      <div className="rounded bg-black/15 p-2">
                        <p className="text-[9px] text-slate-600">Evidence artifact</p>
                        <p className="mt-1 font-mono text-[10px] text-slate-300">
                          {selectedApproval.artifact_id ?? "Unavailable"} · v
                          {selectedApproval.artifact_version}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3">
                      <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-500">
                        Blocked downstream nodes
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {selectedApproval.blocked_downstream_nodes.map((node) => (
                          <span
                            key={node}
                            className="rounded bg-amber-300/[0.06] px-2 py-1 font-mono text-[9px] text-amber-100"
                          >
                            {node}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="mt-4">
                      <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-500">
                        Validation evidence
                      </p>
                      {currentApprovalEvidence ? (
                        <>
                          <div className="mt-2 grid gap-2 sm:grid-cols-3">
                            <div className="rounded bg-black/15 p-2">
                              <p className="text-[9px] text-slate-600">High-risk findings</p>
                              <p className="mt-1 text-sm font-semibold text-rose-200">
                                {currentApprovalEvidence.summary.high_risk_findings}
                              </p>
                            </div>
                            <div className="rounded bg-black/15 p-2">
                              <p className="text-[9px] text-slate-600">Fact pairs checked</p>
                              <p className="mt-1 text-sm font-semibold text-slate-200">
                                {currentApprovalEvidence.summary.cross_fact_pairs_checked}
                              </p>
                            </div>
                            <div className="rounded bg-black/15 p-2">
                              <p className="text-[9px] text-slate-600">Fan-out pairs</p>
                              <p className="mt-1 text-sm font-semibold text-amber-200">
                                {currentApprovalEvidence.summary.fanout_pairs}
                              </p>
                            </div>
                          </div>
                          <div className="mt-3 rounded-lg border border-rose-300/15 bg-rose-300/[0.03] p-3">
                            <p className="text-[10px] font-semibold text-rose-100">
                              Why the workflow paused
                            </p>
                            <p className="mt-1 text-[10px] leading-5 text-slate-400">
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
                                    className="rounded bg-black/20 p-2"
                                  >
                                    <p className="text-[10px] font-medium text-slate-200">
                                      {simulation
                                        ? `${simulation.left_table} (${simulation.left_fact}) × ${simulation.right_table} (${simulation.right_fact})`
                                        : `${finding.left_fact ?? "Fact"} × ${finding.right_fact ?? "fact"}`}
                                    </p>
                                    <p className="mt-1 text-[9px] leading-4 text-slate-400">
                                      {finding.message}
                                      {simulation &&
                                        ` Joined on ${simulation.join_columns.join(" + ")}, ${simulation.input_row_count.toLocaleString()} ${simulation.left_table} rows and ${simulation.right_input_row_count.toLocaleString()} ${simulation.right_table} rows produced ${simulation.joined_row_count.toLocaleString()} joined rows (${simulation.fan_out_ratio ?? "n/a"}×).`}
                                    </p>
                                    {simulation?.measure_reconciliation.map(
                                      (measure) => (
                                        <p
                                          key={`${finding.id}-${measure.left_measure}-${measure.right_measure}`}
                                          className="mt-1 text-[9px] text-amber-100/80"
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
                              className="mt-3 inline-flex text-[10px] font-medium text-blue-200 underline decoration-blue-200/30 underline-offset-2 hover:text-blue-100"
                            >
                              View all join validation details
                            </a>
                          </div>
                        </>
                      ) : (
                        <p className="mt-2 text-[10px] text-slate-500">
                          {selectedApproval.artifact_id
                            ? "Loading the persisted validation artifact…"
                            : "No validation artifact is attached."}
                        </p>
                      )}
                    </div>

                    {selectedApproval.status === "pending" && (
                      <div className="mt-4 space-y-2 border-t border-white/[0.06] pt-3">
                        <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-500">
                          Recommended: {selectedApproval.proposed_action.replaceAll("_", " ")}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={approvalBusy}
                            onClick={() =>
                              void submitApprovalDecision(selectedApproval, "approve")
                            }
                            className="rounded-md bg-emerald-500/15 px-3 py-2 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={approvalBusy}
                            onClick={() =>
                              void submitApprovalDecision(selectedApproval, "reject")
                            }
                            className="rounded-md bg-rose-500/10 px-3 py-2 text-[10px] font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                          >
                            Reject & re-evaluate
                          </button>
                          <button
                            type="button"
                            disabled={approvalBusy}
                            onClick={() => void cancelApprovalRun(selectedApproval)}
                            className="rounded-md border border-white/10 px-3 py-2 text-[10px] text-slate-400 hover:bg-white/5 disabled:opacity-50"
                          >
                            Cancel run
                          </button>
                        </div>
                        <div className="space-y-2">
                          {selectedApproval.alternatives.map((alternative) => (
                            <div
                              key={alternative.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded bg-black/15 p-2"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-[10px] text-slate-300">
                                  {alternative.label}
                                </p>
                                <p className="mt-1 text-[9px] leading-4 text-slate-600">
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
                                className="rounded border border-blue-300/15 px-2 py-1.5 text-[9px] text-blue-200 hover:bg-blue-300/[0.06] disabled:opacity-50"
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
                  <p className="rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs text-slate-500">
                    Approval details appear here when a risk policy creates a review request.
                  </p>
                )}
              </div>
            </section>
            <section
              id="join-model-validation"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101827] p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                    Phase 6 · DuckDB join simulations
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Join & Model Validation</h2>
                  <p className="mt-1 max-w-2xl text-[10px] leading-5 text-slate-500">
                    Real read-only DuckDB checks compare verified dimension joins and
                    diagnostic raw independent-fact joins. Fan-out above one is evidence
                    to interpret against grain, not an automatic failure.
                  </p>
                </div>
                <span className={`rounded-md border px-2 py-1 text-[10px] capitalize ${
                  joinValidation?.status === "high_risk_findings"
                    ? "border-rose-300/20 bg-rose-300/[0.04] text-rose-200"
                    : joinValidation?.status === "passed"
                      ? "border-emerald-300/20 bg-emerald-300/[0.04] text-emerald-200"
                      : "border-amber-300/20 bg-amber-300/[0.04] text-amber-200"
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
                      <div key={label} className="rounded-lg border border-white/[0.06] bg-[#0b1220] p-2.5">
                        <p className="text-[9px] text-slate-500">{label}</p>
                        <p className={`mt-1 text-sm font-semibold ${
                          label === "High risk" && value ? "text-rose-200" : "text-slate-200"
                        }`}>{value}</p>
                      </div>
                    ))}
                  </div>
                  <div className="mt-5">
                    <h3 className="mb-2 text-xs font-semibold text-slate-200">
                      Verified dimension joins
                    </h3>
                    <div className="space-y-2">
                      {joinValidation.direct_relationship_checks.map((check) => (
                        <details
                          key={check.id}
                          className="rounded-lg border border-white/[0.06] bg-[#0b1220] px-3 py-2.5"
                        >
                          <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-[10px] text-slate-300">
                            <span className="font-mono">{check.child_table} → {check.parent_table}</span>
                            <span className="rounded bg-blue-300/[0.06] px-1.5 py-1 text-blue-200">
                              {check.expected_cardinality} · child-to-parent fan-out{" "}
                              {check.child_to_parent_fan_out_ratio ?? "n/a"}
                            </span>
                            <span className={`ml-auto capitalize ${
                              check.risk_level === "high" ? "text-rose-200" :
                              check.risk_level === "medium" ? "text-amber-200" : "text-emerald-200"
                            }`}>{check.risk_level}</span>
                          </summary>
                          <div className="mt-2 grid gap-2 border-t border-white/[0.06] pt-2 text-[9px] text-slate-500 sm:grid-cols-2 xl:grid-cols-4">
                            <span>Parent key unique: {check.parent_is_unique ? "yes" : "no"}</span>
                            <span>Matching child rows: {check.matching_child_rows.toLocaleString()}</span>
                            <span>Unmatched child rows: {check.unmatched_child_rows.toLocaleString()}</span>
                            <span>Parents without children: {check.parent_without_children.toLocaleString()}</span>
                            <span className="sm:col-span-2 xl:col-span-4">{check.risk_summary}</span>
                          </div>
                          <details className="mt-2">
                            <summary className="cursor-pointer text-[9px] text-blue-200">
                              Executed DuckDB SQL
                            </summary>
                            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded bg-black/20 p-2 text-[9px] leading-4 text-slate-400">
                              {check.sql}
                            </pre>
                          </details>
                        </details>
                      ))}
                    </div>
                  </div>
                  <div className="mt-5">
                    <h3 className="mb-2 text-xs font-semibold text-slate-200">
                      Diagnostic raw fact-pair simulations
                    </h3>
                    <div className="space-y-2">
                      {joinValidation.cross_fact_simulations.map((simulation) => (
                        <details
                          key={simulation.id}
                          className="rounded-lg border border-white/[0.06] bg-[#0b1220] px-3 py-2.5"
                        >
                          <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-[10px] text-slate-300">
                            <span className="font-mono">{simulation.left_table} × {simulation.right_table}</span>
                            <span className="rounded bg-white/5 px-1.5 py-1 text-slate-400">
                              {simulation.join_columns.join(" + ")}
                            </span>
                            <span className={`ml-auto capitalize ${
                              simulation.risk_level === "high" ? "text-rose-200" :
                              simulation.risk_level === "medium" ? "text-amber-200" : "text-emerald-200"
                            }`}>
                              {simulation.risk_level} · {simulation.fan_out_ratio ?? "n/a"}×
                            </span>
                          </summary>
                          <div className="mt-2 grid gap-2 border-t border-white/[0.06] pt-2 text-[9px] text-slate-500 sm:grid-cols-2 xl:grid-cols-4">
                            <span>{simulation.left_table} input: {simulation.input_row_count.toLocaleString()}</span>
                            <span>{simulation.right_table} input: {simulation.right_input_row_count.toLocaleString()}</span>
                            <span>Joined rows: {simulation.joined_row_count.toLocaleString()}</span>
                            <span>Matched rows: {simulation.matched_join_row_count.toLocaleString()}</span>
                            <span>Distinct shared-grain groups after join: {simulation.distinct_grain_key_count_after.toLocaleString()}</span>
                            <span>M:N: {simulation.many_to_many ? "detected" : "not detected"}</span>
                            <span className="sm:col-span-2 xl:col-span-4">{simulation.risk_summary}</span>
                          </div>
                          {simulation.measure_reconciliation.map((measure, index) => (
                            <p key={`${simulation.id}-measure-${index}`} className="mt-2 text-[9px] text-slate-400">
                              {measure.left_measure}: {measure.left_source_total ?? "n/a"} → {measure.left_joined_total ?? "n/a"}
                              {measure.left_measure_changed ? " (changed)" : ""}
                              {" · "}
                              {measure.right_measure}: {measure.right_source_total ?? "n/a"} → {measure.right_joined_total ?? "n/a"}
                              {measure.right_measure_changed ? " (changed)" : ""}
                            </p>
                          ))}
                          <details className="mt-2">
                            <summary className="cursor-pointer text-[9px] text-blue-200">
                              Executed DuckDB SQL
                            </summary>
                            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded bg-black/20 p-2 text-[9px] leading-4 text-slate-400">
                              {simulation.sql}
                            </pre>
                          </details>
                        </details>
                      ))}
                    </div>
                  </div>
                  <p className="mt-4 text-[9px] leading-4 text-slate-600">
                    Source: {joinValidation.source} · diagnostic raw-fact joins are not
                    proposed model relationships · generated SQL was not executed against SQL Server.
                  </p>
                </>
              ) : (
                <p className="mt-4 rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs text-slate-500">
                  Start a run to inspect persisted join-cardinality and measure-reconciliation evidence.
                </p>
              )}
            </section>
            <section
              id="sql-exports"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101827] p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                    Phase 7 · SQL generation and export
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">SQL &amp; exports</h2>
                  <p className="mt-1 max-w-2xl text-[10px] leading-5 text-slate-500">
                    Edit generated assets, validate SQL against the static T-SQL
                    contract, and reconcile source measures with read-only DuckDB checks.
                  </p>
                </div>
                <span className="rounded-md border border-amber-300/20 bg-amber-300/[0.04] px-2.5 py-1.5 text-[10px] font-medium text-amber-200">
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
                        ? "border-blue-300/30 bg-blue-300/10 text-blue-100"
                        : "border-white/10 text-slate-400 hover:bg-white/[0.04]"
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
                    className="inline-flex items-center gap-1.5 rounded-md border border-blue-300/20 bg-blue-300/10 px-3 py-1.5 text-[10px] text-blue-100 hover:bg-blue-300/15 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <RefreshCw size={12} className={sqlValidationBusy ? "animate-spin" : ""} />
                    {sqlValidationBusy ? "Validating..." : "Validate & save SQL"}
                  </button>
                  {selectedAssetArtifact && (
                    <a
                      href={`${API_BASE_URL}/api/artifacts/${selectedAssetArtifact.id}/download`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-white/10 px-3 py-1.5 text-[10px] text-slate-300 hover:bg-white/[0.04]"
                    >
                      <Download size={12} /> Download file
                    </a>
                  )}
                  {modelArtifact && (
                    <a
                      href={`${API_BASE_URL}/api/models/${modelArtifact.id}/export`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300/20 bg-emerald-300/[0.06] px-3 py-1.5 text-[10px] text-emerald-200 hover:bg-emerald-300/10"
                    >
                      <Download size={12} /> Download ZIP
                    </a>
                  )}
                </div>
              </div>
              <div className="mt-3 overflow-hidden rounded-xl border border-white/10">
                <MonacoEditor
                  height="520px"
                  theme="vs-dark"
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
                <p className="mt-3 rounded-lg border border-dashed border-white/10 px-3 py-3 text-center text-xs text-slate-500">
                  Complete a workflow run to generate model SQL and exports.
                </p>
              )}
              {sqlValidationError && (
                <p role="alert" className="mt-3 text-xs text-rose-200">
                  {sqlValidationError}
                </p>
              )}
              {sqlValidationStatus && (
                <div className="mt-4 rounded-lg border border-white/[0.06] bg-[#0b1220] p-3">
                  <div className="flex flex-wrap items-center gap-3 text-[10px]">
                    <span className="font-semibold uppercase tracking-wider text-slate-500">
                      Validation
                    </span>
                    <span className="capitalize text-slate-200">{sqlValidationStatus}</span>
                    <span className="text-slate-500">
                      Static T-SQL: {String(staticValidation?.status ?? "unknown")}
                    </span>
                    <span className="text-slate-500">
                      Local DuckDB: {String(duckdbReconciliation?.status ?? "unknown")}
                    </span>
                  </div>
                  <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[9px] leading-4 text-slate-400">
                    {JSON.stringify(sqlValidationReport, null, 2)}
                  </pre>
                </div>
              )}
              <p className="mt-3 text-[9px] leading-4 text-slate-600">
                T-SQL is parsed statically; reconciliation queries run read-only against
                the embedded DuckDB sample. No generated SQL is executed on SQL Server.
              </p>
            </section>
          </section>

          <aside id="workflow-runs" ref={workflowRef} className="scroll-mt-24 space-y-6">
            <div className="rounded-2xl border border-white/10 bg-[#101827] p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                    Workflow run
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Discovery spine</h2>
                </div>
                <Activity className="text-blue-300" size={18} />
              </div>
              <div className="mt-4 rounded-lg border border-white/10 bg-[#0b1220] px-3 py-2.5">
                <p className="text-[10px] uppercase tracking-wider text-slate-600">Run ID</p>
                <p className="mt-1 break-all font-mono text-xs text-slate-300">{runId ?? "No run started"}</p>
              </div>
              <div className="workflow-canvas mt-4 h-[330px] overflow-hidden rounded-xl border border-white/10 bg-[#0b1220]">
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
                  <Background color="#253247" gap={20} size={1} />
                  <Controls position="bottom-left" />
                  <MiniMap
                    position="bottom-right"
                    style={{ width: 180, height: 135 }}
                    pannable
                    zoomable
                    nodeColor={(node) => {
                      const status = (node.data as WorkflowNodeData).status;
                      return status === "completed"
                        ? "#34d399"
                        : status === "running"
                          ? "#60a5fa"
                          : status === "waiting_for_approval" || status === "warning"
                            ? "#fbbf24"
                          : status === "failed"
                            ? "#f87171"
                            : "#475569";
                    }}
                    maskColor="rgb(9 14 26 / 70%)"
                  />
                </ReactFlow>
              </div>
              <div className="mt-3 flex flex-wrap gap-4 text-[10px] text-slate-500">
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-slate-600" />Not started</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-blue-400" />Running</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-emerald-400" />Completed</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-amber-400" />Warning / approval</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-amber-700" />Blocked</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-red-400" />Failed</span>
              </div>
              {runStatus && (
                <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-4 text-xs">
                  <span className="text-slate-500">Run status</span>
                  <span className={`font-medium ${
                    runStatus === "completed" ? "text-emerald-300" :
                    runStatus === "failed" ? "text-red-300" :
                    runStatus === "waiting_for_approval" ? "text-amber-200" :
                    runStatus === "cancelled" ? "text-slate-500" : "text-blue-300"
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
                      className="rounded-lg border border-red-400/20 bg-red-400/10 px-3 py-2 text-xs font-medium text-red-200 transition hover:bg-red-400/20 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Cancel run
                    </button>
                  )}
                  {runStatus === "failed" && failedNode && (
                    <button
                      type="button"
                      onClick={() => void retryFailedNode()}
                      disabled={runActionBusy}
                      className="rounded-lg border border-blue-400/20 bg-blue-400/10 px-3 py-2 text-xs font-medium text-blue-200 transition hover:bg-blue-400/20 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Retry {failedNode.data.label}
                    </button>
                  )}
                  {runActionMessage && (
                    <p className="text-xs text-slate-400" role="status">
                      {runActionMessage}
                    </p>
                  )}
                </div>
              )}
              {artifacts.length > 0 && (
                <div className="mt-4 border-t border-white/10 pt-4">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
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
                        className="flex items-center gap-2 font-mono text-xs text-slate-300 hover:text-blue-200"
                      >
                        <ScrollText size={13} className="text-blue-300" />
                        {artifact.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-white/10 bg-[#101827] p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                    Event stream
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">Backend activity</h2>
                </div>
                <span className="size-2 rounded-full bg-slate-600" />
              </div>
              <div className="mt-4 max-h-[280px] space-y-2 overflow-auto">
                {activity.length === 0 && (
                  <p className="rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs text-slate-600">
                    Start a run to view persisted workflow events.
                  </p>
                )}
                {[...activity].reverse().map((event, index) => (
                  <div key={`${event.type}-${index}`} className="rounded-lg bg-[#0b1220] px-3 py-2.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-300">
                      {event.type.replaceAll("_", " ")}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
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
          className="fixed bottom-4 right-4 top-4 z-40 flex w-[min(460px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0d1523] shadow-2xl shadow-black/60"
        >
          <div className="flex items-start justify-between border-b border-white/10 px-5 py-4">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-blue-300">
                {inspectorSelection.kind === "node" ? "Agent / task inspector" : "Artifact handoff"}
              </p>
              <h2 className="mt-1 truncate text-sm font-semibold text-slate-100">
                {inspectorSelection.kind === "node"
                  ? inspectorNode?.data.label ?? inspectorSelection.label
                  : `${nodes.find((node) => node.id === inspectorSelection.source)?.data.label ?? inspectorSelection.source} → ${nodes.find((node) => node.id === inspectorSelection.target)?.data.label ?? inspectorSelection.target}`}
              </h2>
              <p className="mt-1 text-[10px] text-slate-500">
                {inspectorSelection.kind === "node"
                  ? `Node ID: ${inspectorSelection.id}`
                  : `Edge ID: ${inspectorSelection.id}`}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close agent inspector"
              onClick={() => setInspectorSelection(null)}
              className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white"
            >
              <PanelRightClose size={16} />
            </button>
          </div>
          <div role="tablist" aria-label="Inspector details" className="grid grid-cols-4 border-b border-white/10 px-3">
            {inspectorTabs.map((tab) => (
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === tab}
                key={tab}
                onClick={() => setInspectorTab(tab)}
                className={`border-b-2 px-2 py-3 text-[11px] transition ${
                  inspectorTab === tab
                    ? "border-blue-400 text-blue-200"
                    : "border-transparent text-slate-500 hover:text-slate-300"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-5">
            {inspectorError && (
              <p role="alert" className="mb-3 flex items-center gap-2 text-xs text-red-300">
                <CircleAlert size={14} /> {inspectorError}
              </p>
            )}
            {inspectorTab === "Input" && (
              <div className="space-y-4">
                {inspectorNodeId === "workflow_start" || inspectorNodeId === "validate_scope" ? (
                  <div>
                    <p className="mb-2 text-xs font-medium text-slate-300">Run configuration</p>
                    <pre className="overflow-auto rounded-lg border border-white/10 bg-[#080e18] p-3 text-[10px] leading-5 text-slate-400">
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
                  <p className="rounded-lg border border-dashed border-white/10 p-4 text-xs leading-5 text-slate-500">
                    {inspectorLoading ? "Loading upstream artifact…" : "No persisted upstream artifact is available for this node yet."}
                  </p>
                )}
                {inspectorSelection.kind === "edge" && (
                  <div className="rounded-lg border border-blue-400/20 bg-blue-400/[0.04] p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-300">Handoff contract</p>
                    <p className="mt-2 text-xs leading-5 text-slate-400">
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
                      <p className="truncate text-xs font-medium text-slate-200">{inspectorOutput.name}</p>
                      <p className="mt-1 text-[10px] text-slate-500">
                        v{inspectorOutput.version} · {inspectorOutput.producer_node}
                      </p>
                    </div>
                    <a
                      href={`${API_BASE_URL}/api/artifacts/${inspectorOutput.id}/download`}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/10 px-2 py-1.5 text-[10px] text-slate-300 hover:bg-white/5"
                    >
                      <Download size={12} /> Download
                    </a>
                  </div>
                  <p className="mb-2 text-[10px] text-slate-600">Artifact ID: {inspectorOutput.id}</p>
                  <pre className="max-h-[65vh] overflow-auto rounded-lg border border-white/10 bg-[#080e18] p-3 text-[10px] leading-5 text-slate-300">
                    {JSON.stringify(inspectorOutput.content, null, 2)}
                  </pre>
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-white/10 p-4 text-xs leading-5 text-slate-500">
                  {inspectorLoading ? "Loading persisted output…" : "This node has not produced an artifact in the current run."}
                </p>
              )
            )}
            {inspectorTab === "Execution" && (
              <div className="space-y-4">
                <div className="rounded-lg border border-white/10 bg-[#101827] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Purpose</p>
                  <p className="mt-2 text-xs leading-5 text-slate-300">
                    {inspectorSelection.kind === "node"
                      ? inspectorNode?.data.label
                      : "Pass the source node's versioned artifact to the downstream workflow node."}
                  </p>
                </div>
                <div className="rounded-lg border border-white/10 bg-[#101827] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Current execution state</p>
                  <p className="mt-2 text-xs capitalize text-slate-300">
                    {inspectorNode?.data.status.replaceAll("_", " ") ?? "No node state"}
                  </p>
                  <p className="mt-2 text-[10px] leading-5 text-slate-500">
                    This workflow performs deterministic DuckDB profiling, grouped candidate-key checks,
                    relationship overlap/cardinality analysis, completeness reporting, grain
                    classification, dimensional model proposals, and real DuckDB join/fan-out
                    simulations. High-risk findings pause at a persisted LangGraph approval checkpoint.
                  </p>
                </div>
                {inspectorOutput && (
                  <div className="rounded-lg border border-white/10 bg-[#101827] p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Artifact provenance</p>
                    <p className="mt-2 text-[10px] leading-5 text-slate-400">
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
                    <div key={`${event.event_id ?? index}-${event.type}`} className="rounded-lg border border-white/[0.06] bg-[#101827] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-300">{event.type.replaceAll("_", " ")}</p>
                        <time className="text-[9px] text-slate-600">
                          {event.created_at ? new Date(event.created_at).toLocaleTimeString() : "—"}
                        </time>
                      </div>
                      <pre className="mt-2 whitespace-pre-wrap break-words text-[10px] leading-4 text-slate-400">
                        {JSON.stringify(event.payload, null, 2)}
                      </pre>
                    </div>
                  ))}
                {activity.length === 0 && (
                  <p className="rounded-lg border border-dashed border-white/10 p-4 text-xs text-slate-500">No workflow events recorded yet.</p>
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
      <p className="mb-2 text-xs font-medium text-slate-300">{title}</p>
      <div className="rounded-lg border border-white/10 bg-[#101827] p-3">
        <p className="text-[10px] font-medium text-slate-200">{artifact.name}</p>
        <p className="mt-1 text-[10px] text-slate-500">
          v{artifact.version} · {artifact.producer_node}
        </p>
        <pre className="mt-3 max-h-[45vh] overflow-auto rounded-md bg-[#080e18] p-3 text-[10px] leading-5 text-slate-300">
          {JSON.stringify(artifact.content, null, 2)}
        </pre>
      </div>
    </div>
  );
}
