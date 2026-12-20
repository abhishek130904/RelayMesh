export const PRESENCE_UPDATED_CHANNEL = "chat:presence-updated" as const;
export const ROOMS_UPDATED_CHANNEL = "chat:rooms-updated" as const;
export const JOIN_ROOM_CHANNEL = "chat:join-room" as const;
export const LEAVE_ROOM_CHANNEL = "chat:leave-room" as const;
export const ROOM_MESSAGE_CHANNEL = "chat:room-message" as const;
export const DM_MESSAGE_CHANNEL = "chat:dm-message" as const;
export const TYPING_CHANNEL = "chat:typing" as const;
export const MESSAGE_ACK_CHANNEL = "chat:message-ack" as const;
export const RECEIPT_UPDATED_CHANNEL = "chat:receipt-updated" as const;
export const RATE_LIMITED_CHANNEL = "chat:rate-limited" as const;

export type ConnectionStatus =
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

export type ReceiptStatus = "sending" | "sent" | "delivered" | "read";

export interface PublicUser {
  userId: string;
  username: string;
  displayName: string;
  email: string | null;
  isGuest: boolean;
  guestExpiresAt: string | null;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface DirectoryUser {
  userId: string;
  username: string;
  displayName: string;
}

export interface DmConversationSummary {
  peerUserId: string;
  peerUsername: string;
  peerDisplayName: string;
  lastMessageAt: string;
  lastMessagePreview: string;
}

export interface AuthResponse {
  accessToken: string;
  expiresIn: number;
  user: PublicUser;
}

export interface OnlineUser {
  userId: string;
  username: string;
  socketsCount: number;
  ports: number[];
}

export interface PresenceSnapshot {
  users: OnlineUser[];
  totalUsers: number;
  totalSockets: number;
}

export type ActiveTarget =
  | { type: "room"; roomId: string }
  | { type: "dm"; userId: string; username: string; displayName?: string };

export interface MessageAttachment {
  key: string;
  url: string;
  contentType: string;
  filename: string;
  sizeBytes: number;
}

export interface PresignUploadResponse {
  key: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  uploadUrl: string;
  publicUrl: string;
  expiresInSeconds: number;
}

export interface ServerRoomMessage {
  id: string;
  conversationKey: string;
  scope: "room";
  roomId: string;
  message: string;
  attachment?: MessageAttachment | null;
  userId: string;
  username: string;
  createdAt: string;
  port: number;
  receiptStatus?: "sent" | "delivered" | "read";
}

export interface ServerDmMessage {
  id: string;
  conversationKey: string;
  scope: "dm";
  fromUserId: string;
  fromUsername: string;
  toUserId: string;
  message: string;
  attachment?: MessageAttachment | null;
  createdAt: string;
  port: number;
  receiptStatus?: "sent" | "delivered" | "read";
}

export interface StoredHistoryMessage {
  id: string;
  conversationKey: string;
  scope: "room" | "dm";
  roomId: string | null;
  senderId: string;
  senderUsername: string;
  recipientId: string | null;
  message: string;
  attachment?: MessageAttachment | null;
  createdAt: string;
  receiptStatus: "sent" | "delivered" | "read";
}

export interface HistoryResponse {
  messages: StoredHistoryMessage[];
  nextCursor: string | null;
  hasMore: boolean;
  source: "redis-cache" | "postgres";
  latencyMs?: number;
  port?: number;
}

export interface TypingEvent {
  scope: "room" | "dm";
  roomId?: string;
  toUserId?: string;
  userId: string;
  username: string;
  isTyping: boolean;
}

export interface ReceiptUpdateEvent {
  conversationKey: string;
  scope: "room" | "dm";
  roomId: string | null;
  senderId: string;
  recipientId: string | null;
  messageIds: string[];
  status: "delivered" | "read";
}

export interface RateLimitEvent {
  error: string;
  retryAfterMs: number;
  limit: number;
  windowMs: number;
}

export interface ChatMessage {
  id: string;
  clientMsgId?: string;
  conversationKey: string;
  scope: "room" | "dm";
  message: string;
  attachment?: MessageAttachment | null;
  senderId: string;
  senderName: string;
  createdAt: string;
  port: number;
  isSelf: boolean;
  receiptStatus: ReceiptStatus;
}

export interface TelemetryEntry {
  id: string;
  at: string;
  kind: "cache-hit" | "cache-miss" | "db-write" | "pubsub" | "upload";
  label: string;
  detail?: string;
  latencyMs?: number;
  port?: number;
}

export interface HealthcheckState {
  state: "idle" | "checking" | "ok" | "error";
  port?: number;
  postgres?: string;
  redis?: string;
  detail?: string;
}

export interface ServerPreset {
  label: string;
  portLabel: string;
  url: string;
}

const RAW_SOCKET_URL = (
  process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost"
)
  .trim()
  .replace(/\/+$/, "");

export const DEFAULT_API_URL = RAW_SOCKET_URL;

export const REPO_URL =
  process.env.NEXT_PUBLIC_REPO_URL?.trim() ||
  "https://github.com/abhishek130904/RelayMesh";

export const IS_LOCAL_BACKEND =
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(RAW_SOCKET_URL);

export const SERVER_PRESETS: ServerPreset[] = IS_LOCAL_BACKEND
  ? [
      { label: "Caddy LB", portLabel: ":80", url: "http://localhost" },
      { label: "Node 1", portLabel: ":3001", url: "http://localhost:3001" },
      { label: "Node 2", portLabel: ":4000", url: "http://localhost:4000" },
      { label: "Node 3", portLabel: ":5000", url: "http://localhost:5000" },
    ]
  : [{ label: "Cloud API", portLabel: "wss", url: RAW_SOCKET_URL }];

export function getUiConversationKey(target: ActiveTarget): string {
  return target.type === "room"
    ? `room:${target.roomId}`
    : `dm:${target.userId}`;
}
