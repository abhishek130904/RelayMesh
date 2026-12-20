"use client";

import { useState } from "react";
import { Code2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ArchitecturePanel } from "@/components/chat/architecture-panel";
import { ChatRoom } from "@/components/chat/chat-room";

export function WorkspaceShell() {
  const [archOpen, setArchOpen] = useState(false);

  return (
    <ChatRoom
      renderHeaderAction={() => (
        <Button
          type="button"
          variant={archOpen ? "secondary" : "ghost"}
          size="sm"
          aria-pressed={archOpen}
          onClick={() => setArchOpen((prev) => !prev)}
          className="font-mono text-xs"
        >
          <Code2 className="size-3.5" strokeWidth={1.5} />
          <span className="hidden sm:inline">Architecture</span>
        </Button>
      )}
      renderSidePanel={(bridge) =>
        archOpen ? (
          <ArchitecturePanel
            bridge={bridge}
            onClose={() => setArchOpen(false)}
          />
        ) : null
      }
    />
  );
}
