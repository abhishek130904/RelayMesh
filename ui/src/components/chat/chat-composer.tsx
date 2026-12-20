"use client";

import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { ImagePlus, Loader2, SendHorizontal, X } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ActiveTarget, ConnectionStatus } from "@/types/chat";

interface ChatComposerProps {
  status: ConnectionStatus;
  activeTarget: ActiveTarget;
  typingUsernames: string[];
  onSendMessage: (message: string, file?: File | null) => Promise<boolean>;
  onTypingChange: (isTyping: boolean) => void;
}

const MAX_MESSAGE_LENGTH = 2000;
const CHAR_COUNTER_THRESHOLD = 1800;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ChatComposer({
  status,
  activeTarget,
  typingUsernames,
  onSendMessage,
  onTypingChange,
}: ChatComposerProps) {
  const [draft, setDraft] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastTypingSentAtRef = useRef(0);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isConnected = status === "connected";
  const trimmed = draft.trim();
  const canSend =
    isConnected && !isSending && (trimmed.length > 0 || selectedFile !== null);

  useEffect(() => {
    return () => {
      if (stopTimerRef.current) {
        clearTimeout(stopTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  function clearSelectedFile() {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setPreviewUrl(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function attachFile(file: File | undefined) {
    if (!file) return;
    setFileError(null);

    if (!ALLOWED_TYPES.has(file.type)) {
      setFileError("Only PNG, JPEG, WEBP, and GIF images are supported.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setFileError("Images must be 5 MB or smaller.");
      return;
    }

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  }

  function notifyTypingStop() {
    if (stopTimerRef.current) {
      clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    if (lastTypingSentAtRef.current > 0) {
      lastTypingSentAtRef.current = 0;
      onTypingChange(false);
    }
  }

  function handleChange(nextValue: string) {
    setDraft(nextValue);
    if (!isConnected) return;

    if (!nextValue.trim()) {
      notifyTypingStop();
      return;
    }

    const now = Date.now();
    if (now - lastTypingSentAtRef.current >= 2000) {
      lastTypingSentAtRef.current = now;
      onTypingChange(true);
    }

    if (stopTimerRef.current) {
      clearTimeout(stopTimerRef.current);
    }
    stopTimerRef.current = setTimeout(() => {
      lastTypingSentAtRef.current = 0;
      onTypingChange(false);
    }, 2500);
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          attachFile(file);
          break;
        }
      }
    }
  }

  async function submitDraft() {
    if (!canSend) return;
    notifyTypingStop();
    setFileError(null);
    setIsSending(true);
    try {
      const sent = await onSendMessage(trimmed, selectedFile);
      if (sent) {
        setDraft("");
        clearSelectedFile();
      }
    } finally {
      setIsSending(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitDraft();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitDraft();
    }
  }

  const placeholder =
    activeTarget.type === "dm"
      ? `Message ${activeTarget.displayName || `@${activeTarget.username}`}`
      : `Message #${activeTarget.roomId}`;

  const typingText =
    typingUsernames.length === 1
      ? `${typingUsernames[0]} is typing…`
      : typingUsernames.length === 2
        ? `${typingUsernames[0]} and ${typingUsernames[1]} are typing…`
        : typingUsernames.length > 2
          ? `${typingUsernames[0]} and ${typingUsernames.length - 1} others are typing…`
          : null;

  const showCounter = draft.length >= CHAR_COUNTER_THRESHOLD;

  return (
    <form
      onSubmit={handleSubmit}
      className="shrink-0 border-t border-border bg-background px-4 pt-2 pb-3 sm:px-6"
    >
      <div
        aria-live="polite"
        className="mb-1 min-h-4 text-xs text-muted-foreground"
      >
        {typingText}
      </div>

      {fileError && (
        <div
          role="alert"
          className="mb-2 flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive-soft px-3 py-1.5 text-xs text-destructive-soft-foreground"
        >
          <span>{fileError}</span>
          <button
            type="button"
            onClick={() => setFileError(null)}
            aria-label="Dismiss image error"
          >
            <X className="size-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}

      {selectedFile && previewUrl && (
        <div className="mb-2 flex items-center justify-between gap-3 rounded-md border border-border bg-sidebar p-2">
          <div className="flex min-w-0 items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt={selectedFile.name}
              className="size-10 shrink-0 rounded border border-border object-cover"
            />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-medium">
                {selectedFile.name}
              </p>
              <p className="text-xs text-muted-foreground">
                {formatBytes(selectedFile.size)}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={isSending}
            onClick={clearSelectedFile}
            aria-label="Remove attached image"
          >
            <X className="size-3.5" strokeWidth={1.5} />
          </Button>
        </div>
      )}

      <div className="flex items-end gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(event) => attachFile(event.target.files?.[0])}
        />
        <Button
          type="button"
          variant="outline"
          size="icon-lg"
          disabled={!isConnected || isSending}
          onClick={() => fileInputRef.current?.click()}
          aria-label="Attach image"
          title="Attach image (max 5 MB)"
          className="shrink-0"
        >
          <ImagePlus className="size-4" strokeWidth={1.5} />
        </Button>

        <Textarea
          value={draft}
          onChange={(event) => handleChange(event.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          maxLength={MAX_MESSAGE_LENGTH}
          rows={1}
          disabled={!isConnected || isSending}
          aria-label={placeholder}
          placeholder={isConnected ? placeholder : "Reconnecting…"}
          className="max-h-36 min-h-9 flex-1 resize-none py-1.5"
        />

        <Button
          type="submit"
          size="icon-lg"
          disabled={!canSend}
          aria-label="Send message"
          className="shrink-0"
        >
          {isSending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <SendHorizontal className="size-4" strokeWidth={1.5} />
          )}
        </Button>
      </div>

      {showCounter && (
        <div className="mt-1 flex justify-end">
          <span
            className={cn(
              "font-mono text-[11px]",
              draft.length >= MAX_MESSAGE_LENGTH
                ? "text-destructive-soft-foreground"
                : "text-muted-foreground"
            )}
          >
            {draft.length}/{MAX_MESSAGE_LENGTH}
          </span>
        </div>
      )}
    </form>
  );
}
