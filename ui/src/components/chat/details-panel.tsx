"use client";

import { Hash, Lock, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActiveTarget, OnlineUser, PublicUser } from "@/types/chat";

interface DetailsPanelProps {
  open: boolean;
  onClose: () => void;
  activeTarget: ActiveTarget;
  currentUser: PublicUser;
  onlineUsers: OnlineUser[];
  onStartDm: (user: { userId: string; username: string }) => void;
}

export function DetailsPanel({
  open,
  onClose,
  activeTarget,
  currentUser,
  onlineUsers,
  onStartDm,
}: DetailsPanelProps) {
  if (!open) {
    return null;
  }

  const peerOnline =
    activeTarget.type === "dm" &&
    onlineUsers.some((u) => u.userId === activeTarget.userId);

  return (
    <aside
      aria-label="Conversation details"
      className="flex h-full w-72 max-w-[85vw] shrink-0 flex-col border-l border-border bg-sidebar max-md:fixed max-md:inset-y-12 max-md:right-0 max-md:z-30 max-md:shadow-md"
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
        <h2 className="text-[13px] font-semibold">Details</h2>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label="Close details panel"
        >
          <X className="size-4" strokeWidth={1.5} />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {activeTarget.type === "room" ? (
          <>
            <div>
              <div className="flex items-center gap-2">
                <Hash className="size-4 text-muted-foreground" strokeWidth={1.5} />
                <h3 className="text-sm font-semibold">{activeTarget.roomId}</h3>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                Shared room accessible to everyone in the workspace. Message
                history persists across reloads.
              </p>
            </div>

            <div className="border-t border-border pt-4">
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-medium text-muted-foreground">
                  Online now
                </h4>
                <Badge variant="outline">{onlineUsers.length}</Badge>
              </div>
              {onlineUsers.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No members currently connected.
                </p>
              ) : (
                <ul className="space-y-1">
                  {onlineUsers.map((member) => {
                    const isSelf = member.userId === currentUser.userId;
                    return (
                      <li
                        key={member.userId}
                        className="flex items-center gap-2 rounded-md px-1.5 py-1.5 hover:bg-sidebar-accent"
                      >
                        <Avatar
                          name={member.username}
                          seed={member.userId}
                          size="xs"
                          online
                        />
                        <span className="min-w-0 flex-1 truncate text-[13px]">
                          {isSelf ? currentUser.displayName : member.username}
                          {isSelf && (
                            <span className="ml-1 text-xs text-muted-foreground">
                              (you)
                            </span>
                          )}
                        </span>
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() =>
                              onStartDm({
                                userId: member.userId,
                                username: member.username,
                              })
                            }
                            className="text-xs font-medium text-primary-text hover:underline"
                          >
                            Message
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <Avatar
                name={activeTarget.displayName || activeTarget.username}
                seed={activeTarget.userId}
                size="lg"
                online={peerOnline}
              />
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold">
                  {activeTarget.displayName || activeTarget.username}
                </h3>
                <p className="truncate text-xs text-muted-foreground">
                  @{activeTarget.username}
                </p>
              </div>
            </div>

            <div className="rounded-md border border-border bg-card p-3 text-[13px]">
              <div className="flex items-center gap-2 font-medium">
                <Lock className="size-3.5 text-muted-foreground" strokeWidth={1.5} />
                <span>Direct message</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Private between you and @{activeTarget.username}. Status:{" "}
                <span className="font-medium text-foreground">
                  {peerOnline ? "Online" : "Offline"}
                </span>
                .
              </p>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
