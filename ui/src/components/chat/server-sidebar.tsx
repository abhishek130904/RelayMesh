"use client";

import { useState, type FormEvent } from "react";
import {
  Activity,
  CheckCircle2,
  LogOut,
  MessageSquare,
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
  type AuthUser,
  type ConnectionStatus,
  type HealthcheckState,
  type PresenceSnapshot,
} from "@/types/chat";
import {
  getPortToneClasses,
  getStatusMeta,
  normalizeServerUrl,
} from "@/components/chat/status-helpers";

interface ServerSidebarProps {
  currentUser: AuthUser;
  endpoint: string;
  status: ConnectionStatus;
  socketId: string | null;
  transport: string | null;
  presence: PresenceSnapshot;
  messageCount: number;
  portCounts: Record<number, number>;
  healthcheck: HealthcheckState;
  onSelectEndpoint: (url: string) => void;
  onReconnect: () => void;
  onCheckHealth: () => void;
  onClearMessages: () => void;
  onSignOut: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export function ServerSidebar({
  currentUser,
  endpoint,
  status,
  socketId,
  transport,
  presence,
  messageCount,
  portCounts,
  healthcheck,
  onSelectEndpoint,
  onReconnect,
  onCheckHealth,
  onClearMessages,
  onSignOut,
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
      <section className="rounded-2xl border border-border/80 bg-card/80 p-3.5 shadow-xs backdrop-blur-sm">
        <div className="mb-2.5 flex items-center justify-between gap-2">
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
                  "flex flex-col items-start rounded-xl border px-2.5 py-1.5 text-left transition-all",
                  isActive
                    ? "border-primary/50 bg-primary/10 text-foreground shadow-xs"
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

        <form onSubmit={handleCustomSubmit} className="mt-2.5 flex gap-1.5">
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

        <div className="mt-2.5 space-y-1 rounded-xl border border-border/60 bg-background/50 p-2.5 text-xs">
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

        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/50 px-2.5 py-1.5 text-xs">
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

      <section className="rounded-2xl border border-border/80 bg-card/80 p-3.5 shadow-xs backdrop-blur-sm">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="size-4 text-muted-foreground" />
            <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              Online Users ({presence.totalUsers})
            </h2>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            {presence.totalSockets} sockets
          </span>
        </div>

        {presence.users.length === 0 ? (
          <p className="rounded-xl border border-border/60 bg-background/50 px-3 py-2 text-xs text-muted-foreground">
            Waiting for active presence…
          </p>
        ) : (
          <ul className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
            {presence.users.map((user) => {
              const isMe = user.userId === currentUser.userId;
              return (
                <li
                  key={user.userId}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/50 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-[10px] font-semibold text-primary">
                      {getInitials(user.username)}
                    </span>
                    <span className="truncate font-medium">
                      {user.username}
                    </span>
                    {isMe && (
                      <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                        You
                      </Badge>
                    )}
                    {user.socketsCount > 1 && (
                      <span className="font-mono text-[10px] text-muted-foreground">
                        ×{user.socketsCount}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {user.ports.map((port) => (
                      <Badge
                        key={port}
                        variant="outline"
                        className={cn(
                          "h-4 px-1.5 font-mono text-[10px]",
                          getPortToneClasses(port)
                        )}
                      >
                        :{port}
                      </Badge>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MessageSquare className="size-3.5" />
            <span>{messageCount} msgs</span>
          </div>
          {sortedPorts.length > 0 && (
            <div className="flex flex-wrap justify-end gap-1">
              {sortedPorts.map(({ port, count }) => (
                <Badge
                  key={port}
                  variant="outline"
                  className={cn(
                    "h-4 px-1.5 font-mono text-[10px]",
                    getPortToneClasses(port)
                  )}
                >
                  :{port}×{count}
                </Badge>
              ))}
            </div>
          )}
        </div>

        <div className="mt-3 flex gap-1.5">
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
            title="Clear local messages"
          >
            <Trash2 className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onSignOut}
            className="text-muted-foreground hover:text-foreground"
            title="Switch user / Sign out"
          >
            <LogOut className="size-3.5" />
          </Button>
        </div>
      </section>
    </aside>
  );
}
