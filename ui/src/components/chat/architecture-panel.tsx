"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ExternalLink,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiFetchRaw } from "@/lib/api";
import type { ArchitectureBridgeProps } from "@/components/chat/chat-room";
import {
  SERVER_PRESETS,
  type HealthcheckState,
  type TelemetryEntry,
} from "@/types/chat";

interface ArchitecturePanelProps {
  bridge: ArchitectureBridgeProps;
  onClose: () => void;
}

const KIND_LABELS: Record<TelemetryEntry["kind"], string> = {
  "cache-hit": "CACHE HIT",
  "cache-miss": "PG QUERY",
  "db-write": "PG WRITE",
  pubsub: "PUB/SUB",
  upload: "S3 PUT",
};

const KIND_VARIANTS: Record<
  TelemetryEntry["kind"],
  "success" | "warning" | "default" | "outline"
> = {
  "cache-hit": "success",
  "cache-miss": "warning",
  "db-write": "default",
  pubsub: "outline",
  upload: "outline",
};

export function ArchitecturePanel({ bridge, onClose }: ArchitecturePanelProps) {
  const [health, setHealth] = useState<HealthcheckState>({ state: "idle" });
  const [healthLatencyMs, setHealthLatencyMs] = useState<number | null>(null);
  const [resolvedPort, setResolvedPort] = useState<number | null>(null);

  const checkHealth = useCallback(async (url: string) => {
    setHealth({ state: "checking" });
    const start = performance.now();
    try {
      const res = await apiFetchRaw("/healthcheck?deep=1", {
        skipAuth: true,
        skipRefreshRetry: true,
        baseUrlOverride: url,
      });
      const data = (await res.json()) as {
        status: string;
        port: number;
        dependencies: { postgres: string; redis: string };
      };
      setHealthLatencyMs(Number((performance.now() - start).toFixed(1)));
      setResolvedPort(data.port);
      setHealth({
        state: data.status === "ok" ? "ok" : "error",
        port: data.port,
        postgres: data.dependencies.postgres,
        redis: data.dependencies.redis,
      });
    } catch (err) {
      setHealthLatencyMs(null);
      setHealth({
        state: "error",
        detail: err instanceof Error ? err.message : "Unreachable",
      });
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void checkHealth(bridge.endpoint);
    }, 0);
    return () => clearTimeout(timer);
  }, [bridge.endpoint, checkHealth]);

  const displayedPort = bridge.activeNodePort ?? resolvedPort;
  const totalNodeMsgs = Object.values(bridge.messageCountsByPort).reduce(
    (sum, count) => sum + count,
    0
  );

  return (
    <aside
      aria-label="Architecture developer panel"
      className="flex h-full w-80 max-w-[90vw] shrink-0 flex-col border-l border-border bg-sidebar max-md:fixed max-md:inset-y-12 max-md:right-0 max-md:z-30 max-md:shadow-md"
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-3.5">
        <div className="flex items-center gap-2">
          <Activity className="size-3.5 text-muted-foreground" strokeWidth={1.5} />
          <h2 className="text-[13px] font-semibold">Architecture</h2>
        </div>
        <div className="flex items-center gap-1">
          <Link
            href="/status"
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <span>Status</span>
            <ExternalLink className="size-3" strokeWidth={1.5} />
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close architecture panel"
          >
            <X className="size-4" strokeWidth={1.5} />
          </Button>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
        <section className="space-y-2 rounded-lg border border-border bg-card p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-medium text-muted-foreground">
              Socket connection
            </h3>
            <Badge
              variant={
                bridge.status === "connected"
                  ? "success"
                  : bridge.status === "error"
                    ? "destructive"
                    : "warning"
              }
            >
              {bridge.status}
            </Badge>
          </div>
          <dl className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Node</dt>
              <dd className="font-mono font-medium text-foreground">
                {displayedPort ? `:${displayedPort}` : "pending"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Transport</dt>
              <dd className="font-mono text-foreground">{bridge.transport}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Socket ID</dt>
              <dd className="truncate font-mono text-foreground">
                {bridge.socketId ? bridge.socketId.slice(0, 12) : "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Online users</dt>
              <dd className="font-mono text-foreground">{bridge.onlineCount}</dd>
            </div>
          </dl>
        </section>

        <section className="space-y-2 rounded-lg border border-border bg-card p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-medium text-muted-foreground">
              Node health
            </h3>
            <button
              type="button"
              onClick={() => void checkHealth(bridge.endpoint)}
              aria-label="Refresh healthcheck"
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <RefreshCw
                className={cn(
                  "size-3.5",
                  health.state === "checking" && "animate-spin"
                )}
                strokeWidth={1.5}
              />
            </button>
          </div>
          <dl className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <dt className="text-muted-foreground">PostgreSQL</dt>
              <dd className="font-mono text-foreground">
                {health.postgres ?? "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-muted-foreground">Redis</dt>
              <dd className="font-mono text-foreground">
                {health.redis ?? "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-muted-foreground">Probe latency</dt>
              <dd className="font-mono text-foreground">
                {healthLatencyMs !== null ? `${healthLatencyMs} ms` : "—"}
              </dd>
            </div>
          </dl>
          {health.state === "error" && health.detail && (
            <p className="text-xs text-destructive-soft-foreground">
              {health.detail}
            </p>
          )}
        </section>

        <section className="space-y-2 rounded-lg border border-border bg-card p-3">
          <h3 className="text-xs font-medium text-muted-foreground">
            Switch node
          </h3>
          <div className="grid grid-cols-2 gap-1.5">
            {SERVER_PRESETS.map((preset) => {
              const active = bridge.endpoint === preset.url;
              return (
                <button
                  key={preset.url}
                  type="button"
                  aria-pressed={active}
                  onClick={() => bridge.onSwitchEndpoint(preset.url)}
                  className={cn(
                    "flex flex-col items-start rounded-md border px-2.5 py-1.5 text-left transition-colors",
                    active
                      ? "border-primary bg-accent-soft text-accent-soft-foreground"
                      : "border-border bg-background hover:bg-muted"
                  )}
                >
                  <span className="text-xs font-medium">{preset.label}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {preset.portLabel}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between pt-1 text-xs">
            <span className="text-muted-foreground">Live msgs received</span>
            <span className="font-mono text-foreground">{totalNodeMsgs}</span>
          </div>
          {Object.keys(bridge.messageCountsByPort).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(bridge.messageCountsByPort)
                .sort(([a], [b]) => Number(a) - Number(b))
                .map(([port, count]) => (
                  <Badge key={port} variant="outline" className="font-mono">
                    :{port} × {count}
                  </Badge>
                ))}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-medium text-muted-foreground">
              Recent events
            </h3>
            {bridge.telemetry.length > 0 && (
              <button
                type="button"
                onClick={bridge.onClearTelemetry}
                aria-label="Clear recent events"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
              >
                <Trash2 className="size-3" strokeWidth={1.5} />
                Clear
              </button>
            )}
          </div>

          {bridge.telemetry.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
              Send a message or switch rooms to inspect Redis, Postgres, and
              cache timings.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {bridge.telemetry.slice(0, 12).map((entry) => (
                <li
                  key={entry.id}
                  className="rounded-md border border-border bg-card px-2.5 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge
                      variant={KIND_VARIANTS[entry.kind]}
                      className="h-4 px-1.5 font-mono text-[10px]"
                    >
                      {KIND_LABELS[entry.kind]}
                    </Badge>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {entry.latencyMs !== undefined
                        ? `${entry.latencyMs} ms`
                        : entry.port
                          ? `:${entry.port}`
                          : ""}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-foreground">{entry.label}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </aside>
  );
}
