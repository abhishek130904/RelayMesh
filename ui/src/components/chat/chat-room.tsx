"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { io, type Socket } from "socket.io-client";
import {
  Hash,
  Info,
  Loader2,
  Lock,
  Menu,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { ChatComposer } from "@/components/chat/chat-composer";
import { DetailsPanel } from "@/components/chat/details-panel";
import { FindPeopleDialog } from "@/components/chat/find-people-dialog";
import { MessageList } from "@/components/chat/message-list";
import { NewRoomModal } from "@/components/chat/new-room-modal";
import { SettingsDialog } from "@/components/chat/settings-dialog";
import { WorkspaceSidebar } from "@/components/chat/workspace-sidebar";
import {
  apiFetch,
  apiFetchRaw,
  getAccessToken,
  getApiBaseUrl,
  normalizeServerUrl,
  setApiBaseUrl,
} from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import {
  DEFAULT_API_URL,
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
  type ChatMessage,
  type ConnectionStatus,
  type DirectoryUser,
  type DmConversationSummary,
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
  type TelemetryEntry,
  type TypingEvent,
} from "@/types/chat";

const RECEIPT_RANK: Record<ReceiptStatus, number> = {
  sending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

function makeClientMsgId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `cm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function makeTelemetryId(): string {
  return `tel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function mapStoredMessage(
  msg: StoredHistoryMessage,
  selfUserId: string,
  selfDisplayName: string
): ChatMessage {
  const isSelf = msg.senderId === selfUserId;
  return {
    id: msg.id,
    conversationKey: msg.conversationKey,
    scope: msg.scope,
    message: msg.message,
    attachment: msg.attachment ?? null,
    senderId: msg.senderId,
    senderName: isSelf ? selfDisplayName : msg.senderUsername,
    createdAt: msg.createdAt,
    port: 0,
    isSelf,
    receiptStatus: msg.receiptStatus,
  };
}

export interface ArchitectureBridgeProps {
  endpoint: string;
  status: ConnectionStatus;
  transport: string;
  socketId: string;
  activeNodePort: number | null;
  onlineCount: number;
  messageCountsByPort: Record<number, number>;
  telemetry: TelemetryEntry[];
  onSwitchEndpoint: (url: string) => void;
  onClearTelemetry: () => void;
}

interface ChatRoomProps {
  renderHeaderAction?: (bridge: ArchitectureBridgeProps) => ReactNode;
  renderSidePanel?: (bridge: ArchitectureBridgeProps) => ReactNode;
}

export function ChatRoom({
  renderHeaderAction,
  renderSidePanel,
}: ChatRoomProps) {
  const router = useRouter();
  const { pushToast } = useToast();
  const {
    user,
    ensureSession,
    refreshSilently,
    logout,
    logoutAll,
    updateDisplayName,
  } = useAuth();

  const [authReady, setAuthReady] = useState(false);
  const [endpoint, setEndpoint] = useState<string>(() =>
    normalizeServerUrl(DEFAULT_API_URL)
  );
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [transport, setTransport] = useState<string>("—");
  const [socketId, setSocketId] = useState<string>("");
  const [activeNodePort, setActiveNodePort] = useState<number | null>(null);
  const [messageCountsByPort, setMessageCountsByPort] = useState<
    Record<number, number>
  >({});
  const [telemetry, setTelemetry] = useState<TelemetryEntry[]>([]);

  const [rooms, setRooms] = useState<string[]>(["general", "random", "dev"]);
  const [dms, setDms] = useState<DmConversationSummary[]>([]);
  const [presence, setPresence] = useState<PresenceSnapshot>({
    users: [],
    totalUsers: 0,
    totalSockets: 0,
  });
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
  const [unreadByKey, setUnreadByKey] = useState<Record<string, number>>({});
  const [loadingHistoryKey, setLoadingHistoryKey] = useState<string | null>(
    null
  );
  const [loadingOlderKey, setLoadingOlderKey] = useState<string | null>(null);
  const [typingByKey, setTypingByKey] = useState<
    Record<string, Record<string, string>>
  >({});

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [findPeopleOpen, setFindPeopleOpen] = useState(false);
  const [newRoomOpen, setNewRoomOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const userRef = useRef(user);
  const activeTargetRef = useRef<ActiveTarget>(activeTarget);
  const loadedKeysRef = useRef<Set<string>>(new Set());
  const typingTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );
  const refreshRetryRef = useRef(false);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    activeTargetRef.current = activeTarget;
  }, [activeTarget]);

  const recordTelemetry = useCallback((entry: Omit<TelemetryEntry, "id" | "at">) => {
    setTelemetry((prev) => [
      {
        ...entry,
        id: makeTelemetryId(),
        at: new Date().toISOString(),
      },
      ...prev.slice(0, 29),
    ]);
  }, []);

  const clearTelemetry = useCallback(() => setTelemetry([]), []);

  // Bootstrap session strictly from httpOnly cookie -> in-memory access token.
  useEffect(() => {
    let active = true;
    void ensureSession().then((sessionUser) => {
      if (!active) return;
      if (!sessionUser) {
        router.replace("/login");
        return;
      }
      setAuthReady(true);
    });
    return () => {
      active = false;
    };
  }, [ensureSession, router]);

  // Global Ctrl/Cmd+K shortcut for Find People dialog.
  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setFindPeopleOpen((prev) => !prev);
      }
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, []);

  const userId = user?.userId ?? null;

  useEffect(() => {
    if (!authReady || !userId) return;
    let cancelled = false;
    apiFetch<{ dms: DmConversationSummary[] }>("/conversations")
      .then((data) => {
        if (!cancelled) {
          setDms(data.dms);
        }
      })
      .catch(() => {
        // Transient fetch failure handled gracefully
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, userId]);

  const upsertDmSummary = useCallback((summary: DmConversationSummary) => {
    setDms((prev) => {
      const filtered = prev.filter((item) => item.peerUserId !== summary.peerUserId);
      return [summary, ...filtered];
    });
  }, []);

  const emitMessageAck = useCallback(
    (messageIds: string[], ackStatus: "delivered" | "read") => {
      const socket = socketRef.current;
      if (!socket || !socket.connected || messageIds.length === 0) return;
      socket.emit(MESSAGE_ACK_CHANNEL, { messageIds, status: ackStatus });
    },
    []
  );

  const loadHistory = useCallback(
    async (target: ActiveTarget, cursor?: string) => {
      const currentUser = userRef.current;
      if (!currentUser) return;

      const uiKey = getUiConversationKey(target);
      const path =
        target.type === "room"
          ? `/conversations/room/${encodeURIComponent(target.roomId)}/messages`
          : `/conversations/dm/${encodeURIComponent(target.userId)}/messages`;
      const query = cursor
        ? `?limit=30&cursor=${encodeURIComponent(cursor)}`
        : "?limit=30";

      if (cursor) {
        setLoadingOlderKey(uiKey);
      } else {
        setLoadingHistoryKey(uiKey);
      }

      try {
        const res = await apiFetchRaw(`${path}${query}`);
        const data = (await res.json()) as HistoryResponse;
        const headerPort = Number(res.headers.get("x-node-port") || data.port || 0);
        const headerLatency = Number(
          res.headers.get("x-latency-ms") || data.latencyMs || 0
        );
        const source =
          (res.headers.get("x-cache-status") as "redis-cache" | "postgres") ||
          data.source;

        if (headerPort > 0) {
          setActiveNodePort(headerPort);
        }

        recordTelemetry({
          kind: source === "redis-cache" ? "cache-hit" : "cache-miss",
          label:
            source === "redis-cache"
              ? `Redis cache hit (${target.type === "room" ? `#${target.roomId}` : "DM"})`
              : `Postgres query (${cursor ? "older page" : "cache miss"})`,
          latencyMs: headerLatency > 0 ? headerLatency : undefined,
          port: headerPort > 0 ? headerPort : undefined,
        });

        const mapped = data.messages.map((m) =>
          mapStoredMessage(m, currentUser.userId, currentUser.displayName)
        );

        setMessagesByKey((prev) => {
          const existing = prev[uiKey] ?? [];
          if (!cursor) {
            const existingIds = new Set(mapped.map((m) => m.id));
            const liveTail = existing.filter((m) => !existingIds.has(m.id));
            return { ...prev, [uiKey]: [...mapped, ...liveTail] };
          }
          const existingIds = new Set(existing.map((m) => m.id));
          const older = mapped.filter((m) => !existingIds.has(m.id));
          return { ...prev, [uiKey]: [...older, ...existing] };
        });

        setCursorByKey((prev) => ({ ...prev, [uiKey]: data.nextCursor }));
        setHasMoreByKey((prev) => ({ ...prev, [uiKey]: data.hasMore }));

        if (!cursor) {
          const unreadIds = mapped
            .filter((m) => !m.isSelf && m.receiptStatus !== "read")
            .map((m) => m.id);
          if (unreadIds.length > 0) {
            emitMessageAck(unreadIds, "read");
          }
        }
      } catch (err) {
        if (!cursor) {
          pushToast(
            err instanceof Error ? err.message : "Could not load messages.",
            "error"
          );
        }
      } finally {
        if (cursor) {
          setLoadingOlderKey((prev) => (prev === uiKey ? null : prev));
        } else {
          setLoadingHistoryKey((prev) => (prev === uiKey ? null : prev));
        }
      }
    },
    [emitMessageAck, pushToast, recordTelemetry]
  );

  // Fetch initial history whenever activeTarget changes.
  useEffect(() => {
    if (!authReady || !userId) return;
    const uiKey = getUiConversationKey(activeTarget);

    if (!loadedKeysRef.current.has(uiKey)) {
      loadedKeysRef.current.add(uiKey);
      queueMicrotask(() => {
        void loadHistory(activeTarget);
      });
    } else {
      const existing = messagesByKey[uiKey] ?? [];
      const unreadIds = existing
        .filter((m) => !m.isSelf && m.receiptStatus !== "read")
        .map((m) => m.id);
      if (unreadIds.length > 0) {
        emitMessageAck(unreadIds, "read");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, activeTarget, userId]);

  const appendOrReplaceMessage = useCallback(
    (uiKey: string, incoming: ChatMessage, clientMsgId?: string) => {
      setMessagesByKey((prev) => {
        const list = prev[uiKey] ?? [];
        const existingIndex = list.findIndex(
          (m) => m.id === incoming.id || (clientMsgId && m.clientMsgId === clientMsgId)
        );
        if (existingIndex >= 0) {
          const updated = [...list];
          updated[existingIndex] = { ...updated[existingIndex], ...incoming };
          return { ...prev, [uiKey]: updated };
        }
        return { ...prev, [uiKey]: [...list, incoming] };
      });
    },
    []
  );

  // Connect Socket.IO with silent refresh on auth expiry.
  useEffect(() => {
    if (!authReady || !userId) return;
    const token = getAccessToken();
    if (!token) return;

    setApiBaseUrl(endpoint);
    const socket = io(endpoint, {
      transports: ["websocket", "polling"],
      withCredentials: true,
      auth: (cb) => {
        cb({ token: getAccessToken() || "" });
      },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 5000,
    });

    socketRef.current = socket;
    const typingTimers = typingTimersRef.current;

    const handleConnect = () => {
      refreshRetryRef.current = false;
      setStatus("connected");
      setSocketId(socket.id ?? "");
      setTransport(socket.io.engine.transport.name);

      socket.io.engine.on("upgrade", (nextTransport: { name: string }) => {
        setTransport(nextTransport.name);
      });

      const current = activeTargetRef.current;
      if (current.type === "room") {
        socket.emit(JOIN_ROOM_CHANNEL, { roomId: current.roomId });
      }
    };

    const handleDisconnect = (reason: Socket.DisconnectReason) => {
      setStatus("connecting");
      setTransport("—");
      // Graceful node shutdown sends an explicit disconnect packet, so Socket.IO won't auto-retry without connect().
      if (reason === "io server disconnect") {
        setTimeout(() => {
          if (socketRef.current === socket) {
            socket.connect();
          }
        }, 400);
      }
    };

    const handleConnectError = async (err: Error) => {
      if (/unauthorized|expired/i.test(err.message) && !refreshRetryRef.current) {
        refreshRetryRef.current = true;
        setStatus("connecting");
        const nextToken = await refreshSilently();
        if (nextToken) {
          socket.auth = { token: nextToken };
          socket.connect();
          return;
        }
        socket.disconnect();
        router.replace("/login");
        return;
      }
      setStatus("error");
    };

    const handlePresence = (snapshot: PresenceSnapshot) => {
      setPresence(snapshot);
    };

    const handleRooms = (payload: { rooms: string[] }) => {
      if (Array.isArray(payload.rooms) && payload.rooms.length > 0) {
        setRooms(payload.rooms);
      }
    };

    const handleRoomMessage = (payload: ServerRoomMessage) => {
      const currentUser = userRef.current;
      if (!currentUser) return;
      const uiKey = `room:${payload.roomId}`;
      const isSelf = payload.userId === currentUser.userId;

      if (payload.port > 0) {
        setActiveNodePort(payload.port);
        setMessageCountsByPort((prev) => ({
          ...prev,
          [payload.port]: (prev[payload.port] || 0) + 1,
        }));
      }

      recordTelemetry({
        kind: "pubsub",
        label: `Redis Pub/Sub · #${payload.roomId}`,
        port: payload.port,
      });

      appendOrReplaceMessage(uiKey, {
        id: payload.id,
        conversationKey: payload.conversationKey,
        scope: "room",
        message: payload.message,
        attachment: payload.attachment ?? null,
        senderId: payload.userId,
        senderName: isSelf ? currentUser.displayName : payload.username,
        createdAt: payload.createdAt,
        port: payload.port,
        isSelf,
        receiptStatus: payload.receiptStatus ?? "sent",
      });

      const active = activeTargetRef.current;
      const isViewing = active.type === "room" && active.roomId === payload.roomId;
      if (!isSelf) {
        if (isViewing) {
          emitMessageAck([payload.id], "read");
        } else {
          emitMessageAck([payload.id], "delivered");
          setUnreadByKey((prev) => ({ ...prev, [uiKey]: (prev[uiKey] || 0) + 1 }));
        }
      }
    };

    const handleDmMessage = (payload: ServerDmMessage) => {
      const currentUser = userRef.current;
      if (!currentUser) return;
      const isSelf = payload.fromUserId === currentUser.userId;
      const peerUserId = isSelf ? payload.toUserId : payload.fromUserId;
      const uiKey = `dm:${peerUserId}`;

      if (payload.port > 0) {
        setActiveNodePort(payload.port);
        setMessageCountsByPort((prev) => ({
          ...prev,
          [payload.port]: (prev[payload.port] || 0) + 1,
        }));
      }

      recordTelemetry({
        kind: "pubsub",
        label: "Redis Pub/Sub · DM",
        port: payload.port,
      });

      appendOrReplaceMessage(uiKey, {
        id: payload.id,
        conversationKey: payload.conversationKey,
        scope: "dm",
        message: payload.message,
        attachment: payload.attachment ?? null,
        senderId: payload.fromUserId,
        senderName: isSelf ? currentUser.displayName : payload.fromUsername,
        createdAt: payload.createdAt,
        port: payload.port,
        isSelf,
        receiptStatus: payload.receiptStatus ?? "sent",
      });

      setDms((prev) => {
        const existing = prev.find((item) => item.peerUserId === peerUserId);
        const peerUsername = isSelf
          ? existing?.peerUsername || "user"
          : payload.fromUsername;
        const peerDisplayName = existing?.peerDisplayName || peerUsername;
        const updated: DmConversationSummary = {
          peerUserId,
          peerUsername,
          peerDisplayName,
          lastMessageAt: payload.createdAt,
          lastMessagePreview:
            payload.message || (payload.attachment ? "Sent an image" : ""),
        };
        return [updated, ...prev.filter((i) => i.peerUserId !== peerUserId)];
      });

      const active = activeTargetRef.current;
      const isViewing = active.type === "dm" && active.userId === peerUserId;
      if (!isSelf) {
        if (isViewing) {
          emitMessageAck([payload.id], "read");
        } else {
          emitMessageAck([payload.id], "delivered");
          setUnreadByKey((prev) => ({ ...prev, [uiKey]: (prev[uiKey] || 0) + 1 }));
        }
      }
    };

    const handleTyping = (event: TypingEvent) => {
      const currentUser = userRef.current;
      if (!currentUser || event.userId === currentUser.userId) return;

      const uiKey =
        event.scope === "room" && event.roomId
          ? `room:${event.roomId}`
          : `dm:${event.userId}`;
      const timerKey = `${uiKey}:${event.userId}`;

      const prevTimer = typingTimers.get(timerKey);
      if (prevTimer) {
        clearTimeout(prevTimer);
        typingTimers.delete(timerKey);
      }

      if (!event.isTyping) {
        setTypingByKey((prev) => {
          const group = prev[uiKey];
          if (!group || !group[event.userId]) return prev;
          const nextGroup = { ...group };
          delete nextGroup[event.userId];
          return { ...prev, [uiKey]: nextGroup };
        });
        return;
      }

      setTypingByKey((prev) => ({
        ...prev,
        [uiKey]: { ...(prev[uiKey] ?? {}), [event.userId]: event.username },
      }));

      const timer = setTimeout(() => {
        typingTimers.delete(timerKey);
        setTypingByKey((prev) => {
          const group = prev[uiKey];
          if (!group || !group[event.userId]) return prev;
          const nextGroup = { ...group };
          delete nextGroup[event.userId];
          return { ...prev, [uiKey]: nextGroup };
        });
      }, 3500);
      typingTimers.set(timerKey, timer);
    };

    const handleReceiptUpdated = (event: ReceiptUpdateEvent) => {
      const uiKey =
        event.scope === "room" && event.roomId
          ? `room:${event.roomId}`
          : event.recipientId
            ? `dm:${event.recipientId}`
            : "";
      if (!uiKey) return;
      const targetIds = new Set(event.messageIds);

      setMessagesByKey((prev) => {
        const list = prev[uiKey];
        if (!list) return prev;
        let changed = false;
        const updated = list.map((msg) => {
          if (!targetIds.has(msg.id)) return msg;
          if (RECEIPT_RANK[event.status] <= RECEIPT_RANK[msg.receiptStatus]) {
            return msg;
          }
          changed = true;
          return { ...msg, receiptStatus: event.status };
        });
        return changed ? { ...prev, [uiKey]: updated } : prev;
      });
    };

    const handleRateLimited = (event: RateLimitEvent) => {
      pushToast(event.error, "error");
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect_error", handleConnectError);
    socket.on(PRESENCE_UPDATED_CHANNEL, handlePresence);
    socket.on(ROOMS_UPDATED_CHANNEL, handleRooms);
    socket.on(ROOM_MESSAGE_CHANNEL, handleRoomMessage);
    socket.on(DM_MESSAGE_CHANNEL, handleDmMessage);
    socket.on(TYPING_CHANNEL, handleTyping);
    socket.on(RECEIPT_UPDATED_CHANNEL, handleReceiptUpdated);
    socket.on(RATE_LIMITED_CHANNEL, handleRateLimited);

    return () => {
      for (const timer of typingTimers.values()) {
        clearTimeout(timer);
      }
      typingTimers.clear();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [
    authReady,
    userId,
    endpoint,
    refreshSilently,
    router,
    appendOrReplaceMessage,
    emitMessageAck,
    pushToast,
    recordTelemetry,
  ]);

  const clearUnread = useCallback((uiKey: string) => {
    setUnreadByKey((prev) => {
      if (!prev[uiKey]) return prev;
      const next = { ...prev };
      delete next[uiKey];
      return next;
    });
  }, []);

  const handleSelectTarget = useCallback(
    (target: ActiveTarget) => {
      clearUnread(getUiConversationKey(target));
      setActiveTarget(target);
      if (target.type === "room" && socketRef.current?.connected) {
        socketRef.current.emit(JOIN_ROOM_CHANNEL, { roomId: target.roomId });
      }
    },
    [clearUnread]
  );

  const handleSelectUserForDm = useCallback(
    (person: DirectoryUser | { userId: string; username: string; displayName?: string }) => {
      const displayName = person.displayName || person.username;
      clearUnread(`dm:${person.userId}`);
      upsertDmSummary({
        peerUserId: person.userId,
        peerUsername: person.username,
        peerDisplayName: displayName,
        lastMessageAt: new Date().toISOString(),
        lastMessagePreview: "",
      });
      setActiveTarget({
        type: "dm",
        userId: person.userId,
        username: person.username,
        displayName,
      });
      setDetailsOpen(false);
    },
    [clearUnread, upsertDmSummary]
  );

  const handleCreateRoom = useCallback(
    async (roomId: string): Promise<{ ok: boolean; error?: string }> => {
      const socket = socketRef.current;
      if (!socket || !socket.connected) {
        return { ok: false, error: "Not connected to server." };
      }

      return new Promise((resolve) => {
        socket.emit(
          JOIN_ROOM_CHANNEL,
          { roomId },
          (res: { ok: boolean; roomId?: string; error?: string }) => {
            if (res.ok && res.roomId) {
              setActiveTarget({ type: "room", roomId: res.roomId });
            }
            resolve(res);
          }
        );
      });
    },
    []
  );

  const uploadAttachment = useCallback(
    async (file: File): Promise<MessageAttachment> => {
      const start = performance.now();
      const presign = await apiFetch<PresignUploadResponse>("/uploads/presign", {
        method: "POST",
        body: JSON.stringify({
          filename: file.name,
          contentType: file.type,
          sizeBytes: file.size,
        }),
      });

      const putRes = await fetch(presign.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error(`Image upload failed (${putRes.status}).`);
      }

      recordTelemetry({
        kind: "upload",
        label: "Presigned S3/MinIO upload",
        detail: `${(file.size / 1024).toFixed(1)} KB`,
        latencyMs: Number((performance.now() - start).toFixed(1)),
      });

      return {
        key: presign.key,
        url: presign.publicUrl,
        contentType: presign.contentType,
        filename: presign.filename,
        sizeBytes: presign.sizeBytes,
      };
    },
    [recordTelemetry]
  );

  const handleSendMessage = useCallback(
    async (text: string, file?: File | null): Promise<boolean> => {
      const socket = socketRef.current;
      const currentUser = userRef.current;
      if (!socket || !socket.connected || !currentUser) return false;

      let attachment: MessageAttachment | undefined;
      if (file) {
        try {
          attachment = await uploadAttachment(file);
        } catch (err) {
          pushToast(
            err instanceof Error ? err.message : "Image upload failed.",
            "error"
          );
          return false;
        }
      }

      const target = activeTargetRef.current;
      const uiKey = getUiConversationKey(target);
      const clientMsgId = makeClientMsgId();
      const optimisticId = `tmp:${clientMsgId}`;
      const start = performance.now();

      appendOrReplaceMessage(
        uiKey,
        {
          id: optimisticId,
          clientMsgId,
          conversationKey: uiKey,
          scope: target.type,
          message: text,
          attachment: attachment ?? null,
          senderId: currentUser.userId,
          senderName: currentUser.displayName,
          createdAt: new Date().toISOString(),
          port: activeNodePort ?? 0,
          isSelf: true,
          receiptStatus: "sending",
        },
        clientMsgId
      );

      return new Promise((resolve) => {
        const event = target.type === "room" ? ROOM_MESSAGE_CHANNEL : DM_MESSAGE_CHANNEL;
        const payload =
          target.type === "room"
            ? {
                roomId: target.roomId,
                message: text,
                clientMsgId,
                ...(attachment ? { attachment } : {}),
              }
            : {
                toUserId: target.userId,
                message: text,
                clientMsgId,
                ...(attachment ? { attachment } : {}),
              };

        socket.emit(
          event,
          payload,
          (ack: {
            ok: boolean;
            id?: string;
            createdAt?: string;
            error?: string;
          }) => {
            if (!ack?.ok) {
              setMessagesByKey((prev) => ({
                ...prev,
                [uiKey]: (prev[uiKey] ?? []).filter(
                  (m) => m.clientMsgId !== clientMsgId
                ),
              }));
              pushToast(ack?.error || "Message failed to send.", "error");
              resolve(false);
              return;
            }

            recordTelemetry({
              kind: "db-write",
              label: `Saved to Postgres (${target.type === "room" ? `#${target.roomId}` : "DM"})`,
              latencyMs: Number((performance.now() - start).toFixed(1)),
              port: activeNodePort ?? undefined,
            });

            if (ack.id) {
              setMessagesByKey((prev) => {
                const list = prev[uiKey] ?? [];
                const alreadyArrived = list.some((m) => m.id === ack.id);
                if (alreadyArrived) {
                  return {
                    ...prev,
                    [uiKey]: list.filter((m) => m.id !== optimisticId),
                  };
                }
                return {
                  ...prev,
                  [uiKey]: list.map((m) =>
                    m.id === optimisticId
                      ? {
                          ...m,
                          id: ack.id!,
                          createdAt: ack.createdAt || m.createdAt,
                          receiptStatus:
                            m.receiptStatus === "sending" ? "sent" : m.receiptStatus,
                        }
                      : m
                  ),
                };
              });
            }
            resolve(true);
          }
        );
      });
    },
    [
      activeNodePort,
      appendOrReplaceMessage,
      pushToast,
      recordTelemetry,
      uploadAttachment,
    ]
  );

  const handleTypingChange = useCallback((isTyping: boolean) => {
    const socket = socketRef.current;
    if (!socket || !socket.connected) return;
    const target = activeTargetRef.current;
    socket.emit(TYPING_CHANNEL, {
      scope: target.type,
      targetId: target.type === "room" ? target.roomId : target.userId,
      isTyping,
    });
  }, []);

  const handleLoadOlder = useCallback(() => {
    const uiKey = getUiConversationKey(activeTargetRef.current);
    const cursor = cursorByKey[uiKey];
    if (!cursor || loadingOlderKey === uiKey) return;
    void loadHistory(activeTargetRef.current, cursor);
  }, [cursorByKey, loadingOlderKey, loadHistory]);

  const handleSignOut = useCallback(async () => {
    await logout();
    router.replace("/login");
  }, [logout, router]);

  const handleLogoutAll = useCallback(async () => {
    await logoutAll();
    router.replace("/login");
  }, [logoutAll, router]);

  const handleSwitchEndpoint = useCallback((nextUrl: string) => {
    const normalized = normalizeServerUrl(nextUrl);
    setStatus("connecting");
    setEndpoint(normalized);
  }, []);

  const onlineUserIds = useMemo(
    () => new Set(presence.users.map((u) => u.userId)),
    [presence.users]
  );

  const activeKey = getUiConversationKey(activeTarget);
  const activeMessages = messagesByKey[activeKey] ?? [];
  const activeHasMore = Boolean(hasMoreByKey[activeKey]);
  const activeTyping = useMemo(
    () => Object.values(typingByKey[activeKey] ?? {}),
    [typingByKey, activeKey]
  );

  const bridge = useMemo<ArchitectureBridgeProps>(
    () => ({
      endpoint: getApiBaseUrl() || endpoint,
      status,
      transport,
      socketId,
      activeNodePort,
      onlineCount: presence.totalUsers,
      messageCountsByPort,
      telemetry,
      onSwitchEndpoint: handleSwitchEndpoint,
      onClearTelemetry: clearTelemetry,
    }),
    [
      endpoint,
      status,
      transport,
      socketId,
      activeNodePort,
      presence.totalUsers,
      messageCountsByPort,
      telemetry,
      handleSwitchEndpoint,
      clearTelemetry,
    ]
  );

  if (!authReady || !user) {
    return (
      <div className="flex h-screen items-center justify-center bg-background text-muted-foreground">
        <div className="flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" />
          <span>Loading RelayChat…</span>
        </div>
      </div>
    );
  }

  const peerOnline =
    activeTarget.type === "dm" && onlineUserIds.has(activeTarget.userId);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background text-foreground">
      <WorkspaceSidebar
        user={user}
        rooms={rooms}
        dms={dms}
        activeTarget={activeTarget}
        unreadByKey={unreadByKey}
        onlineUserIds={onlineUserIds}
        onSelectTarget={handleSelectTarget}
        onOpenNewRoom={() => setNewRoomOpen(true)}
        onOpenFindPeople={() => setFindPeopleOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onSignOut={handleSignOut}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="md:hidden"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu className="size-4" strokeWidth={1.5} />
            </Button>

            <div className="flex min-w-0 items-center gap-2">
              {activeTarget.type === "room" ? (
                <Hash
                  className="size-4 shrink-0 text-muted-foreground"
                  strokeWidth={1.5}
                />
              ) : (
                <Lock
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={1.5}
                />
              )}
              <h1 className="truncate text-sm font-semibold">
                {activeTarget.type === "room"
                  ? activeTarget.roomId
                  : activeTarget.displayName || activeTarget.username}
              </h1>
            </div>

            <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:inline-flex">
              <span
                aria-hidden="true"
                className={
                  activeTarget.type === "room" || peerOnline
                    ? "size-1.5 rounded-full bg-success"
                    : "size-1.5 rounded-full bg-muted-foreground/50"
                }
              />
              {activeTarget.type === "room"
                ? `${presence.totalUsers} online`
                : peerOnline
                  ? "Online"
                  : "Offline"}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {renderHeaderAction?.(bridge)}
            <Button
              type="button"
              variant={detailsOpen ? "secondary" : "ghost"}
              size="icon-sm"
              onClick={() => setDetailsOpen((prev) => !prev)}
              aria-label={detailsOpen ? "Hide details" : "Show details"}
              aria-pressed={detailsOpen}
            >
              <Info className="size-4" strokeWidth={1.5} />
            </Button>
          </div>
        </header>

        {status !== "connected" && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-2 border-b border-warning/25 bg-warning-soft px-4 py-1.5 text-xs font-medium text-warning-soft-foreground"
          >
            <WifiOff className="size-3.5" strokeWidth={1.5} />
            <span>
              {status === "error"
                ? "Connection lost. Retrying automatically…"
                : "Reconnecting…"}
            </span>
          </div>
        )}

        <MessageList
          activeTarget={activeTarget}
          messages={activeMessages}
          hasMore={activeHasMore}
          isLoadingHistory={loadingHistoryKey === activeKey}
          isLoadingOlder={loadingOlderKey === activeKey}
          onLoadOlder={handleLoadOlder}
        />

        <ChatComposer
          status={status}
          activeTarget={activeTarget}
          typingUsernames={activeTyping}
          onSendMessage={handleSendMessage}
          onTypingChange={handleTypingChange}
        />
      </main>

      <DetailsPanel
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        activeTarget={activeTarget}
        currentUser={user}
        onlineUsers={presence.users}
        onStartDm={(person) => handleSelectUserForDm(person)}
      />

      {renderSidePanel?.(bridge)}

      <FindPeopleDialog
        open={findPeopleOpen}
        onClose={() => setFindPeopleOpen(false)}
        onlineUserIds={onlineUserIds}
        onSelectUser={handleSelectUserForDm}
      />

      <NewRoomModal
        open={newRoomOpen}
        onClose={() => setNewRoomOpen(false)}
        onCreateRoom={handleCreateRoom}
      />

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        user={user}
        onUpdateDisplayName={updateDisplayName}
        onLogoutAll={handleLogoutAll}
      />
    </div>
  );
}
