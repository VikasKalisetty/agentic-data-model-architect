"use client";

import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Cog,
  FileCode2,
  Maximize2,
  Minimize2,
  PanelRightOpen,
  Play,
  ScanSearch,
  UserCheck,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export type BpmnNodeStatus = string;

export type BpmnWorkflowNodeState = {
  id: string;
  label: string;
  status: BpmnNodeStatus;
};

export type BpmnInspectorSelection =
  | { kind: "node"; id: string; label: string }
  | { kind: "edge"; id: string; source: string; target: string };

type BpmnKind = "start_event" | "end_event" | "xor_gateway" | "service_task" | "user_task" | "script_task";

type BpmnStepMeta = {
  id: string;
  label: string;
  phase: string;
  bpmnKind: BpmnKind;
  lane: "orchestrator" | "agents" | "hitl";
  x: number;
  y: number;
  summary: string;
  produces?: string;
};

const BPMN_STEPS: BpmnStepMeta[] = [
  {
    id: "workflow_start",
    label: "Start",
    phase: "Phase 1–2",
    bpmnKind: "start_event",
    lane: "orchestrator",
    x: 90,
    y: 74,
    summary: "Initializes the LangGraph workflow run and persists the starting checkpoint in SQLite.",
  },
  {
    id: "validate_scope",
    label: "Validate sample scope",
    phase: "Phase 1–2",
    bpmnKind: "script_task",
    lane: "orchestrator",
    x: 215,
    y: 66,
    summary: "Validates the selected ERP table preset or custom table list against the DuckDB sample catalog.",
    produces: "scope_validation.json",
  },
  {
    id: "route_metadata",
    label: "Use Ice metadata?",
    phase: "Phase 1–2",
    bpmnKind: "xor_gateway",
    lane: "orchestrator",
    x: 455,
    y: 64,
    summary: "Exclusive gateway routing discovery through Ice semantic enrichment or schema-only catalog inspection.",
  },
  {
    id: "discover_with_ice",
    label: "Discover with Ice enrichment",
    phase: "Phase 1–2",
    bpmnKind: "service_task",
    lane: "agents",
    x: 595,
    y: 215,
    summary: "Reads DuckDB schema metadata enriched with Ice.TableAttribute and Ice.ColumnAttribute descriptions.",
    produces: "metadata_catalog.json",
  },
  {
    id: "discover_without_ice",
    label: "Discover catalog only",
    phase: "Phase 1–2",
    bpmnKind: "service_task",
    lane: "agents",
    x: 595,
    y: 335,
    summary: "Reads DuckDB schema columns and constraints without Ice semantic metadata.",
    produces: "metadata_catalog.json",
  },
  {
    id: "profile_tables",
    label: "Profile selected tables",
    phase: "Phase 3",
    bpmnKind: "service_task",
    lane: "agents",
    x: 865,
    y: 275,
    summary: "Runs deterministic DuckDB SQL aggregates for row counts, nulls, distinct counts, min/max, and samples.",
    produces: "table_profiles.json",
  },
  {
    id: "classify_tables",
    label: "Classify table relevance",
    phase: "Phase 3",
    bpmnKind: "service_task",
    lane: "agents",
    x: 1105,
    y: 275,
    summary: "Classifies tables as active_relevant, empty_but_relevant (e.g., SerialNo/WhseGroup), or uncertain.",
    produces: "table_classification.json",
  },
  {
    id: "discover_candidate_keys",
    label: "Discover candidate keys",
    phase: "Phase 4",
    bpmnKind: "service_task",
    lane: "agents",
    x: 1345,
    y: 275,
    summary: "Tests minimal composite keys via grouped SQL uniqueness and null checks while rejecting system/measure columns.",
    produces: "candidate_keys.json",
  },
  {
    id: "infer_relationships",
    label: "Verify relationships",
    phase: "Phase 4",
    bpmnKind: "service_task",
    lane: "agents",
    x: 1585,
    y: 275,
    summary: "Verifies parent-child value overlap, cardinality (1:1, 1:N), and referential match percentages in DuckDB.",
    produces: "relationship_graph.json",
  },
  {
    id: "analyze_optionality",
    label: "Analyze completeness & optionality",
    phase: "Phase 4",
    bpmnKind: "service_task",
    lane: "agents",
    x: 1825,
    y: 275,
    summary: "Measures parent rows without children (e.g., PODetail without PORel) and orphan child records.",
    produces: "relationship_completeness.json",
  },
  {
    id: "classify_table_grains",
    label: "Classify table grains",
    phase: "Phase 5",
    bpmnKind: "service_task",
    lane: "agents",
    x: 2065,
    y: 275,
    summary: "Assigns verified source grains and identifies independent child processes that would fan out if joined raw.",
    produces: "table_grains.json",
  },
  {
    id: "design_dimensional_model",
    label: "Design dimensional model",
    phase: "Phase 5",
    bpmnKind: "service_task",
    lane: "agents",
    x: 2305,
    y: 275,
    summary: "Proposes separate fact processes, conformed dimensions, role-playing dim_date, and common-grain reconciliation.",
    produces: "dimensional_model.json",
  },
  {
    id: "publish_model_preview",
    label: "Publish independent preview",
    phase: "Phase 6",
    bpmnKind: "script_task",
    lane: "orchestrator",
    x: 2560,
    y: 66,
    summary: "Publishes the non-materialized model preview artifact for immediate UI inspection.",
    produces: "model_preview.json",
  },
  {
    id: "validate_join_model",
    label: "Validate joins & fan-out",
    phase: "Phase 6",
    bpmnKind: "service_task",
    lane: "agents",
    x: 2560,
    y: 275,
    summary: "Simulates dimension lookups and cross-fact raw joins in DuckDB to measure fan-out and measure drift.",
    produces: "join_validation_report.json",
  },
  {
    id: "model_review_policy",
    label: "Apply risk policy",
    phase: "Phase 6",
    bpmnKind: "xor_gateway",
    lane: "agents",
    x: 2825,
    y: 273,
    summary: "Exclusive gateway checking whether high-risk fan-out findings require Human-in-the-Loop approval.",
    produces: "model_review.json",
  },
  {
    id: "await_model_approval",
    label: "Human model review",
    phase: "Phase 6 · HITL",
    bpmnKind: "user_task",
    lane: "hitl",
    x: 2770,
    y: 492,
    summary: "LangGraph interrupt checkpoint waiting for a human reviewer to approve, reject & re-evaluate, or choose an alternative.",
    produces: "approval_decision.json",
  },
  {
    id: "apply_model_decision",
    label: "Record review outcome",
    phase: "Phase 6",
    bpmnKind: "script_task",
    lane: "orchestrator",
    x: 3040,
    y: 66,
    summary: "Persists the governance outcome and resumes downstream SQL generation from the saved checkpoint.",
    produces: "model_review_outcome.json",
  },
  {
    id: "generate_sql_assets",
    label: "Generate T-SQL assets",
    phase: "Phase 7",
    bpmnKind: "service_task",
    lane: "agents",
    x: 3290,
    y: 275,
    summary: "Generates DDL (create_tables.sql), load templates (transformations.sql), documentation, and lineage mapping.",
    produces: "create_tables.sql & transformations.sql",
  },
  {
    id: "validate_sql_assets",
    label: "Validate T-SQL & reconcile",
    phase: "Phase 7",
    bpmnKind: "service_task",
    lane: "agents",
    x: 3530,
    y: 275,
    summary: "Parses T-SQL statically with sqlglot and reconciles source grain & measures read-only against DuckDB.",
    produces: "sql_validation_report.json",
  },
  {
    id: "package_workflow",
    label: "Package scope artifacts",
    phase: "Phase 8",
    bpmnKind: "script_task",
    lane: "orchestrator",
    x: 3770,
    y: 66,
    summary: "Packages all versioned run artifacts, SQL assets, and validation evidence for export.",
    produces: "workflow_manifest.json",
  },
  {
    id: "workflow_end",
    label: "Complete",
    phase: "Phase 8",
    bpmnKind: "end_event",
    lane: "orchestrator",
    x: 4000,
    y: 74,
    summary: "Marks the workflow run complete with all persisted artifacts ready for export.",
  },
];

type BpmnEdgeSpec = {
  id: string;
  source: string;
  target: string;
  sourceHandle: "right" | "top" | "bottom" | "left";
  targetHandle: "left" | "top" | "bottom" | "right";
  label?: string;
  dashed?: boolean;
};

const BPMN_EDGE_SPECS: BpmnEdgeSpec[] = [
  { id: "start-to-scope", source: "workflow_start", target: "validate_scope", sourceHandle: "right", targetHandle: "left" },
  { id: "scope-to-metadata-gateway", source: "validate_scope", target: "route_metadata", sourceHandle: "right", targetHandle: "left" },
  { id: "metadata-on", source: "route_metadata", target: "discover_with_ice", sourceHandle: "right", targetHandle: "left", label: "Enrichment on" },
  { id: "metadata-off", source: "route_metadata", target: "discover_without_ice", sourceHandle: "bottom", targetHandle: "left", label: "Enrichment off" },
  { id: "ice-catalog-to-profile", source: "discover_with_ice", target: "profile_tables", sourceHandle: "right", targetHandle: "left" },
  { id: "plain-catalog-to-profile", source: "discover_without_ice", target: "profile_tables", sourceHandle: "right", targetHandle: "left" },
  { id: "profile-to-classification", source: "profile_tables", target: "classify_tables", sourceHandle: "right", targetHandle: "left" },
  { id: "classification-to-keys", source: "classify_tables", target: "discover_candidate_keys", sourceHandle: "right", targetHandle: "left" },
  { id: "keys-to-relationships", source: "discover_candidate_keys", target: "infer_relationships", sourceHandle: "right", targetHandle: "left" },
  { id: "relationships-to-optionality", source: "infer_relationships", target: "analyze_optionality", sourceHandle: "right", targetHandle: "left" },
  { id: "optionality-to-grains", source: "analyze_optionality", target: "classify_table_grains", sourceHandle: "right", targetHandle: "left" },
  { id: "grains-to-model", source: "classify_table_grains", target: "design_dimensional_model", sourceHandle: "right", targetHandle: "left" },
  { id: "model-to-preview", source: "design_dimensional_model", target: "publish_model_preview", sourceHandle: "top", targetHandle: "left" },
  { id: "model-to-join-validation", source: "design_dimensional_model", target: "validate_join_model", sourceHandle: "right", targetHandle: "left" },
  { id: "validation-to-policy", source: "validate_join_model", target: "model_review_policy", sourceHandle: "right", targetHandle: "left" },
  { id: "policy-to-approval", source: "model_review_policy", target: "await_model_approval", sourceHandle: "bottom", targetHandle: "top", label: "High risk" },
  { id: "policy-to-decision", source: "model_review_policy", target: "apply_model_decision", sourceHandle: "top", targetHandle: "left", label: "Within policy" },
  { id: "approval-to-reevaluation", source: "await_model_approval", target: "validate_join_model", sourceHandle: "left", targetHandle: "bottom", label: "Reject & re-evaluate", dashed: true },
  { id: "approval-to-decision", source: "await_model_approval", target: "apply_model_decision", sourceHandle: "right", targetHandle: "bottom", label: "Approve / alternative" },
  { id: "preview-to-sql-generation", source: "publish_model_preview", target: "generate_sql_assets", sourceHandle: "right", targetHandle: "top" },
  { id: "decision-to-sql-generation", source: "apply_model_decision", target: "generate_sql_assets", sourceHandle: "right", targetHandle: "left" },
  { id: "sql-generation-to-validation", source: "generate_sql_assets", target: "validate_sql_assets", sourceHandle: "right", targetHandle: "left" },
  { id: "sql-validation-to-package", source: "validate_sql_assets", target: "package_workflow", sourceHandle: "right", targetHandle: "top" },
  { id: "package-to-end", source: "package_workflow", target: "workflow_end", sourceHandle: "right", targetHandle: "left" },
];

const PHASE_FILTERS = [
  { id: "all", label: "All Phases", nodeIds: BPMN_STEPS.map((s) => s.id) },
  { id: "p1_2", label: "1–2 · Discovery", nodeIds: ["workflow_start", "validate_scope", "route_metadata", "discover_with_ice", "discover_without_ice"] },
  { id: "p3_4", label: "3–4 · Profile & Keys", nodeIds: ["profile_tables", "classify_tables", "discover_candidate_keys", "infer_relationships", "analyze_optionality"] },
  { id: "p5", label: "5 · Modeling", nodeIds: ["classify_table_grains", "design_dimensional_model", "publish_model_preview"] },
  { id: "p6", label: "6 · HITL & Joins", nodeIds: ["validate_join_model", "model_review_policy", "await_model_approval", "apply_model_decision"] },
  { id: "p7_8", label: "7–8 · SQL & Export", nodeIds: ["generate_sql_assets", "validate_sql_assets", "package_workflow", "workflow_end"] },
];

type BpmnLaneData = {
  title: string;
  subtitle: string;
  height: number;
  width: number;
  accent?: "hitl";
};

type BpmnFlowNodeData = {
  label: string;
  status: string;
  phase: string;
  bpmnKind: BpmnKind;
  hasArtifact: boolean;
};

type BpmnCanvasNode = Node<BpmnLaneData, "lane"> | Node<BpmnFlowNodeData, "bpmn">;

function statusTheme(status: string) {
  switch (status) {
    case "completed":
      return {
        border: "border-[#1a7f37]",
        bg: "bg-[#dafbe1]",
        text: "text-[#1a7f37]",
        dot: "bg-[#1a7f37]",
        ring: "ring-[#1a7f37]/30",
      };
    case "running":
      return {
        border: "border-[#1f2328]",
        bg: "bg-white",
        text: "text-[#1f2328]",
        dot: "bg-[#1f2328] animate-ping",
        ring: "ring-[#1f2328]/30",
      };
    case "waiting_for_approval":
      return {
        border: "border-[#9a6700]",
        bg: "bg-[#fff8c5]",
        text: "text-[#9a6700]",
        dot: "bg-[#9a6700] animate-ping",
        ring: "ring-[#bf8700]/40",
      };
    case "failed":
      return {
        border: "border-[#cf222e]",
        bg: "bg-[#ffebe9]",
        text: "text-[#cf222e]",
        dot: "bg-[#cf222e]",
        ring: "ring-[#cf222e]/30",
      };
    case "blocked":
      return {
        border: "border-[#d4a72c]",
        bg: "bg-[#fff8c5]/70",
        text: "text-[#9a6700]",
        dot: "bg-[#bf8700]",
        ring: "ring-[#d4a72c]/25",
      };
    case "queued":
      return {
        border: "border-[#1f2328]/60",
        bg: "bg-[#f6f8fa]",
        text: "text-[#1f2328]",
        dot: "bg-[#1f2328]",
        ring: "ring-[#1f2328]/20",
      };
    case "skipped":
    case "cancelled":
      return {
        border: "border-[#d0d7de] border-dashed",
        bg: "bg-[#f6f8fa]",
        text: "text-[#656d76]",
        dot: "bg-[#8c959f]",
        ring: "ring-[#d0d7de]",
      };
    default:
      return {
        border: "border-[#d0d7de]",
        bg: "bg-white",
        text: "text-[#59636e]",
        dot: "bg-[#8c959f]",
        ring: "ring-[#d0d7de]",
      };
  }
}

function BpmnLaneNode({ data }: NodeProps<Node<BpmnLaneData, "lane">>) {
  return (
    <div
      style={{ width: data.width, height: data.height }}
      className={`pointer-events-none flex border-b border-[#d0d7de] ${
        data.accent === "hitl" ? "bg-[#fff8c5]/20" : "bg-white/60"
      }`}
    >
      <div className="flex w-[140px] shrink-0 flex-col justify-center border-r border-[#d0d7de] bg-[#f6f8fa] px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-[#1f2328]">
          {data.title}
        </p>
        <p className="mt-1 text-[9px] leading-3.5 text-[#59636e]">{data.subtitle}</p>
      </div>
      <div className="flex-1" />
    </div>
  );
}

function BpmnHandles() {
  return (
    <>
      <Handle id="left" type="target" position={Position.Left} className="!size-2 !border !border-white !bg-[#59636e]" />
      <Handle id="top" type="target" position={Position.Top} className="!size-2 !border !border-white !bg-[#59636e]" />
      <Handle id="right" type="source" position={Position.Right} className="!size-2 !border !border-white !bg-[#59636e]" />
      <Handle id="bottom" type="source" position={Position.Bottom} className="!size-2 !border !border-white !bg-[#59636e]" />
    </>
  );
}

function BpmnFlowNode({ data, selected }: NodeProps<Node<BpmnFlowNodeData, "bpmn">>) {
  const theme = statusTheme(data.status);
  const selectedClass = selected ? "ring-2 ring-[#1f2328] ring-offset-2 ring-offset-[#f6f8fa]" : "";

  if (data.bpmnKind === "start_event" || data.bpmnKind === "end_event") {
    const isEnd = data.bpmnKind === "end_event";
    return (
      <div className="relative flex flex-col items-center">
        <div
          className={`relative flex size-14 items-center justify-center rounded-full shadow-sm transition ${theme.bg} ${theme.border} ${
            isEnd ? "border-[4px]" : "border-2"
          } ${selectedClass}`}
        >
          <BpmnHandles />
          {isEnd ? (
            <span className="size-4 rounded-full bg-[#1f2328]" />
          ) : (
            <Play size={16} className="ml-0.5 text-[#1f2328]" />
          )}
        </div>
        <span className="mt-1.5 whitespace-nowrap rounded border border-[#d0d7de] bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#1f2328]">
          {data.label}
        </span>
      </div>
    );
  }

  if (data.bpmnKind === "xor_gateway") {
    return (
      <div className="relative flex flex-col items-center">
        <div className="relative flex size-[62px] items-center justify-center">
          <BpmnHandles />
          <div
            className={`flex size-11 rotate-45 items-center justify-center rounded-[4px] border-2 shadow-sm transition ${theme.bg} ${theme.border} ${selectedClass}`}
          >
            <X size={18} className="-rotate-45 stroke-[2.5] text-[#1f2328]" />
          </div>
        </div>
        <div className="mt-1 flex flex-col items-center">
          <span className="whitespace-nowrap rounded border border-[#d0d7de] bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#1f2328]">
            {data.label}
          </span>
          <span className={`mt-0.5 text-[9px] capitalize ${theme.text}`}>
            {data.status.replaceAll("_", " ")}
          </span>
        </div>
      </div>
    );
  }

  const isUserTask = data.bpmnKind === "user_task";
  const isScriptTask = data.bpmnKind === "script_task";
  const isWaiting = data.status === "waiting_for_approval";

  return (
    <div
      className={`relative w-[198px] rounded-[10px] border-2 px-3 py-2.5 shadow-sm transition ${theme.bg} ${theme.border} ${
        isWaiting ? "animate-hitl-blink" : ""
      } ${selectedClass}`}
    >
      <BpmnHandles />
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 rounded border border-[#d0d7de] bg-white px-1.5 py-0.5 text-[9px] font-semibold text-[#1f2328]">
          {isUserTask ? (
            <>
              <UserCheck size={10} /> User Task
            </>
          ) : isScriptTask ? (
            <>
              <FileCode2 size={10} /> Task
            </>
          ) : (
            <>
              <Cog size={10} /> Agent
            </>
          )}
        </span>
        <span className="text-[9px] font-medium text-[#59636e]">{data.phase}</span>
      </div>
      <p className="mt-2 text-xs font-semibold leading-4 text-[#1f2328]">{data.label}</p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1.5 text-[10px] font-medium capitalize ${theme.text}`}>
          <span className={`size-1.5 rounded-full ${theme.dot}`} />
          {data.status.replaceAll("_", " ")}
        </span>
        {data.hasArtifact && (
          <span className="rounded border border-[#d0d7de] bg-white px-1.5 py-0.5 font-mono text-[8px] text-[#59636e]">
            artifact
          </span>
        )}
      </div>
    </div>
  );
}

const bpmnNodeTypes = {
  lane: BpmnLaneNode,
  bpmn: BpmnFlowNode,
};

function BpmnCanvasInner({
  nodeStatuses,
  artifactRefs,
  selectedBranches,
  inspectorSelection,
  onSelectNode,
  onSelectEdge,
  onClearSelection,
  onOpenApprovalCenter,
}: {
  nodeStatuses: Record<string, string>;
  artifactRefs: Record<string, string>;
  selectedBranches: Record<string, string>;
  inspectorSelection: BpmnInspectorSelection | null;
  onSelectNode: (nodeId: string, label: string) => void;
  onSelectEdge: (edgeId: string, source: string, target: string) => void;
  onClearSelection: () => void;
  onOpenApprovalCenter: () => void;
}) {
  const { fitView } = useReactFlow();
  const [activePhaseFilter, setActivePhaseFilter] = useState("all");
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setExpanded(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded]);

  const bpmnNodes = useMemo<BpmnCanvasNode[]>(() => {
    const lanes: Node<BpmnLaneData, "lane">[] = [
      {
        id: "lane-orchestrator",
        type: "lane",
        position: { x: -100, y: 0 },
        selectable: false,
        draggable: false,
        focusable: false,
        zIndex: -1,
        data: {
          title: "Orchestrator",
          subtitle: "Control, policy & packaging",
          height: 190,
          width: 4220,
        },
      },
      {
        id: "lane-agents",
        type: "lane",
        position: { x: -100, y: 190 },
        selectable: false,
        draggable: false,
        focusable: false,
        zIndex: -1,
        data: {
          title: "DuckDB Agents",
          subtitle: "Profiling, keys, model & SQL",
          height: 255,
          width: 4220,
        },
      },
      {
        id: "lane-hitl",
        type: "lane",
        position: { x: -100, y: 445 },
        selectable: false,
        draggable: false,
        focusable: false,
        zIndex: -1,
        data: {
          title: "HITL Reviewer",
          subtitle: "Human governance checkpoint",
          height: 175,
          width: 4220,
          accent: "hitl",
        },
      },
    ];

    const stepNodes: Node<BpmnFlowNodeData, "bpmn">[] = BPMN_STEPS.map((step) => ({
      id: step.id,
      type: "bpmn",
      position: { x: step.x, y: step.y },
      selected:
        inspectorSelection?.kind === "node" && inspectorSelection.id === step.id,
      data: {
        label: step.label,
        status: nodeStatuses[step.id] ?? "not_started",
        phase: step.phase,
        bpmnKind: step.bpmnKind,
        hasArtifact: Boolean(artifactRefs[step.id]),
      },
    }));

    return [...lanes, ...stepNodes];
  }, [artifactRefs, inspectorSelection, nodeStatuses]);

  const bpmnEdges = useMemo<Edge[]>(() => {
    return BPMN_EDGE_SPECS.map((spec) => {
      const sourceStatus = nodeStatuses[spec.source] ?? "not_started";
      const targetStatus = nodeStatuses[spec.target] ?? "not_started";
      const isConditionalBranch =
        spec.source === "route_metadata" || spec.source === "model_review_policy";
      const selectedBranch = selectedBranches[spec.source];
      const selectedBranchEdge = Boolean(selectedBranch && selectedBranch === spec.target);
      const skippedBranch =
        targetStatus === "skipped" ||
        (isConditionalBranch && Boolean(selectedBranch) && selectedBranch !== spec.target);
      const isCompleted = targetStatus === "completed" && !skippedBranch;
      const isActive =
        sourceStatus === "completed" &&
        !isCompleted &&
        (!isConditionalBranch || selectedBranchEdge);

      const strokeColor = skippedBranch
        ? "#d0d7de"
        : isCompleted || selectedBranchEdge
          ? "#1a7f37"
          : isActive
            ? "#1f2328"
            : spec.dashed
              ? "#9a6700"
              : "#8c959f";

      return {
        id: spec.id,
        source: spec.source,
        target: spec.target,
        sourceHandle: spec.sourceHandle,
        targetHandle: spec.targetHandle,
        type: "smoothstep",
        label: spec.label,
        animated: isActive && !isCompleted,
        selected:
          inspectorSelection?.kind === "edge" && inspectorSelection.id === spec.id,
        labelStyle: { fill: "#1f2328", fontSize: 10, fontWeight: 500 },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.95 },
        labelBgPadding: [4, 2] as [number, number],
        labelBgBorderRadius: 4,
        markerEnd: { type: MarkerType.ArrowClosed, color: strokeColor },
        style: {
          stroke: strokeColor,
          strokeWidth: selectedBranchEdge || isCompleted ? 2.2 : 1.6,
          strokeDasharray: spec.dashed || skippedBranch ? "6 4" : undefined,
        },
      };
    });
  }, [inspectorSelection, nodeStatuses, selectedBranches]);

  function focusNodes(nodeIds: string[]) {
    void fitView({
      nodes: nodeIds.map((id) => ({ id })),
      padding: 0.22,
      duration: 350,
    });
  }

  const selectedStepId =
    inspectorSelection?.kind === "node"
      ? inspectorSelection.id
      : inspectorSelection?.kind === "edge"
        ? inspectorSelection.source
        : BPMN_STEPS[0].id;
  const selectedStepIndex = Math.max(
    0,
    BPMN_STEPS.findIndex((step) => step.id === selectedStepId),
  );
  const selectedStep = BPMN_STEPS[selectedStepIndex];
  const selectedStepStatus = nodeStatuses[selectedStep.id] ?? "not_started";

  const stepTour = (delta: -1 | 1) => {
    const nextIndex = (selectedStepIndex + delta + BPMN_STEPS.length) % BPMN_STEPS.length;
    const nextStep = BPMN_STEPS[nextIndex];
    onSelectNode(nextStep.id, nextStep.label);
    focusNodes([nextStep.id]);
  };

  return (
    <div
      className={
        expanded
          ? "fixed inset-4 z-50 flex flex-col rounded-2xl border border-[#d0d7de] bg-white p-5 shadow-2xl shadow-black/20"
          : "flex flex-col"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {PHASE_FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              onClick={() => {
                setActivePhaseFilter(filter.id);
                focusNodes(filter.nodeIds);
              }}
              className={`rounded-md border px-2.5 py-1 text-[10px] font-medium transition ${
                activePhaseFilter === filter.id
                  ? "border-[#1f2328] bg-[#1f2328] text-white"
                  : "border-[#d0d7de] bg-[#f6f8fa] text-[#59636e] hover:bg-[#eaeef2] hover:text-[#1f2328]"
              }`}
            >
              {filter.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => stepTour(-1)}
            className="inline-flex items-center gap-1 rounded-md border border-[#d0d7de] bg-white px-2 py-1 text-[10px] font-medium text-[#1f2328] hover:bg-[#f6f8fa]"
          >
            <ChevronLeft size={12} /> Prev step
          </button>
          <button
            type="button"
            onClick={() => stepTour(1)}
            className="inline-flex items-center gap-1 rounded-md border border-[#d0d7de] bg-white px-2 py-1 text-[10px] font-medium text-[#1f2328] hover:bg-[#f6f8fa]"
          >
            Next step <ChevronRight size={12} />
          </button>
          <button
            type="button"
            onClick={() => {
              setExpanded((current) => !current);
              window.setTimeout(() => focusNodes(BPMN_STEPS.map((s) => s.id)), 80);
            }}
            aria-label={expanded ? "Exit fullscreen BPMN view" : "Expand BPMN workflow"}
            className="inline-flex items-center gap-1 rounded-md border border-[#d0d7de] bg-white px-2.5 py-1 text-[10px] font-medium text-[#1f2328] hover:bg-[#f6f8fa]"
          >
            {expanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            {expanded ? "Exit fullscreen" : "Expand"}
          </button>
        </div>
      </div>

      <div
        className={`workflow-canvas overflow-hidden rounded-xl border border-[#d0d7de] bg-[#f6f8fa] ${
          expanded ? "min-h-0 flex-1" : "h-[480px]"
        }`}
      >
        <ReactFlow
          nodes={bpmnNodes}
          edges={bpmnEdges}
          nodeTypes={bpmnNodeTypes}
          fitView
          fitViewOptions={{ padding: 0.12 }}
          minZoom={0.2}
          maxZoom={1.6}
          nodesConnectable={false}
          nodesDraggable={false}
          onNodeClick={(_, node) => {
            if (node.type === "lane") return;
            onSelectNode(node.id, (node.data as BpmnFlowNodeData).label);
          }}
          onEdgeClick={(_, edge) => onSelectEdge(edge.id, edge.source, edge.target)}
          onPaneClick={onClearSelection}
        >
          <Background color="#d0d7de" gap={20} size={1} />
          <Controls position="bottom-left" />
          <MiniMap
            position="bottom-right"
            style={{ width: 200, height: 110 }}
            pannable
            zoomable
            nodeColor={(node) => {
              if (node.type === "lane") return "transparent";
              const status = (node.data as BpmnFlowNodeData).status;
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

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#d0d7de] bg-[#f6f8fa] px-3.5 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded border border-[#d0d7de] bg-white px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#1f2328]">
              {selectedStep.bpmnKind.replaceAll("_", " ")}
            </span>
            <span className="text-[10px] font-medium text-[#59636e]">
              {selectedStep.phase} · Step {selectedStepIndex + 1} of {BPMN_STEPS.length}
            </span>
            <span className="text-xs font-semibold text-[#1f2328]">{selectedStep.label}</span>
            <span className="rounded-full border border-[#d0d7de] bg-white px-2 py-0.5 text-[9px] font-medium capitalize text-[#1f2328]">
              {selectedStepStatus.replaceAll("_", " ")}
            </span>
            {selectedStep.produces && (
              <span className="font-mono text-[9px] text-[#59636e]">
                → {selectedStep.produces}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] leading-4 text-[#59636e]">{selectedStep.summary}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selectedStep.id === "await_model_approval" &&
            selectedStepStatus === "waiting_for_approval" && (
              <button
                type="button"
                onClick={onOpenApprovalCenter}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#9a6700] bg-[#fff8c5] px-2.5 py-1.5 text-[10px] font-semibold text-[#9a6700] hover:bg-[#fae17d]/70"
              >
                <AlertTriangle size={12} /> Review &amp; approve
              </button>
            )}
          <button
            type="button"
            onClick={() => onSelectNode(selectedStep.id, selectedStep.label)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#1f2328] bg-[#1f2328] px-2.5 py-1.5 text-[10px] font-medium text-white hover:bg-[#09090b]"
          >
            <PanelRightOpen size={12} /> Inspect I/O &amp; Logs
          </button>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-4 text-[10px] text-[#59636e]">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full border-2 border-[#1f2328] bg-white" />
          Start / End Event
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2.5 rotate-45 border border-[#1f2328] bg-white" />
          XOR Gateway
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Cog size={11} className="text-[#1f2328]" />
          Agent / Service Task
        </span>
        <span className="inline-flex items-center gap-1.5">
          <UserCheck size={11} className="text-[#9a6700]" />
          User Task (HITL)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ScanSearch size={11} className="text-[#1f2328]" />
          Click any node or sequence flow to inspect artifacts
        </span>
      </div>
    </div>
  );
}

export function BpmnWorkflowCanvas(props: {
  nodeStatuses: Record<string, string>;
  artifactRefs: Record<string, string>;
  selectedBranches: Record<string, string>;
  inspectorSelection: BpmnInspectorSelection | null;
  onSelectNode: (nodeId: string, label: string) => void;
  onSelectEdge: (edgeId: string, source: string, target: string) => void;
  onClearSelection: () => void;
  onOpenApprovalCenter: () => void;
}) {
  return (
    <ReactFlowProvider>
      <BpmnCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
