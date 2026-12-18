"use client";

import { useState, type FormEvent } from "react";
import {
  Activity,
  CheckCircle2,
  PlugZap,
  Radio,
  RefreshCw,
  Server,
  Trash2,
  Users,
  XCircle,
} from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  SERVER_PRESETS,
  type ConnectionStatus,
  type HealthcheckState,
} from "@/types/chat";
import {
  getPortToneClasses,
  getStatusMeta,
  normalizeServerUrl,
} from "@/components/chat/status-helpers";

interface ServerSidebarProps {
  endpoint: string;
  status: ConnectionStatus;
  socketId: string | null;
  transport: string | null;
  connectionCount: number;
  messageCount: number;
  portCounts: Record<number, number>;
  healthcheck: HealthcheckState;
  onSelectEndpoint: (url: string) => void;
  onReconnect: () => void;
  onCheckHealth: () => void;
  onClearMessages: () => void;
}

export function ServerSidebar({
  endpoint,
  status,
  socketId,
  transport,
  connectionCount,
  messageCount,
  portCounts,
  healthcheck,
  onSelectEndpoint,
  onReconnect,
  onCheckHealth,
  onClearMessages,
}: ServerSidebarProps) {
  const [customUrl, setCustomUrl] = useState(endpoint);
  const statusMeta = getStatusMeta(status);
  const sortedPorts = Object.entries(portCounts)
    .map(([port, count]) => ({ port: Number(port), count }))
    .sort((a, b) => a.port - b.port);

  function handleCustomSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = normalizeServerUrl(customUrl);
    setCustomUrl(normalized);
    onSelectEndpoint(normalized);
  }

  return (
    <aside className="flex flex-col gap-3">
      <section className="rounded-2xl border border-border/80 bg-card/80 p-4 shadow-xs backdrop-blur-sm">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Server className="size-4 text-muted-foreground" />
            <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              Socket Endpoint
            </h2>
          </div>
          <Badge variant="outline" className={statusMeta.badgeClass}>
            <span className={cn("size-1.5 rounded-full", statusMeta.dotClass)} />
            {statusMeta.label}
          </Badge>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {SERVER_PRESETS.map((preset) => {
            const isActive = endpoint === preset.url;
            return (
              <button
                key={preset.url}
                type="button"
                onClick={() => {
                  setCustomUrl(preset.url);
                  onSelectEndpoint(preset.url);
                }}
                className={cn(
                  "flex flex-col items-start rounded-xl border px-2.5 py-2 text-left transition-all",
                  isActive
                    ? "border-primary/50 bg-primary/8 text-foreground shadow-xs"
                    : "border-border/70 bg-background/60 text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground"
                )}
              >
                <span className="text-xs font-medium">{preset.label}</span>
                <span className="font-mono text-[11px] opacity-80">
                  {preset.portLabel}
                </span>
              </button>
            );
          })}
        </div>

        <form onSubmit={handleCustomSubmit} className="mt-3 flex gap-1.5">
          <input
            type="text"
            value={customUrl}
            onChange={(event) => setCustomUrl(event.target.value)}
            placeholder="http://localhost:3001"
            aria-label="Custom server URL"
            className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background/80 px-2.5 font-mono text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <Button type="submit" size="sm" variant="secondary">
            Connect
          </Button>
        </form>

        <div className="mt-3 space-y-1.5 rounded-xl border border-border/60 bg-background/50 p-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Active URL</span>
            <span className="truncate font-mono text-[11px] text-foreground">
              {endpoint}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Transport</span>
            <span className="font-mono text-[11px] text-foreground">
              {transport ?? "—"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Socket ID</span>
            <span className="truncate font-mono text-[11px] text-foreground">
              {socketId ? `${socketId.slice(0, 12)}…` : "—"}
            </span>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/50 px-2.5 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-1.5">
            {healthcheck.state === "ok" ? (
              <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
            ) : healthcheck.state === "error" ? (
              <XCircle className="size-3.5 shrink-0 text-rose-500" />
            ) : (
              <Activity className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate text-muted-foreground">
              {healthcheck.state === "checking" && "Checking /healthcheck…"}
              {healthcheck.state === "ok" &&
                `Healthy (port ${healthcheck.port ?? "?"})`}
              {healthcheck.state === "error" &&
                (healthcheck.detail || "Healthcheck unreachable")}
              {healthcheck.state === "idle" && "Healthcheck idle"}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onCheckHealth}
            title="Check /healthcheck"
            aria-label="Check server health"
          >
            <RefreshCw
              className={cn(
                "size-3",
                healthcheck.state === "checking" && "animate-spin"
              )}
            />
          </Button>
        </div>
      </section>

      <section className="rounded-2xl border border-border/80 bg-card/80 p-4 shadow-xs backdrop-blur-sm">
        <div className="mb-3 flex items-center gap-2">
          <Radio className="size-4 text-muted-foreground" />
          <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
            Cluster Telemetry
          </h2>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-border/60 bg-background/50 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Users className="size-3.5" />
              <span>Online</span>
            </div>
            <p className="mt-1 font-mono text-xl font-semibold tracking-tight">
              {connectionCount}
            </p>
          </div>
          <div className="rounded-xl border border-border/60 bg-background/50 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <PlugZap className="size-3.5" />
              <span>Messages</span>
            </div>
            <p className="mt-1 font-mono text-xl font-semibold tracking-tight">
              {messageCount}
            </p>
          </div>
        </div>

        <div className="mt-3">
          <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
            Delivered via instance port
          </p>
          {sortedPorts.length === 0 ? (
            <p className="text-xs text-muted-foreground/80">
              No messages received yet.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {sortedPorts.map(({ port, count }) => (
                <Badge
                  key={port}
                  variant="outline"
                  className={cn("font-mono", getPortToneClasses(port))}
                >
                  :{port} × {count}
                </Badge>
              ))}
            </div>
          )}
        </div>

        <div className="mt-4 flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onReconnect}
            className="flex-1"
          >
            <RefreshCw className="size-3.5" />
            Reconnect
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClearMessages}
            disabled={messageCount === 0}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
            Clear
          </Button>
        </div>
      </section>
    </aside>
  );
}
