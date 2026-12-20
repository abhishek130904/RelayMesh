"use client";

import { useState, type FormEvent } from "react";
import { Loader2, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useTheme, type ThemeMode } from "@/hooks/use-theme";
import type { PublicUser } from "@/types/chat";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  user: PublicUser;
  onUpdateDisplayName: (displayName: string) => Promise<PublicUser>;
  onLogoutAll: () => Promise<void>;
}

const THEME_OPTIONS: { mode: ThemeMode; label: string; icon: typeof Sun }[] = [
  { mode: "light", label: "Light", icon: Sun },
  { mode: "dark", label: "Dark", icon: Moon },
  { mode: "system", label: "System", icon: Monitor },
];

export function SettingsDialog({
  open,
  onClose,
  user,
  onUpdateDisplayName,
  onLogoutAll,
}: SettingsDialogProps) {
  const { theme, setTheme } = useTheme();
  const { pushToast } = useToast();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [saving, setSaving] = useState(false);
  const [loggingOutAll, setLoggingOutAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = displayName.trim();
    if (trimmed.length < 2 || trimmed.length > 32) {
      setError("Display name must be between 2 and 32 characters.");
      return;
    }

    setError(null);
    setSaving(true);
    try {
      await onUpdateDisplayName(trimmed);
      pushToast("Display name updated.", "success");
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update display name."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleLogoutAll() {
    setLoggingOutAll(true);
    try {
      await onLogoutAll();
    } finally {
      setLoggingOutAll(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        setDisplayName(user.displayName);
        setError(null);
        onClose();
      }}
      title="Settings"
      description={`Signed in as @${user.username}${user.isGuest ? " (guest account)" : ""}.`}
    >
      <div className="space-y-6">
        <form onSubmit={handleSave} className="space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor="settings-display-name"
              className="block text-[13px] font-medium"
            >
              Display name
            </label>
            <Input
              id="settings-display-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={32}
              placeholder="Your name"
            />
            {error && (
              <p className="text-xs text-destructive-soft-foreground">
                {error}
              </p>
            )}
          </div>
          <div className="flex justify-end">
            <Button
              type="submit"
              size="sm"
              disabled={saving || displayName.trim() === user.displayName}
            >
              {saving && <Loader2 className="size-3.5 animate-spin" />}
              Save changes
            </Button>
          </div>
        </form>

        <div className="border-t border-border pt-4">
          <p className="mb-2 text-[13px] font-medium">Theme</p>
          <div className="grid grid-cols-3 gap-2">
            {THEME_OPTIONS.map(({ mode, label, icon: Icon }) => (
              <button
                key={mode}
                type="button"
                aria-pressed={theme === mode}
                onClick={() => setTheme(mode)}
                className={cn(
                  "flex items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-[13px] font-medium transition-colors",
                  theme === mode
                    ? "border-primary bg-accent-soft text-accent-soft-foreground"
                    : "border-border bg-background text-foreground hover:bg-muted"
                )}
              >
                <Icon className="size-3.5" strokeWidth={1.5} />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="border-t border-border pt-4">
          <p className="text-[13px] font-medium">Sessions</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Revoke every refresh token issued to this account across all
            browsers and devices.
          </p>
          <Button
            type="button"
            variant="destructive-outline"
            size="sm"
            className="mt-3"
            disabled={loggingOutAll}
            onClick={handleLogoutAll}
          >
            {loggingOutAll ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <LogOut className="size-3.5" strokeWidth={1.5} />
            )}
            Sign out of all devices
          </Button>
        </div>
      </div>
    </Modal>
  );
}
