import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, Folder, FolderPlus, Plus, Settings2, Share2, ThumbsDown, ThumbsUp, Link2, Pencil, Trash2, User } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { promptDialog } from "@/components/studio/studio-dialogs";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type ChatUser = { id: string; email?: string };
type ChatMessage = { id: string; role: string; content: string };
type WorkspaceContext = { customInstructions: string; memoryNotes: string; projectInstructions: string; responseStyle: string };
type Project = { id: string; name: string; instructions: string };
type FolderRow = { id: string; name: string; color: string };
type ShareRow = { id: string; token: string; title: string; created_at: string; revoked_at: string | null };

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
  const [memoryNotes, setMemoryNotes] = useState("");
  const [memoryDraft, setMemoryDraft] = useState("");
  const [responseStyle, setResponseStyle] = useState("balanced");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [projectSettingsOpen, setProjectSettingsOpen] = useState(false);
  const [projectNameDraft, setProjectNameDraft] = useState("");
  const [projectInstructionsDraft, setProjectInstructionsDraft] = useState("");
  const [shareManagerOpen, setShareManagerOpen] = useState(false);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [instructionsDraft, setInstructionsDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  const selectedProject = useMemo(() => projects.find((item) => item.id === projectId), [projects, projectId]);

  useEffect(() => {
    let active = true;
    if (!user) {
      setProjects([]);
      setFolders([]);
      setShares([]);
      setCustomInstructions("");
      setMemoryNotes("");
      setMemoryDraft("");
      setInstructionsDraft("");
      setResponseStyle("balanced");
      onContextChange({ customInstructions: "", memoryNotes: "", projectInstructions: "", responseStyle: "balanced" });
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    void Promise.all([
      supabase.from("ai_chat_projects").select("id,name,instructions").eq("user_id", user.id).order("updated_at", { ascending: false }),
      supabase.from("ai_chat_folders").select("id,name,color").eq("user_id", user.id).order("name"),
      supabase.from("ai_chat_preferences").select("custom_instructions,memory_notes,response_style").eq("user_id", user.id).maybeSingle(),
      supabase.from("ai_chat_shares").select("id,token,title,created_at,revoked_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(30),
    ]).then(([projectResult, folderResult, preferenceResult, sharesResult]) => {
      if (!active) return;
      if (projectResult.error || folderResult.error || preferenceResult.error || sharesResult.error) {
        toast.error("Some chat workspace settings could not be loaded.");
      }
      const nextProjects = (projectResult.data ?? []) as Project[];
      const nextInstructions = preferenceResult.data?.custom_instructions ?? "";
      const nextMemory = preferenceResult.data?.memory_notes ?? "";
      const nextStyle = preferenceResult.data?.response_style ?? "balanced";
      setProjects(nextProjects);
      setFolders((folderResult.data ?? []) as FolderRow[]);
      setShares((sharesResult.data ?? []) as ShareRow[]);
      setCustomInstructions(nextInstructions);
      setMemoryNotes(nextMemory);
      setMemoryDraft(nextMemory);
      setInstructionsDraft(nextInstructions);
      setResponseStyle(nextStyle);
      onContextChange({ customInstructions: nextInstructions, memoryNotes: nextMemory, projectInstructions: "", responseStyle: nextStyle });
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user?.id, onContextChange]);

  useEffect(() => {
    if (!user || !threadId) {
      setProjectId("");
      setFolderId("");
      onContextChange({ customInstructions, memoryNotes, projectInstructions: "", responseStyle });
      return;
    }
    if (loading) return;
    let active = true;
    void supabase.from("ai_chat_thread_metadata").select("project_id,folder_id").eq("user_id", user.id).eq("thread_id", threadId).maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) { toast.error("Could not load this conversation's project and folder."); return; }
        const nextProjectId = data?.project_id ?? "";
        setProjectId(nextProjectId);
        setFolderId(data?.folder_id ?? "");
        const activeProject = projects.find((item) => item.id === nextProjectId);
        onContextChange({ customInstructions, memoryNotes, projectInstructions: activeProject?.instructions ?? "", responseStyle });
      });
    return () => { active = false; };
  }, [user?.id, threadId, projects, customInstructions, memoryNotes, responseStyle, loading, onContextChange]);

  const updateContext = (nextProjectId: string, nextInstructions = customInstructions, nextStyle = responseStyle, nextMemory = memoryNotes) => {
    const project = projects.find((item) => item.id === nextProjectId);
    onContextChange({ customInstructions: nextInstructions, memoryNotes: nextMemory, projectInstructions: project?.instructions ?? "", responseStyle: nextStyle });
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
    const name = await promptDialog({ title: "New project", action: "Create", field: { label: "Project name", maxLength: 80 } });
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
    const name = await promptDialog({ title: "New folder", action: "Create", field: { label: "Folder name", maxLength: 64 } });
    if (!name?.trim()) return;
    const { data, error } = await supabase.from("ai_chat_folders").insert({ user_id: user.id, name: name.trim().slice(0, 64) }).select("id,name,color").single();
    if (error || !data) { toast.error(error?.message ?? "Could not create folder."); return; }
    setFolders((current) => [...current, data as FolderRow].sort((a, b) => a.name.localeCompare(b.name)));
    setFolderId(data.id);
    await saveAssignment(projectId, data.id);
    toast.success("Folder created.");
  };

  const saveProjectSettings = async () => {
    if (!user || !selectedProject) return;
    const name = projectNameDraft.trim().slice(0, 80);
    const instructions = projectInstructionsDraft.trim().slice(0, 8000);
    if (!name) { toast.error("Give this project a name."); return; }
    const { error } = await supabase.from("ai_chat_projects").update({ name, instructions, updated_at: new Date().toISOString() }).eq("id", selectedProject.id).eq("user_id", user.id);
    if (error) { toast.error("Could not update this project."); return; }
    const nextProjects = projects.map((item) => item.id === selectedProject.id ? { ...item, name, instructions } : item);
    setProjects(nextProjects);
    onContextChange({ customInstructions, memoryNotes, projectInstructions: instructions, responseStyle });
    setProjectSettingsOpen(false);
    toast.success("Project context saved.");
  };

  const savePreferences = async () => {
    if (!user) return;
    setSaving(true);
    const { error } = await supabase.from("ai_chat_preferences").upsert({
      user_id: user.id, custom_instructions: instructionsDraft.trim().slice(0, 8000),
      memory_notes: memoryDraft.trim().slice(0, 8000), response_style: responseStyle, updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    setSaving(false);
    if (error) { toast.error("Could not save your chat preferences."); return; }
    setCustomInstructions(instructionsDraft.trim());
    setMemoryNotes(memoryDraft.trim());
    updateContext(projectId, instructionsDraft.trim(), responseStyle, memoryDraft.trim());
    setSettingsOpen(false);
    toast.success("Chat preferences saved.");
  };

  const revokeShare = async (shareId: string) => {
    if (!user) return;
    const { error } = await supabase.from("ai_chat_shares").update({ revoked_at: new Date().toISOString() }).eq("id", shareId).eq("user_id", user.id);
    if (error) { toast.error("Could not revoke this link."); return; }
    setShares((current) => current.map((item) => item.id === shareId ? { ...item, revoked_at: new Date().toISOString() } : item));
    toast.success("Public link revoked.");
  };

  const shareConversation = async () => {
    if (!user || !threadId || !messages.length) return;
    const safeMessages = messages.filter((item) => item.role === "user" || item.role === "ai").map((item) => ({ role: item.role, content: item.content }));
    const firstPrompt = safeMessages.find((item) => item.role === "user")?.content ?? "Shared conversation";
    const { data, error } = await supabase.from("ai_chat_shares").insert({
      user_id: user.id, thread_id: threadId,
      title: firstPrompt.replace(/\s+/g, " ").slice(0, 120) || "Shared conversation",
      messages: safeMessages,
    }).select("id,token,title,created_at,revoked_at").single();
    if (error || !data?.token) { toast.error("Could not create a public share link."); return; }
    setShares((current) => [data as ShareRow, ...current]);
    const url = window.location.origin + "/chat/share/" + data.token;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Public link copied. Anyone with the link can view this snapshot.");
    } catch {
      await promptDialog({ title: "Copy your public link", action: "Done", field: { label: "Link", defaultValue: url } });
    }
  };

  return (
    <>
      <div className="flex min-h-11 flex-wrap items-center gap-1.5 border-b border-[#1c293a] bg-[#0c1420] px-2 py-1.5 sm:gap-2 sm:px-4 sm:py-2">
        <Select value={projectId || "none"} onValueChange={(value) => {
          const next = value === "none" ? "" : value;
          setProjectId(next); updateContext(next); void saveAssignment(next, folderId);
        }}>
          <SelectTrigger className="h-8 w-[calc((100vw-88px)/2)] min-w-[108px] max-w-[150px] border-[#26364b] bg-[#111b2a] text-[11px] sm:w-[150px] sm:text-xs"><SelectValue placeholder="No project" /></SelectTrigger>
          <SelectContent><SelectItem value="none">No project</SelectItem>{projects.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
        </Select>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" title="Create project" onClick={() => void createProject()} disabled={!user}><Plus className="h-4 w-4" /></Button>
        {selectedProject && <Button type="button" variant="ghost" size="icon" className="h-8 w-8" title="Edit project instructions" onClick={() => { setProjectNameDraft(selectedProject.name); setProjectInstructionsDraft(selectedProject.instructions); setProjectSettingsOpen(true); }}><Pencil className="h-3.5 w-3.5" /></Button>}
        <Select value={folderId || "none"} onValueChange={(value) => {
          const next = value === "none" ? "" : value;
          setFolderId(next); void saveAssignment(projectId, next);
        }}>
          <SelectTrigger className="h-8 w-[calc((100vw-88px)/2)] min-w-[108px] max-w-[145px] border-[#26364b] bg-[#111b2a] text-[11px] sm:w-[145px] sm:text-xs"><SelectValue placeholder="No folder" /></SelectTrigger>
          <SelectContent><SelectItem value="none">No folder</SelectItem>{folders.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
        </Select>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" title="Create folder" onClick={() => void createFolder()} disabled={!user}><FolderPlus className="h-4 w-4" /></Button>
        <div className="ml-0 flex w-full items-center justify-between gap-1 sm:ml-auto sm:w-auto sm:justify-end sm:gap-2">
          <Select value={responseMode} onValueChange={onResponseModeChange}>
            <SelectTrigger className="h-8 w-[138px] max-w-[calc(100%-88px)] border-[#26364b] bg-[#111b2a] text-[11px] sm:text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Auto · Free</SelectItem>
              <SelectItem value="fast">Fast</SelectItem>
              <SelectItem value="balanced">Balanced</SelectItem>
              <SelectItem value="deep">Deep analysis</SelectItem>
            </SelectContent>
          </Select>
          {user && <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-[11px] sm:gap-1.5 sm:text-xs" onClick={() => void shareConversation()} disabled={!messages.length}><Share2 className="h-3.5 w-3.5" /><span className="hidden sm:inline">Share</span></Button>}
          {user && <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Profile and chat settings"><Settings2 className="h-4 w-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{user.email ?? "Your account"}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild><Link to="/dashboard"><User className="h-4 w-4" /> Account dashboard</Link></DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { setInstructionsDraft(customInstructions); setMemoryDraft(memoryNotes); setSettingsOpen(true); }}><Settings2 className="h-4 w-4" /> Personal instructions & style</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setShareManagerOpen(true)}><Link2 className="h-4 w-4" /> Manage public links</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => toast.message("Your saved chats and workspace settings are private to your account.")}><Folder className="h-4 w-4" /> Private workspace</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>}
          {loading && <span className="text-[10px] text-muted-foreground">Syncing…</span>}
        </div>
      </div>
      <Dialog open={projectSettingsOpen} onOpenChange={setProjectSettingsOpen}>
        <DialogContent className="max-w-xl border-[#26364b] bg-[#101a29] text-slate-100">
          <DialogHeader><DialogTitle>Project context</DialogTitle><DialogDescription>Project instructions are included only in conversations assigned to this project.</DialogDescription></DialogHeader>
          <label className="text-sm font-medium">Project name</label>
          <input value={projectNameDraft} onChange={(event) => setProjectNameDraft(event.target.value)} maxLength={80} className="h-10 rounded-md border border-[#26364b] bg-[#0b111b] px-3 text-sm" />
          <label className="text-sm font-medium">Project instructions</label>
          <Textarea value={projectInstructionsDraft} onChange={(event) => setProjectInstructionsDraft(event.target.value)} maxLength={8000} rows={7} placeholder="Describe the project, its goals, terminology, constraints, or preferred tools." className="border-[#26364b] bg-[#0b111b]" />
          <DialogFooter><Button variant="outline" onClick={() => setProjectSettingsOpen(false)}>Cancel</Button><Button onClick={() => void saveProjectSettings()}>Save project</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={shareManagerOpen} onOpenChange={setShareManagerOpen}>
        <DialogContent className="max-w-xl border-[#26364b] bg-[#101a29] text-slate-100">
          <DialogHeader><DialogTitle>Public share links</DialogTitle><DialogDescription>Shared links are read-only snapshots. Revoking a link immediately makes its public page unavailable.</DialogDescription></DialogHeader>
          <div className="max-h-72 space-y-2 overflow-y-auto">
            {shares.length === 0 && <p className="text-sm text-slate-400">You have not created any share links yet.</p>}
            {shares.map((share) => <div key={share.id} className="flex items-center justify-between gap-3 rounded-lg border border-[#26364b] p-3">
              <div className="min-w-0"><p className="truncate text-sm font-medium">{share.title}</p><p className="text-[10px] text-slate-400">{new Date(share.created_at).toLocaleDateString()} · {share.revoked_at ? "Revoked" : "Active"}</p></div>
              <div className="flex shrink-0 items-center gap-1">
                {!share.revoked_at && <Button type="button" size="icon" variant="ghost" title="Copy link" onClick={() => void navigator.clipboard.writeText(window.location.origin + "/chat/share/" + share.token).then(() => toast.success("Link copied")).catch(() => toast.error("Could not copy link"))}><Link2 className="h-4 w-4" /></Button>}
                {!share.revoked_at && <Button type="button" size="icon" variant="ghost" title="Revoke link" onClick={() => void revokeShare(share.id)}><Trash2 className="h-4 w-4 text-rose-400" /></Button>}
              </div>
            </div>)}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShareManagerOpen(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-xl border-[#26364b] bg-[#101a29] text-slate-100">
          <DialogHeader><DialogTitle>Personal chat settings</DialogTitle><DialogDescription>These instructions are private to your account and are added as context to your chats.</DialogDescription></DialogHeader>
          <label className="text-sm font-medium">Custom instructions</label>
          <Textarea value={instructionsDraft} onChange={(event) => setInstructionsDraft(event.target.value)} maxLength={8000} rows={7} placeholder="Tell Expert Intelligence how you prefer answers, what you're working on, or what context to keep in mind." className="border-[#26364b] bg-[#0b111b]" />
          <label className="text-sm font-medium">Saved memory</label>
          <Textarea value={memoryDraft} onChange={(event) => setMemoryDraft(event.target.value)} maxLength={8000} rows={5} placeholder="Add facts, ongoing goals, project details, or preferences you want Expert Intelligence to remember across chats." className="border-[#26364b] bg-[#0b111b]" />
          <p className="text-[11px] text-slate-400">Only you can see or edit these notes. They are included as context in your signed-in chats.</p>
          <div className="flex items-center justify-between gap-3"><label className="text-sm font-medium">Answer style</label><Select value={responseStyle} onValueChange={setResponseStyle}><SelectTrigger className="w-40 border-[#26364b] bg-[#0b111b]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="balanced">Balanced</SelectItem><SelectItem value="concise">Concise</SelectItem><SelectItem value="detailed">Detailed</SelectItem></SelectContent></Select></div>
          <DialogFooter><Button variant="outline" onClick={() => setSettingsOpen(false)}>Cancel</Button><Button onClick={() => void savePreferences()} disabled={saving}>{saving ? "Saving…" : "Save settings"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ChatMessageFeedback({ userId, messageId, threadId }: { userId: string | undefined; messageId: string; threadId: string | undefined }) {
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
