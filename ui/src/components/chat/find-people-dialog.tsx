"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import { Loader2, Search, User } from "lucide-react";
import { cn } from "cn";
import { Avatar } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/empty-state";
import { apiFetch } from "@/lib/api";
import type { DirectoryUser } from "@/types/chat";

interface FindPeopleDialogProps {
  open: boolean;
  onClose: () => void;
  onlineUserIds: Set<string>;
  onSelectUser: (user: DirectoryUser) => void;
}

export function FindPeopleDialog({
  open,
  onClose,
  onlineUserIds,
  onSelectUser,
}: FindPeopleDialogProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DirectoryUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await apiFetch<{ users: DirectoryUser[] }>(
          `/users?q=${encodeURIComponent(query.trim())}`
        );
        if (!cancelled) {
          setResults(data.users);
          setActiveIndex(0);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Could not load users."
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query]);

  function handleClose() {
    setQuery("");
    setError(null);
    onClose();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const selected = results[activeIndex];
      if (selected) {
        onSelectUser(selected);
        handleClose();
      }
    }
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Find people"
      description="Search registered accounts by username to start a direct message."
      maxWidthClassName="max-w-md"
    >
      <div className="space-y-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            strokeWidth={1.5}
          />
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search by username…"
            aria-label="Search people by username"
            className="pl-9"
          />
        </div>

        {error && (
          <p className="rounded-md bg-destructive-soft px-3 py-2 text-xs text-destructive-soft-foreground">
            {error}
          </p>
        )}

        <div className="max-h-72 overflow-y-auto rounded-md border border-border">
          {loading && results.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Searching…
            </div>
          ) : results.length === 0 ? (
            <EmptyState
              icon={<User className="size-4" strokeWidth={1.5} />}
              title={query.trim() ? "No matching users" : "No other users yet"}
              description={
                query.trim()
                  ? "Guest and temporary test accounts are hidden from search."
                  : "Create another account in an incognito window to test direct messages."
              }
              className="py-8"
            />
          ) : (
            <ul role="listbox" aria-label="Search results" className="p-1">
              {results.map((person, index) => {
                const isOnline = onlineUserIds.has(person.userId);
                return (
                  <li
                    key={person.userId}
                    role="option"
                    aria-selected={index === activeIndex}
                  >
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => {
                        onSelectUser(person);
                        handleClose();
                      }}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors",
                        index === activeIndex
                          ? "bg-accent-soft text-accent-soft-foreground"
                          : "hover:bg-muted"
                      )}
                    >
                      <Avatar
                        name={person.displayName}
                        seed={person.userId}
                        size="sm"
                        online={isOnline}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-foreground">
                          {person.displayName}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          @{person.username}
                        </p>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {isOnline ? "Online" : "Offline"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
