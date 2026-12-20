"use client";

import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";

interface NewRoomModalProps {
  open: boolean;
  onClose: () => void;
  onCreateRoom: (roomId: string) => Promise<{ ok: boolean; error?: string }>;
}

export function NewRoomModal({
  open,
  onClose,
  onCreateRoom,
}: NewRoomModalProps) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = name
      .trim()
      .toLowerCase()
      .replace(/^#+/, "")
      .replace(/\s+/g, "-");

    if (!/^[a-z0-9][a-z0-9-]{1,23}$/.test(normalized)) {
      setError("Use 2–24 lowercase letters, numbers, or hyphens.");
      return;
    }

    setError(null);
    setCreating(true);
    try {
      const res = await onCreateRoom(normalized);
      if (!res.ok) {
        setError(res.error || "Could not create room.");
        return;
      }
      setName("");
      onClose();
    } finally {
      setCreating(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        setName("");
        setError(null);
        onClose();
      }}
      title="Create room"
      description="Shared rooms are visible to everyone signed in to this workspace."
      maxWidthClassName="max-w-sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="new-room-name"
            className="block text-[13px] font-medium"
          >
            Room name
          </label>
          <Input
            id="new-room-name"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="engineering"
            maxLength={24}
          />
          {error && (
            <p className="text-xs text-destructive-soft-foreground">{error}</p>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={creating || !name.trim()}>
            {creating && <Loader2 className="size-3.5 animate-spin" />}
            Create room
          </Button>
        </div>
      </form>
    </Modal>
  );
}
