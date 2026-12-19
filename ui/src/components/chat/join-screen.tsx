"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, KeyRound, Moon, Radio, Server, Sun } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { normalizeServerUrl } from "@/components/chat/status-helpers";
import { SERVER_PRESETS, type AuthSession } from "@/types/chat";

interface JoinScreenProps {
  endpoint: string;
  initialError?: string | null;
  isDark: boolean;
  onToggleTheme: () => void;
  onSelectEndpoint: (url: string) => void;
  onAuthenticated: (session: AuthSession, targetEndpoint: string) => void;
}

export function JoinScreen({
  endpoint,
  initialError,
  isDark,
  onToggleTheme,
  onSelectEndpoint,
  onAuthenticated,
}: JoinScreenProps) {
  const [username, setUsername] = useState("");
  const [customUrl, setCustomUrl] = useState(endpoint);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = username.trim().replace(/\s+/g, " ");
    if (trimmed.length < 2 || trimmed.length > 24) {
      setError("Username must be between 2 and 24 characters.");
      return;
    }

    const targetEndpoint = normalizeServerUrl(customUrl);
    setCustomUrl(targetEndpoint);
    setIsSubmitting(true);
    setError(null);

    try {
      const response = await fetch(`${targetEndpoint}/auth/session`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ username: trimmed }),
      });

      const data = (await response.json()) as Partial<AuthSession> & {
        error?: string;
      };

      if (!response.ok || !data.token || !data.user) {
        setError(data.error || "Unable to create session.");
        return;
      }

      onAuthenticated(
        { token: data.token, user: data.user },
        targetEndpoint
      );
    } catch {
      setError(
        `Cannot reach ${targetEndpoint}. Ensure the server is running.`
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-background p-4 text-foreground">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,oklch(0.65_0.15_160/0.12),transparent_60%)]"
      />

      <div className="absolute top-4 right-4 z-10">
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          onClick={onToggleTheme}
          aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
        >
          {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>
      </div>

      <div className="relative z-10 w-full max-w-md rounded-2xl border border-border/80 bg-card/90 p-6 shadow-lg backdrop-blur-md sm:p-7">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
            <Radio className="size-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight">
                RelayChat
              </h1>
              <Badge variant="secondary" className="font-mono text-[10px]">
                JWT + Redis
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Sign in to verify your Socket.IO session across cluster nodes
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-5">
          <div>
            <label
              htmlFor="username-input"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-foreground"
            >
              <KeyRound className="size-3.5 text-muted-foreground" />
              Display Name
            </label>
            <input
              id="username-input"
              type="text"
              autoFocus
              maxLength={24}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="e.g. Abhi or User 2"
              className="h-10 w-full rounded-xl border border-input bg-background/80 px-3.5 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Each browser tab holds its own JWT session so you can test
              multiple users side by side.
            </p>
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-foreground">
              <Server className="size-3.5 text-muted-foreground" />
              Connect via Server Endpoint
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {SERVER_PRESETS.map((preset) => {
                const isActive = customUrl === preset.url;
                return (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => {
                      setCustomUrl(preset.url);
                      onSelectEndpoint(preset.url);
                    }}
                    className={cn(
                      "flex items-center justify-between rounded-xl border px-2.5 py-2 text-left text-xs transition-all",
                      isActive
                        ? "border-primary/50 bg-primary/10 text-foreground"
                        : "border-border/70 bg-background/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    )}
                  >
                    <span className="font-medium">{preset.label}</span>
                    <span className="font-mono text-[11px] opacity-80">
                      {preset.portLabel}
                    </span>
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={customUrl}
              onChange={(event) => setCustomUrl(event.target.value)}
              aria-label="Backend URL"
              className="mt-2 h-8 w-full rounded-lg border border-input bg-background/80 px-2.5 font-mono text-xs text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <Button
            type="submit"
            size="lg"
            disabled={isSubmitting || username.trim().length < 2}
            className="h-10 w-full rounded-xl"
          >
            {isSubmitting ? "Creating JWT session…" : "Join Chat"}
            <ArrowRight className="size-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}
