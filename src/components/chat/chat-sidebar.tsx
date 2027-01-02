import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Archive,
  Loader2,
  MoreHorizontal,
  Pencil,
  Pin,
  Search,
  SquarePen,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { dateGroup } from "@/lib/chat-format";

export type ChatThread = {
  threadId: string;
  title: string;
  updatedAt: string;
  messageCount: number;
  isPinned: boolean;
  isArchived: boolean;
  folderId: string | null;
  projectId: string | null;
};

export function ChatSidebar({
  userId,
  threads,
  loading,
  folders,
  activeId,
  answeringId,
  guestCount,
  onOpen,
  onNew,
  onRename,
  onPatch,
  onDelete,
  onImportGuest,
  onClose,
}: {
  userId: string;
  threads: ChatThread[];
  loading: boolean;
  folders: { id: string; name: string }[];
  activeId: string | null;
  answeringId: string | null;
  guestCount: number;
  onOpen: (threadId: string) => void;
  onNew: () => void;
  onRename: (thread: ChatThread) => void;
  onPatch: (threadId: string, patch: { is_pinned?: boolean; is_archived?: boolean }) => void;
  onDelete: (thread: ChatThread) => void;
  onImportGuest: () => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const [folder, setFolder] = useState("all");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (folder !== "all" && !folders.some((item) => item.id === folder)) setFolder("all");
  }, [folder, folders]);

  // Titles match as you type; message text is searched in the database.
  const { data: matches, isFetching: searching } = useQuery({
    queryKey: ["ai-chat-search", userId, query],
    enabled: query.length >= 2,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("search_ai_chats", { p_query: query });
      if (error) throw error;
      return new Map((data ?? []).map((row) => [row.thread_id, row.snippet]));
    },
  });
  const text = search.trim().toLowerCase();
  const visible = useMemo(
    () =>
      threads.filter(
        (thread) =>
          thread.isArchived === archived &&
          (folder === "all" || thread.folderId === folder) &&
          (!text ||
            thread.title.toLowerCase().includes(text) ||
            Boolean(text === query.toLowerCase() && matches?.has(thread.threadId))),
      ),
    [threads, archived, folder, text, query, matches],
  );
  const groups = useMemo(() => {
    const result: { label: string; threads: ChatThread[] }[] = [];
    for (const thread of visible) {
      const label = thread.isPinned ? "Pinned" : dateGroup(thread.updatedAt);
      const last = result.at(-1);
      if (last?.label === label) last.threads.push(thread);
      else result.push({ label, threads: [thread] });
    }
    return result;
  }, [visible]);

  return (
    <aside
      aria-label="Your chats"
      className="absolute inset-y-0 left-0 z-40 flex w-[284px] max-w-[86vw] shrink-0 flex-col border-r border-border bg-card shadow-2xl md:relative md:z-auto md:w-[260px] md:shadow-none"
    >
      <div className="space-y-2 p-3">
        <div className="flex items-center gap-2">
          <Button type="button" className="h-9 flex-1 justify-start gap-2" onClick={onNew}>
            <SquarePen className="h-4 w-4" /> New chat
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-9 w-9 md:hidden"
            aria-label="Close chat list"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="chat-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && search) {
                event.stopPropagation();
                setSearch("");
              }
            }}
            placeholder="Search chats"
            aria-label="Search chats and messages"
            className="h-9 px-8 text-[13px]"
          />
          {searching && (
            <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
          )}
        </div>
        {folders.length > 0 && (
          <Select value={folder} onValueChange={setFolder}>
            <SelectTrigger aria-label="Filter by folder" className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All folders</SelectItem>
              {folders.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {loading && (
          <div className="space-y-2 p-2" role="status" aria-label="Loading chats">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="h-9 animate-pulse rounded-lg bg-secondary/60" />
            ))}
          </div>
        )}
        {!loading && visible.length === 0 && (
          <p className="px-2 py-6 text-center text-xs leading-relaxed text-muted-foreground">
            {text
              ? "No chats match your search."
              : archived
                ? "You have no archived chats."
                : "Your chats will appear here."}
          </p>
        )}
        {groups.map((group) => (
          <section key={group.label} className="mt-2">
            <h2 className="px-2 pb-1 pt-1 text-[11px] font-medium text-muted-foreground">
              {group.label}
            </h2>
            {group.threads.map((thread) => {
              const active = activeId === thread.threadId;
              const snippet =
                text && !thread.title.toLowerCase().includes(text)
                  ? matches?.get(thread.threadId)
                  : undefined;
              return (
                <div
                  key={thread.threadId}
                  className={
                    "group flex items-center rounded-lg " +
                    (active ? "bg-primary/15" : "hover:bg-secondary/60")
                  }
                >
                  <button
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => onOpen(thread.threadId)}
                    onDoubleClick={() => onRename(thread)}
                    title={thread.title}
                    className="min-w-0 flex-1 px-2.5 py-2 text-left"
                  >
                    <span className="flex items-center gap-1.5 text-[13px]">
                      {thread.isPinned && <Pin className="h-3 w-3 shrink-0 text-primary" />}
                      <span className="truncate">{thread.title}</span>
                      {answeringId === thread.threadId && (
                        <Loader2
                          className="h-3 w-3 shrink-0 animate-spin text-primary"
                          aria-label="Answering"
                        />
                      )}
                    </span>
                    {snippet && (
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                        …{snippet.replace(/\s+/g, " ")}
                      </span>
                    )}
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="mr-0.5 h-8 w-8 shrink-0 text-muted-foreground md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:data-[state=open]:opacity-100"
                        aria-label={"Options for " + thread.title}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem onSelect={() => onRename(thread)}>
                        <Pencil className="h-4 w-4" /> Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => onPatch(thread.threadId, { is_pinned: !thread.isPinned })}
                      >
                        <Pin className="h-4 w-4" /> {thread.isPinned ? "Unpin" : "Pin"}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          onPatch(thread.threadId, { is_archived: !thread.isArchived })
                        }
                      >
                        <Archive className="h-4 w-4" />{" "}
                        {thread.isArchived ? "Unarchive" : "Archive"}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onSelect={() => onDelete(thread)}
                      >
                        <Trash2 className="h-4 w-4" /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              );
            })}
          </section>
        ))}
      </nav>
      <div className="space-y-1 border-t border-border p-2">
        {guestCount > 0 && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="h-auto w-full justify-start gap-2 whitespace-normal py-2 text-left text-xs"
            onClick={onImportGuest}
          >
            <Upload className="h-3.5 w-3.5 shrink-0" /> Save your guest chat here ({guestCount}{" "}
            messages)
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={archived}
          className="h-8 w-full justify-start gap-2 text-xs text-muted-foreground"
          onClick={() => setArchived((value) => !value)}
        >
          <Archive className="h-3.5 w-3.5" /> {archived ? "Back to chats" : "Archived chats"}
        </Button>
      </div>
    </aside>
  );
}
