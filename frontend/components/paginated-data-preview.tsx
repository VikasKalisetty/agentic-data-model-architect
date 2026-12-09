"use client";

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

export type PreviewColumn = {
  name: string;
  data_type: string;
  is_nullable?: boolean;
  role?: string;
};

export type PaginatedPreviewResponse = {
  kind: "source" | "model";
  table_name: string;
  columns: PreviewColumn[];
  rows: Array<Record<string, unknown>>;
  page: number;
  page_size: number;
  total_rows: number;
  total_pages: number;
  has_previous: boolean;
  has_next: boolean;
  disclaimer?: string;
  execution_status?: string;
  source_table?: string | null;
  grain?: string | null;
};

const ROLE_LABELS: Record<string, { label: string; className: string }> = {
  surrogate_key: {
    label: "SK",
    className: "bg-blue-400/15 text-blue-200 border-blue-400/20",
  },
  business_key: {
    label: "BK",
    className: "bg-emerald-400/15 text-emerald-200 border-emerald-400/20",
  },
  dimension_key: {
    label: "FK",
    className: "bg-cyan-400/15 text-cyan-200 border-cyan-400/20",
  },
  measure: {
    label: "Measure",
    className: "bg-amber-400/15 text-amber-200 border-amber-400/20",
  },
  degenerate: {
    label: "Degenerate",
    className: "bg-purple-400/15 text-purple-200 border-purple-400/20",
  },
};

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 4 });
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  return String(value);
}

type PaginatedDataPreviewProps = {
  fetchUrlBase: string;
  refreshToken?: number;
  emptyMessage?: string;
  maxHeightClassName?: string;
  ariaLabel?: string;
};

export function PaginatedDataPreview({
  fetchUrlBase,
  refreshToken = 0,
  emptyMessage = "This table currently contains 0 rows.",
  maxHeightClassName = "max-h-[380px]",
  ariaLabel = "Paginated table data preview",
}: PaginatedDataPreviewProps) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [reloadTick, setReloadTick] = useState(0);
  const [requestState, setRequestState] = useState<{
    key: string;
    data: PaginatedPreviewResponse | null;
    error: string | null;
  }>({
    key: "",
    data: null,
    error: null,
  });

  const currentKey = `${fetchUrlBase}|${page}|${pageSize}|${refreshToken}|${reloadTick}`;

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const separator = fetchUrlBase.includes("?") ? "&" : "?";
    const url = `${fetchUrlBase}${separator}page=${page}&page_size=${pageSize}`;

    fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          let detail = `Failed to load table rows (${response.status})`;
          try {
            const body = (await response.json()) as { detail?: string };
            if (body?.detail) {
              detail = body.detail;
            }
          } catch {
            // Keep HTTP status fallback when body is not JSON.
          }
          throw new Error(detail);
        }
        return (await response.json()) as PaginatedPreviewResponse;
      })
      .then((payload) => {
        if (!active) return;
        setRequestState({ key: currentKey, data: payload, error: null });
      })
      .catch((reason: Error) => {
        if (!active || reason.name === "AbortError") return;
        setRequestState((previous) => ({
          key: currentKey,
          data: previous.data,
          error: reason.message,
        }));
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [currentKey, fetchUrlBase, page, pageSize]);

  const loading = requestState.key !== currentKey;
  const data = requestState.data;
  const error = requestState.error;

  const totalRows = data?.total_rows ?? 0;
  const totalPages = data?.total_pages ?? 0;
  const startRow = totalRows === 0 ? 0 : (page - 1) * pageSize + 1;
  const endRow = Math.min(totalRows, page * pageSize);

  return (
    <div aria-label={ariaLabel} className="space-y-3">
      {data?.disclaimer && (
        <div className="rounded-lg border border-blue-400/20 bg-blue-400/[0.05] px-3 py-2 text-[10px] leading-4 text-blue-200">
          {data.disclaimer}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
        <div className="flex flex-wrap items-center gap-2">
          <span className="tabular-nums text-slate-300">
            {totalRows === 0
              ? "0 rows"
              : `Showing ${startRow.toLocaleString()}–${endRow.toLocaleString()} of ${totalRows.toLocaleString()} rows`}
          </span>
          {data?.columns && (
            <span className="text-slate-500">· {data.columns.length} columns</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[10px] text-slate-400">
            <span>Rows/page</span>
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(event) => {
                setPageSize(Number(event.target.value));
                setPage(1);
              }}
              className="rounded-md border border-white/10 bg-[#0b1220] px-2 py-1 text-[10px] text-slate-200 outline-none focus:border-blue-400/50"
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => setReloadTick((tick) => tick + 1)}
            disabled={loading}
            aria-label="Refresh table preview"
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#0b1220] px-2 py-1 text-[10px] text-slate-300 hover:bg-white/5 disabled:opacity-50"
          >
            <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-rose-400/25 bg-rose-400/[0.06] px-3 py-3 text-xs text-rose-200">
          {error}
        </div>
      ) : loading && !data ? (
        <div className="rounded-lg border border-white/10 bg-[#0b1220] px-3 py-8 text-center text-xs text-slate-500">
          Querying DuckDB rows…
        </div>
      ) : data && data.rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-white/10 bg-[#0b1220] px-3 py-8 text-center text-xs text-slate-500">
          {emptyMessage}
        </div>
      ) : data ? (
        <div
          className={`${maxHeightClassName} overflow-auto rounded-lg border border-white/[0.08] bg-[#0b1220]`}
        >
          <table className="w-full border-collapse text-left text-[10px]">
            <thead className="sticky top-0 z-10 bg-[#101827] text-slate-400">
              <tr className="border-b border-white/10">
                {data.columns.map((column) => {
                  const roleMeta = column.role ? ROLE_LABELS[column.role] : undefined;
                  return (
                    <th key={column.name} className="whitespace-nowrap px-2.5 py-2 align-top font-medium">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-slate-200">{column.name}</span>
                        {roleMeta && (
                          <span className={`rounded border px-1 py-0.5 text-[8px] font-semibold uppercase ${roleMeta.className}`}>
                            {roleMeta.label}
                          </span>
                        )}
                      </div>
                      <span className="mt-0.5 block text-[9px] font-normal text-slate-500">
                        {column.data_type}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, rowIndex) => (
                <tr
                  key={`${page}-${rowIndex}`}
                  className="border-b border-white/[0.04] text-slate-300 hover:bg-white/[0.02]"
                >
                  {data.columns.map((column) => {
                    const value = row[column.name];
                    return (
                      <td
                        key={column.name}
                        className={`max-w-56 truncate whitespace-nowrap px-2.5 py-1.5 ${
                          typeof value === "number" ? "tabular-nums text-slate-200" : ""
                        }`}
                        title={value === null || value === undefined ? "NULL" : String(value)}
                      >
                        {value === null || value === undefined ? (
                          <span className="rounded bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9px] text-slate-500">
                            NULL
                          </span>
                        ) : typeof value === "boolean" ? (
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[9px] ${
                              value
                                ? "bg-emerald-400/10 text-emerald-300"
                                : "bg-slate-400/10 text-slate-400"
                            }`}
                          >
                            {String(value)}
                          </span>
                        ) : (
                          formatCellValue(value)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
        <span className="tabular-nums">
          {totalPages > 0 ? `Page ${page} of ${totalPages.toLocaleString()}` : "Page 0 of 0"}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPage(1)}
            disabled={loading || !data?.has_previous}
            aria-label="First page"
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#0b1220] px-2 py-1 text-slate-300 hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronsLeft size={12} />
            First
          </button>
          <button
            type="button"
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            disabled={loading || !data?.has_previous}
            aria-label="Previous page"
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#0b1220] px-2 py-1 text-slate-300 hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft size={12} />
            Prev
          </button>
          <button
            type="button"
            onClick={() => setPage((current) => current + 1)}
            disabled={loading || !data?.has_next}
            aria-label="Next page"
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#0b1220] px-2 py-1 text-slate-300 hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
            <ChevronRight size={12} />
          </button>
          <button
            type="button"
            onClick={() => totalPages > 0 && setPage(totalPages)}
            disabled={loading || !data?.has_next || totalPages === 0}
            aria-label="Last page"
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#0b1220] px-2 py-1 text-slate-300 hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Last
            <ChevronsRight size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}
