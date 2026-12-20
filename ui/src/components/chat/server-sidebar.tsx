"use client";

import { useState, type FormEvent } from "react";
import {
  Activity,
  CheckCircle2,
  Hash,
  Lock,
  LogOut,
  Plus,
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
  getUiConversationKey,
  type ActiveTarget,
  type AuthUser,
  type ConnectionStatus,
  type HealthcheckState,
  type OnlineUser,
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
  rooms: string[];
  dmPeers: Record<string, string>;
  activeTarget: ActiveTarget;
  unreadByKey: Record<string, number>;
  activeMessageCount: number;
  healthcheck: HealthcheckState;
  onSelectTarget: (target: ActiveTarget) => void;
  onCreateOrJoinRoom: (roomId: string) => void;
  onSelectEndpoint: (url: string) => void;
  onReconnect: () => void;
  onCheckHealth: () => void;
  onClearConversation: () => void;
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
  rooms,
  dmPeers,
  activeTarget,
  unreadByKey,
  activeMessageCount,
  healthcheck,
  onSelectTarget,
  onCreateOrJoinRoom,
  onSelectEndpoint,
  onReconnect,
  onCheckHealth,
  onClearConversation,
  onSignOut,
}: ServerSidebarProps) {
  const [customUrl, setCustomUrl] = useState(endpoint);
  const [newRoom, setNewRoom] = useState("");
  const statusMeta = getStatusMeta(status);
  const activeKey = getUiConversationKey(activeTarget);

  const onlineById = new Map<string, OnlineUser>(
    presence.users.map((u) => [u.userId, u])
  );

  // Merge currently online users with any offline users we already have DM threads with
  const allDmUserEntries = (() => {
    const merged = new Map<
      string,
      { userId: string; username: string; online?: OnlineUser }
    >();

    for (const u of presence.users) {
      merged.set(u.userId, {
        userId: u.userId,
        username: u.username,
        online: u,
      });
    }

    for (const [userId, username] of Object.entries(dmPeers)) {
      if (!merged.has(userId)) {
        merged.set(userId, { userId, username });
      }
    }

    return Array.from(merged.values()).sort((a, b) => {
      if (a.userId === currentUser.userId) return 1;
      if (b.userId === currentUser.userId) return -1;
      const aOnline = a.online ? 0 : 1;
      const bOnline = b.online ? 0 : 1;
      if (aOnline !== bOnline) return aOnline - bOnline;
      return a.username.localeCompare(b.username);
    });
  })();

  function handleCustomSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = normalizeServerUrl(customUrl);
    setCustomUrl(normalized);
    onSelectEndpoint(normalized);
  }

  function handleCreateRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = newRoom
      .trim()
      .toLowerCase()
      .replace(/^#+/, "")
      .replace(/\s+/g, "-");
    if (!/^[a-z0-9][a-z0-9-]{1,23}$/.test(cleaned)) {
      return;
    }
    onCreateOrJoinRoom(cleaned);
    setNewRoom("");
  }

  return (
    <aside className="flex flex-col gap-3">
      <section className="rounded-2xl border border-border/80 bg-card/80 p-3.5 shadow-xs backdrop-blur-sm">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Hash className="size-4 text-muted-foreground" />
            <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              Rooms ({rooms.length})
            </h2>
          </div>
          <Badge variant="outline" className={statusMeta.badgeClass}>
            <span className={cn("size-1.5 rounded-full", statusMeta.dotClass)} />
            {statusMeta.label}
          </Badge>
        </div>

        <ul className="space-y-1">
          {rooms.map((roomId) => {
            const key = `room:${roomId}`;
            const isActive = activeKey === key;
            const unread = unreadByKey[key] ?? 0;

            return (
              <li key={roomId}>
                <button
                  type="button"
                  onClick={() => onSelectTarget({ type: "room", roomId })}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors",
                    isActive
                      ? "bg-primary text-primary-foreground font-medium shadow-xs"
                      : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Hash className="size-3.5 shrink-0 opacity-75" />
                    <span className="truncate font-mono">{roomId}</span>
                  </span>
                  {unread > 0 && !isActive && (
                    <Badge
                      variant="default"
                      className="h-4 min-w-4 px-1 font-mono text-[10px]"
                    >
                      {unread}
                    </Badge>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        <form onSubmit={handleCreateRoom} className="mt-2.5 flex gap-1.5">
          <input
            type="text"
            value={newRoom}
            onChange={(event) => setNewRoom(event.target.value)}
            placeholder="New room (e.g. dev)"
            aria-label="Create or join room"
            maxLength={24}
            className="h-7 min-w-0 flex-1 rounded-lg border border-input bg-background/80 px-2 font-mono text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <Button
            type="submit"
            size="icon-sm"
            variant="secondary"
            disabled={newRoom.trim().length < 2 || status !== "connected"}
            title="Create or join room"
            aria-label="Create or join room"
          >
            <Plus className="size-3.5" />
          </Button>
        </form>
      </section>

      <section className="rounded-2xl border border-border/80 bg-card/80 p-3.5 shadow-xs backdrop-blur-sm">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="size-4 text-muted-foreground" />
            <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              Direct Messages ({presence.totalUsers} online)
            </h2>
          </div>
          <span className="font-mono text-[10px] text-muted-foreground">
            {presence.totalSockets} socks
          </span>
        </div>

        <ul className="max-h-44 space-y-1 overflow-y-auto pr-1">
          {allDmUserEntries.map((entry) => {
            const isMe = entry.userId === currentUser.userId;
            const key = `dm:${entry.userId}`;
            const isActive = activeKey === key;
            const unread = unreadByKey[key] ?? 0;
            const online = onlineById.get(entry.userId);

            return (
              <li key={entry.userId}>
                <button
                  type="button"
                  onClick={() =>
                    onSelectTarget({
                      type: "dm",
                      userId: entry.userId,
                      username: entry.username,
                    })
                  }
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs transition-all",
                    isActive
                      ? "border-primary/50 bg-primary/12 text-foreground shadow-xs"
                      : "border-border/60 bg-background/50 text-foreground hover:bg-muted/70"
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="relative flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-[10px] font-semibold text-primary">
                      {getInitials(entry.username)}
                      <span
                        className={cn(
                          "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-card",
                          online ? "bg-emerald-500" : "bg-zinc-400"
                        )}
                      />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="truncate font-medium">
                          {entry.username}
                        </span>
                        {isMe && (
                          <span className="text-[10px] text-muted-foreground">
                            (you)
                          </span>
                        )}
                      </div>
                      <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                        <Lock className="size-2.5" />
                        {isMe ? "Saved notes" : "Private DM"}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {unread > 0 && !isActive && (
                      <Badge
                        variant="default"
                        className="h-4 min-w-4 px-1 font-mono text-[10px]"
                      >
                        {unread}
                      </Badge>
                    )}
                    {online?.ports.slice(0, 2).map((port) => (
                      <Badge
                        key={port}
                        variant="outline"
                        className={cn(
                          "h-4 px-1 font-mono text-[10px]",
                          getPortToneClasses(port)
                        )}
                      >
                        :{port}
                      </Badge>
                    ))}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="rounded-2xl border border-border/80 bg-card/80 p-3.5 shadow-xs backdrop-blur-sm">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Server className="size-4 text-muted-foreground" />
            <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              Cluster Node
            </h2>
          </div>
          <span
            className="font-mono text-[11px] text-muted-foreground"
            title={socketId ? `Socket ID: ${socketId}` : undefined}
          >
            {transport ? `${transport}${socketId ? ` · ${socketId.slice(0, 6)}` : ""}` : "—"}
          </span>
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
                  "flex items-center justify-between rounded-xl border px-2 py-1.5 text-left text-xs transition-all",
                  isActive
                    ? "border-primary/50 bg-primary/10 text-foreground shadow-xs"
                    : "border-border/70 bg-background/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                )}
              >
                <span className="truncate font-medium">
                  {preset.label.replace("Docker ", "").replace("Local ", "")}
                </span>
                <span className="font-mono text-[10px] opacity-80">
                  {preset.portLabel}
                </span>
              </button>
            );
          })}
        </div>

        <form onSubmit={handleCustomSubmit} className="mt-2 flex gap-1.5">
          <input
            type="text"
            value={customUrl}
            onChange={(event) => setCustomUrl(event.target.value)}
            placeholder="http://localhost:3001"
            aria-label="Custom server URL"
            className="h-7 min-w-0 flex-1 rounded-lg border border-input bg-background/80 px-2 font-mono text-[11px] text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <Button type="submit" size="xs" variant="secondary">
            Go
          </Button>
        </form>

        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/50 px-2.5 py-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5">
            {healthcheck.state === "ok" ? (
              <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
            ) : healthcheck.state === "error" ? (
              <XCircle className="size-3.5 shrink-0 text-rose-500" />
            ) : (
              <Activity className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate font-mono text-muted-foreground">
              {healthcheck.state === "ok"
                ? `:${healthcheck.port ?? "?"} · db:${healthcheck.postgres ?? "ok"} · redis:${healthcheck.redis ?? "ok"}`
                : healthcheck.state === "checking"
                  ? "Checking…"
                  : healthcheck.detail || "Idle"}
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

        <div className="mt-2.5 flex gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={onReconnect}
            className="flex-1"
          >
            <RefreshCw className="size-3" />
            Reconnect
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onClearConversation}
            disabled={activeMessageCount === 0}
            className="text-muted-foreground hover:text-destructive"
            title="Clear current conversation"
          >
            <Trash2 className="size-3" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onSignOut}
            className="text-muted-foreground hover:text-foreground"
            title="Switch user / Sign out"
          >
            <LogOut className="size-3" />
          </Button>
        </div>
      </section>
    </aside>
  );
}
