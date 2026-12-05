"use client";

import { useEffect, useState } from "react";

type HealthState =
  | { status: "checking" }
  | { status: "online"; mode: string; environment: string }
  | { status: "offline"; detail: string };

export default function Home() {
  const [health, setHealth] = useState<HealthState>({ status: "checking" });

  useEffect(() => {
    const apiBaseUrl =
      process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8000";

    const controller = new AbortController();

    fetch(`${apiBaseUrl}/api/health`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Backend returned HTTP ${response.status}`);
        }
        const payload = (await response.json()) as {
          status: string;
          mode: string;
          environment: string;
        };
        setHealth({
          status: "online",
          mode: payload.mode,
          environment: payload.environment,
        });
      })
      .catch((error: Error) => {
        if (error.name !== "AbortError") {
          setHealth({ status: "offline", detail: error.message });
        }
      });

    return () => controller.abort();
  }, []);

  return (
    <main className="min-h-screen bg-[#090e1a] px-8 py-10 text-[#e7edf7]">
      <div className="mx-auto max-w-6xl">
        <header className="flex items-center justify-between border-b border-white/10 pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#6fb8ff]">
              ModelCraft
            </p>
            <h1 className="mt-2 text-2xl font-semibold">
              Agentic Data Model Architect
            </h1>
          </div>
          <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1.5 text-xs font-medium text-amber-300">
            Sample ERP Mode
          </span>
        </header>

        <section className="mt-8 grid gap-6 md:grid-cols-[1.3fr_0.7fr]">
          <div className="rounded-xl border border-white/10 bg-[#101726] p-6">
            <p className="text-sm text-slate-400">Project foundation</p>
            <h2 className="mt-2 text-xl font-semibold">
              Epicor sample ERP workspace
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">
              Phase 0 establishes the local application shell and verifies that
              the Next.js frontend can reach the FastAPI backend.
            </p>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#101726] p-6">
            <p className="text-sm text-slate-400">Backend health</p>
            {health.status === "checking" && (
              <p className="mt-3 text-sm text-slate-300">Checking API...</p>
            )}
            {health.status === "online" && (
              <div className="mt-3">
                <p className="font-semibold text-emerald-400">Backend online</p>
                <p className="mt-2 text-xs text-slate-400">
                  Mode: {health.mode} · Environment: {health.environment}
                </p>
              </div>
            )}
            {health.status === "offline" && (
              <div className="mt-3">
                <p className="font-semibold text-red-400">Backend offline</p>
                <p className="mt-2 text-xs text-slate-400">{health.detail}</p>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
