import type { ConnectionStatus } from "@/types/chat";

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return "http://localhost:3001";
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `http://${trimmed}`;
}

export function formatMessageTime(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return "";
  }
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(parsed);
}

export function formatFullDateTime(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return isoDate;
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(parsed);
}

export function getPortToneClasses(port: number): string {
  switch (port) {
    case 3001:
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
    case 4000:
      return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
    case 5000:
      return "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300";
    default:
      return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  }
}

export function getStatusMeta(status: ConnectionStatus): {
  label: string;
  dotClass: string;
  badgeClass: string;
} {
  switch (status) {
    case "connected":
      return {
        label: "Connected",
        dotClass: "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.75)]",
        badgeClass:
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      };
    case "connecting":
      return {
        label: "Connecting",
        dotClass: "bg-amber-500 animate-pulse",
        badgeClass:
          "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      };
    case "error":
      return {
        label: "Error",
        dotClass: "bg-rose-500",
        badgeClass:
          "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
      };
    case "disconnected":
      return {
        label: "Disconnected",
        dotClass: "bg-zinc-400",
        badgeClass:
          "border-border bg-muted text-muted-foreground",
      };
  }
}
