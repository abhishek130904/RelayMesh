"use client";

import {
  ChevronUp,
  Hash,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Settings,
  X,
} from "lucide-react";
import { cn } from "cn";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dropdown } from "@/components/ui/dropdown";
import type {
  ActiveTarget,
  DmConversationSummary,
  PublicUser,
} from "@/types/chat";

interface WorkspaceSidebarProps {
  user: PublicUser;
  rooms: string[];
  dms: DmConversationSummary[];
  activeTarget: ActiveTarget;
  unreadByKey: Record<string, number>;
  onlineUserIds: Set<string>;
  onSelectTarget: (target: ActiveTarget) => void;
  onOpenNewRoom: () => void;
  onOpenFindPeople: () => void;
  onOpenSettings: () => void;
  onSignOut: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

export function WorkspaceSidebar({
  user,
  rooms,
  dms,
  activeTarget,
  unreadByKey,
  onlineUserIds,
  onSelectTarget,
  onOpenNewRoom,
  onOpenFindPeople,
  onOpenSettings,
  onSignOut,
  mobileOpen = false,
  onCloseMobile,
}: WorkspaceSidebarProps) {
  const content = (
    <div className="flex h-full w-64 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-sidebar-border px-3">
        <div className="flex items-center gap-2 font-semibold tracking-tight">
          <span className="flex size-5 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <MessageSquare className="size-3" strokeWidth={1.75} />
          </span>
          <span className="text-sm">RelayChat</span>
        </div>
        {onCloseMobile && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="md:hidden"
          >
            <X className="size-4" strokeWidth={1.5} />
          </Button>
        )}
      </div>

      <div className="px-2.5 pt-2.5 pb-1.5">
        <button
          type="button"
          onClick={onOpenFindPeople}
          className="flex h-8 w-full items-center gap-2 rounded-md border border-border bg-background px-2.5 text-[13px] text-muted-foreground transition-colors hover:border-input hover:text-foreground"
        >
          <Search className="size-3.5 shrink-0" strokeWidth={1.5} />
          <span className="flex-1 truncate text-left">Find people…</span>
          <kbd className="hidden rounded border border-border bg-muted px-1 font-mono text-[10px] sm:inline">
            Ctrl K
          </kbd>
        </button>
      </div>

      <nav
        aria-label="Workspace conversations"
        className="flex-1 overflow-y-auto px-2 py-2 space-y-5"
      >
        <section>
          <div className="mb-1 flex items-center justify-between px-2">
            <h2 className="text-[12px] font-medium text-muted-foreground">
              Rooms
            </h2>
            <button
              type="button"
              onClick={onOpenNewRoom}
              aria-label="New room"
              className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[12px] font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            >
              <Plus className="size-3.5" strokeWidth={1.5} />
              <span>New</span>
            </button>
          </div>
          <ul className="space-y-0.5">
            {rooms.map((roomId) => {
              const isActive =
                activeTarget.type === "room" && activeTarget.roomId === roomId;
              const unread = unreadByKey[`room:${roomId}`] || 0;
              return (
                <li key={roomId}>
                  <button
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => {
                      onSelectTarget({ type: "room", roomId });
                      onCloseMobile?.();
                    }}
                    className={cn(
                      "flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] transition-colors",
                      isActive
                        ? "bg-accent-soft font-medium text-accent-soft-foreground"
                        : "text-foreground/85 hover:bg-sidebar-accent hover:text-foreground"
                    )}
                  >
                    <Hash
                      className="size-3.5 shrink-0 opacity-75"
                      strokeWidth={1.5}
                    />
                    <span className="min-w-0 flex-1 truncate text-left">
                      {roomId}
                    </span>
                    {unread > 0 && !isActive && (
                      <Badge variant="solid" className="h-4 min-w-4 px-1.5 text-[11px]">
                        {unread > 99 ? "99+" : unread}
                      </Badge>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section>
          <div className="mb-1 flex items-center justify-between px-2">
            <h2 className="text-[12px] font-medium text-muted-foreground">
              Direct messages
            </h2>
            <button
              type="button"
              onClick={onOpenFindPeople}
              aria-label="Start direct message"
              className="rounded p-0.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            >
              <Plus className="size-3.5" strokeWidth={1.5} />
            </button>
          </div>
          {dms.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">
              No direct messages yet. Use{" "}
              <button
                type="button"
                onClick={onOpenFindPeople}
                className="font-medium text-foreground underline underline-offset-2"
              >
                Find people
              </button>{" "}
              to start one.
            </p>
          ) : (
            <ul className="space-y-0.5">
              {dms.map((dm) => {
                const isActive =
                  activeTarget.type === "dm" &&
                  activeTarget.userId === dm.peerUserId;
                const unread = unreadByKey[`dm:${dm.peerUserId}`] || 0;
                const isOnline = onlineUserIds.has(dm.peerUserId);

                return (
                  <li key={dm.peerUserId}>
                    <button
                      type="button"
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => {
                        onSelectTarget({
                          type: "dm",
                          userId: dm.peerUserId,
                          username: dm.peerUsername,
                          displayName: dm.peerDisplayName,
                        });
                        onCloseMobile?.();
                      }}
                      className={cn(
                        "flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] transition-colors",
                        isActive
                          ? "bg-accent-soft font-medium text-accent-soft-foreground"
                          : "text-foreground/85 hover:bg-sidebar-accent hover:text-foreground"
                      )}
                    >
                      <Avatar
                        name={dm.peerDisplayName}
                        seed={dm.peerUserId}
                        size="xs"
                        online={isOnline}
                      />
                      <span className="min-w-0 flex-1 truncate text-left">
                        {dm.peerDisplayName}
                      </span>
                      {unread > 0 && !isActive && (
                        <Badge variant="solid" className="h-4 min-w-4 px-1.5 text-[11px]">
                          {unread > 99 ? "99+" : unread}
                        </Badge>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </nav>

      <div className="shrink-0 border-t border-sidebar-border p-2">
        <Dropdown
          align="left"
          side="top"
          header={
            <div className="min-w-0">
              <p className="truncate text-[13px] font-medium text-foreground">
                {user.displayName}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                @{user.username}
                {user.isGuest ? " · Guest" : ""}
              </p>
            </div>
          }
          items={[
            {
              label: "Settings",
              icon: <Settings className="size-4" strokeWidth={1.5} />,
              onSelect: onOpenSettings,
            },
            {
              label: "Sign out",
              icon: <LogOut className="size-4" strokeWidth={1.5} />,
              destructive: true,
              onSelect: onSignOut,
            },
          ]}
          trigger={({ toggle }) => (
            <button
              type="button"
              onClick={toggle}
              aria-label="User menu"
              className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-sidebar-accent"
            >
              <Avatar
                name={user.displayName}
                seed={user.userId}
                size="sm"
                online
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-foreground">
                  {user.displayName}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {user.isGuest ? "Guest session" : `@${user.username}`}
                </p>
              </div>
              <ChevronUp
                className="size-3.5 shrink-0 text-muted-foreground"
                strokeWidth={1.5}
              />
            </button>
          )}
        />
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden h-full shrink-0 md:block">{content}</aside>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation drawer"
        >
          <div
            className="fixed inset-0 bg-black/40"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
