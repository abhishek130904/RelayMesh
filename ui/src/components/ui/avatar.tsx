import { cn } from "cn";

// Muted, high-contrast avatar backgrounds paired with white initials.
const AVATAR_COLORS = [
  "bg-[#3d5a80]",
  "bg-[#4a6670]",
  "bg-[#5b5f97]",
  "bg-[#4c6b55]",
  "bg-[#7f5539]",
  "bg-[#6d597a]",
  "bg-[#3b6e6c]",
  "bg-[#7c4d5b]",
] as const;

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function getInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "?";
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

interface AvatarProps {
  name: string;
  seed?: string;
  size?: "xs" | "sm" | "md" | "lg";
  online?: boolean;
  className?: string;
}

const SIZE_CLASSES = {
  xs: "size-6 text-[10px]",
  sm: "size-7 text-[11px]",
  md: "size-8 text-xs",
  lg: "size-10 text-sm",
} as const;

const DOT_CLASSES = {
  xs: "size-1.5 border",
  sm: "size-2 border",
  md: "size-2.5 border-2",
  lg: "size-3 border-2",
} as const;

export function Avatar({
  name,
  seed,
  size = "md",
  online,
  className,
}: AvatarProps) {
  const color = AVATAR_COLORS[hashString(seed || name) % AVATAR_COLORS.length];

  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex items-center justify-center rounded-full font-medium text-white select-none",
          SIZE_CLASSES[size],
          color
        )}
      >
        {getInitials(name)}
      </span>
      {online !== undefined && (
        <span
          title={online ? "Online" : "Offline"}
          className={cn(
            "absolute -right-0.5 -bottom-0.5 rounded-full border-background",
            DOT_CLASSES[size],
            online ? "bg-success" : "bg-muted-foreground/45"
          )}
        />
      )}
    </span>
  );
}
