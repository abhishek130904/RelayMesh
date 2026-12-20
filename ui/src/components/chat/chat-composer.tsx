"use client";

import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  CornerDownLeft,
  ImagePlus,
  Loader2,
  Send,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ActiveTarget, ConnectionStatus } from "@/types/chat";

interface ChatComposerProps {
  status: ConnectionStatus;
  endpoint: string;
  activeTarget: ActiveTarget;
  typingUsernames: string[];
  onSendMessage: (message: string, file?: File | null) => Promise<boolean>;
  onTypingChange: (isTyping: boolean) => void;
}

const MAX_MESSAGE_LENGTH = 2000;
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
  endpoint,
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
    if (!file) {
      return;
    }
    setFileError(null);

    if (!ALLOWED_TYPES.has(file.type)) {
      setFileError("Only PNG, JPEG, WEBP, and GIF images are allowed.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setFileError("Image must be 5 MB or smaller.");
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

    if (!isConnected) {
      return;
    }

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
    if (!items) {
      return;
    }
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
    if (!canSend) {
      return;
    }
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

  const targetHint =
    activeTarget.type === "dm"
      ? `Private DM to @${activeTarget.username} (or paste an image)…`
      : `Message #${activeTarget.roomId} (or paste an image)…`;

  const typingText =
    typingUsernames.length === 1
      ? `${typingUsernames[0]} is typing…`
      : typingUsernames.length === 2
        ? `${typingUsernames[0]} and ${typingUsernames[1]} are typing…`
        : typingUsernames.length > 2
          ? `${typingUsernames[0]} and ${typingUsernames.length - 1} others are typing…`
          : null;

  return (
    <form
      onSubmit={handleSubmit}
      className="border-t border-border/80 bg-background/60 p-3 sm:p-4"
    >
      <div className="mb-1.5 min-h-4 px-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
        {typingText && (
          <span className="inline-flex items-center gap-1.5 animate-pulse">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            {typingText}
          </span>
        )}
      </div>

      {fileError && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-700 dark:text-rose-300">
          <span>{fileError}</span>
          <button
            type="button"
            onClick={() => setFileError(null)}
            aria-label="Dismiss image error"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {selectedFile && previewUrl && (
        <div className="mb-2.5 flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-card/80 p-2">
          <div className="flex min-w-0 items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt={selectedFile.name}
              className="size-12 shrink-0 rounded-lg border border-border/60 object-cover"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-medium">{selectedFile.name}</p>
              <p className="font-mono text-[11px] text-muted-foreground">
                {formatBytes(selectedFile.size)} · Direct S3/MinIO upload
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={isSending}
            onClick={clearSelectedFile}
            aria-label="Remove image"
          >
            <X className="size-3.5" />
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
          title="Attach image (max 5 MB)"
          aria-label="Attach image"
          className="h-11 w-11 shrink-0 rounded-xl"
        >
          <ImagePlus className="size-4" />
        </Button>

        <Textarea
          value={draft}
          onChange={(event) => handleChange(event.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          maxLength={MAX_MESSAGE_LENGTH}
          rows={1}
          disabled={!isConnected || isSending}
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
          {isSending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Send className="size-4" />
          )}
          <span className="hidden sm:inline">
            {isSending ? "Uploading…" : "Send"}
          </span>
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
