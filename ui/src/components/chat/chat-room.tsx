"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  AlertTriangle,
  Hash,
  Lock,
  LogOut,
  Moon,
  Radio,
  RefreshCw,
  SlidersHorizontal,
  Sun,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChatComposer } from "@/components/chat/chat-composer";
import { JoinScreen } from "@/components/chat/join-screen";
import { MessageList } from "@/components/chat/message-list";
import { ServerSidebar } from "@/components/chat/server-sidebar";
import {
  getStatusMeta,
  normalizeServerUrl,
} from "@/components/chat/status-helpers";
import {
  DM_MESSAGE_CHANNEL,
  JOIN_ROOM_CHANNEL,
  PRESENCE_UPDATED_CHANNEL,
  ROOM_MESSAGE_CHANNEL,
  ROOMS_UPDATED_CHANNEL,
  getConversationKey,
  type ActiveTarget,
  type AuthSession,
  type ChatMessage,
  type ConnectionStatus,
  type HealthcheckState,
  type PresenceSnapshot,
  type ServerDmMessage,
  type ServerRoomMessage,
} from "@/types/chat";

const DEFAULT_SOCKET_URL = normalizeServerUrl(
  process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:3001"
);

const SESSION_STORAGE_KEY = "relaychat_session";
const DEFAULT_ROOMS = ["general", "engineering", "random"];

async function probeHealthcheck(
  endpoint: string,
  signal?: AbortSignal
): Promise<HealthcheckState> {
  try {
    const response = await fetch(`${endpoint}/healthcheck`, { signal });
    if (!response.ok) {
      return {
        state: "error",
        detail: `HTTP ${response.status}`,
      };
    }
    const data = (await response.json()) as { status?: string; port?: number };
    return {
      state: "ok",
      port: data.port,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { state: "idle" };
    }
    return {
      state: "error",
      detail: "Server unreachable",
    };
  }
}

async function restoreStoredSession(
  endpoint: string,
  signal: AbortSignal
): Promise<AuthSession | null> {
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (!parsed.token || !parsed.user?.userId || !parsed.user?.username) {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }

    const response = await fetch(`${endpoint}/auth/session`, {
      headers: {
        Authorization: `Bearer ${parsed.token}`,
      },
      signal,
    });

    if (!response.ok) {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }

    return {
      token: parsed.token,
      user: parsed.user,
    };
  } catch {
    return null;
  }
}

export function ChatRoom() {
  const [endpoint, setEndpoint] = useState(DEFAULT_SOCKET_URL);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isRestoringSession, setIsRestoringSession] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [reconnectSeq, setReconnectSeq] = useState(0);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [socketId, setSocketId] = useState<string | null>(null);
  const [transport, setTransport] = useState<string | null>(null);
  const [presence, setPresence] = useState<PresenceSnapshot>({
    users: [],
    totalUsers: 0,
    totalSockets: 0,
  });
  const [rooms, setRooms] = useState<string[]>(DEFAULT_ROOMS);
  const [activeTarget, setActiveTarget] = useState<ActiveTarget>({
    type: "room",
    roomId: "general",
  });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [unreadByKey, setUnreadByKey] = useState<Record<string, number>>({});
  const [dmPeers, setDmPeers] = useState<Record<string, string>>({});
  const [healthcheck, setHealthcheck] = useState<HealthcheckState>({
    state: "idle",
  });
  const [isDark, setIsDark] = useState(true);
  const [showMobilePanel, setShowMobilePanel] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const activeKeyRef = useRef<string>(getConversationKey(activeTarget));
  const customRoomsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    activeKeyRef.current = getConversationKey(activeTarget);
  }, [activeTarget]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  useEffect(() => {
    const controller = new AbortController();

    void restoreStoredSession(endpoint, controller.signal).then((restored) => {
      if (!controller.signal.aborted) {
        if (restored) {
          setSession(restored);
        }
        setIsRestoringSession(false);
      }
    });

    return () => {
      controller.abort();
    };
    // Only restore session once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!session) {
      return;
    }

    const controller = new AbortController();

    void probeHealthcheck(endpoint, controller.signal).then((result) => {
      if (!controller.signal.aborted) {
        setHealthcheck(result);
      }
    });

    const socket = io(endpoint, {
      auth: {
        token: session.token,
      },
      transports: ["websocket", "polling"],
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
    });

    socketRef.current = socket;

    const handleUpgrade = (nextTransport: { name: string }) => {
      setTransport(nextTransport.name);
    };

    socket.on("connect", () => {
      setStatus("connected");
      setErrorMessage(null);
      setSocketId(socket.id ?? null);
      setTransport(socket.io.engine.transport.name);
      socket.io.engine.on("upgrade", handleUpgrade);

      // Re-join any custom rooms when switching cluster nodes or reconnecting
      for (const roomId of customRoomsRef.current) {
        socket.emit(JOIN_ROOM_CHANNEL, { roomId });
      }
    });

    socket.on("disconnect", (reason) => {
      setStatus("disconnected");
      setSocketId(null);
      setTransport(null);
      if (reason === "io server disconnect") {
        setErrorMessage("Disconnected by server.");
      }
    });

    socket.on("connect_error", (err) => {
      if (err.message.toLowerCase().includes("unauthorized")) {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
        setAuthError("Session expired or invalid. Please sign in again.");
        setSession(null);
        setStatus("disconnected");
        return;
      }

      setStatus("error");
      setSocketId(null);
      setTransport(null);
      setErrorMessage(err.message || `Cannot connect to ${endpoint}`);
    });

    socket.on(
      PRESENCE_UPDATED_CHANNEL,
      (payload?: Partial<PresenceSnapshot>) => {
        const users = Array.isArray(payload?.users) ? payload.users : [];
        setPresence({
          users,
          totalUsers: Number(payload?.totalUsers ?? 0),
          totalSockets: Number(payload?.totalSockets ?? 0),
        });

        setDmPeers((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const u of users) {
            if (next[u.userId] !== u.username) {
              next[u.userId] = u.username;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
    );

    socket.on(
      ROOMS_UPDATED_CHANNEL,
      (payload?: { rooms?: unknown }) => {
        if (!Array.isArray(payload?.rooms)) {
          return;
        }
        const validRooms = payload.rooms.filter(
          (item): item is string => typeof item === "string"
        );
        if (validRooms.length > 0) {
          setRooms(validRooms);
        }
      }
    );

    socket.on(ROOM_MESSAGE_CHANNEL, (payload?: ServerRoomMessage) => {
      if (!payload || typeof payload.message !== "string" || !payload.roomId) {
        return;
      }

      const conversationKey = `room:${payload.roomId}`;
      const isSelf = payload.userId === session.user.userId;

      setMessages((prev) => {
        if (prev.some((item) => item.id === payload.id)) {
          return prev;
        }
        return [
          ...prev,
          {
            id: payload.id || crypto.randomUUID(),
            conversationKey,
            scope: "room",
            message: payload.message,
            senderId: payload.userId,
            senderName: payload.username || "Unknown",
            createdAt: payload.createdAt || new Date().toISOString(),
            port: Number(payload.port) || 0,
            isSelf,
          },
        ];
      });

      if (activeKeyRef.current !== conversationKey) {
        setUnreadByKey((prev) => ({
          ...prev,
          [conversationKey]: (prev[conversationKey] ?? 0) + 1,
        }));
      }
    });

    socket.on(DM_MESSAGE_CHANNEL, (payload?: ServerDmMessage) => {
      if (!payload || typeof payload.message !== "string") {
        return;
      }

      const isSelf = payload.fromUserId === session.user.userId;
      const peerUserId = isSelf ? payload.toUserId : payload.fromUserId;
      const conversationKey = `dm:${peerUserId}`;

      if (!isSelf) {
        setDmPeers((prev) =>
          prev[peerUserId] === payload.fromUsername
            ? prev
            : { ...prev, [peerUserId]: payload.fromUsername }
        );
      }

      setMessages((prev) => {
        if (prev.some((item) => item.id === payload.id)) {
          return prev;
        }
        return [
          ...prev,
          {
            id: payload.id || crypto.randomUUID(),
            conversationKey,
            scope: "dm",
            message: payload.message,
            senderId: payload.fromUserId,
            senderName: payload.fromUsername || "Unknown",
            createdAt: payload.createdAt || new Date().toISOString(),
            port: Number(payload.port) || 0,
            isSelf,
          },
        ];
      });

      if (activeKeyRef.current !== conversationKey) {
        setUnreadByKey((prev) => ({
          ...prev,
          [conversationKey]: (prev[conversationKey] ?? 0) + 1,
        }));
      }
    });

    return () => {
      controller.abort();
      socket.io.engine.off("upgrade", handleUpgrade);
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [endpoint, reconnectSeq, session]);

  const activeKey = getConversationKey(activeTarget);

  const visibleMessages = useMemo(
    () => messages.filter((item) => item.conversationKey === activeKey),
    [messages, activeKey]
  );

  const handleSelectTarget = useCallback((nextTarget: ActiveTarget) => {
    const key = getConversationKey(nextTarget);
    if (nextTarget.type === "room") {
      customRoomsRef.current.add(nextTarget.roomId);
      socketRef.current?.emit(JOIN_ROOM_CHANNEL, { roomId: nextTarget.roomId });
    }
    setActiveTarget(nextTarget);
    setUnreadByKey((prev) => {
      if (!prev[key]) {
        return prev;
      }
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setShowMobilePanel(false);
  }, []);

  const handleCreateOrJoinRoom = useCallback((roomId: string) => {
    customRoomsRef.current.add(roomId);
    socketRef.current?.emit(
      JOIN_ROOM_CHANNEL,
      { roomId },
      (ack?: { ok: boolean; roomId?: string }) => {
        if (ack?.ok && ack.roomId) {
          setRooms((prev) =>
            prev.includes(ack.roomId!) ? prev : [...prev, ack.roomId!]
          );
        }
      }
    );
    const key = `room:${roomId}`;
    setActiveTarget({ type: "room", roomId });
    setUnreadByKey((prev) => {
      if (!prev[key]) {
        return prev;
      }
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setShowMobilePanel(false);
  }, []);

  const handleAuthenticated = useCallback(
    (nextSession: AuthSession, targetEndpoint: string) => {
      window.sessionStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify(nextSession)
      );
      setAuthError(null);
      setStatus("connecting");
      setErrorMessage(null);
      setEndpoint(targetEndpoint);
      setSession(nextSession);
    },
    []
  );

  const handleSignOut = useCallback(() => {
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    customRoomsRef.current.clear();
    setSession(null);
    setMessages([]);
    setUnreadByKey({});
    setDmPeers({});
    setPresence({ users: [], totalUsers: 0, totalSockets: 0 });
    setSocketId(null);
    setTransport(null);
    setStatus("disconnected");
    setErrorMessage(null);
    setAuthError(null);
  }, []);

  const handleSelectEndpoint = useCallback(
    (nextUrl: string) => {
      const normalized = normalizeServerUrl(nextUrl);
      setStatus("connecting");
      setErrorMessage(null);
      setSocketId(null);
      setTransport(null);
      setHealthcheck({ state: "checking" });
      if (normalized === endpoint) {
        setReconnectSeq((seq) => seq + 1);
      } else {
        setEndpoint(normalized);
      }
      setShowMobilePanel(false);
    },
    [endpoint]
  );

  const handleReconnect = useCallback(() => {
    setStatus("connecting");
    setErrorMessage(null);
    setHealthcheck({ state: "checking" });
    setReconnectSeq((seq) => seq + 1);
  }, []);

  const handleCheckHealth = useCallback(() => {
    setHealthcheck({ state: "checking" });
    void probeHealthcheck(endpoint).then((result) => {
      setHealthcheck(result);
    });
  }, [endpoint]);

  const handleSendMessage = useCallback(
    (text: string): boolean => {
      const socket = socketRef.current;
      if (!socket || !socket.connected) {
        return false;
      }

      if (activeTarget.type === "room") {
        socket.emit(ROOM_MESSAGE_CHANNEL, {
          roomId: activeTarget.roomId,
          message: text,
        });
      } else {
        socket.emit(DM_MESSAGE_CHANNEL, {
          toUserId: activeTarget.userId,
          message: text,
        });
      }
      return true;
    },
    [activeTarget]
  );

  const handleClearConversation = useCallback(() => {
    setMessages((prev) =>
      prev.filter((item) => item.conversationKey !== activeKey)
    );
  }, [activeKey]);

  if (isRestoringSession) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
        Restoring session…
      </div>
    );
  }

  if (!session) {
    return (
      <JoinScreen
        endpoint={endpoint}
        initialError={authError}
        isDark={isDark}
        onToggleTheme={() => setIsDark((prev) => !prev)}
        onSelectEndpoint={handleSelectEndpoint}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const statusMeta = getStatusMeta(status);
  const isActiveDmOnline =
    activeTarget.type === "dm" &&
    presence.users.some((u) => u.userId === activeTarget.userId);

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,oklch(0.65_0.15_160/0.08),transparent_55%)] dark:bg-[radial-gradient(ellipse_at_top,oklch(0.65_0.15_160/0.12),transparent_55%)]"
      />

      <header className="relative z-10 shrink-0 border-b border-border/80 bg-card/75 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
              <Radio className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-semibold tracking-tight sm:text-base">
                  RelayChat
                </h1>
                <Badge
                  variant="secondary"
                  className="hidden font-mono text-[10px] sm:inline-flex"
                >
                  Rooms + 1:1 DMs
                </Badge>
              </div>
              <p className="hidden truncate text-xs text-muted-foreground sm:block">
                Signed in as{" "}
                <span className="font-medium text-foreground">
                  {session.user.username}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Badge
              variant="outline"
              className={cn("hidden sm:inline-flex", statusMeta.badgeClass)}
            >
              <span
                className={cn("size-1.5 rounded-full", statusMeta.dotClass)}
              />
              {statusMeta.label}
            </Badge>

            <Badge variant="outline" className="gap-1.5 font-mono">
              <Users className="size-3 text-muted-foreground" />
              <span>{presence.totalUsers}</span>
              <span className="hidden text-muted-foreground sm:inline">
                online
              </span>
            </Badge>

            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={handleSignOut}
              aria-label="Sign out"
              title="Switch user / Sign out"
              className="hidden sm:inline-flex"
            >
              <LogOut className="size-4" />
            </Button>

            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={() => setIsDark((prev) => !prev)}
              aria-label={
                isDark ? "Switch to light theme" : "Switch to dark theme"
              }
              title={isDark ? "Switch to light theme" : "Switch to dark theme"}
            >
              {isDark ? (
                <Sun className="size-4" />
              ) : (
                <Moon className="size-4" />
              )}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={() => setShowMobilePanel((prev) => !prev)}
              aria-label="Toggle cluster panel"
              className="lg:hidden"
            >
              {showMobilePanel ? (
                <X className="size-4" />
              ) : (
                <SlidersHorizontal className="size-4" />
              )}
            </Button>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto grid min-h-0 w-full max-w-6xl flex-1 grid-cols-1 gap-4 p-3 sm:p-5 lg:grid-cols-[310px_1fr]">
        <div
          className={cn(
            "min-h-0 overflow-y-auto pr-0.5 lg:block",
            showMobilePanel ? "block" : "hidden"
          )}
        >
          <ServerSidebar
            currentUser={session.user}
            endpoint={endpoint}
            status={status}
            socketId={socketId}
            transport={transport}
            presence={presence}
            rooms={rooms}
            dmPeers={dmPeers}
            activeTarget={activeTarget}
            unreadByKey={unreadByKey}
            activeMessageCount={visibleMessages.length}
            healthcheck={healthcheck}
            onSelectTarget={handleSelectTarget}
            onCreateOrJoinRoom={handleCreateOrJoinRoom}
            onSelectEndpoint={handleSelectEndpoint}
            onReconnect={handleReconnect}
            onCheckHealth={handleCheckHealth}
            onClearConversation={handleClearConversation}
            onSignOut={handleSignOut}
          />
        </div>

        <section
          className={cn(
            "flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card/85 shadow-sm backdrop-blur-sm",
            showMobilePanel ? "hidden lg:flex" : "flex"
          )}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/80 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              {activeTarget.type === "dm" ? (
                <>
                  <Lock className="size-4 shrink-0 text-emerald-500" />
                  <span className="truncate text-sm font-semibold">
                    {activeTarget.username}
                  </span>
                  <Badge
                    variant="outline"
                    className={cn(
                      "font-mono text-[10px]",
                      isActiveDmOnline
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                        : "text-muted-foreground"
                    )}
                  >
                    {isActiveDmOnline ? "online" : "offline"}
                  </Badge>
                  <span className="hidden truncate font-mono text-[11px] text-muted-foreground md:inline">
                    · Private 1-to-1 DM
                  </span>
                </>
              ) : (
                <>
                  <Hash className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate font-mono text-xs font-semibold sm:text-sm">
                    {activeTarget.roomId}
                  </span>
                  <span className="hidden truncate font-mono text-[11px] text-muted-foreground md:inline">
                    ({endpoint})
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={handleReconnect}
                className="lg:hidden"
              >
                <RefreshCw className="size-3" />
                Reconnect
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={handleClearConversation}
                disabled={visibleMessages.length === 0}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="size-3" />
                <span className="hidden sm:inline">Clear</span>
              </Button>
            </div>
          </div>

          {status === "error" && (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 sm:px-6 dark:text-rose-300">
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangle className="size-4 shrink-0" />
                <p className="truncate">
                  {errorMessage || `Cannot connect to ${endpoint}`}. Ensure the
                  server is running (`pnpm dev` or `docker compose up -d`).
                </p>
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={handleReconnect}
                className="shrink-0 border-rose-500/40 bg-transparent hover:bg-rose-500/15"
              >
                Retry
              </Button>
            </div>
          )}

          <MessageList
            activeTarget={activeTarget}
            messages={visibleMessages}
            status={status}
            onQuickSend={handleSendMessage}
          />

          <ChatComposer
            status={status}
            endpoint={endpoint}
            activeTarget={activeTarget}
            onSendMessage={handleSendMessage}
          />
        </section>
      </main>
    </div>
  );
}
