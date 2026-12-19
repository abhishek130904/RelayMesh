export const PRESENCE_UPDATED_CHANNEL = "chat:presence-updated" as const;

export const NEW_MESSAGE_CHANNEL = "chat:new-message" as const;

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

export interface ServerMessagePayload {
  id: string;
  message: string;
  userId: string;
  username: string;
  createdAt: string;
  port: number;
}

export interface ChatMessage extends ServerMessagePayload {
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
