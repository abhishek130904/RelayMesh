"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, MessageSquareText, Sparkles } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ChatMessage, ConnectionStatus } from "@/types/chat";
import {
  formatFullDateTime,
  formatMessageTime,
  getPortToneClasses,
} from "@/components/chat/status-helpers";

interface MessageListProps {
  messages: ChatMessage[];
  status: ConnectionStatus;
  onQuickSend: (text: string) => void;
}

const STARTER_PROMPTS = [
  "Hello across Redis Pub/Sub!",
  "Testing multi-node fan-out",
  "Ping from RelayChat UI",
];

export function MessageList({
  messages,
  status,
  onQuickSend,
}: MessageListProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const [showJumpButton, setShowJumpButton] = useState(false);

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
    if (isNearBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length]);

  function scrollToLatest() {
    isNearBottomRef.current = true;
    setShowJumpButton(false);
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  return (
    <div className="relative flex-1 min-h-0">
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="h-full overflow-y-auto px-4 py-4 sm:px-6"
      >
        {messages.length === 0 ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center">
            <div className="mb-4 flex size-12 items-center justify-center rounded-2xl border border-border/80 bg-muted/60 text-primary shadow-xs">
              <MessageSquareText className="size-6" />
            </div>
            <h3 className="text-base font-semibold tracking-tight">
              No messages in this session yet
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
              Your identity is JWT-verified across all backend instances. Open
              another tab with a different username and node port to watch live
              multi-user fan-out.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              {STARTER_PROMPTS.map((prompt) => (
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
                    "max-w-[85%] rounded-2xl px-4 py-2.5 shadow-xs sm:max-w-[75%]",
                    item.isSelf
                      ? "rounded-br-sm bg-primary text-primary-foreground"
                      : "rounded-bl-sm border border-border/80 bg-background/90 text-foreground"
                  )}
                >
                  <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                    {item.message}
                  </p>
                </div>

                <div
                  className={cn(
                    "flex flex-wrap items-center gap-1.5 px-1 text-[11px] text-muted-foreground",
                    item.isSelf ? "justify-end" : "justify-start"
                  )}
                >
                  <span className="font-medium text-foreground/80">
                    {item.isSelf ? `${item.username} (You)` : item.username}
                  </span>
                  <span aria-hidden="true">·</span>
                  <Badge
                    variant="outline"
                    className={cn(
                      "h-4 px-1.5 font-mono text-[10px]",
                      getPortToneClasses(item.port)
                    )}
                  >
                    :{item.port}
                  </Badge>
                  <span
                    title={formatFullDateTime(item.createdAt)}
                    className="font-mono"
                  >
                    {formatMessageTime(item.createdAt)}
                  </span>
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
    </div>
  );
}
