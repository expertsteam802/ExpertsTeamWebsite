import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Brain, Folder, FolderPlus, Link2, MoreHorizontal, Pencil, Plus, Share2, Trash2, User } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { confirmDialog, promptDialog } from "@/components/studio/studio-dialogs";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { joinAttachments, splitAttachments } from "@/lib/chat-format";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type ChatUser = { id: string; email?: string };
type ChatMessage = { id: string; role: string; content: string };
type WorkspaceContext = { customInstructions: string; memoryNotes: string; projectInstructions: string; responseStyle: string };
type Project = { id: string; name: string; instructions: string };
type FolderRow = { id: string; name: string; color: string };
type ShareRow = { id: string; token: string; title: string; created_at: string; revoked_at: string | null };

export function ChatWorkspaceControls({
  user, threadId, messages, onContextChange, children,
}: {
  user: ChatUser | null;
  threadId: string | null;
  messages: ChatMessage[];
  onContextChange: (context: WorkspaceContext) => void;
  /** Extra items for the page menu. */
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const [projects, setProjects] = useState<Project[]>([]);
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [projectId, setProjectId] = useState("");
  const [folderId, setFolderId] = useState("");
  const [customInstructions, setCustomInstructions] = useState("");
  const [memoryNotes, setMemoryNotes] = useState("");
  const [memoryDraft, setMemoryDraft] = useState("");
  const [responseStyle, setResponseStyle] = useState("balanced");
  const [styleDraft, setStyleDraft] = useState("balanced");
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
    void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", user.id] });
  };

  const removeFolder = async (folder: FolderRow) => {
    if (!user || !(await confirmDialog({ title: "Delete the folder “" + folder.name + "”?", description: "The chats inside it are kept.", action: "Delete folder", danger: true }))) return;
    const cleared = await supabase.from("ai_chat_thread_metadata").update({ folder_id: null }).eq("user_id", user.id).eq("folder_id", folder.id);
    const removed = cleared.error ? cleared : await supabase.from("ai_chat_folders").delete().eq("id", folder.id).eq("user_id", user.id);
    if (removed.error) { toast.error("Could not delete this folder."); return; }
    setFolders((current) => current.filter((item) => item.id !== folder.id));
    if (folderId === folder.id) setFolderId("");
    void queryClient.invalidateQueries({ queryKey: ["ai-chat-folders", user.id] });
    void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", user.id] });
  };

  const removeProject = async () => {
    if (!user || !selectedProject || !(await confirmDialog({ title: "Delete the project “" + selectedProject.name + "”?", description: "Its instructions are removed. The chats inside it are kept.", action: "Delete project", danger: true }))) return;
    const cleared = await supabase.from("ai_chat_thread_metadata").update({ project_id: null }).eq("user_id", user.id).eq("project_id", selectedProject.id);
    const removed = cleared.error ? cleared : await supabase.from("ai_chat_projects").delete().eq("id", selectedProject.id).eq("user_id", user.id);
    if (removed.error) { toast.error("Could not delete this project."); return; }
    setProjects((current) => current.filter((item) => item.id !== selectedProject.id));
    setProjectId("");
    updateContext("");
    void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", user.id] });
  };

  const createProject = async () => {
    if (!user) return;
    const name = await promptDialog({ title: "New project", action: "Create", field: { label: "Project name", maxLength: 80 } });
    if (!name?.trim()) return;
    const { data, error } = await supabase.from("ai_chat_projects").insert({ user_id: user.id, name: name.trim().slice(0, 80) }).select("id,name,instructions").single();
    if (error || !data) { toast.error(error?.message ?? "Could not create project."); return; }
    await saveAssignment(data.id, folderId);
    setProjects((current) => [data as Project, ...current]);
    setProjectId(data.id);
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
    void queryClient.invalidateQueries({ queryKey: ["ai-chat-folders", user.id] });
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
      memory_notes: memoryDraft.trim().slice(0, 8000), response_style: styleDraft, updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    setSaving(false);
    if (error) { toast.error("Could not save your chat preferences."); return; }
    setCustomInstructions(instructionsDraft.trim());
    setMemoryNotes(memoryDraft.trim());
    setResponseStyle(styleDraft);
    updateContext(projectId, instructionsDraft.trim(), styleDraft, memoryDraft.trim());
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
    if (!(await confirmDialog({ title: "Create a public link?", description: "Anyone with the link can read this chat as it is now. You can turn the link off later.", action: "Create link" }))) return;
    const safeMessages = messages.filter((item) => item.role === "user" || item.role === "ai").slice(-500).map((item) => {
      // A public link shows the names of attached files, never their contents.
      const { text, files } = splitAttachments(item.content);
      return { role: item.role, content: item.role === "user" && files.length ? joinAttachments(text, files.map((file) => ({ name: file.name, text: "[File not included in this shared copy]" }))) : item.content };
    });
    const firstPrompt = splitAttachments(safeMessages.find((item) => item.role === "user")?.content ?? "").text || "Shared conversation";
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
      {user && (
        <Popover>
          <PopoverTrigger asChild><Button type="button" variant="ghost" size="sm" className="h-9 max-w-[170px] gap-1.5 px-2 text-xs text-muted-foreground" aria-label="Project and folder" title="Project and folder"><Folder className="h-4 w-4 shrink-0" /><span className="hidden truncate sm:inline">{selectedProject?.name ?? folders.find((item) => item.id === folderId)?.name ?? "Organize"}</span></Button></PopoverTrigger>
          <PopoverContent align="end" className="w-[300px] max-w-[calc(100vw-1rem)] space-y-4">
            <div className="space-y-1.5">
              <p className="text-xs font-medium">Project</p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">Chats in a project share its instructions.</p>
              <div className="flex items-center gap-1">
                <Select value={projectId || "none"} disabled={loading} onValueChange={(value) => {
                  const next = value === "none" ? "" : value;
                  setProjectId(next); updateContext(next); void saveAssignment(next, folderId);
                }}>
                  <SelectTrigger aria-label="Project" className="h-9 min-w-0 flex-1 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="none">No project</SelectItem>{projects.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
                </Select>
                <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label="New project" title="New project" onClick={() => void createProject()}><Plus className="h-4 w-4" /></Button>
              </div>
              {selectedProject && <div className="flex gap-1">
                <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs" onClick={() => { setProjectNameDraft(selectedProject.name); setProjectInstructionsDraft(selectedProject.instructions); setProjectSettingsOpen(true); }}><Pencil className="h-3.5 w-3.5" /> Instructions</Button>
                <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs text-destructive" onClick={() => void removeProject()}><Trash2 className="h-3.5 w-3.5" /> Delete</Button>
              </div>}
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-medium">Folder</p>
              <div className="flex items-center gap-1">
                <Select value={folderId || "none"} disabled={loading} onValueChange={(value) => {
                  const next = value === "none" ? "" : value;
                  setFolderId(next); void saveAssignment(projectId, next);
                }}>
                  <SelectTrigger aria-label="Folder" className="h-9 min-w-0 flex-1 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="none">No folder</SelectItem>{folders.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
                </Select>
                <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label="New folder" title="New folder" onClick={() => void createFolder()}><FolderPlus className="h-4 w-4" /></Button>
                {folderId && <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-destructive" aria-label="Delete this folder" title="Delete this folder" onClick={() => { const folder = folders.find((item) => item.id === folderId); if (folder) void removeFolder(folder); }}><Trash2 className="h-4 w-4" /></Button>}
              </div>
            </div>
          </PopoverContent>
        </Popover>
      )}
      {user && <Button type="button" variant="ghost" size="sm" className="hidden h-9 gap-1.5 px-2 text-xs text-muted-foreground sm:inline-flex" onClick={() => void shareConversation()} disabled={!messages.length}><Share2 className="h-4 w-4" /> Share</Button>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-9 w-9 text-muted-foreground" aria-label="Chat menu" title="Chat menu"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {user && <>
            <DropdownMenuItem className="sm:hidden" disabled={!messages.length} onSelect={() => void shareConversation()}><Share2 className="h-4 w-4" /> Share this chat</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setShareManagerOpen(true)}><Link2 className="h-4 w-4" /> Your public links</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { setInstructionsDraft(customInstructions); setMemoryDraft(memoryNotes); setStyleDraft(responseStyle); setSettingsOpen(true); }}><Brain className="h-4 w-4" /> Instructions and memory</DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/dashboard"><User className="h-4 w-4" /> Your account</Link></DropdownMenuItem>
            <DropdownMenuSeparator />
          </>}
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={projectSettingsOpen} onOpenChange={setProjectSettingsOpen}>
        <DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>Project context</DialogTitle><DialogDescription>Project instructions are included only in conversations assigned to this project.</DialogDescription></DialogHeader>
          <label className="text-sm font-medium">Project name</label>
          <input value={projectNameDraft} onChange={(event) => setProjectNameDraft(event.target.value)} maxLength={80} className="h-10 rounded-md border border-border bg-background px-3 text-sm" />
          <label className="text-sm font-medium">Project instructions</label>
          <Textarea value={projectInstructionsDraft} onChange={(event) => setProjectInstructionsDraft(event.target.value)} maxLength={8000} rows={7} placeholder="Describe the project, its goals, terminology, constraints, or preferred tools." className="border-border bg-background" />
          <DialogFooter><Button variant="outline" onClick={() => setProjectSettingsOpen(false)}>Cancel</Button><Button onClick={() => void saveProjectSettings()}>Save project</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={shareManagerOpen} onOpenChange={setShareManagerOpen}>
        <DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>Public share links</DialogTitle><DialogDescription>Shared links are read-only snapshots. Revoking a link immediately makes its public page unavailable.</DialogDescription></DialogHeader>
          <div className="max-h-72 space-y-2 overflow-y-auto">
            {shares.length === 0 && <p className="text-sm text-muted-foreground">You have not created any share links yet.</p>}
            {shares.map((share) => <div key={share.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
              <div className="min-w-0"><p className="truncate text-sm font-medium">{share.title}</p><p className="text-[10px] text-muted-foreground">{new Date(share.created_at).toLocaleDateString()} · {share.revoked_at ? "Revoked" : "Active"}</p></div>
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
        <DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>Personal chat settings</DialogTitle><DialogDescription>These instructions are private to your account and are added as context to your chats.</DialogDescription></DialogHeader>
          <label className="text-sm font-medium">Custom instructions</label>
          <Textarea value={instructionsDraft} onChange={(event) => setInstructionsDraft(event.target.value)} maxLength={8000} rows={7} placeholder="Tell Expert Intelligence how you prefer answers, what you're working on, or what context to keep in mind." className="border-border bg-background" />
          <label className="text-sm font-medium">Saved memory</label>
          <Textarea value={memoryDraft} onChange={(event) => setMemoryDraft(event.target.value)} maxLength={8000} rows={5} placeholder="Add facts, ongoing goals, project details, or preferences you want Expert Intelligence to remember across chats." className="border-border bg-background" />
          <p className="text-[11px] text-muted-foreground">Only you can see or edit these notes. They are included as context in your signed-in chats.</p>
          <div className="flex items-center justify-between gap-3"><label className="text-sm font-medium">Answer style</label><Select value={styleDraft} onValueChange={setStyleDraft}><SelectTrigger className="w-40 border-border bg-background"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="balanced">Balanced</SelectItem><SelectItem value="concise">Concise</SelectItem><SelectItem value="detailed">Detailed</SelectItem></SelectContent></Select></div>
          <DialogFooter><Button variant="outline" onClick={() => setSettingsOpen(false)}>Cancel</Button><Button onClick={() => void savePreferences()} disabled={saving}>{saving ? "Saving…" : "Save settings"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
