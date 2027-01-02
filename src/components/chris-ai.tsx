import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Download,
  Globe,
  Headphones,
  Home,
  Keyboard,
  Loader2,
  Mic,
  MicOff,
  PanelLeft,
  Paperclip,
  Plus,
  Quote,
  RefreshCw,
  Square,
  SquarePen,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";

import { ChatArtifact, type Artifact } from "@/components/chat/chat-artifact";
import { ChatMarkdown } from "@/components/chat/chat-markdown-view";
import {
  AssistantMark,
  ChatMessage,
  SourceChips,
  type ChatRow,
  type MessageActions,
  type RegenerateStyle,
} from "@/components/chat/chat-message";
import { ChatSidebar, type ChatThread } from "@/components/chat/chat-sidebar";
import { ChatWorkspaceControls } from "@/components/chat-workspace-controls";
import { confirmDialog, promptDialog } from "@/components/studio/studio-dialogs";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/use-auth";
import { useChatVoice } from "@/hooks/use-chat-voice";
import { supabase } from "@/integrations/supabase/client";
import { CHAT_COMMANDS, CHAT_STARTERS, followUps, type ChatCommand } from "@/lib/chat-commands";
import { loadFileForAi, type UploadedFile } from "@/lib/chat-files";
import { chatTitle, joinAttachments, splitAttachments } from "@/lib/chat-format";
import {
  buildChatHistory,
  ChatRequestError,
  readChatStream,
  type ChatErrorCode,
  type ChatSource,
} from "@/lib/chat-stream";

type AnswerMode = "auto" | "fast" | "deep";
type LiveAnswer = {
  threadId: string;
  text: string;
  label: string;
  sources: ChatSource[];
  startedAt: number;
};
type Problem = { threadId: string; message: string; code: ChatErrorCode };

const GUEST_THREAD = "guest";
const GUEST_CREDITS = 15;
const MAX_PROMPT = 24_000;
const LONG_PASTE = 6_000;
const MODES: { id: AnswerMode; label: string; hint: string; icon: typeof Zap }[] = [
  { id: "auto", label: "Auto", hint: "Decides for you", icon: Check },
  { id: "fast", label: "Fast", hint: "Short, direct answers", icon: Zap },
  { id: "deep", label: "Think deeper", hint: "More careful, takes longer", icon: Brain },
];
const NO_MESSAGES: ChatRow[] = [];
const NO_THREADS: ChatThread[] = [];
const NO_FOLDERS: { id: string; name: string }[] = [];

function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeLocal(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* The chat still works for this visit without browser storage. */
  }
}
const draftKey = (threadId: string) => "experts-team:chat-draft:" + threadId;
const GUEST_CHAT_KEY = "experts-team:guest-chat";

function readGuestChat(): ChatRow[] {
  try {
    const rows = JSON.parse(readLocal(GUEST_CHAT_KEY) ?? "[]") as ChatRow[];
    return Array.isArray(rows)
      ? rows.filter(
          (row) =>
            row &&
            typeof row.id === "string" &&
            typeof row.content === "string" &&
            typeof row.created_at === "string",
        )
      : [];
  } catch {
    return [];
  }
}

/** Text files travel inside the message so later questions can still use them. */
function withFiles(text: string, files: UploadedFile[]): string {
  return joinAttachments(
    text,
    files.map((file) => ({
      name: file.name,
      text:
        file.text?.slice(0, 18_000) ??
        (file.mimeType.startsWith("image/")
          ? "[Image shared with this message]"
          : "[Document shared with this message]"),
    })),
  );
}

const welcome = (name: string) => {
  const hour = new Date().getHours();
  const greeting =
    hour < 5 ? "Hello" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return greeting + (name ? ", " + name : "");
};

export function ChrisAiChat() {
  const { user, profile, loading: authLoading } = useAuth();
  const userId = user?.id;
  const queryClient = useQueryClient();

  const [threadId, setThreadId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<UploadedFile[]>([]);
  const [readingFiles, setReadingFiles] = useState(0);
  const [mode, setMode] = useState<AnswerMode>("auto");
  const [searchWeb, setSearchWeb] = useState(false);
  const [chatContext, setChatContext] = useState({
    customInstructions: "",
    memoryNotes: "",
    projectInstructions: "",
    responseStyle: "balanced",
  });
  const [live, setLive] = useState<LiveAnswer | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [unfinishedId, setUnfinishedId] = useState<string | null>(null);
  const [sourcesById, setSourcesById] = useState<Record<string, ChatSource[]>>({});
  const [guestMessages, setGuestMessages] = useState<ChatRow[]>([]);
  const [guestCredits, setGuestCredits] = useState(GUEST_CREDITS);
  const [guestSessionId, setGuestSessionId] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [filePreview, setFilePreview] = useState<{
    name: string;
    text?: string;
    dataUrl?: string;
    mimeType?: string;
  } | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [commandIndex, setCommandIndex] = useState(0);
  const [commandsHidden, setCommandsHidden] = useState(false);
  const [quote, setQuote] = useState<{ text: string; top: number; left: number } | null>(null);

  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  /** Files from this visit, by message, so a repeated answer still sees the picture. */
  const filesByMessageRef = useRef(new Map<string, UploadedFile[]>());

  const activeThread = user ? threadId : GUEST_THREAD;
  const busy = live !== null;

  /* ---------- Saved state ---------- */

  useEffect(() => {
    mountedRef.current = true;
    const savedMode = readLocal("experts-team:chat-mode");
    if (savedMode === "fast" || savedMode === "deep") setMode(savedMode);
    let session = readLocal("experts-team:guest-session") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(session)) {
      session = crypto.randomUUID();
      writeLocal("experts-team:guest-session", session);
    }
    setGuestSessionId(session);
    const credits = readLocal("experts-team:guest-ai-credits:" + session);
    // The free allowance comes back after a day, here as on the server.
    const spentAt = Number(readLocal("experts-team:guest-ai-credits-at") ?? 0);
    if (credits !== null && Date.now() - spentAt < 86_400_000)
      setGuestCredits(Math.max(0, Math.min(GUEST_CREDITS, Number(credits) || 0)));
    setGuestMessages(readGuestChat());
    const media = window.matchMedia("(min-width: 768px)");
    const sync = () =>
      setSidebarOpen(media.matches && readLocal("experts-team:chat-sidebar") !== "closed");
    sync();
    media.addEventListener("change", sync);
    return () => {
      mountedRef.current = false;
      media.removeEventListener("change", sync);
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!userId) {
      setThreadId(null);
      return;
    }
    const key = "experts-team:ai-thread:" + userId;
    const saved = readLocal(key);
    if (saved) {
      setThreadId(saved);
      return;
    }
    let active = true;
    void supabase
      .from("ai_chats")
      .select("thread_id")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (active) setThreadId(data?.thread_id ?? crypto.randomUUID());
      });
    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    if (userId && threadId) writeLocal("experts-team:ai-thread:" + userId, threadId);
  }, [userId, threadId]);

  // Each chat keeps its own unsent text.
  const draftThreadRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeThread || authLoading) return;
    if (draftThreadRef.current !== activeThread) {
      const first = draftThreadRef.current === null;
      draftThreadRef.current = activeThread;
      const saved = readLocal(draftKey(activeThread)) ?? "";
      // Keep what was typed while the page was still loading.
      setInput((current) => (first && current ? current : saved));
      followRef.current = true;
      setQuote(null);
      return;
    }
    writeLocal(draftKey(activeThread), input ? input : null);
  }, [activeThread, input, authLoading]);

  const keepGuest = useCallback((update: (rows: ChatRow[]) => ChatRow[]) => {
    if (!mountedRef.current) {
      writeLocal(GUEST_CHAT_KEY, JSON.stringify(update(readGuestChat()).slice(-60)));
      return;
    }
    setGuestMessages((current) => {
      const next = update(current);
      writeLocal(GUEST_CHAT_KEY, next.length ? JSON.stringify(next.slice(-60)) : null);
      return next;
    });
  }, []);

  /* ---------- Queries ---------- */

  const messagesQuery = useQuery({
    queryKey: ["ai-chats", userId, threadId],
    enabled: Boolean(userId && threadId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ai_chats")
        .select("id, role, content, created_at, thread_id")
        .eq("user_id", userId!)
        .eq("thread_id", threadId!)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as ChatRow[];
    },
  });
  const threadsQuery = useQuery({
    queryKey: ["ai-chat-threads", userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const [rows, metadata] = await Promise.all([
        supabase.rpc("list_ai_chat_threads"),
        supabase
          .from("ai_chat_thread_metadata")
          .select("thread_id, title, is_pinned, is_archived, folder_id, project_id")
          .eq("user_id", userId!),
      ]);
      if (rows.error) throw rows.error;
      if (metadata.error) throw metadata.error;
      const byThread = new Map((metadata.data ?? []).map((row) => [row.thread_id, row]));
      return (rows.data ?? [])
        .map((row): ChatThread => {
          const extra = byThread.get(row.thread_id);
          return {
            threadId: row.thread_id,
            title: extra?.title?.trim() || chatTitle(row.first_message ?? ""),
            updatedAt: row.updated_at,
            messageCount: Number(row.message_count),
            isPinned: extra?.is_pinned ?? false,
            isArchived: extra?.is_archived ?? false,
            folderId: extra?.folder_id ?? null,
            projectId: extra?.project_id ?? null,
          };
        })
        .sort(
          (a, b) =>
            Number(b.isPinned) - Number(a.isPinned) || b.updatedAt.localeCompare(a.updatedAt),
        );
    },
  });
  const { data: folders = NO_FOLDERS } = useQuery({
    queryKey: ["ai-chat-folders", userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ai_chat_folders")
        .select("id,name")
        .eq("user_id", userId!)
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: ratings } = useQuery({
    queryKey: ["ai-chat-feedback", userId, threadId],
    enabled: Boolean(userId && threadId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ai_chat_message_feedback")
        .select("message_id, rating")
        .eq("user_id", userId!)
        .eq("thread_id", threadId!);
      if (error) throw error;
      return Object.fromEntries((data ?? []).map((row) => [row.message_id, row.rating])) as Record<
        string,
        number
      >;
    },
  });
  const threads = threadsQuery.data ?? NO_THREADS;
  const messages = user ? (messagesQuery.data ?? NO_MESSAGES) : guestMessages;
  const currentThread = threads.find((thread) => thread.threadId === threadId);
  const title =
    currentThread?.title ??
    (messages.length
      ? chatTitle(messages.find((message) => message.role === "user")?.content ?? "")
      : "New chat");
  const loadingMessages = Boolean(authLoading || (user && (!threadId || messagesQuery.isPending)));
  const liveHere = live && live.threadId === activeThread ? live : null;
  const problemHere = problem && problem.threadId === activeThread ? problem : null;
  const lastMessage = messages.at(-1);
  const unanswered = !busy && !loadingMessages && lastMessage?.role === "user";
  const guestLimited = !user && !authLoading && guestCredits <= 0;

  // Follow the same account on other tabs and devices.
  useEffect(() => {
    if (!userId) return;
    const refreshThreads = () =>
      void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", userId] });
    const channel = supabase
      .channel("expert-chat:" + userId)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "ai_chat_thread_metadata",
          filter: "user_id=eq." + userId,
        },
        refreshThreads,
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "ai_chats", filter: "user_id=eq." + userId },
        (payload) => {
          const row = payload.new as Partial<ChatRow>;
          const known = queryClient
            .getQueryData<ChatRow[]>(["ai-chats", userId, row.thread_id])
            ?.some((item) => item.id === row.id);
          if (known) return;
          void queryClient.invalidateQueries({ queryKey: ["ai-chats", userId, row.thread_id] });
          refreshThreads();
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, queryClient]);

  /* ---------- Sending and answering ---------- */

  const updateRows = useCallback(
    async (thread: string, update: (rows: ChatRow[]) => ChatRow[]) => {
      if (!userId) {
        keepGuest(update);
        return;
      }
      const key = ["ai-chats", userId, thread];
      // A slower read must not replace what was just added.
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<ChatRow[]>(key, (current) => update(current ?? []));
    },
    [userId, queryClient, keepGuest],
  );

  const voice = useChatVoice({
    getInput: () => input,
    setInput,
    onSend: (prompt) => void sendMessage(prompt, []),
  });

  /** Ask for an answer to the last message of `rows` and save it. */
  async function answer(
    rows: ChatRow[],
    thread: string,
    options: {
      files?: UploadedFile[];
      messageId?: string;
      replaceIds?: string[];
      guidance?: string;
      webSearch?: boolean;
    } = {},
  ) {
    const question = rows.at(-1);
    if (!question || busyRef.current) return;
    busyRef.current = true;
    followRef.current = true;
    setProblem(null);
    setUnfinishedId(null);
    const controller = new AbortController();
    abortRef.current = controller;
    const startedAt = Date.now();
    setLive({ threadId: thread, text: "", label: "Thinking", sources: [], startedAt });
    voice.onAnswerStart();

    let received = "";
    let shown = 0;
    let cutOff = false;
    let sources: ChatSource[] = [];
    let failure: unknown = null;
    // Reveal text smoothly, faster when more is waiting, and all at once in a hidden tab.
    const reveal = window.setInterval(() => {
      if (shown >= received.length) return;
      shown = document.hidden
        ? received.length
        : Math.min(received.length, shown + Math.max(3, Math.ceil((received.length - shown) / 10)));
      const text = received.slice(0, shown);
      setLive((current) => (current ? { ...current, text } : current));
    }, 32);

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (userId) {
        const { data, error } = await supabase.auth.getSession();
        if (error || !data.session?.access_token)
          throw new ChatRequestError("Your session ended. Please sign in again.", "signin");
        headers.Authorization = "Bearer " + data.session.access_token;
      } else headers["X-Guest-Session"] = guestSessionId;

      const files = options.files ?? filesByMessageRef.current.get(question.id) ?? [];
      const typed = files.length
        ? splitAttachments(question.content).text ||
          "Look at the attached files and tell me what matters in them."
        : question.content;
      const response = await fetch("/api/ai/stream", {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          prompt: typed.slice(0, 60_000),
          history: buildChatHistory(rows.slice(0, -1)),
          attachments: files.map(({ name, mimeType, text, dataUrl }) => ({
            name,
            mimeType,
            text,
            dataUrl,
          })),
          ...(options.messageId ? { messageId: options.messageId } : {}),
          responseMode: mode,
          webSearch: options.webSearch ? "on" : "auto",
          ...chatContext,
          customInstructions: [chatContext.customInstructions, options.guidance]
            .filter(Boolean)
            .join("\n\n")
            .slice(-8000),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
          code?: ChatErrorCode;
        };
        throw new ChatRequestError(
          typeof body.error === "string"
            ? body.error
            : response.status === 413
              ? "This message or its files are too large."
              : response.status === 504
                ? "The answer took too long. Please try again."
                : "Expert Intelligence could not answer. Please try again.",
          body.code ?? (response.status === 401 ? "signin" : "unavailable"),
        );
      }
      if (!response.body)
        throw new ChatRequestError("The answer could not be read. Please try again.");
      await readChatStream(response.body, {
        onText: (text) => {
          if (!received)
            setLive((current) => (current ? { ...current, label: "Writing" } : current));
          received += text;
          voice.onAnswerText(text);
        },
        onEvent: (event) => {
          if (event.type === "status")
            setLive((current) =>
              current && !received ? { ...current, label: event.label } : current,
            );
          else if (event.type === "sources") {
            sources = event.sources;
            setLive((current) => (current ? { ...current, sources: event.sources } : current));
          } else cutOff = true;
        },
      });
      // Let the last words appear before the finished message takes over.
      while (shown < received.length && !controller.signal.aborted && mountedRef.current)
        await new Promise((resolve) => window.setTimeout(resolve, 24));
    } catch (error) {
      failure = error;
    }
    window.clearInterval(reveal);
    const stopped = controller.signal.aborted;
    const reply = received.trim();
    if (!failure && !reply && !stopped)
      failure = new ChatRequestError("No answer came back this time. Please try again.");

    // Whatever arrived is kept, also after Stop or a lost connection.
    let problemText: Problem | null = null;
    if (reply && !(options.replaceIds?.length && failure && !stopped)) {
      const row: ChatRow = {
        id: crypto.randomUUID(),
        role: "ai",
        content: reply,
        created_at: new Date().toISOString(),
        thread_id: thread,
      };
      const replaced = new Set(options.replaceIds ?? []);
      await updateRows(thread, (current) => [
        ...current.filter((item) => !replaced.has(item.id)),
        row,
      ]);
      if (sources.length) setSourcesById((current) => ({ ...current, [row.id]: sources }));
      if (cutOff || stopped || failure) setUnfinishedId(row.id);
      if (userId) {
        const { error } = await supabase
          .from("ai_chats")
          .insert({ id: row.id, user_id: userId, thread_id: thread, role: "ai", content: reply });
        if (error)
          problemText = {
            threadId: thread,
            code: "unavailable",
            message: "This answer could not be saved to your account. Copy it if you need it.",
          };
        else if (replaced.size)
          await supabase
            .from("ai_chats")
            .delete()
            .eq("user_id", userId)
            .eq("thread_id", thread)
            .in("id", [...replaced]);
      }
    }
    if (failure && !stopped) {
      const known =
        failure instanceof ChatRequestError
          ? failure
          : new ChatRequestError(
              navigator.onLine
                ? "The connection was lost. Please try again."
                : "You are offline. Reconnect and try again.",
            );
      problemText = { threadId: thread, message: known.message, code: known.code };
      voice.onAnswerFailed();
    } else if (stopped) voice.onAnswerFailed();
    else voice.onAnswerEnd();

    if (!userId) {
      const code = problemText?.code;
      if (code === "guest_limit" || reply) {
        setGuestCredits((current) => {
          const next = code === "guest_limit" ? 0 : Math.max(0, current - 1);
          writeLocal("experts-team:guest-ai-credits:" + guestSessionId, String(next));
          if (current === GUEST_CREDITS || next === 0)
            writeLocal("experts-team:guest-ai-credits-at", String(Date.now()));
          return next;
        });
      }
    } else {
      void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", userId] });
      // The server adds text it extracted from documents to the saved message.
      if (options.messageId && options.files?.length)
        void queryClient.invalidateQueries({ queryKey: ["ai-chats", userId, thread] });
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
    }
    setProblem(problemText);
    setLive(null);
    abortRef.current = null;
    busyRef.current = false;
  }

  async function sendMessage(text: string, files: UploadedFile[]) {
    const prompt = text.trim();
    if ((!prompt && !files.length) || !activeThread) return;
    if (busyRef.current) {
      toast.message("Wait for the current answer, or stop it first.");
      return;
    }
    if (guestLimited) return;
    if (prompt.length > MAX_PROMPT) {
      toast.error("This message is too long. Attach it as a text file instead.");
      return;
    }
    const thread = activeThread;
    const row: ChatRow = {
      id: crypto.randomUUID(),
      role: "user",
      content: withFiles(prompt, files),
      created_at: new Date().toISOString(),
      thread_id: thread,
    };
    const rows = [...messages, row];
    const webSearch = searchWeb;
    setInput("");
    setAttachments([]);
    setSearchWeb(false);
    followRef.current = true;
    if (files.length) filesByMessageRef.current.set(row.id, files);
    await updateRows(thread, (current) => [...current, row]);
    if (userId) {
      const { error } = await supabase.from("ai_chats").insert({
        id: row.id,
        user_id: userId,
        thread_id: thread,
        role: "user",
        content: row.content,
      });
      if (error) {
        await updateRows(thread, (current) => current.filter((item) => item.id !== row.id));
        setInput((current) => current || text);
        setAttachments((current) => (current.length ? current : files));
        setProblem({
          threadId: thread,
          code: "unavailable",
          message: "Your message could not be sent. Check your connection and try again.",
        });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", userId] });
    }
    await answer(rows, thread, { files, messageId: row.id, webSearch });
  }

  function stop() {
    abortRef.current?.abort();
  }

  async function editMessage(id: string, text: string) {
    const index = messages.findIndex((message) => message.id === id);
    const original = messages[index];
    if (!original || !activeThread || busyRef.current || guestLimited) return;
    const updated = {
      ...original,
      content: joinAttachments(text, splitAttachments(original.content).files),
    };
    const later = messages.slice(index + 1).map((message) => message.id);
    const rows = [...messages.slice(0, index), updated];
    if (userId) {
      const { error } = await supabase
        .from("ai_chats")
        .update({ content: updated.content })
        .eq("id", id)
        .eq("user_id", userId);
      if (error) {
        toast.error("Your edit could not be saved. Please try again.");
        return;
      }
      if (later.length) {
        const { error: removeError } = await supabase
          .from("ai_chats")
          .delete()
          .eq("user_id", userId)
          .eq("thread_id", activeThread)
          .in("id", later);
        if (removeError) {
          toast.error("The older replies could not be replaced. Please try again.");
          void messagesQuery.refetch();
          return;
        }
      }
    }
    await updateRows(activeThread, () => rows);
    await answer(rows, activeThread);
  }

  function regenerate(id: string, style: RegenerateStyle) {
    const index = messages.findIndex((message) => message.id === id);
    let question = index - 1;
    while (question >= 0 && messages[question]?.role !== "user") question -= 1;
    if (question < 0 || !activeThread || guestLimited) return;
    const guidance = {
      again:
        "The previous answer was not what I wanted. Give a fresh answer with a different approach.",
      shorter: "For this answer: make it much shorter, only the essentials.",
      longer: "For this answer: go into more detail, with examples.",
      search: "",
    }[style];
    void answer(messages.slice(0, question + 1), activeThread, {
      replaceIds: messages.slice(question + 1).map((message) => message.id),
      guidance,
      webSearch: style === "search",
    });
  }

  async function branch(id: string) {
    if (!userId || busyRef.current) return;
    const rows = messages.slice(0, messages.findIndex((message) => message.id === id) + 1);
    if (!rows.length) return;
    const nextThread = crypto.randomUUID();
    // Each copy needs its own time, or the saved order is lost.
    const base = Date.now() - rows.length;
    const copies = rows.map((row, index) => ({
      id: crypto.randomUUID(),
      user_id: userId,
      thread_id: nextThread,
      role: row.role,
      content: row.content,
      created_at: new Date(base + index).toISOString(),
    }));
    const { error } = await supabase.from("ai_chats").insert(copies);
    if (error) {
      toast.error("Could not start a new chat from here.");
      return;
    }
    await supabase.from("ai_chat_thread_metadata").upsert(
      {
        user_id: userId,
        thread_id: nextThread,
        title: (title + " (copy)").slice(0, 120),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,thread_id" },
    );
    queryClient.setQueryData<ChatRow[]>(["ai-chats", userId, nextThread], copies);
    openThread(nextThread);
    void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", userId] });
    toast.success("New chat started from that answer. The original is unchanged.");
  }

  async function rate(id: string, rating: 1 | -1 | 0) {
    if (!userId || !threadId) return;
    const key = ["ai-chat-feedback", userId, threadId];
    const before = queryClient.getQueryData<Record<string, number>>(key);
    queryClient.setQueryData<Record<string, number>>(key, { ...before, [id]: rating });
    const { error } =
      rating === 0
        ? await supabase
            .from("ai_chat_message_feedback")
            .delete()
            .eq("user_id", userId)
            .eq("message_id", id)
        : await supabase.from("ai_chat_message_feedback").upsert(
            {
              user_id: userId,
              message_id: id,
              thread_id: threadId,
              rating,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "user_id,message_id" },
          );
    if (error) {
      queryClient.setQueryData(key, before);
      toast.error("Your rating could not be saved.");
    }
  }

  function buildInDevStudio(code: string, language: string) {
    const description =
      "Turn this " +
      language.toUpperCase() +
      " from my chat into a complete project. Keep its look and behaviour.\n\n```" +
      language +
      "\n" +
      code.slice(0, 20_000) +
      "\n```";
    writeLocal(
      "devstudio.chat-draft",
      JSON.stringify({ name: title === "New chat" ? "" : title.slice(0, 60), description }),
    );
    window.location.assign("/devstudio?draft=chat");
  }

  // One stable object for every message; the functions inside always see current state.
  const latest = useRef({
    editMessage,
    regenerate,
    branch,
    rate,
    buildInDevStudio,
    speak: voice.speak,
  });
  latest.current = { editMessage, regenerate, branch, rate, buildInDevStudio, speak: voice.speak };
  const actions = useMemo<MessageActions>(
    () => ({
      onEdit: (id, text) => void latest.current.editMessage(id, text),
      onRegenerate: (id, style) => latest.current.regenerate(id, style),
      onBranch: (id) => void latest.current.branch(id),
      onSpeak: (id, content) => latest.current.speak(id, content),
      onRate: (id, rating) => void latest.current.rate(id, rating),
      onOpenFile: (file) => setFilePreview(file),
      onPreview: (code, language) => setArtifact({ code, language }),
      onBuild: (code, language) => latest.current.buildInDevStudio(code, language),
    }),
    [],
  );

  /* ---------- Chats ---------- */

  function closeSidebarOnPhone() {
    if (!window.matchMedia("(min-width: 768px)").matches) setSidebarOpen(false);
  }
  function openThread(id: string) {
    setThreadId(id);
    setAttachments([]);
    closeSidebarOnPhone();
  }
  async function newChat() {
    if (user) {
      if (messages.length || !threadId) openThread(crypto.randomUUID());
      closeSidebarOnPhone();
    } else if (messages.length) {
      if (busyRef.current) return;
      if (
        !(await confirmDialog({
          title: "Start a new chat?",
          description:
            "Guests have one chat at a time, so this one will be removed. Sign in to keep all your chats.",
          action: "Start new",
        }))
      )
        return;
      keepGuest(() => []);
      setProblem(null);
    }
    composerRef.current?.focus();
  }
  async function patchThread(
    id: string,
    patch: { title?: string; is_pinned?: boolean; is_archived?: boolean },
  ) {
    if (!userId) return;
    const { error } = await supabase
      .from("ai_chat_thread_metadata")
      .upsert(
        { user_id: userId, thread_id: id, ...patch, updated_at: new Date().toISOString() },
        { onConflict: "user_id,thread_id" },
      );
    if (error) toast.error("This chat could not be updated.");
    else void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", userId] });
  }
  async function renameThread(id: string, current: string) {
    const next = await promptDialog({
      title: "Rename chat",
      action: "Save",
      field: { label: "Name", defaultValue: current, maxLength: 120 },
    });
    if (next?.trim()) await patchThread(id, { title: next.trim().slice(0, 120) });
  }
  async function removeThread(id: string, name: string) {
    if (!userId) {
      if (
        await confirmDialog({
          title: "Clear this chat?",
          description: "This cannot be undone.",
          action: "Clear",
          danger: true,
        })
      ) {
        stop();
        keepGuest(() => []);
        setProblem(null);
      }
      return;
    }
    if (
      !(await confirmDialog({
        title: "Delete “" + name + "”?",
        description: "Every message in this chat is removed. This cannot be undone.",
        action: "Delete",
        danger: true,
      }))
    )
      return;
    if (live?.threadId === id) {
      toast.message("Stop the answer first, then delete the chat.");
      return;
    }
    const [rows, metadata] = await Promise.all([
      supabase.from("ai_chats").delete().eq("user_id", userId).eq("thread_id", id),
      supabase.from("ai_chat_thread_metadata").delete().eq("user_id", userId).eq("thread_id", id),
    ]);
    if (rows.error || metadata.error) {
      toast.error("This chat could not be deleted.");
      return;
    }
    queryClient.removeQueries({ queryKey: ["ai-chats", userId, id] });
    writeLocal(draftKey(id), null);
    if (id === threadId) setThreadId(crypto.randomUUID());
    void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", userId] });
    toast.success("Chat deleted");
  }
  async function importGuestChat() {
    if (!userId || !guestMessages.length) return;
    const nextThread = crypto.randomUUID();
    const base = Date.now() - guestMessages.length;
    const rows = guestMessages.map((row, index) => ({
      id: crypto.randomUUID(),
      user_id: userId,
      thread_id: nextThread,
      role: row.role === "user" ? "user" : "ai",
      content: row.content,
      created_at: new Date(base + index).toISOString(),
    }));
    const { error } = await supabase.from("ai_chats").insert(rows);
    if (error) {
      toast.error("Your guest chat could not be saved. It is still here.");
      return;
    }
    keepGuest(() => []);
    openThread(nextThread);
    void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", userId] });
    toast.success("Guest chat saved to your account");
  }

  const conversationText = () =>
    messages
      .map(
        (message) =>
          (message.role === "user" ? "## You" : "## Expert Intelligence") +
          "\n\n" +
          (message.role === "user" ? splitAttachments(message.content).text : message.content),
      )
      .join("\n\n---\n\n");
  function exportChat() {
    const url = URL.createObjectURL(
      new Blob(["# " + title + "\n\n" + conversationText()], {
        type: "text/markdown;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download =
      (title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 50) || "chat") + ".md";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ---------- Box ---------- */

  async function addFiles(list: FileList | File[] | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const room = 5 - attachments.length;
    if (files.length > room)
      toast.message(
        room > 0
          ? "You can attach 5 files at most. The first " + room + " were added."
          : "You can attach 5 files at most.",
      );
    const accepted = files.slice(0, Math.max(0, room));
    if (!user && accepted.some((file) => file.type.startsWith("image/"))) {
      toast.message("Sign in to ask about images.");
      return;
    }
    setReadingFiles((count) => count + accepted.length);
    for (const file of accepted) {
      try {
        const loaded = await loadFileForAi(file);
        setAttachments((current) => {
          const size = (item: UploadedFile) => item.dataUrl?.length ?? item.text?.length ?? 0;
          if (current.reduce((total, item) => total + size(item), 0) + size(loaded) > 4_200_000) {
            toast.error(file.name + " does not fit. Files can be 4 MB together.");
            return current;
          }
          return [...current, loaded];
        });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not read " + file.name + ".");
      } finally {
        setReadingFiles((count) => count - 1);
      }
    }
    composerRef.current?.focus();
  }

  const commandQuery = !commandsHidden && /^\/([a-z]*)$/i.exec(input)?.[1]?.toLowerCase();
  const commands =
    typeof commandQuery === "string"
      ? CHAT_COMMANDS.filter((command) => command.name.startsWith(commandQuery))
      : [];
  useEffect(() => {
    setCommandIndex(0);
    if (!input.startsWith("/")) setCommandsHidden(false);
  }, [input]);

  function fillBox(text: string, search = false) {
    setInput(text);
    if (search) setSearchWeb(true);
    window.requestAnimationFrame(() => {
      const box = composerRef.current;
      box?.focus();
      box?.setSelectionRange(text.length, text.length);
    });
  }
  const pickCommand = (command: ChatCommand) => fillBox(command.text, command.search);
  const canSend = Boolean(
    (input.trim() || attachments.length) && !readingFiles && !guestLimited && !loadingMessages,
  );
  const submit = () => {
    if (canSend) void sendMessage(input, attachments);
  };

  useLayoutEffect(() => {
    const box = composerRef.current;
    if (!box) return;
    box.style.height = "0px";
    box.style.height = Math.min(Math.max(box.scrollHeight, 48), 200) + "px";
  }, [input, guestLimited]);

  /* ---------- Scrolling, shortcuts, quoting ---------- */

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !followRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      element.scrollTop = element.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages, liveHere?.text, liveHere?.label, liveHere?.sources, problemHere, activeThread]);

  function scrollToLatest() {
    followRef.current = true;
    const element = scrollRef.current;
    element?.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  }

  const shortcuts = useRef({ newChat, stop });
  shortcuts.current = { newChat, stop };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing =
        event.target instanceof HTMLElement &&
        Boolean(event.target.closest("input, textarea, [contenteditable=true], [role=dialog]"));
      const command = event.ctrlKey || event.metaKey;
      if (command && event.shiftKey && event.key.toLowerCase() === "o") {
        event.preventDefault();
        void shortcuts.current.newChat();
      } else if (command && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSidebarOpen(true);
        window.setTimeout(() => document.getElementById("chat-search")?.focus(), 30);
      } else if (
        event.key === "Escape" &&
        busyRef.current &&
        !document.querySelector("[role=dialog],[role=menu]")
      )
        shortcuts.current.stop();
      else if (event.key === "/" && !typing && !command) {
        event.preventDefault();
        composerRef.current?.focus();
      } else if (event.key === "?" && !typing) setShortcutsOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Selecting part of an answer offers to ask about just that part.
  useEffect(() => {
    const onSelect = () => {
      const selection = window.getSelection();
      const text = selection?.toString().trim() ?? "";
      const start =
        selection?.anchorNode instanceof Element
          ? selection.anchorNode
          : selection?.anchorNode?.parentElement;
      if (!selection?.rangeCount || text.length < 3 || !start?.closest("[data-chat-answer]")) {
        setQuote(null);
        return;
      }
      const box = selection.getRangeAt(0).getBoundingClientRect();
      setQuote({
        text: text.slice(0, 1500),
        top: Math.min(box.bottom + 8, window.innerHeight - 60),
        left: Math.min(Math.max(box.left + box.width / 2, 80), window.innerWidth - 80),
      });
    };
    let timer = 0;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(onSelect, 180);
    };
    document.addEventListener("selectionchange", later);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", later);
    };
  }, []);

  const signInUrl = (kind: "signin" | "signup") => "/auth?next=%2Fchat&mode=" + kind;
  const activeMode = MODES.find((item) => item.id === mode) ?? MODES[0]!;
  const firstName = (profile?.display_name || profile?.username || "").split(/\s+/)[0] ?? "";
  const toolButton =
    "h-9 shrink-0 gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground";

  return (
    <div
      className="chat-page relative flex h-full min-h-0 w-full overflow-hidden"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        void addFiles(event.dataTransfer.files);
      }}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-50 grid place-items-center rounded-2xl border-2 border-dashed border-primary bg-background/90 text-center">
          <div>
            <Paperclip className="mx-auto mb-2 h-8 w-8 text-primary" />
            <p className="font-semibold">Drop files to attach them</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Images, text, code, PDF, Word, PowerPoint and Excel
            </p>
          </div>
        </div>
      )}

      {userId && sidebarOpen && (
        <>
          <button
            type="button"
            aria-label="Close chat list"
            className="absolute inset-0 z-30 bg-black/50 md:hidden"
            onClick={() => setSidebarOpen(false)}
          />
          <ChatSidebar
            userId={userId}
            threads={threads}
            loading={threadsQuery.isPending}
            folders={folders}
            activeId={threadId}
            answeringId={live?.threadId ?? null}
            guestCount={guestMessages.length}
            onOpen={openThread}
            onNew={() => void newChat()}
            onRename={(thread) => void renameThread(thread.threadId, thread.title)}
            onPatch={(id, patch) => void patchThread(id, patch)}
            onDelete={(thread) => void removeThread(thread.threadId, thread.title)}
            onImportGuest={() => void importGuestChat()}
            onClose={() => setSidebarOpen(false)}
          />
        </>
      )}

      <div className="flex h-full min-w-0 flex-1 flex-col bg-background/80">
        <header className="flex h-14 shrink-0 items-center gap-1 border-b border-border bg-card/70 px-2 sm:px-3">
          {user && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 shrink-0 text-muted-foreground"
              onClick={() =>
                setSidebarOpen((open) => {
                  if (window.matchMedia("(min-width: 768px)").matches)
                    writeLocal("experts-team:chat-sidebar", open ? "closed" : null);
                  return !open;
                })
              }
              aria-label={sidebarOpen ? "Hide chat list" : "Show chat list"}
              title={sidebarOpen ? "Hide chat list" : "Show chat list"}
            >
              <PanelLeft className="h-4 w-4" />
            </Button>
          )}
          <a
            href="/"
            aria-label="ExpertsTeam home"
            title="ExpertsTeam home"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full"
          >
            <img src="/logo.svg?v=20261228-1" alt="" className="h-7 w-7 object-contain" />
          </a>
          <div className="min-w-0 flex-1 px-1">
            {user && currentThread ? (
              <button
                type="button"
                title="Rename this chat"
                onClick={() => void renameThread(currentThread.threadId, currentThread.title)}
                className="block max-w-full truncate rounded text-left text-sm font-semibold hover:text-primary"
              >
                {title}
              </button>
            ) : (
              <h1 className="truncate text-sm font-semibold">
                {messages.length ? title : "Expert Intelligence"}
              </h1>
            )}
            <p className="truncate text-[11px] text-muted-foreground" role="status">
              {voice.isVoiceMode
                ? voice.isListening
                  ? "Listening to you"
                  : busy
                    ? "Thinking"
                    : voice.isSpeaking
                      ? "Speaking"
                      : "Voice conversation on"
                : !user && !authLoading
                  ? guestCredits +
                    " free " +
                    (guestCredits === 1 ? "message" : "messages") +
                    " left"
                  : messages.length
                    ? "Expert Intelligence"
                    : "Ready when you are"}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="hidden h-9 gap-1.5 px-2 text-xs text-muted-foreground lg:inline-flex"
            onClick={() => window.location.assign("/devstudio")}
          >
            <Code2 className="h-4 w-4" /> DevStudio
          </Button>
          <ChatWorkspaceControls
            user={user ? { id: user.id, email: user.email ?? "" } : null}
            threadId={threadId}
            messages={messages}
            onContextChange={setChatContext}
          >
            <DropdownMenuItem
              disabled={!messages.length}
              onSelect={() =>
                void navigator.clipboard.writeText(conversationText()).then(
                  () => toast.success("Chat copied"),
                  () => toast.error("Could not copy the chat."),
                )
              }
            >
              <Copy className="h-4 w-4" /> Copy whole chat
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!messages.length} onSelect={exportChat}>
              <Download className="h-4 w-4" /> Download as Markdown
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setShortcutsOpen(true)}>
              <Keyboard className="h-4 w-4" /> Keyboard shortcuts
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => window.location.assign("/devstudio")}>
              <Code2 className="h-4 w-4" /> DevStudio
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => window.location.assign("/")}>
              <Home className="h-4 w-4" /> ExpertsTeam home
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={!messages.length || busy}
              className="text-destructive focus:text-destructive"
              onSelect={() => void removeThread(threadId ?? GUEST_THREAD, title)}
            >
              <Trash2 className="h-4 w-4" /> {user ? "Delete this chat" : "Clear this chat"}
            </DropdownMenuItem>
          </ChatWorkspaceControls>
          {!user && !authLoading && (
            <Button
              type="button"
              size="sm"
              className="h-9 px-3 text-xs"
              onClick={() => window.location.assign(signInUrl("signin"))}
            >
              Sign in
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="h-9 w-9 shrink-0"
            onClick={() => void newChat()}
            aria-label="New chat"
            title="New chat"
          >
            <SquarePen className="h-4 w-4" />
          </Button>
        </header>

        <div className="relative min-h-0 flex-1">
          <div
            ref={scrollRef}
            className="h-full overflow-y-auto overscroll-contain"
            onScroll={(event) => {
              const element = event.currentTarget;
              const near = element.scrollHeight - element.scrollTop - element.clientHeight < 120;
              followRef.current = near;
              setAtBottom(near);
              setQuote(null);
            }}
          >
            <div
              className={
                "mx-auto flex w-full max-w-3xl flex-col gap-6 px-3 py-6 sm:px-6" +
                (!messages.length ? " min-h-full justify-center" : "")
              }
            >
              {messagesQuery.isError && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm"
                >
                  <p>Your messages could not be loaded.</p>
                  <Button size="sm" variant="outline" onClick={() => void messagesQuery.refetch()}>
                    Try again
                  </Button>
                </div>
              )}
              {loadingMessages && !messages.length && !messagesQuery.isError && (
                <div role="status" aria-label="Loading messages" className="space-y-4">
                  {[60, 90, 75].map((width) => (
                    <div
                      key={width}
                      className="h-12 animate-pulse rounded-2xl bg-secondary/50"
                      style={{ width: width + "%" }}
                    />
                  ))}
                </div>
              )}

              {!loadingMessages && !messages.length && !messagesQuery.isError && (
                <div>
                  <h2 className="text-balance text-2xl font-semibold sm:text-3xl">
                    {welcome(firstName)}
                  </h2>
                  <p className="mt-1.5 text-muted-foreground">What would you like to do?</p>
                  <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
                    {CHAT_STARTERS.map((item) => (
                      <button
                        key={item.title}
                        type="button"
                        disabled={guestLimited}
                        onClick={() => fillBox(item.text, item.search)}
                        className="group flex items-start gap-3 rounded-2xl border border-border bg-card/70 p-3.5 text-left transition hover:border-primary/50 hover:bg-secondary/50 disabled:opacity-50"
                      >
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                          <item.icon className="h-4 w-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">{item.title}</span>
                          <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-muted-foreground">
                            {item.text}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                  <p className="mt-4 text-xs text-muted-foreground">
                    Type{" "}
                    <kbd className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px]">
                      /
                    </kbd>{" "}
                    for ready-made commands.
                    {!user && (
                      <>
                        {" "}
                        <a
                          className="text-primary underline underline-offset-2"
                          href={signInUrl("signup")}
                        >
                          Create an account
                        </a>{" "}
                        to keep your chats and ask about images.
                      </>
                    )}
                  </p>
                </div>
              )}

              {messages.map((message, index) => (
                <ChatMessage
                  key={message.id}
                  message={message}
                  last={index === messages.length - 1}
                  busy={busy}
                  signedIn={Boolean(user)}
                  speaking={voice.speakingId === message.id}
                  rating={ratings?.[message.id] ?? 0}
                  sources={sourcesById[message.id]}
                  actions={actions}
                />
              ))}

              {liveHere && (
                <article className="flex gap-3" aria-label="Answer in progress" aria-busy="true">
                  <AssistantMark />
                  <div className="min-w-0 flex-1">
                    {!liveHere.text && (
                      <LiveStatus label={liveHere.label} startedAt={liveHere.startedAt} />
                    )}
                    {liveHere.text && (
                      <div className="chat-live">
                        <ChatMarkdown content={liveHere.text} live actions={actions} />
                      </div>
                    )}
                    <SourceChips sources={liveHere.sources} />
                  </div>
                </article>
              )}

              {!busy && unfinishedId && unfinishedId === lastMessage?.id && !problemHere && (
                <div className="flex flex-wrap items-center gap-2 sm:ml-11">
                  <p className="text-xs text-muted-foreground">This answer is not finished.</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={guestLimited}
                    onClick={() => void sendMessage("Continue exactly from where you stopped.", [])}
                  >
                    Continue
                  </Button>
                </div>
              )}

              {(problemHere || unanswered) && (
                <div
                  role={problemHere ? "alert" : "status"}
                  className={
                    "flex flex-wrap items-center gap-3 rounded-xl border p-3 text-sm " +
                    (problemHere
                      ? "border-amber-500/40 bg-amber-500/10"
                      : "border-border bg-card/70")
                  }
                >
                  <p className="min-w-0 flex-1 basis-48">
                    {problemHere?.message ?? "This message has no answer yet."}
                  </p>
                  {problemHere?.code === "guest_limit" || problemHere?.code === "signin" ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => window.location.assign(signInUrl("signin"))}
                    >
                      Sign in
                    </Button>
                  ) : (
                    unanswered &&
                    activeThread && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="gap-1.5"
                        disabled={guestLimited}
                        onClick={() => void answer(messages, activeThread)}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />{" "}
                        {problemHere ? "Try again" : "Answer it"}
                      </Button>
                    )
                  )}
                </div>
              )}

              {!busy &&
                !problemHere &&
                !guestLimited &&
                lastMessage?.role === "ai" &&
                lastMessage.id !== unfinishedId && (
                  <div className="flex flex-wrap gap-2 sm:ml-11" aria-label="Suggested replies">
                    {followUps(lastMessage.content).map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => void sendMessage(item, [])}
                        className="rounded-full border border-border bg-card/60 px-3 py-1.5 text-xs text-muted-foreground transition hover:border-primary/50 hover:text-foreground"
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                )}
            </div>
          </div>
          {!atBottom && messages.length > 0 && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="absolute bottom-3 left-1/2 h-9 -translate-x-1/2 gap-1.5 rounded-full border border-border shadow-lg"
              onClick={scrollToLatest}
            >
              <ArrowDown className="h-4 w-4" /> Latest
            </Button>
          )}
        </div>

        <div className="shrink-0 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1 sm:px-6 sm:pb-4">
          <div className="relative mx-auto w-full max-w-3xl">
            {guestLimited && (
              <div
                role="status"
                className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
              >
                <p>You have used today's free guest messages. Sign in to keep chatting.</p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => window.location.assign(signInUrl("signup"))}
                  >
                    Create account
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => window.location.assign(signInUrl("signin"))}
                  >
                    Sign in
                  </Button>
                </div>
              </div>
            )}
            {commands.length > 0 && (
              <ul
                role="listbox"
                aria-label="Commands"
                id="chat-commands"
                className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-72 overflow-y-auto rounded-2xl border border-border bg-popover p-1.5 shadow-2xl"
              >
                {commands.map((command, index) => (
                  <li
                    key={command.name}
                    id={"chat-command-" + command.name}
                    role="option"
                    aria-selected={index === commandIndex}
                    ref={(element) => {
                      if (index === commandIndex) element?.scrollIntoView({ block: "nearest" });
                    }}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      pickCommand(command);
                    }}
                    onMouseEnter={() => setCommandIndex(index)}
                    className={
                      "flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm " +
                      (index === commandIndex ? "bg-secondary" : "")
                    }
                  >
                    <command.icon className="h-4 w-4 shrink-0 text-primary" />
                    <span className="font-medium">/{command.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{command.hint}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="chat-composer">
              {(attachments.length > 0 || readingFiles > 0) && (
                <div className="flex flex-wrap gap-2 px-3 pt-3">
                  {attachments.map((file, index) => (
                    <span
                      key={index}
                      className="inline-flex max-w-[240px] items-center gap-2 rounded-xl border border-border bg-secondary/60 p-1.5 pr-1 text-xs"
                    >
                      {file.dataUrl && file.mimeType.startsWith("image/") ? (
                        <img
                          src={file.dataUrl}
                          alt=""
                          className="h-8 w-8 rounded-lg object-cover"
                        />
                      ) : (
                        <Paperclip className="ml-1 h-3.5 w-3.5 shrink-0 text-primary" />
                      )}
                      <button
                        type="button"
                        className="truncate hover:text-primary"
                        title="Open"
                        onClick={() => setFilePreview(file)}
                      >
                        {file.name}
                      </button>
                      <button
                        type="button"
                        aria-label={"Remove " + file.name}
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-background hover:text-foreground"
                        onClick={() =>
                          setAttachments((current) => current.filter((_, item) => item !== index))
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ))}
                  {readingFiles > 0 && (
                    <span
                      role="status"
                      className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs text-muted-foreground"
                    >
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading{" "}
                      {readingFiles === 1 ? "file" : readingFiles + " files"}
                    </span>
                  )}
                </div>
              )}
              <textarea
                ref={composerRef}
                value={input}
                rows={1}
                aria-label="Message"
                aria-controls={commands.length ? "chat-commands" : undefined}
                aria-activedescendant={
                  commands[commandIndex] ? "chat-command-" + commands[commandIndex].name : undefined
                }
                placeholder={
                  guestLimited
                    ? "Sign in to keep chatting"
                    : voice.isListening
                      ? "Listening…"
                      : searchWeb
                        ? "What should I look up?"
                        : "Ask anything, or type / for commands"
                }
                disabled={guestLimited}
                onChange={(event) => setInput(event.target.value)}
                onPaste={(event) => {
                  const files = Array.from(event.clipboardData.files);
                  if (files.length) {
                    event.preventDefault();
                    void addFiles(files);
                    return;
                  }
                  const text = event.clipboardData.getData("text/plain");
                  if (text.length > LONG_PASTE) {
                    event.preventDefault();
                    void addFiles([new File([text], "pasted-text.txt", { type: "text/plain" })]);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (commands.length) {
                    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      event.preventDefault();
                      setCommandIndex(
                        (index) =>
                          (index + (event.key === "ArrowDown" ? 1 : commands.length - 1)) %
                          commands.length,
                      );
                      return;
                    }
                    if (event.key === "Enter" || event.key === "Tab") {
                      event.preventDefault();
                      const command = commands[commandIndex] ?? commands[0];
                      if (command) pickCommand(command);
                      return;
                    }
                    if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      setCommandsHidden(true);
                      return;
                    }
                  }
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    submit();
                  }
                  if (event.key === "ArrowUp" && !input) {
                    const mine = [...messages].reverse().find((message) => message.role === "user");
                    if (mine) {
                      event.preventDefault();
                      fillBox(splitAttachments(mine.content).text);
                    }
                  }
                }}
                className="chat-input block w-full resize-none bg-transparent px-4 pb-1 pt-3 text-base leading-6 outline-none placeholder:text-muted-foreground disabled:opacity-60 sm:text-[15px]"
              />
              <div className="flex items-center gap-0.5 px-2 pb-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,.txt,.md,.json,.csv,.js,.ts,.tsx,.jsx,.html,.css,.sql,.yaml,.yml,.xml,.pdf,.docx,.pptx,.xlsx"
                  className="hidden"
                  onChange={(event) => {
                    void addFiles(event.target.files);
                    event.target.value = "";
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0 rounded-full text-muted-foreground"
                  disabled={guestLimited}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Attach files"
                  title="Attach files"
                >
                  <Plus className="h-5 w-5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={searchWeb}
                  className={
                    toolButton +
                    (searchWeb
                      ? " bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary"
                      : "")
                  }
                  onClick={() => setSearchWeb((value) => !value)}
                  aria-label="Search the web for this message"
                  title="Search the web for this message"
                >
                  <Globe className="h-4 w-4" />
                  <span className={searchWeb ? "" : "hidden sm:inline"}>Search</span>
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className={toolButton + (mode === "auto" ? "" : " text-primary")}
                      aria-label={"Answer mode: " + activeMode.label}
                      title="Answer mode"
                    >
                      {mode === "auto" ? (
                        <Brain className="h-4 w-4" />
                      ) : (
                        <activeMode.icon className="h-4 w-4" />
                      )}
                      <span className={mode === "deep" ? "hidden sm:inline" : ""}>
                        {activeMode.label}
                      </span>
                      <ChevronDown className="h-3 w-3" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-60">
                    {MODES.map((item) => (
                      <DropdownMenuItem
                        key={item.id}
                        onSelect={() => {
                          setMode(item.id);
                          writeLocal("experts-team:chat-mode", item.id === "auto" ? null : item.id);
                        }}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm">{item.label}</span>
                          <span className="block text-xs text-muted-foreground">{item.hint}</span>
                        </span>
                        {mode === item.id && <Check className="h-4 w-4 text-primary" />}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <span className="flex-1" />
                {input.length > MAX_PROMPT * 0.8 && (
                  <span
                    className={
                      "px-1 text-[11px] tabular-nums " +
                      (input.length > MAX_PROMPT ? "text-destructive" : "text-muted-foreground")
                    }
                  >
                    {(MAX_PROMPT - input.length).toLocaleString()}
                  </span>
                )}
                {!voice.isVoiceMode && (
                  <Button
                    type="button"
                    variant={voice.isListening ? "destructive" : "ghost"}
                    size="icon"
                    className="h-9 w-9 shrink-0 rounded-full text-muted-foreground"
                    disabled={guestLimited}
                    onClick={() => void voice.startVoiceInput()}
                    aria-label={voice.isListening ? "Stop voice typing" : "Voice typing"}
                    title={voice.isListening ? "Stop voice typing" : "Voice typing"}
                  >
                    {voice.isListening ? (
                      <MicOff className="h-4 w-4 text-destructive-foreground" />
                    ) : (
                      <Mic className="h-4 w-4" />
                    )}
                  </Button>
                )}
                <Button
                  type="button"
                  variant={voice.isVoiceMode ? "destructive" : "ghost"}
                  size="icon"
                  className="h-9 w-9 shrink-0 rounded-full text-muted-foreground"
                  disabled={guestLimited}
                  onClick={() => voice.toggleVoiceMode()}
                  aria-label={voice.isVoiceMode ? "Stop voice conversation" : "Voice conversation"}
                  title={voice.isVoiceMode ? "Stop voice conversation" : "Voice conversation"}
                >
                  {voice.isVoiceMode ? (
                    <X className="h-4 w-4 text-destructive-foreground" />
                  ) : (
                    <Headphones className="h-4 w-4" />
                  )}
                </Button>
                {busy ? (
                  <Button
                    type="button"
                    size="icon"
                    className="ml-1 h-10 w-10 shrink-0 rounded-full"
                    onClick={stop}
                    aria-label="Stop answering"
                    title="Stop answering"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="icon"
                    className="ml-1 h-10 w-10 shrink-0 rounded-full"
                    disabled={!canSend}
                    onClick={submit}
                    aria-label="Send message"
                    title="Send"
                  >
                    <ArrowUp className="h-5 w-5" />
                  </Button>
                )}
              </div>
            </div>
            <p className="mt-1.5 hidden text-center text-[11px] text-muted-foreground/80 sm:block">
              Answers can be wrong. Check anything important.
            </p>
          </div>
        </div>
      </div>

      {quote && (
        <button
          type="button"
          style={{ top: quote.top, left: quote.left }}
          className="fixed z-50 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-popover px-3 py-2 text-xs font-medium shadow-xl hover:bg-secondary"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            const quoted =
              quote.text
                .split("\n")
                .map((line) => "> " + line)
                .join("\n") + "\n\n";
            window.getSelection()?.removeAllRanges();
            setQuote(null);
            fillBox(quoted + input);
          }}
        >
          <Quote className="h-3.5 w-3.5 text-primary" /> Ask about this
        </button>
      )}
      {artifact && (
        <ChatArtifact
          artifact={artifact}
          onClose={() => setArtifact(null)}
          onBuild={buildInDevStudio}
        />
      )}
      <Dialog
        open={filePreview !== null}
        onOpenChange={(open) => {
          if (!open) setFilePreview(null);
        }}
      >
        <DialogContent className="max-h-[85dvh] max-w-3xl overflow-hidden">
          <DialogHeader>
            <DialogTitle className="truncate pr-6">{filePreview?.name}</DialogTitle>
            <DialogDescription>Attached file</DialogDescription>
          </DialogHeader>
          <div className="max-h-[65dvh] overflow-auto rounded-xl border border-border bg-background p-3">
            {filePreview?.dataUrl && filePreview.mimeType?.startsWith("image/") ? (
              <img
                src={filePreview.dataUrl}
                alt={filePreview.name}
                className="mx-auto max-h-[58dvh] max-w-full object-contain"
              />
            ) : filePreview?.text ? (
              <pre className="whitespace-pre-wrap break-words text-xs leading-6">
                {filePreview.text.slice(0, 50_000)}
              </pre>
            ) : (
              <p className="text-sm text-muted-foreground">
                This kind of file has no preview. Its text is read when you send it.
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>On a Mac, use ⌘ instead of Ctrl.</DialogDescription>
          </DialogHeader>
          <dl className="divide-y divide-border text-sm">
            {[
              ["Send", "Enter"],
              ["New line", "Shift + Enter"],
              ["Commands", "/"],
              ["Your last message again", "↑"],
              ["Stop the answer", "Esc"],
              ["New chat", "Ctrl + Shift + O"],
              ["Search chats", "Ctrl + K"],
              ["This list", "?"],
            ].map(([name, keys]) => (
              <div key={name} className="flex items-center justify-between gap-4 py-2">
                <dt>{name}</dt>
                <dd>
                  <kbd className="rounded border border-border bg-secondary px-2 py-0.5 font-mono text-xs">
                    {keys}
                  </kbd>
                </dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** What is happening while no words have arrived yet, with the time it has taken. */
function LiveStatus({ label, startedAt }: { label: string; startedAt: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - startedAt) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return (
    <p role="status" className="flex min-h-9 items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin text-primary" />
      {label}
      {seconds >= 3 && <span className="text-xs tabular-nums">{seconds}s</span>}
    </p>
  );
}
