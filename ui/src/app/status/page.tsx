"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, MessageSquare, RefreshCw } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SERVER_PRESETS } from "@/types/chat";

interface NodeStatusRow {
  label: string;
  portLabel: string;
  url: string;
  state: "checking" | "ok" | "error";
  reportedPort?: number;
  postgres?: string;
  redis?: string;
  latencyMs?: number;
  detail?: string;
}

async function probeNode(preset: {
  label: string;
  portLabel: string;
  url: string;
}): Promise<NodeStatusRow> {
  const start = performance.now();
  try {
    const res = await fetch(`${preset.url}/healthcheck?deep=1`, {
      cache: "no-store",
    });
    const latencyMs = Number((performance.now() - start).toFixed(1));
    const data = (await res.json()) as {
      status?: string;
      port?: number;
      dependencies?: { postgres?: string; redis?: string };
    };
    return {
      ...preset,
      state: res.ok && data.status === "ok" ? "ok" : "error",
      reportedPort: data.port,
      postgres: data.dependencies?.postgres,
      redis: data.dependencies?.redis,
      latencyMs,
    };
  } catch (err) {
    return {
      ...preset,
      state: "error",
      detail: err instanceof Error ? err.message : "Unreachable",
    };
  }
}

export default function StatusPage() {
  const [rows, setRows] = useState<NodeStatusRow[]>(() =>
    SERVER_PRESETS.map((p) => ({ ...p, state: "checking" }))
  );
  const [refreshing, setRefreshing] = useState(false);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);

  const runChecks = useCallback(async () => {
    setRefreshing(true);
    const next = await Promise.all(SERVER_PRESETS.map((p) => probeNode(p)));
    setRows(next);
    setCheckedAt(new Date().toLocaleTimeString());
    setRefreshing(false);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void runChecks();
    }, 0);
    return () => clearTimeout(timer);
  }, [runChecks]);

  const healthyCount = rows.filter((r) => r.state === "ok").length;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4 sm:px-6">
          <Link
            href="/"
            className="flex items-center gap-2 font-semibold tracking-tight"
          >
            <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <MessageSquare className="size-3.5" strokeWidth={1.75} />
            </span>
            <span className="text-sm">RelayChat</span>
          </Link>
          <Link
            href="/app"
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" strokeWidth={1.5} />
            Workspace
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              Node status
            </h1>
            <p className="mt-1 text-[13px] text-muted-foreground">
              Live health checks for the load balancer and application nodes.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => void runChecks()}
          >
            <RefreshCw
              className={cn("size-3.5", refreshing && "animate-spin")}
              strokeWidth={1.5}
            />
            Refresh
          </Button>
        </div>

        <div className="mt-6 flex items-center justify-between rounded-lg border border-border bg-card px-4 py-3 text-sm">
          <span className="font-medium">
            {refreshing
              ? "Checking nodes…"
              : `${healthyCount} of ${rows.length} endpoints healthy`}
          </span>
          {checkedAt && (
            <span className="font-mono text-xs text-muted-foreground">
              Checked {checkedAt}
            </span>
          )}
        </div>

        <div className="mt-4 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {rows.map((row) => (
            <div
              key={row.url}
              className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{row.label}</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {row.portLabel}
                  </span>
                </div>
                <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                  {row.url}
                  {row.reportedPort ? ` → instance :${row.reportedPort}` : ""}
                </p>
              </div>

              <div className="flex items-center gap-3 text-xs">
                {row.state === "ok" && (
                  <span className="hidden font-mono text-muted-foreground sm:inline">
                    PG:{row.postgres} · Redis:{row.redis} · {row.latencyMs}ms
                  </span>
                )}
                {row.state === "error" && row.detail && (
                  <span className="max-w-44 truncate text-destructive-soft-foreground">
                    {row.detail}
                  </span>
                )}
                <Badge
                  variant={
                    row.state === "ok"
                      ? "success"
                      : row.state === "error"
                        ? "destructive"
                        : "warning"
                  }
                >
                  {row.state === "ok"
                    ? "Healthy"
                    : row.state === "error"
                      ? "Unavailable"
                      : "Checking"}
                </Badge>
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
