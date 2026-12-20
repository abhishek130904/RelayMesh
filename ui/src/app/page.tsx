"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Lock,
  MessageSquare,
  Moon,
  Server,
  Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/hooks/use-theme";
import { REPO_URL } from "@/types/chat";
import { useToast } from "@/components/ui/toast";

export default function LandingPage() {
  const router = useRouter();
  const { loginAsGuest } = useAuth();
  const { theme, setTheme } = useTheme();
  const { pushToast } = useToast();
  const [guestLoading, setGuestLoading] = useState(false);

  async function handleGuest() {
    setGuestLoading(true);
    try {
      await loginAsGuest();
      router.push("/app");
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : "Could not start guest session.",
        "error"
      );
      setGuestLoading(false);
    }
  }

  function cycleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <MessageSquare className="size-3.5" strokeWidth={1.75} />
            </span>
            <span className="text-sm">RelayChat</span>
          </Link>

          <nav aria-label="Primary" className="flex items-center gap-2">
            <Link
              href="/status"
              className="rounded-md px-2.5 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              Status
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={cycleTheme}
              aria-label="Toggle color theme"
            >
              <Sun className="size-4 dark:hidden" strokeWidth={1.5} />
              <Moon className="hidden size-4 dark:block" strokeWidth={1.5} />
            </Button>
            <Link
              href="/login"
              className="inline-flex h-8 items-center rounded-md px-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted"
            >
              Sign in
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-4 py-14 sm:px-6 sm:py-20">
        <div className="max-w-xl">
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-foreground">
            Team chat built on real-time fundamentals.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            RelayChat provides shared rooms and direct messages with read
            receipts, typing indicators, cursor pagination, and image uploads
            backed by PostgreSQL, Redis Pub/Sub, and three Node.js servers
            behind Caddy.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            <Link
              href="/register"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              Create account
              <ArrowRight className="size-4" strokeWidth={1.5} />
            </Link>
            <Link
              href="/login"
              className="inline-flex h-9 items-center rounded-md border border-border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              Sign in
            </Link>
            <Button
              type="button"
              variant="ghost"
              disabled={guestLoading}
              onClick={handleGuest}
            >
              {guestLoading ? "Starting guest…" : "Try as guest"}
            </Button>
          </div>
          <p className="mt-2.5 text-xs text-muted-foreground">
            Guest accounts are temporary and expire automatically after 24 hours.
          </p>
        </div>

        <section
          aria-label="Key capabilities"
          className="mt-14 grid gap-4 border-t border-border pt-10 sm:grid-cols-3"
        >
          <div className="rounded-lg border border-border bg-card p-4">
            <MessageSquare
              className="size-4 text-muted-foreground"
              strokeWidth={1.5}
            />
            <h2 className="mt-3 text-sm font-semibold">Real-time messaging</h2>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
              Rooms with typing indicators, idempotent sends, delivery and read
              ticks, and upward scroll history ordered by ULID.
            </p>
          </div>

          <div className="rounded-lg border border-border bg-card p-4">
            <Lock className="size-4 text-muted-foreground" strokeWidth={1.5} />
            <h2 className="mt-3 text-sm font-semibold">Direct messages</h2>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
              Search registered users, start private conversations, and share
              images uploaded directly via presigned URLs.
            </p>
          </div>

          <div className="rounded-lg border border-border bg-card p-4">
            <Server className="size-4 text-muted-foreground" strokeWidth={1.5} />
            <h2 className="mt-3 text-sm font-semibold">
              Runs across multiple servers
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
              Three stateless Socket.IO nodes sync events over Redis Pub/Sub so
              users on different instances chat seamlessly.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-4 text-xs text-muted-foreground sm:px-6">
          <span>RelayChat — Fastify, Socket.IO, Redis, PostgreSQL, Next.js</span>
          <div className="flex items-center gap-4">
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-foreground"
            >
              GitHub
            </a>
            <a
              href={`${REPO_URL}#architecture`}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-foreground"
            >
              Architecture write-up
            </a>
            <Link href="/status" className="hover:text-foreground">
              Node status
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
