"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  History,
  Loader2,
  Lock,
  MessageSquareText,
  Sparkles,
  X,
} from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  ActiveTarget,
  ChatMessage,
  ConnectionStatus,
  MessageAttachment,
  ReceiptStatus,
} from "@/types/chat";
import {
  formatFullDateTime,
  formatMessageTime,
  getPortToneClasses,
} from "@/components/chat/status-helpers";

interface MessageListProps {
  activeTarget: ActiveTarget;
  messages: ChatMessage[];
  status: ConnectionStatus;
  hasMore: boolean;
  isLoadingHistory: boolean;
  isLoadingOlder: boolean;
  onLoadOlder: () => void;
  onQuickSend: (text: string) => void;
}

function ReceiptBadge({ receiptStatus }: { receiptStatus: ReceiptStatus }) {
  switch (receiptStatus) {
    case "sending":
      return (
        <span title="Sending…" className="inline-flex items-center">
          <Clock className="size-3 text-muted-foreground" />
        </span>
      );
    case "sent":
      return (
        <span title="Saved & sent" className="inline-flex items-center">
          <Check className="size-3 text-muted-foreground" />
        </span>
      );
    case "delivered":
      return (
        <span title="Delivered" className="inline-flex items-center">
          <CheckCheck className="size-3 text-muted-foreground" />
        </span>
      );
    case "read":
      return (
        <span title="Read" className="inline-flex items-center">
          <CheckCheck className="size-3 text-emerald-500" />
        </span>
      );
  }
}

export function MessageList({
  activeTarget,
  messages,
  status,
  hasMore,
  isLoadingHistory,
  isLoadingOlder,
  onLoadOlder,
  onQuickSend,
}: MessageListProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const prevLengthRef = useRef(0);
  const [showJumpButton, setShowJumpButton] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<MessageAttachment | null>(
    null
  );

  function handleScroll() {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    const distanceFromBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 80;
    isNearBottomRef.current = nearBottom;
    setShowJumpButton(!nearBottom && messages.length > 0);
  }

  useEffect(() => {
    const grew = messages.length > prevLengthRef.current;
    prevLengthRef.current = messages.length;
    if (grew && !isLoadingOlder && isNearBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, isLoadingOlder]);

  useEffect(() => {
    isNearBottomRef.current = true;
    prevLengthRef.current = messages.length;
    bottomRef.current?.scrollIntoView({ behavior: "auto" });
  }, [activeTarget, messages.length]);

  function scrollToLatest() {
    isNearBottomRef.current = true;
    setShowJumpButton(false);
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  const starterPrompts =
    activeTarget.type === "dm"
      ? [
          `Hey ${activeTarget.username}!`,
          "Testing 1-to-1 DM with Postgres persistence",
        ]
      : [
          `Hello #${activeTarget.roomId}!`,
          "Testing ULID + Redis hot cache",
        ];

  return (
    <div className="relative flex-1 min-h-0">
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="h-full overflow-y-auto px-4 py-4 sm:px-6"
      >
        {hasMore && (
          <div className="mb-4 flex justify-center">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={isLoadingOlder}
              onClick={onLoadOlder}
              className="rounded-full text-xs"
            >
              {isLoadingOlder ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <History className="size-3" />
              )}
              {isLoadingOlder ? "Loading older…" : "Load older messages"}
            </Button>
          </div>
        )}

        {isLoadingHistory && messages.length === 0 ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
            <span>Loading conversation history…</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center">
            <div className="mb-4 flex size-12 items-center justify-center rounded-2xl border border-border/80 bg-muted/60 text-primary shadow-xs">
              {activeTarget.type === "dm" ? (
                <Lock className="size-6" />
              ) : (
                <MessageSquareText className="size-6" />
              )}
            </div>
            <h3 className="text-base font-semibold tracking-tight">
              {activeTarget.type === "dm"
                ? `Private conversation with ${activeTarget.username}`
                : `Welcome to #${activeTarget.roomId}`}
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
              {activeTarget.type === "dm"
                ? `Messages are saved to Postgres with ULIDs, cached in Redis, and images upload directly via presigned URLs.`
                : `Messages in #${activeTarget.roomId} are persisted to Postgres, cached in Redis, and images upload straight to object storage.`}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              {starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={status !== "connected"}
                  onClick={() => onQuickSend(prompt)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-background/80 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Sparkles className="size-3 text-primary/70" />
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ol className="flex flex-col gap-3" aria-label="Chat messages">
            {messages.map((item) => (
              <li
                key={item.id}
                className={cn(
                  "flex flex-col gap-1",
                  item.isSelf ? "items-end" : "items-start"
                )}
              >
                <div
                  className={cn(
                    "max-w-[85%] rounded-2xl px-3.5 py-2.5 shadow-xs sm:max-w-[75%]",
                    item.isSelf
                      ? "rounded-br-sm bg-primary text-primary-foreground"
                      : "rounded-bl-sm border border-border/80 bg-background/90 text-foreground"
                  )}
                >
                  {item.attachment && (
                    <button
                      type="button"
                      onClick={() => setLightboxImage(item.attachment ?? null)}
                      className="block overflow-hidden rounded-xl border border-black/10 dark:border-white/10"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.attachment.url}
                        alt={item.attachment.filename}
                        loading="lazy"
                        className="max-h-72 w-auto max-w-full cursor-zoom-in object-cover transition-transform hover:scale-[1.01]"
                      />
                    </button>
                  )}

                  {item.message && (
                    <p
                      className={cn(
                        "text-sm leading-relaxed whitespace-pre-wrap break-words",
                        item.attachment && "mt-2"
                      )}
                    >
                      {item.message}
                    </p>
                  )}
                </div>

                <div
                  className={cn(
                    "flex flex-wrap items-center gap-1.5 px-1 text-[11px] text-muted-foreground",
                    item.isSelf ? "justify-end" : "justify-start"
                  )}
                >
                  {item.scope === "dm" && (
                    <Lock className="size-3 text-emerald-500" />
                  )}
                  <span className="font-medium text-foreground/80">
                    {item.isSelf
                      ? `${item.senderName} (You)`
                      : item.senderName}
                  </span>
                  <span aria-hidden="true">·</span>
                  {item.port > 0 ? (
                    <Badge
                      variant="outline"
                      className={cn(
                        "h-4 px-1.5 font-mono text-[10px]",
                        getPortToneClasses(item.port)
                      )}
                    >
                      :{item.port}
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="h-4 px-1.5 font-mono text-[10px] text-muted-foreground"
                    >
                      saved
                    </Badge>
                  )}
                  <span
                    title={formatFullDateTime(item.createdAt)}
                    className="font-mono"
                  >
                    {formatMessageTime(item.createdAt)}
                  </span>
                  {item.isSelf && (
                    <ReceiptBadge receiptStatus={item.receiptStatus} />
                  )}
                </div>
              </li>
            ))}
            <div ref={bottomRef} />
          </ol>
        )}
      </div>

      {showJumpButton && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={scrollToLatest}
            className="pointer-events-auto rounded-full border border-border shadow-md"
          >
            <ArrowDown className="size-3.5" />
            Jump to latest
          </Button>
        </div>
      )}

      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90vh] max-w-4xl flex-col gap-3 rounded-2xl border border-border bg-card p-3 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-4 px-1">
              <span className="truncate font-mono text-xs text-muted-foreground">
                {lightboxImage.filename}
              </span>
              <div className="flex items-center gap-1.5">
                <a
                  href={lightboxImage.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-border px-2 text-xs hover:bg-muted"
                >
                  <ExternalLink className="size-3" />
                  Open
                </a>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => setLightboxImage(null)}
                  aria-label="Close image preview"
                >
                  <X className="size-4" />
                </Button>
              </div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxImage.url}
              alt={lightboxImage.filename}
              className="max-h-[78vh] w-auto rounded-xl object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
