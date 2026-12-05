"use client";

import {
  Activity,
  Boxes,
  Check,
  CircleAlert,
  Database,
  Play,
  RefreshCw,
  ScrollText,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

type ScopePreset = "p1_core" | "p1_p2" | "full" | "custom";
type RunStatus = "queued" | "running" | "completed" | "failed";
type WorkflowNodeData = { label: string; status: string };
type WorkflowFlowNode = Node<WorkflowNodeData>;
type ActivityEvent = { type: string; payload: Record<string, unknown> };

const presetOptions: { value: ScopePreset; label: string; detail: string }[] = [
  { value: "p1_core", label: "Priority 1 · Core", detail: "16 P2P & inventory tables" },
  { value: "p1_p2", label: "Priority 1 + 2", detail: "35 operational tables" },
  { value: "full", label: "Full sample ERP", detail: "All 47 ERP tables" },
  { value: "custom", label: "Custom selection", detail: "Choose tables below" },
];

const initialNodes: WorkflowFlowNode[] = [
  {
    id: "validate_scope",
    type: "workflow",
    position: { x: 25, y: 120 },
    data: { label: "Validate sample scope", status: "not_started" },
  },
  {
    id: "discover_catalog",
    type: "workflow",
    position: { x: 330, y: 120 },
    data: { label: "Discover ERP catalog", status: "not_started" },
  },
  {
    id: "package_workflow",
    type: "workflow",
    position: { x: 635, y: 120 },
    data: { label: "Package scope artifacts", status: "not_started" },
  },
];

const initialEdges: Edge[] = [
  {
    id: "scope-to-catalog",
    source: "validate_scope",
    target: "discover_catalog",
    type: "smoothstep",
    markerEnd: { type: MarkerType.ArrowClosed, color: "#475569" },
    style: { stroke: "#475569", strokeWidth: 2 },
  },
  {
    id: "catalog-to-package",
    source: "discover_catalog",
    target: "package_workflow",
    type: "smoothstep",
    markerEnd: { type: MarkerType.ArrowClosed, color: "#475569" },
    style: { stroke: "#475569", strokeWidth: 2 },
  },
];

function WorkflowTaskNode({ data }: NodeProps<WorkflowFlowNode>) {
  const statusStyles: Record<string, string> = {
    completed: "border-emerald-400/40 bg-emerald-400/[0.08] text-emerald-300",
    running: "border-blue-400/50 bg-blue-400/[0.08] text-blue-200",
    failed: "border-red-400/40 bg-red-400/[0.08] text-red-300",
    not_started: "border-white/10 bg-[#101827] text-slate-400",
  };
  const statusColor: Record<string, string> = {
    completed: "bg-emerald-400",
    running: "bg-blue-400",
    failed: "bg-red-400",
    not_started: "bg-slate-600",
  };
  return (
    <div className={`relative w-[220px] rounded-xl border px-4 py-3 shadow-xl shadow-black/20 ${statusStyles[data.status] ?? statusStyles.not_started}`}>
      <Handle type="target" position={Position.Left} className="!size-2 !border-0 !bg-slate-500" />
      <div className="flex items-start gap-3">
        <span className={`mt-1.5 size-2 shrink-0 rounded-full ${statusColor[data.status] ?? statusColor.not_started}`} />
        <div>
          <p className="text-xs font-semibold text-slate-100">{data.label}</p>
          <p className="mt-1 text-[10px] capitalize text-slate-400">{data.status.replaceAll("_", " ")}</p>
        </div>
      </div>
      <Handle type="source" position={Position.Right} className="!size-2 !border-0 !bg-slate-500" />
    </div>
  );
}

const workflowNodeTypes = { workflow: WorkflowTaskNode };

export default function Home() {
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
  const [nodes, setNodes] = useState<WorkflowFlowNode[]>(
    initialNodes.map((node) => ({ ...node, data: { ...node.data } })),
  );
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [artifacts, setArtifacts] = useState<string[]>([]);
  const sourceRef = useRef<EventSource | null>(null);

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
    fetch(`${API_BASE_URL}/api/sample-erp/catalog`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Catalog request failed (${response.status})`);
        }
        return (await response.json()) as Catalog;
      })
      .then((result) => {
        if (active) setCatalog(result);
      })
      .catch((reason: Error) => {
        if (active && reason.name !== "AbortError") setError(reason.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
      sourceRef.current?.close();
    };
  }, []);

  const selectedTableCount = useMemo(() => {
    if (preset === "p1_core") return 16;
    if (preset === "p1_p2") return 35;
    if (preset === "full") return 47;
    return selectedTables.length;
  }, [preset, selectedTables.length]);

  const edges = useMemo(
    () =>
      initialEdges.map((edge) => {
        const source = nodes.find((node) => node.id === edge.source);
        const target = nodes.find((node) => node.id === edge.target);
        const isCompleted = target?.data.status === "completed";
        const isActive = source?.data.status === "completed" && !isCompleted;
        const color = isCompleted ? "#34d399" : isActive ? "#60a5fa" : "#475569";
        return {
          ...edge,
          animated: isActive,
          markerEnd: { type: MarkerType.ArrowClosed, color },
          style: { stroke: color, strokeWidth: 2 },
        };
      }),
    [nodes],
  );
  const nodeTypes = useMemo(() => workflowNodeTypes, []);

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
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sample seed failed");
    } finally {
      setBusy(false);
    }
  }

  async function startRun() {
    setBusy(true);
    setError(null);
    setActivity([]);
    setArtifacts([]);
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
      setRunStatus("queued");
      const eventSource = new EventSource(`${API_BASE_URL}${run.events_url}`);
      sourceRef.current = eventSource;
      eventSource.onmessage = (message) => {
        const event = JSON.parse(message.data) as ActivityEvent & {
          event_id: number;
        };
        setActivity((current) => [...current.slice(-29), event]);
        if (event.type === "node_status") {
          const nodeId = String(event.payload.node_id);
          const status = String(event.payload.status);
          setNodes((current) =>
            current.map((node) =>
              node.id === nodeId
                ? { ...node, data: { ...node.data, status } }
                : node,
            ),
          );
        }
        if (event.type === "artifact_created") {
          setArtifacts((current) => [
            ...current,
            String(event.payload.name ?? "artifact"),
          ]);
        }
        if (event.type === "run_status") {
          const status = String(event.payload.status) as RunStatus;
          setRunStatus(status);
          if (status === "completed" || status === "failed") {
            window.setTimeout(() => eventSource.close(), 200);
          }
        }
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

  const totalRows = catalog?.tables.reduce(
    (total, table) => total + (table.row_count ?? 0),
    0,
  );

  return (
    <main className="min-h-screen bg-[#090e1a] text-slate-100">
      <div className="mx-auto max-w-[1440px] px-5 py-6 sm:px-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-6">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-400/10 text-blue-300">
              <Boxes size={20} />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-300">
                ModelCraft
              </p>
              <h1 className="mt-1 text-lg font-semibold sm:text-xl">
                Agentic Data Model Architect
              </h1>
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

        <div className="mt-7 grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(390px,0.85fr)]">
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
                  {catalog?.seeded && <> · {totalRows?.toLocaleString()} sample rows</>}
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

            <div className="rounded-2xl border border-white/10 bg-[#101827] p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                    Embedded source catalog
                  </p>
                  <h2 className="mt-2 text-lg font-semibold">
                    Erp tables <span className="text-slate-500">· {catalog?.tables.length ?? 47}</span>
                  </h2>
                </div>
                <span className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-slate-500">
                  Ice.TableAttribute · Ice.ColumnAttribute
                </span>
              </div>
              <div className="mt-4 max-h-[360px] overflow-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-[#101827] text-slate-500">
                    <tr className="border-b border-white/10">
                      <th className="py-2 font-medium">Table</th>
                      <th className="py-2 font-medium">Module</th>
                      <th className="py-2 font-medium">Priority</th>
                      <th className="py-2 text-right font-medium">Rows</th>
                    </tr>
                  </thead>
                  <tbody>
                    {catalog?.tables.map((table) => (
                      <tr key={table.name} className="border-b border-white/[0.05] text-slate-300">
                        <td className="py-2.5 font-mono">Erp.{table.name}</td>
                        <td className="py-2.5 text-slate-500">{table.module}</td>
                        <td className="py-2.5">
                          <span className="rounded bg-white/5 px-1.5 py-1 text-[10px] text-slate-400">
                            P{table.priority}
                          </span>
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-slate-400">
                          {table.row_count?.toLocaleString() ?? "—"}
                        </td>
                      </tr>
                    ))}
                    {!catalog && !loading && (
                      <tr><td className="py-5 text-slate-500" colSpan={4}>No catalog available.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          <aside className="space-y-6">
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
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={nodeTypes}
                  fitView
                  fitViewOptions={{ padding: 0.18 }}
                  nodesConnectable={false}
                >
                  <Background color="#253247" gap={20} size={1} />
                  <Controls position="bottom-left" />
                  <MiniMap
                    position="bottom-right"
                    pannable
                    zoomable
                    nodeColor={(node) => {
                      const status = (node.data as WorkflowNodeData).status;
                      return status === "completed"
                        ? "#34d399"
                        : status === "running"
                          ? "#60a5fa"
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
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-blue-400" />Running / handoff</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-emerald-400" />Completed</span>
              </div>
              {runStatus && (
                <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-4 text-xs">
                  <span className="text-slate-500">Run status</span>
                  <span className={`font-medium ${
                    runStatus === "completed" ? "text-emerald-300" :
                    runStatus === "failed" ? "text-red-300" : "text-blue-300"
                  }`}>{runStatus.replace("_", " ")}</span>
                </div>
              )}
              {artifacts.length > 0 && (
                <div className="mt-4 border-t border-white/10 pt-4">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Persisted artifacts
                  </p>
                  <div className="space-y-2">
                    {artifacts.map((artifact, index) => (
                      <p key={`${artifact}-${index}`} className="flex items-center gap-2 font-mono text-xs text-slate-300">
                        <ScrollText size={13} className="text-blue-300" />
                        {artifact}
                      </p>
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
    </main>
  );
}
