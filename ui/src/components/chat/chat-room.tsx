"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  AlertTriangle,
  Database,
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
  Zap,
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
  MESSAGE_ACK_CHANNEL,
  PRESENCE_UPDATED_CHANNEL,
  RATE_LIMITED_CHANNEL,
  RECEIPT_UPDATED_CHANNEL,
  ROOM_MESSAGE_CHANNEL,
  ROOMS_UPDATED_CHANNEL,
  TYPING_CHANNEL,
  getUiConversationKey,
  type ActiveTarget,
  type AuthSession,
  type AuthUser,
  type ChatMessage,
  type ConnectionStatus,
  type HealthcheckState,
  type HistoryResponse,
  type MessageAttachment,
  type PresenceSnapshot,
  type PresignUploadResponse,
  type RateLimitEvent,
  type ReceiptStatus,
  type ReceiptUpdateEvent,
  type ServerDmMessage,
  type ServerRoomMessage,
  type StoredHistoryMessage,
  type TypingEvent,
} from "@/types/chat";

const DEFAULT_SOCKET_URL = normalizeServerUrl(
  process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:3001"
);

const SESSION_STORAGE_KEY = "relaychat_session";
const DEFAULT_ROOMS = ["general", "engineering", "random"];

const RECEIPT_RANK: Record<ReceiptStatus, number> = {
  sending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

function upgradeReceipt(
  current: ReceiptStatus,
  incoming: ReceiptStatus
): ReceiptStatus {
  return RECEIPT_RANK[incoming] > RECEIPT_RANK[current] ? incoming : current;
}

function historyToChatMessage(
  msg: StoredHistoryMessage,
  currentUserId: string
): ChatMessage {
  const isSelf = msg.senderId === currentUserId;
  const conversationKey =
    msg.scope === "room"
      ? `room:${msg.roomId ?? "general"}`
      : `dm:${isSelf ? (msg.recipientId ?? msg.senderId) : msg.senderId}`;

  return {
    id: msg.id,
    conversationKey,
    scope: msg.scope,
    message: msg.message,
    attachment: msg.attachment ?? null,
    senderId: msg.senderId,
    senderName: msg.senderUsername,
    createdAt: msg.createdAt,
    port: 0,
    isSelf,
    receiptStatus: msg.receiptStatus ?? "sent",
  };
}

async function probeHealthcheck(
  endpoint: string,
  signal?: AbortSignal
): Promise<HealthcheckState> {
  try {
    const response = await fetch(`${endpoint}/healthcheck`, { signal });
    const data = (await response.json()) as {
      status?: string;
      port?: number;
      dependencies?: { postgres?: string; redis?: string };
    };
    if (!response.ok) {
      return {
        state: "error",
        port: data.port,
        postgres: data.dependencies?.postgres,
        redis: data.dependencies?.redis,
        detail: data.status === "degraded" ? "DB/Redis degraded" : `HTTP ${response.status}`,
      };
    }
    return {
      state: "ok",
      port: data.port,
      postgres: data.dependencies?.postgres,
      redis: data.dependencies?.redis,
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
  const [messagesByKey, setMessagesByKey] = useState<
    Record<string, ChatMessage[]>
  >({});
  const [cursorByKey, setCursorByKey] = useState<Record<string, string | null>>(
    {}
  );
  const [hasMoreByKey, setHasMoreByKey] = useState<Record<string, boolean>>({});
  const [sourceByKey, setSourceByKey] = useState<
    Record<string, "redis-cache" | "postgres">
  >({});
  const [loadingHistoryKey, setLoadingHistoryKey] = useState<string | null>(
    null
  );
  const [loadingOlderKey, setLoadingOlderKey] = useState<string | null>(null);
  const [unreadByKey, setUnreadByKey] = useState<Record<string, number>>({});
  const [dmPeers, setDmPeers] = useState<Record<string, string>>({});
  const [typingByKey, setTypingByKey] = useState<
    Record<string, Record<string, { username: string; expiresAt: number }>>
  >({});
  const [healthcheck, setHealthcheck] = useState<HealthcheckState>({
    state: "idle",
  });
  const [rateLimitWarning, setRateLimitWarning] = useState<string | null>(null);
  const [isDark, setIsDark] = useState(true);
  const [showMobilePanel, setShowMobilePanel] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const activeKeyRef = useRef<string>(getUiConversationKey(activeTarget));
  const customRoomsRef = useRef<Set<string>>(new Set());
  const loadedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    activeKeyRef.current = getUiConversationKey(activeTarget);
  }, [activeTarget]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  // Periodically clear expired typing indicators
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setTypingByKey((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [key, usersMap] of Object.entries(prev)) {
          const activeUsers: Record<
            string,
            { username: string; expiresAt: number }
          > = {};
          for (const [uid, info] of Object.entries(usersMap)) {
            if (info.expiresAt > now) {
              activeUsers[uid] = info;
            } else {
              changed = true;
            }
          }
          if (Object.keys(activeUsers).length > 0) {
            next[key] = activeUsers;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, []);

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

  // Load known users directory whenever authenticated or endpoint changes
  useEffect(() => {
    if (!session) {
      return;
    }

    const controller = new AbortController();
    void fetch(`${endpoint}/users`, {
      headers: { Authorization: `Bearer ${session.token}` },
      signal: controller.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<{ users: AuthUser[] }>) : null))
      .then((data) => {
        if (!data || controller.signal.aborted) {
          return;
        }
        setDmPeers((prev) => {
          const next = { ...prev };
          for (const u of data.users) {
            next[u.userId] = u.username;
          }
          return next;
        });
      })
      .catch(() => {
        // Ignore directory fetch errors while disconnected
      });

    return () => controller.abort();
  }, [endpoint, reconnectSeq, session]);

  const ackMessagesRead = useCallback(
    (msgs: ChatMessage[], currentUserId: string) => {
      const unreadIds = msgs
        .filter((m) => m.senderId !== currentUserId && m.receiptStatus !== "read")
        .map((m) => m.id);
      if (unreadIds.length > 0) {
        socketRef.current?.emit(MESSAGE_ACK_CHANNEL, {
          messageIds: unreadIds,
          status: "read",
        });
      }
    },
    []
  );

  // Load initial page of history when switching conversations (cache-aside on server)
  useEffect(() => {
    if (!session) {
      return;
    }

    const key = getUiConversationKey(activeTarget);
    if (loadedKeysRef.current.has(key)) {
      const existing = messagesByKey[key] ?? [];
      ackMessagesRead(existing, session.user.userId);
      return;
    }

    const controller = new AbortController();
    const targetId =
      activeTarget.type === "room" ? activeTarget.roomId : activeTarget.userId;

    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        setLoadingHistoryKey(key);
      }
    });

    void fetch(
      `${endpoint}/conversations/${activeTarget.type}/${encodeURIComponent(targetId)}/messages?limit=30`,
      {
        headers: { Authorization: `Bearer ${session.token}` },
        signal: controller.signal,
      }
    )
      .then((res) =>
        res.ok ? (res.json() as Promise<HistoryResponse>) : null
      )
      .then((data) => {
        if (!data || controller.signal.aborted) {
          return;
        }
        loadedKeysRef.current.add(key);

        const mapped = data.messages.map((m) =>
          historyToChatMessage(m, session.user.userId)
        );

        setMessagesByKey((prev) => {
          const existing = prev[key] ?? [];
          const existingIds = new Set(mapped.map((m) => m.id));
          const liveOnly = existing.filter((m) => !existingIds.has(m.id));
          return {
            ...prev,
            [key]: [...mapped, ...liveOnly],
          };
        });
        setCursorByKey((prev) => ({ ...prev, [key]: data.nextCursor }));
        setHasMoreByKey((prev) => ({ ...prev, [key]: data.hasMore }));
        setSourceByKey((prev) => ({ ...prev, [key]: data.source }));

        ackMessagesRead(mapped, session.user.userId);
      })
      .catch(() => {
        // Ignore transient history load errors
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingHistoryKey((curr) => (curr === key ? null : curr));
        }
      });

    return () => controller.abort();
  }, [activeTarget, endpoint, session, ackMessagesRead, messagesByKey]);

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

    socket.on(ROOMS_UPDATED_CHANNEL, (payload?: { rooms?: unknown }) => {
      if (!Array.isArray(payload?.rooms)) {
        return;
      }
      const validRooms = payload.rooms.filter(
        (item): item is string => typeof item === "string"
      );
      if (validRooms.length > 0) {
        setRooms(validRooms);
      }
    });

    const mergeIncomingMessage = (
      conversationKey: string,
      incoming: ChatMessage
    ) => {
      setMessagesByKey((prev) => {
        const list = prev[conversationKey] ?? [];

        const existingIdx = list.findIndex((m) => m.id === incoming.id);
        if (existingIdx !== -1) {
          const updated = [...list];
          const existing = updated[existingIdx]!;
          updated[existingIdx] = {
            ...existing,
            port: incoming.port || existing.port,
            receiptStatus: upgradeReceipt(
              existing.receiptStatus,
              incoming.receiptStatus
            ),
          };
          return { ...prev, [conversationKey]: updated };
        }

        // Replace matching optimistic 'sending' entry if Pub/Sub beats the ack callback
        if (incoming.isSelf) {
          const pendingIdx = list.findIndex(
            (m) =>
              m.isSelf &&
              m.receiptStatus === "sending" &&
              m.message === incoming.message
          );
          if (pendingIdx !== -1) {
            const updated = [...list];
            updated[pendingIdx] = {
              ...incoming,
              receiptStatus: "sent",
            };
            return { ...prev, [conversationKey]: updated };
          }
        }

        return { ...prev, [conversationKey]: [...list, incoming] };
      });
    };

    socket.on(ROOM_MESSAGE_CHANNEL, (payload?: ServerRoomMessage) => {
      if (
        !payload ||
        !payload.roomId ||
        (typeof payload.message !== "string" && !payload.attachment)
      ) {
        return;
      }

      const conversationKey = `room:${payload.roomId}`;
      const isSelf = payload.userId === session.user.userId;

      mergeIncomingMessage(conversationKey, {
        id: payload.id,
        conversationKey,
        scope: "room",
        message: payload.message ?? "",
        attachment: payload.attachment ?? null,
        senderId: payload.userId,
        senderName: payload.username || "Unknown",
        createdAt: payload.createdAt || new Date().toISOString(),
        port: Number(payload.port) || 0,
        isSelf,
        receiptStatus: payload.receiptStatus ?? "sent",
      });

      if (!isSelf) {
        const isActive = activeKeyRef.current === conversationKey;
        socket.emit(MESSAGE_ACK_CHANNEL, {
          messageIds: [payload.id],
          status: isActive ? "read" : "delivered",
        });

        if (!isActive) {
          setUnreadByKey((prev) => ({
            ...prev,
            [conversationKey]: (prev[conversationKey] ?? 0) + 1,
          }));
        }
      }
    });

    socket.on(DM_MESSAGE_CHANNEL, (payload?: ServerDmMessage) => {
      if (
        !payload ||
        (typeof payload.message !== "string" && !payload.attachment)
      ) {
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

      mergeIncomingMessage(conversationKey, {
        id: payload.id,
        conversationKey,
        scope: "dm",
        message: payload.message ?? "",
        attachment: payload.attachment ?? null,
        senderId: payload.fromUserId,
        senderName: payload.fromUsername || "Unknown",
        createdAt: payload.createdAt || new Date().toISOString(),
        port: Number(payload.port) || 0,
        isSelf,
        receiptStatus: payload.receiptStatus ?? "sent",
      });

      if (!isSelf) {
        const isActive = activeKeyRef.current === conversationKey;
        socket.emit(MESSAGE_ACK_CHANNEL, {
          messageIds: [payload.id],
          status: isActive ? "read" : "delivered",
        });

        if (!isActive) {
          setUnreadByKey((prev) => ({
            ...prev,
            [conversationKey]: (prev[conversationKey] ?? 0) + 1,
          }));
        }
      }
    });

    socket.on(TYPING_CHANNEL, (payload?: TypingEvent) => {
      if (!payload || payload.userId === session.user.userId) {
        return;
      }

      const key =
        payload.scope === "room" && payload.roomId
          ? `room:${payload.roomId}`
          : payload.scope === "dm"
            ? `dm:${payload.userId}`
            : null;
      if (!key) {
        return;
      }

      setTypingByKey((prev) => {
        const current = { ...(prev[key] ?? {}) };
        if (payload.isTyping) {
          current[payload.userId] = {
            username: payload.username,
            expiresAt: Date.now() + 3500,
          };
        } else {
          delete current[payload.userId];
        }
        return { ...prev, [key]: current };
      });
    });

    socket.on(RECEIPT_UPDATED_CHANNEL, (payload?: ReceiptUpdateEvent) => {
      if (!payload || !Array.isArray(payload.messageIds)) {
        return;
      }

      const uiKey =
        payload.scope === "room"
          ? `room:${payload.roomId ?? "general"}`
          : `dm:${payload.recipientId ?? ""}`;
      const idSet = new Set(payload.messageIds);

      setMessagesByKey((prev) => {
        const list = prev[uiKey];
        if (!list) {
          return prev;
        }
        let changed = false;
        const updated = list.map((msg) => {
          if (!idSet.has(msg.id)) {
            return msg;
          }
          const nextStatus = upgradeReceipt(msg.receiptStatus, payload.status);
          if (nextStatus === msg.receiptStatus) {
            return msg;
          }
          changed = true;
          return { ...msg, receiptStatus: nextStatus };
        });
        return changed ? { ...prev, [uiKey]: updated } : prev;
      });
    });

    let rateLimitTimer: ReturnType<typeof setTimeout> | null = null;
    socket.on(RATE_LIMITED_CHANNEL, (payload?: RateLimitEvent) => {
      if (!payload?.error) {
        return;
      }
      setRateLimitWarning(payload.error);
      if (rateLimitTimer) {
        clearTimeout(rateLimitTimer);
      }
      rateLimitTimer = setTimeout(() => {
        setRateLimitWarning(null);
      }, Math.max(payload.retryAfterMs || 4000, 3000));
    });

    return () => {
      controller.abort();
      if (rateLimitTimer) {
        clearTimeout(rateLimitTimer);
      }
      socket.io.engine.off("upgrade", handleUpgrade);
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [endpoint, reconnectSeq, session]);

  const activeKey = getUiConversationKey(activeTarget);
  const visibleMessages = useMemo(
    () => messagesByKey[activeKey] ?? [],
    [messagesByKey, activeKey]
  );

  const activeTypingUsernames = useMemo(() => {
    const map = typingByKey[activeKey];
    if (!map) {
      return [];
    }
    return Object.values(map).map((item) => item.username);
  }, [typingByKey, activeKey]);

  const handleLoadOlder = useCallback(() => {
    if (!session) {
      return;
    }
    const cursor = cursorByKey[activeKey];
    if (!cursor || loadingOlderKey === activeKey) {
      return;
    }

    const targetId =
      activeTarget.type === "room" ? activeTarget.roomId : activeTarget.userId;
    setLoadingOlderKey(activeKey);

    void fetch(
      `${endpoint}/conversations/${activeTarget.type}/${encodeURIComponent(targetId)}/messages?cursor=${encodeURIComponent(cursor)}&limit=30`,
      {
        headers: { Authorization: `Bearer ${session.token}` },
      }
    )
      .then((res) =>
        res.ok ? (res.json() as Promise<HistoryResponse>) : null
      )
      .then((data) => {
        if (!data) {
          return;
        }
        const older = data.messages.map((m) =>
          historyToChatMessage(m, session.user.userId)
        );
        setMessagesByKey((prev) => {
          const existing = prev[activeKey] ?? [];
          const existingIds = new Set(existing.map((m) => m.id));
          const uniqueOlder = older.filter((m) => !existingIds.has(m.id));
          return {
            ...prev,
            [activeKey]: [...uniqueOlder, ...existing],
          };
        });
        setCursorByKey((prev) => ({ ...prev, [activeKey]: data.nextCursor }));
        setHasMoreByKey((prev) => ({ ...prev, [activeKey]: data.hasMore }));
      })
      .finally(() => {
        setLoadingOlderKey((curr) => (curr === activeKey ? null : curr));
      });
  }, [activeKey, activeTarget, cursorByKey, endpoint, loadingOlderKey, session]);

  const handleSelectTarget = useCallback((nextTarget: ActiveTarget) => {
    const key = getUiConversationKey(nextTarget);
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
      loadedKeysRef.current.clear();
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
    loadedKeysRef.current.clear();
    setSession(null);
    setMessagesByKey({});
    setCursorByKey({});
    setHasMoreByKey({});
    setSourceByKey({});
    setUnreadByKey({});
    setTypingByKey({});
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
      loadedKeysRef.current.clear();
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
    async (text: string, file?: File | null): Promise<boolean> => {
      const socket = socketRef.current;
      if (!socket || !socket.connected || !session) {
        return false;
      }

      let attachment: MessageAttachment | null = null;
      if (file) {
        try {
          const presignRes = await fetch(`${endpoint}/uploads/presign`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.token}`,
            },
            body: JSON.stringify({
              filename: file.name,
              contentType: file.type,
              sizeBytes: file.size,
            }),
          });

          const presignData = (await presignRes.json()) as Partial<PresignUploadResponse> & {
            error?: string;
          };

          if (!presignRes.ok || !presignData.uploadUrl || !presignData.publicUrl) {
            setRateLimitWarning(
              presignData.error || "Failed to obtain upload URL."
            );
            return false;
          }

          const uploadRes = await fetch(presignData.uploadUrl, {
            method: "PUT",
            headers: {
              "Content-Type": file.type,
            },
            body: file,
          });

          if (!uploadRes.ok) {
            setRateLimitWarning(
              `Direct object storage upload failed (${uploadRes.status}).`
            );
            return false;
          }

          attachment = {
            key: presignData.key!,
            url: presignData.publicUrl,
            contentType: presignData.contentType!,
            filename: presignData.filename!,
            sizeBytes: presignData.sizeBytes!,
          };
        } catch {
          setRateLimitWarning("Image upload failed — object storage unreachable.");
          return false;
        }
      }

      const clientMsgId = crypto.randomUUID();
      const targetKey = getUiConversationKey(activeTarget);

      const optimistic: ChatMessage = {
        id: clientMsgId,
        clientMsgId,
        conversationKey: targetKey,
        scope: activeTarget.type,
        message: text,
        attachment,
        senderId: session.user.userId,
        senderName: session.user.username,
        createdAt: new Date().toISOString(),
        port: 0,
        isSelf: true,
        receiptStatus: "sending",
      };

      setMessagesByKey((prev) => ({
        ...prev,
        [targetKey]: [...(prev[targetKey] ?? []), optimistic],
      }));

      const handleAck = (ack?: {
        ok: boolean;
        id?: string;
        createdAt?: string;
        error?: string;
        rateLimited?: boolean;
      }) => {
        if (!ack?.ok || !ack.id) {
          setMessagesByKey((prev) => ({
            ...prev,
            [targetKey]: (prev[targetKey] ?? []).filter(
              (m) => m.id !== clientMsgId
            ),
          }));
          if (ack?.error) {
            setRateLimitWarning(ack.error);
          }
          return;
        }
        setMessagesByKey((prev) => {
          const list = prev[targetKey] ?? [];
          const hasCanonical = list.some((m) => m.id === ack.id);
          if (hasCanonical) {
            return {
              ...prev,
              [targetKey]: list
                .filter((m) => m.id !== clientMsgId)
                .map((m) =>
                  m.id === ack.id
                    ? {
                        ...m,
                        receiptStatus: upgradeReceipt(m.receiptStatus, "sent"),
                      }
                    : m
                ),
            };
          }
          return {
            ...prev,
            [targetKey]: list.map((m) =>
              m.id === clientMsgId
                ? {
                    ...m,
                    id: ack.id!,
                    createdAt: ack.createdAt ?? m.createdAt,
                    receiptStatus: upgradeReceipt(m.receiptStatus, "sent"),
                  }
                : m
            ),
          };
        });
      };

      if (activeTarget.type === "room") {
        socket.emit(
          ROOM_MESSAGE_CHANNEL,
          {
            roomId: activeTarget.roomId,
            message: text,
            attachment,
            clientMsgId,
          },
          handleAck
        );
      } else {
        socket.emit(
          DM_MESSAGE_CHANNEL,
          {
            toUserId: activeTarget.userId,
            message: text,
            attachment,
            clientMsgId,
          },
          handleAck
        );
      }
      return true;
    },
    [activeTarget, endpoint, session]
  );

  const handleTypingChange = useCallback(
    (isTyping: boolean) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected) {
        return;
      }
      socket.emit(TYPING_CHANNEL, {
        scope: activeTarget.type,
        targetId:
          activeTarget.type === "room"
            ? activeTarget.roomId
            : activeTarget.userId,
        isTyping,
      });
    },
    [activeTarget]
  );

  const handleClearConversation = useCallback(() => {
    setMessagesByKey((prev) => ({ ...prev, [activeKey]: [] }));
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
  const historySource = sourceByKey[activeKey];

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
                  Postgres + Redis Cache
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
                </>
              ) : (
                <>
                  <Hash className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate font-mono text-xs font-semibold sm:text-sm">
                    {activeTarget.roomId}
                  </span>
                </>
              )}

              {historySource && (
                <Badge
                  variant="outline"
                  title="Initial history load source (cache-aside)"
                  className={cn(
                    "hidden gap-1 font-mono text-[10px] sm:inline-flex",
                    historySource === "redis-cache"
                      ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                  )}
                >
                  {historySource === "redis-cache" ? (
                    <Zap className="size-2.5" />
                  ) : (
                    <Database className="size-2.5" />
                  )}
                  {historySource}
                </Badge>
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

          {rateLimitWarning && (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 sm:px-6 dark:text-amber-300">
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangle className="size-4 shrink-0" />
                <p className="truncate">{rateLimitWarning}</p>
              </div>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                onClick={() => setRateLimitWarning(null)}
                aria-label="Dismiss rate limit warning"
              >
                <X className="size-3.5" />
              </Button>
            </div>
          )}

          <MessageList
            activeTarget={activeTarget}
            messages={visibleMessages}
            status={status}
            hasMore={Boolean(hasMoreByKey[activeKey])}
            isLoadingHistory={loadingHistoryKey === activeKey}
            isLoadingOlder={loadingOlderKey === activeKey}
            onLoadOlder={handleLoadOlder}
            onQuickSend={(text) => {
              void handleSendMessage(text);
            }}
          />

          <ChatComposer
            status={status}
            endpoint={endpoint}
            activeTarget={activeTarget}
            typingUsernames={activeTypingUsernames}
            onSendMessage={handleSendMessage}
            onTypingChange={handleTypingChange}
          />
        </section>
      </main>
    </div>
  );
}
