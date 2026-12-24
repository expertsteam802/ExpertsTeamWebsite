import { useEffect, useMemo, useState } from "react";
import { Archive, Check, ChevronDown, Folder, FolderPlus, MessageSquarePlus, PanelTop, Plus, Settings2, Share2, ThumbsDown, ThumbsUp } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type ChatUser = { id: string; email?: string };
type ChatMessage = { id: string; role: string; content: string };
type WorkspaceContext = { customInstructions: string; projectInstructions: string; responseStyle: string };
type Project = { id: string; name: string; instructions: string };
type FolderRow = { id: string; name: string; color: string };

export function ChatWorkspaceControls({
  user, threadId, messages, onContextChange, responseMode, onResponseModeChange,
}: {
  user: ChatUser | null;
  threadId: string | null;
  messages: ChatMessage[];
  onContextChange: (context: WorkspaceContext) => void;
  responseMode: string;
  onResponseModeChange: (mode: string) => void;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [projectId, setProjectId] = useState("");
  const [folderId, setFolderId] = useState("");
  const [customInstructions, setCustomInstructions] = useState("");
  const [responseStyle, setResponseStyle] = useState("balanced");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [instructionsDraft, setInstructionsDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  const selectedProject = useMemo(() => projects.find((item) => item.id === projectId), [projects, projectId]);

  useEffect(() => {
    if (!user) {
      onContextChange({ customInstructions: "", projectInstructions: "", responseStyle: "balanced" });
      return;
    }
    let active = true;
    setLoading(true);
    void Promise.all([
      supabase.from("ai_chat_projects").select("id,name,instructions").eq("user_id", user.id).order("updated_at", { ascending: false }),
      supabase.from("ai_chat_folders").select("id,name,color").eq("user_id", user.id).order("name"),
      supabase.from("ai_chat_preferences").select("custom_instructions,response_style").eq("user_id", user.id).maybeSingle(),
      threadId ? supabase.from("ai_chat_thread_metadata").select("project_id,folder_id").eq("user_id", user.id).eq("thread_id", threadId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    ]).then(([projectResult, folderResult, preferenceResult, metadataResult]) => {
      if (!active) return;
      if (projectResult.error || folderResult.error || preferenceResult.error || metadataResult.error) {
        toast.error("Some chat workspace settings could not be loaded.");
      }
      const nextProjects = (projectResult.data ?? []) as Project[];
      const nextFolders = (folderResult.data ?? []) as FolderRow[];
      const nextInstructions = preferenceResult.data?.custom_instructions ?? "";
      const nextStyle = preferenceResult.data?.response_style ?? "balanced";
      setProjects(nextProjects);
      setFolders(nextFolders);
      setCustomInstructions(nextInstructions);
      setInstructionsDraft(nextInstructions);
      setResponseStyle(nextStyle);
      setProjectId(metadataResult.data?.project_id ?? "");
      setFolderId(metadataResult.data?.folder_id ?? "");
      const activeProject = nextProjects.find((item) => item.id === metadataResult.data?.project_id);
      onContextChange({ customInstructions: nextInstructions, projectInstructions: activeProject?.instructions ?? "", responseStyle: nextStyle });
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user?.id, threadId]);

  const updateContext = (nextProjectId: string, nextInstructions = customInstructions, nextStyle = responseStyle) => {
    const project = projects.find((item) => item.id === nextProjectId);
    onContextChange({ customInstructions: nextInstructions, projectInstructions: project?.instructions ?? "", responseStyle: nextStyle });
  };

  const saveAssignment = async (nextProjectId: string, nextFolderId: string) => {
    if (!user || !threadId) return;
    const { error } = await supabase.from("ai_chat_thread_metadata").upsert({
      user_id: user.id, thread_id: threadId,
      project_id: nextProjectId || null, folder_id: nextFolderId || null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,thread_id" });
    if (error) { toast.error("Could not save this conversation's organization."); return; }
  };

  const createProject = async () => {
    if (!user) return;
    const name = window.prompt("Name this project");
    if (!name?.trim()) return;
    const { data, error } = await supabase.from("ai_chat_projects").insert({ user_id: user.id, name: name.trim().slice(0, 80) }).select("id,name,instructions").single();
    if (error || !data) { toast.error(error?.message ?? "Could not create project."); return; }
    setProjects((current) => [data as Project, ...current]);
    setProjectId(data.id);
    await saveAssignment(data.id, folderId);
    updateContext(data.id);
    toast.success("Project created.");
  };

  const createFolder = async () => {
    if (!user) return;
    const name = window.prompt("Name this folder");
    if (!name?.trim()) return;
    const { data, error } = await supabase.from("ai_chat_folders").insert({ user_id: user.id, name: name.trim().slice(0, 64) }).select("id,name,color").single();
    if (error || !data) { toast.error(error?.message ?? "Could not create folder."); return; }
    setFolders((current) => [...current, data as FolderRow].sort((a, b) => a.name.localeCompare(b.name)));
    setFolderId(data.id);
    await saveAssignment(projectId, data.id);
    toast.success("Folder created.");
  };

  const savePreferences = async () => {
    if (!user) return;
    setSaving(true);
    const { error } = await supabase.from("ai_chat_preferences").upsert({
      user_id: user.id, custom_instructions: instructionsDraft.trim().slice(0, 8000),
      response_style: responseStyle, updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    setSaving(false);
    if (error) { toast.error("Could not save your chat preferences."); return; }
    setCustomInstructions(instructionsDraft.trim());
    updateContext(projectId, instructionsDraft.trim(), responseStyle);
    setSettingsOpen(false);
    toast.success("Chat preferences saved.");
  };

  const shareConversation = async () => {
    if (!user || !threadId || !messages.length) return;
    const safeMessages = messages.filter((item) => item.role === "user" || item.role === "ai").map((item) => ({ role: item.role, content: item.content }));
    const firstPrompt = safeMessages.find((item) => item.role === "user")?.content ?? "Shared conversation";
    const { data, error } = await supabase.from("ai_chat_shares").insert({
      user_id: user.id, thread_id: threadId,
      title: firstPrompt.replace(/\s+/g, " ").slice(0, 120) || "Shared conversation",
      messages: safeMessages,
    }).select("token").single();
    if (error || !data?.token) { toast.error("Could not create a public share link."); return; }
    const url = window.location.origin + "/chat/share/" + data.token;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Public link copied. Anyone with the link can view this snapshot.");
    } catch {
      window.prompt("Copy your public conversation link", url);
    }
  };

  return (
    <>
      <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-[#1c293a] bg-[#0c1420] px-4 py-2">
        <Select value={projectId || "none"} onValueChange={(value) => {
          const next = value === "none" ? "" : value;
          setProjectId(next); updateContext(next); void saveAssignment(next, folderId);
        }}>
          <SelectTrigger className="h-8 w-[150px] border-[#26364b] bg-[#111b2a] text-xs"><SelectValue placeholder="No project" /></SelectTrigger>
          <SelectContent><SelectItem value="none">No project</SelectItem>{projects.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
        </Select>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" title="Create project" onClick={() => void createProject()} disabled={!user}><Plus className="h-4 w-4" /></Button>
        <Select value={folderId || "none"} onValueChange={(value) => {
          const next = value === "none" ? "" : value;
          setFolderId(next); void saveAssignment(projectId, next);
        }}>
          <SelectTrigger className="h-8 w-[145px] border-[#26364b] bg-[#111b2a] text-xs"><SelectValue placeholder="No folder" /></SelectTrigger>
          <SelectContent><SelectItem value="none">No folder</SelectItem>{folders.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
        </Select>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" title="Create folder" onClick={() => void createFolder()} disabled={!user}><FolderPlus className="h-4 w-4" /></Button>
        <div className="ml-auto flex items-center gap-2">
          <Select value={responseMode} onValueChange={onResponseModeChange}>
            <SelectTrigger className="h-8 w-[138px] border-[#26364b] bg-[#111b2a] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Auto · Free</SelectItem>
              <SelectItem value="fast">Fast</SelectItem>
              <SelectItem value="balanced">Balanced</SelectItem>
              <SelectItem value="deep">Deep analysis</SelectItem>
            </SelectContent>
          </Select>
          {user && <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs" onClick={() => void shareConversation()} disabled={!messages.length}><Share2 className="h-3.5 w-3.5" /><span className="hidden sm:inline">Share</span></Button>}
          {user && <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Profile and chat settings"><Settings2 className="h-4 w-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{user.email ?? "Your account"}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => { setInstructionsDraft(customInstructions); setSettingsOpen(true); }}><Settings2 className="h-4 w-4" /> Personal instructions & style</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => toast.message("Your saved chats and workspace settings are private to your account.")}><Folder className="h-4 w-4" /> Private workspace</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>}
          {loading && <span className="text-[10px] text-muted-foreground">Syncing…</span>}
        </div>
      </div>
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-xl border-[#26364b] bg-[#101a29] text-slate-100">
          <DialogHeader><DialogTitle>Personal chat settings</DialogTitle><DialogDescription>These instructions are private to your account and are added as context to your chats.</DialogDescription></DialogHeader>
          <label className="text-sm font-medium">Custom instructions</label>
          <Textarea value={instructionsDraft} onChange={(event) => setInstructionsDraft(event.target.value)} maxLength={8000} rows={7} placeholder="Tell Expert Intelligence how you prefer answers, what you're working on, or what context to keep in mind." className="border-[#26364b] bg-[#0b111b]" />
          <div className="flex items-center justify-between gap-3"><label className="text-sm font-medium">Answer style</label><Select value={responseStyle} onValueChange={setResponseStyle}><SelectTrigger className="w-40 border-[#26364b] bg-[#0b111b]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="balanced">Balanced</SelectItem><SelectItem value="concise">Concise</SelectItem><SelectItem value="detailed">Detailed</SelectItem></SelectContent></Select></div>
          <DialogFooter><Button variant="outline" onClick={() => setSettingsOpen(false)}>Cancel</Button><Button onClick={() => void savePreferences()} disabled={saving}>{saving ? "Saving…" : "Save settings"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ChatMessageFeedback({ userId, messageId, threadId }: { userId?: string; messageId: string; threadId?: string }) {
  const [rating, setRating] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  if (!userId || !threadId) return null;
  const submit = async (nextRating: number) => {
    setBusy(true);
    const { error } = await supabase.from("ai_chat_message_feedback").upsert({
      user_id: userId, message_id: messageId, thread_id: threadId, rating: nextRating,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,message_id" });
    setBusy(false);
    if (error) { toast.error("Could not save feedback."); return; }
    setRating(nextRating);
    toast.success("Thanks for the feedback.");
  };
  return <div className="flex items-center gap-1"><Button type="button" size="icon" variant="ghost" className={`h-7 w-7 ${rating === 1 ? "text-emerald-400" : "text-muted-foreground"}`} title="Helpful response" aria-label="Helpful response" disabled={busy} onClick={() => void submit(1)}><ThumbsUp className="h-3.5 w-3.5" /></Button><Button type="button" size="icon" variant="ghost" className={`h-7 w-7 ${rating === -1 ? "text-rose-400" : "text-muted-foreground"}`} title="Not helpful" aria-label="Not helpful" disabled={busy} onClick={() => void submit(-1)}><ThumbsDown className="h-3.5 w-3.5" /></Button>{rating !== null && <Check className="h-3 w-3 text-emerald-400" />}</div>;
}
