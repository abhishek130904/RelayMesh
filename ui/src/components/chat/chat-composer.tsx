"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { CornerDownLeft, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ActiveTarget, ConnectionStatus } from "@/types/chat";

interface ChatComposerProps {
  status: ConnectionStatus;
  endpoint: string;
  activeTarget: ActiveTarget;
  onSendMessage: (message: string) => boolean;
}

const MAX_MESSAGE_LENGTH = 2000;

export function ChatComposer({
  status,
  endpoint,
  activeTarget,
  onSendMessage,
}: ChatComposerProps) {
  const [draft, setDraft] = useState("");
  const isConnected = status === "connected";
  const trimmed = draft.trim();
  const canSend = isConnected && trimmed.length > 0;

  function submitDraft() {
    if (!canSend) {
      return;
    }
    const sent = onSendMessage(trimmed);
    if (sent) {
      setDraft("");
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitDraft();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitDraft();
    }
  }

  const targetHint =
    activeTarget.type === "dm"
      ? `Private DM to @${activeTarget.username}…`
      : `Message #${activeTarget.roomId}…`;

  return (
    <form
      onSubmit={handleSubmit}
      className="border-t border-border/80 bg-background/60 p-3 sm:p-4"
    >
      <div className="flex items-end gap-2">
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          maxLength={MAX_MESSAGE_LENGTH}
          rows={1}
          disabled={!isConnected}
          aria-label="Message input"
          placeholder={
            isConnected
              ? targetHint
              : `Waiting for connection to ${endpoint}…`
          }
          className="max-h-36 min-h-11 resize-none rounded-xl bg-background px-3.5 py-2.5 text-sm shadow-xs"
        />
        <Button
          type="submit"
          size="lg"
          disabled={!canSend}
          aria-label="Send message"
          className="h-11 shrink-0 rounded-xl px-4"
        >
          <Send className="size-4" />
          <span className="hidden sm:inline">Send</span>
        </Button>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <CornerDownLeft className="size-3" />
          <span>
            Press <kbd className="rounded border border-border px-1 font-mono text-[10px]">Enter</kbd> to send,{" "}
            <kbd className="rounded border border-border px-1 font-mono text-[10px]">Shift + Enter</kbd> for new line
          </span>
        </span>
        <span className="font-mono">
          {draft.length}/{MAX_MESSAGE_LENGTH}
        </span>
      </div>
    </form>
  );
}
