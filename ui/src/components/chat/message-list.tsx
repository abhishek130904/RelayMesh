"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowDown,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  Hash,
  Loader2,
  Lock,
  MessageSquare,
} from "lucide-react";
import { cn } from "cn";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  ActiveTarget,
  ChatMessage,
  MessageAttachment,
  ReceiptStatus,
} from "@/types/chat";
import {
  formatDateSeparator,
  formatFullDateTime,
  formatMessageTime,
} from "@/components/chat/status-helpers";

interface MessageListProps {
  activeTarget: ActiveTarget;
  messages: ChatMessage[];
  hasMore: boolean;
  isLoadingHistory: boolean;
  isLoadingOlder: boolean;
  onLoadOlder: () => void;
}

const GROUP_WINDOW_MS = 5 * 60 * 1000;

function ReceiptIcon({ status }: { status: ReceiptStatus }) {
  switch (status) {
    case "sending":
      return (
        <span title="Sending" className="inline-flex text-muted-foreground">
          <Clock className="size-3" strokeWidth={1.5} />
        </span>
      );
    case "sent":
      return (
        <span title="Sent" className="inline-flex text-muted-foreground">
          <Check className="size-3" strokeWidth={1.75} />
        </span>
      );
    case "delivered":
      return (
        <span title="Delivered" className="inline-flex text-muted-foreground">
          <CheckCheck className="size-3" strokeWidth={1.75} />
        </span>
      );
    case "read":
      return (
        <span title="Read" className="inline-flex text-primary-text">
          <CheckCheck className="size-3" strokeWidth={1.75} />
        </span>
      );
  }
}

export function MessageList({
  activeTarget,
  messages,
  hasMore,
  isLoadingHistory,
  isLoadingOlder,
  onLoadOlder,
}: MessageListProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const topSentinelRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const prevScrollHeightRef = useRef<number | null>(null);
  const prevCountRef = useRef(0);

  const [showJumpButton, setShowJumpButton] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<MessageAttachment | null>(
    null
  );

  // Preserve viewport position when older messages are prepended above.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prevScrollHeightRef.current !== null && messages.length > prevCountRef.current) {
      const diff = el.scrollHeight - prevScrollHeightRef.current;
      el.scrollTop += diff;
      prevScrollHeightRef.current = null;
    }
    prevCountRef.current = messages.length;
  }, [messages.length]);

  useEffect(() => {
    if (!isLoadingOlder && isNearBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [messages.length, isLoadingOlder]);

  useEffect(() => {
    isNearBottomRef.current = true;
    prevScrollHeightRef.current = null;
    bottomRef.current?.scrollIntoView({ behavior: "auto" });
  }, [activeTarget]);

  // Infinite scroll upward via cursor pagination.
  useEffect(() => {
    const root = scrollRef.current;
    const sentinel = topSentinelRef.current;
    if (!root || !sentinel || !hasMore || isLoadingHistory || isLoadingOlder) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          prevScrollHeightRef.current = root.scrollHeight;
          onLoadOlder();
        }
      },
      { root, rootMargin: "120px 0px 0px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, isLoadingHistory, isLoadingOlder, onLoadOlder]);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = dist < 80;
    isNearBottomRef.current = nearBottom;
    setShowJumpButton(!nearBottom && messages.length > 0);
  }

  function scrollToLatest() {
    isNearBottomRef.current = true;
    setShowJumpButton(false);
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  return (
    <div className="relative min-h-0 flex-1 bg-background">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label={
          activeTarget.type === "dm"
            ? `Messages with ${activeTarget.displayName || activeTarget.username}`
            : `Messages in #${activeTarget.roomId}`
        }
        className="h-full overflow-y-auto px-4 py-4 sm:px-6"
      >
        <div ref={topSentinelRef} className="h-px w-full" />

        {isLoadingOlder && (
          <div className="mb-3 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            <span>Loading earlier messages…</span>
          </div>
        )}

        {isLoadingHistory && messages.length === 0 ? (
          <div className="space-y-4 py-2" aria-label="Loading messages">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="flex items-start gap-3">
                <Skeleton className="size-8 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3 w-28" />
                  <Skeleton className="h-4 w-3/5" />
                </div>
              </div>
            ))}
          </div>
        ) : messages.length === 0 ? (
          <EmptyState
            className="h-full min-h-[260px]"
            icon={
              activeTarget.type === "dm" ? (
                <Lock className="size-4" strokeWidth={1.5} />
              ) : (
                <Hash className="size-4" strokeWidth={1.5} />
              )
            }
            title={
              activeTarget.type === "dm"
                ? `Start a conversation with ${activeTarget.displayName || activeTarget.username}`
                : `Welcome to #${activeTarget.roomId}`
            }
            description="No messages yet. Say hello."
          />
        ) : (
          <div className="space-y-0.5">
            {messages.map((item, idx) => {
              const prev = messages[idx - 1];
              const dateLabel = formatDateSeparator(item.createdAt);
              const prevDateLabel = prev
                ? formatDateSeparator(prev.createdAt)
                : null;
              const showDateDivider = dateLabel !== prevDateLabel;

              const prevTime = prev ? new Date(prev.createdAt).getTime() : 0;
              const curTime = new Date(item.createdAt).getTime();
              const isGrouped =
                !showDateDivider &&
                Boolean(prev) &&
                prev!.senderId === item.senderId &&
                curTime - prevTime < GROUP_WINDOW_MS;

              return (
                <div key={item.id}>
                  {showDateDivider && (
                    <div
                      role="separator"
                      className="my-4 flex items-center gap-3"
                    >
                      <div className="h-px flex-1 bg-border" />
                      <span className="text-xs font-medium text-muted-foreground">
                        {dateLabel}
                      </span>
                      <div className="h-px flex-1 bg-border" />
                    </div>
                  )}

                  <div
                    className={cn(
                      "group flex items-start gap-3 rounded-md px-2 py-0.5 transition-colors hover:bg-muted/60",
                      isGrouped ? "pt-0.5" : "mt-3 pt-1"
                    )}
                  >
                    <div className="w-8 shrink-0">
                      {isGrouped ? (
                        <span
                          title={formatFullDateTime(item.createdAt)}
                          className="mt-1 hidden text-right font-mono text-[10px] text-muted-foreground group-hover:block"
                        >
                          {formatMessageTime(item.createdAt)}
                        </span>
                      ) : (
                        <Avatar
                          name={item.senderName}
                          seed={item.senderId}
                          size="md"
                          className="mt-0.5"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      {!isGrouped && (
                        <div className="flex items-baseline gap-2">
                          <span className="text-[13px] font-semibold text-foreground">
                            {item.senderName}
                          </span>
                          <time
                            dateTime={item.createdAt}
                            title={formatFullDateTime(item.createdAt)}
                            className="font-mono text-[11px] text-muted-foreground"
                          >
                            {formatMessageTime(item.createdAt)}
                          </time>
                        </div>
                      )}

                      {item.attachment && (
                        <button
                          type="button"
                          onClick={() => setLightboxImage(item.attachment ?? null)}
                          className="mt-1 block overflow-hidden rounded-lg border border-border bg-muted"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={item.attachment.url}
                            alt={item.attachment.filename}
                            loading="lazy"
                            className="max-h-72 w-auto max-w-full cursor-zoom-in object-cover"
                          />
                        </button>
                      )}

                      <div className="flex items-end gap-2">
                        {item.message && (
                          <p
                            className={cn(
                              "min-w-0 text-sm leading-relaxed whitespace-pre-wrap break-words text-foreground",
                              item.attachment && "mt-1.5"
                            )}
                          >
                            {item.message}
                          </p>
                        )}
                        {item.isSelf && (
                          <span className="mb-0.5 shrink-0">
                            <ReceiptIcon status={item.receiptStatus} />
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {showJumpButton && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={scrollToLatest}
            className="pointer-events-auto shadow-sm"
          >
            <ArrowDown className="size-3.5" strokeWidth={1.5} />
            Jump to latest
          </Button>
        </div>
      )}

      <Modal
        open={Boolean(lightboxImage)}
        onClose={() => setLightboxImage(null)}
        title={lightboxImage?.filename || "Image preview"}
        maxWidthClassName="max-w-4xl"
      >
        {lightboxImage && (
          <div className="space-y-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxImage.url}
              alt={lightboxImage.filename}
              className="mx-auto max-h-[72vh] w-auto rounded-md border border-border object-contain"
            />
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <MessageSquare className="size-3.5" strokeWidth={1.5} />
                {(lightboxImage.sizeBytes / 1024).toFixed(1)} KB
              </span>
              <a
                href={lightboxImage.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-primary-text hover:underline"
              >
                <ExternalLink className="size-3.5" strokeWidth={1.5} />
                Open original
              </a>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
