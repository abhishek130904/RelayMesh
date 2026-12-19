export const PRESENCE_UPDATED_CHANNEL = "chat:presence-updated" as const;
export const ROOMS_UPDATED_CHANNEL = "chat:rooms-updated" as const;
export const JOIN_ROOM_CHANNEL = "chat:join-room" as const;
export const LEAVE_ROOM_CHANNEL = "chat:leave-room" as const;
export const ROOM_MESSAGE_CHANNEL = "chat:room-message" as const;
export const DM_MESSAGE_CHANNEL = "chat:dm-message" as const;

export type ConnectionStatus =
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

export interface AuthUser {
  userId: string;
  username: string;
}

export interface AuthSession {
  token: string;
  user: AuthUser;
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
  | { type: "dm"; userId: string; username: string };

export interface ServerRoomMessage {
  id: string;
  scope: "room";
  roomId: string;
  message: string;
  userId: string;
  username: string;
  createdAt: string;
  port: number;
}

export interface ServerDmMessage {
  id: string;
  scope: "dm";
  fromUserId: string;
  fromUsername: string;
  toUserId: string;
  message: string;
  createdAt: string;
  port: number;
}

export interface ChatMessage {
  id: string;
  conversationKey: string;
  scope: "room" | "dm";
  message: string;
  senderId: string;
  senderName: string;
  createdAt: string;
  port: number;
  isSelf: boolean;
}

export interface HealthcheckState {
  state: "idle" | "checking" | "ok" | "error";
  port?: number;
  detail?: string;
}

export interface ServerPreset {
  label: string;
  portLabel: string;
  url: string;
}

export const SERVER_PRESETS: ServerPreset[] = [
  { label: "Local Node 1", portLabel: ":3001", url: "http://localhost:3001" },
  { label: "Docker Node 2", portLabel: ":4000", url: "http://localhost:4000" },
  { label: "Docker Node 3", portLabel: ":5000", url: "http://localhost:5000" },
  { label: "Caddy LB", portLabel: ":80", url: "http://localhost" },
];

export function getConversationKey(target: ActiveTarget): string {
  return target.type === "room"
    ? `room:${target.roomId}`
    : `dm:${target.userId}`;
}
