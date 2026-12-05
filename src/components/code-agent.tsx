import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Archive,
  Bot,
  ChevronDown,
  ChevronRight,
  Code2,
  Coins,
  Command,
  Copy,
  Download,
  Database,
  ExternalLink,
  Eye,
  File,
  FileCode2,
  FilePlus2,
  Folder,
  FolderInput,
  Github,
  History,
  CopyPlus,
  ImagePlus,
  Loader2,
  Lock,
  Unlock,
  Maximize2,
  Minimize2,
  Mic,
  MousePointer2,
  Monitor,
  MoreHorizontal,
  Play,
  Plus,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings2,
  Smartphone,
  Square,
  Sparkles,
  Star,
  Tablet,
  Terminal,
  TerminalSquare,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { EditorView, keymap } from "@codemirror/view";
import { LanguageDescription } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { languages } from "@codemirror/language-data";
import { oneDark } from "@codemirror/theme-one-dark";

import { indentWithTab } from "@codemirror/commands";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { toast } from "sonner";

import { AgentPromptLibrary } from "@/components/agent-prompt-library";
import { DeploymentHistoryPanel } from "@/components/deployment-history-panel";
import { CustomDomainPanel } from "@/components/custom-domain-panel";
import { VercelCustomDomainPanel } from "@/components/vercel-custom-domain-panel";
import { CronBuilderPanel } from "@/components/cron-builder-panel";
import { MonacoEditor, type MonacoEditorHandle } from "@/components/monaco-editor";
import { MyLeadOfferwall } from "@/components/mylead-offerwall";
import { ProjectEnvironmentPanel } from "@/components/project-environment-panel";
import { SupabaseDatabasePanel } from "@/components/supabase-database-panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { extractZipTextFiles } from "@/lib/zip-text-import";
import { beginGitHubPluginOAuth } from "@/lib/plugin-oauth.functions";
import type { Json } from "@/integrations/supabase/types";
import {
  pushProjectToGithub,
  listGitHubRepositories,
  getProjectGithubLink,
  listProjectGithubBranches,
  createProjectGithubBranch,
  setProjectGithubActiveBranch,
  linkProjectGithubRepository,
  setProjectGithubAutoSync,
  createProjectGithubPullRequest,
  importGitHubProject,
  publishAgentProject,
  runCodingAgent,
  runAgentTerminalCommand,
  getAgentProjectPortForwardUrl,
  runAgentSelfHeal,
  startAgentTerminal,
  stopAgentTerminal,
  syncAgentTerminalFiles,
  syncAgentTerminalWorkspace,
  refreshAgentTerminal,
  startAgentPreview,
  stopAgentPreview,
} from "@/lib/agent.functions";
import { setStagingPassword } from "@/lib/deployment.functions";
import { buildSrcDocWithConsole, STARTER_FILES, type ProjectFiles } from "@/lib/sandbox";
import { deleteProjectFile, loadProjectFiles, saveProjectFile, saveProjectFiles } from "@/lib/project-files";
type Message = { role: "user" | "assistant"; content: string; error?: boolean };
type BrowserSpeechRecognition = { lang: string; interimResults: boolean; onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onerror: (() => void) | null; onend: (() => void) | null; start: () => void; stop: () => void };
type ProjectTreeNode = { name: string; path: string; folder: boolean; children: ProjectTreeNode[] };

function isInternalAgentWorkspaceFile(filePath: string) {
  const parts = filePath.split("/");
  return parts.some((part) =>
    part.startsWith(".experts-") ||
    [".kilo", ".kilocode", ".opencode", ".git", ".vercel", ".lovable", "node_modules", ".next", ".nuxt", ".turbo", ".cache", ".npm", ".vite", "dist", "build"].includes(part)
  ) || parts.some((part) => /^\.env($|\.)/i.test(part)) ||
    filePath === ".config/kilo/kilo.jsonc";
}

function countLineChanges(before: string, after: string) {
  const remaining = new Map<string, number>();
  for (const line of before.split("\n")) remaining.set(line, (remaining.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of after.split("\n")) {
    const count = remaining.get(line) ?? 0;
    if (count > 0) remaining.set(line, count - 1);
    else added += 1;
  }
  let removed = 0;
  for (const count of remaining.values()) removed += count;
  return { added, removed };
}

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createStoredZip(entries: { path: string; data: Uint8Array }[]) {
  if (entries.length > 65_535) throw new Error("This project contains too many files for a standard ZIP archive.");
  const encoder = new TextEncoder();
  const localParts: BlobPart[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;
  let centralSize = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.path);
    if (name.length > 65_535 || entry.data.byteLength > 0xffffffff) throw new Error("A project file is too large for a standard ZIP archive.");
    const checksum = crc32(entry.data);
    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, entry.data.byteLength, true);
    localView.setUint32(22, entry.data.byteLength, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    localParts.push(local, entry.data);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, entry.data.byteLength, true);
    centralView.setUint32(24, entry.data.byteLength, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, localOffset, true);
    central.set(name, 46);
    centralParts.push(central);
    localOffset += local.byteLength + entry.data.byteLength;
    centralSize += central.byteLength;
  }

  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, localOffset, true);
  return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
}

async function formatProjectSources(sourceFiles: ProjectFiles) {
  const [prettier, babel, estree, html, postcss, typescript, markdown, yaml] = await Promise.all([
    import("prettier/standalone"),
    import("prettier/plugins/babel"),
    import("prettier/plugins/estree"),
    import("prettier/plugins/html"),
    import("prettier/plugins/postcss"),
    import("prettier/plugins/typescript"),
    import("prettier/plugins/markdown"),
    import("prettier/plugins/yaml"),
  ]);
  const plugins = [babel, estree, html, postcss, typescript, markdown, yaml];
  const formattedFiles: ProjectFiles = { ...sourceFiles };
  let formattedCount = 0;
  for (const [filePath, content] of Object.entries(sourceFiles)) {
    if (isInternalAgentWorkspaceFile(filePath)) continue;
    const extension = filePath.split(".").pop()?.toLowerCase();
    const parser =
      extension === "ts" || extension === "tsx" ? "typescript"
      : ["js", "jsx", "mjs", "cjs"].includes(extension ?? "") ? "babel"
      : extension === "json" ? "json"
      : extension === "jsonc" ? "jsonc"
      : extension === "css" ? "css"
      : extension === "scss" ? "scss"
      : extension === "less" ? "less"
      : ["html", "htm"].includes(extension ?? "") ? "html"
      : ["md", "mdx"].includes(extension ?? "") ? "markdown"
      : ["yml", "yaml"].includes(extension ?? "") ? "yaml"
      : null;
    if (!parser) continue;
    try {
      const formatted = await prettier.format(content, {
        parser,
        plugins,
        semi: true,
        singleQuote: false,
        trailingComma: "all",
        printWidth: 100,
      });
      if (formatted !== content) {
        formattedFiles[filePath] = formatted;
        formattedCount += 1;
      }
    } catch {
      // Unsupported syntax or incomplete files are left untouched rather than blocking saves.
    }
  }
  return { files: formattedFiles, formattedCount };
}

function buildProjectFileTree(filePaths: string[]): ProjectTreeNode[] {
  const root: ProjectTreeNode[] = [];
  for (const filePath of filePaths) {
    const parts = filePath.split("/").filter(Boolean);
    let level = root;
    let currentPath = "";
    parts.forEach((part, index) => {
      currentPath = currentPath ? currentPath + "/" + part : part;
      const isFolder = index < parts.length - 1;
      let node = level.find((item) => item.name === part);
      if (!node) {
        node = { name: part, path: currentPath, folder: isFolder, children: [] };
        level.push(node);
      }
      if (isFolder) level = node.children;
    });
  }
  const sort = (nodes: ProjectTreeNode[]) => {
    nodes.sort((left, right) => Number(right.folder) - Number(left.folder) || left.name.localeCompare(right.name));
    nodes.forEach((node) => sort(node.children));
  };
  sort(root);
  return root;
}
type ReferenceImage = {
  name: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  data: string;
};

type CheckpointRow = { id: string; name: string; files: ProjectFiles; created_at: string; is_bookmarked: boolean };
type DeveloperVaultGroup = { id: string; name: string; count: number; kind: "file" | "project"; createdAt: string };

type ProjectRow = {
  id: string;
  name: string;
  files?: ProjectFiles;
  messages: Message[];
  published: boolean;
  slug: string | null;
  deployment_url: string | null;
  thumbnail_url: string | null;
  github_repo: string | null;
  cloud_connection_id: string | null;
  updated_at: string;
};

type Panel = "preview" | "code" | "console" | "terminal";

const CODING_AGENT_UNDER_DEVELOPMENT = false;
// Keep the Agent Builder CLI terminal on Daytona. If a session cannot start,
// surface the actual runtime error while preserving the saved project files.
const DAYTONA_RUNTIME_ENABLED = true;


async function copyTextToSystemClipboard(value: string) {
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return;
    }
  } catch {
    // Clipboard API unavailable; use the textarea fallback below.
  }
  const temporary = document.createElement("textarea");
  temporary.value = value;
  temporary.setAttribute("readonly", "");
  temporary.style.position = "fixed";
  temporary.style.opacity = "0";
  document.body.appendChild(temporary);
  temporary.select();
  const copied = document.execCommand("copy");
  temporary.remove();
  if (!copied) throw new Error("Clipboard access was blocked by the browser.");
}


const EDITOR_SNIPPETS = [
  {
    pack: "react",
    label: "React component",
    value:
      "export default function App() {\n  return (\n    <main>\n      <h1>Hello, ExpertsTeam</h1>\n    </main>\n  );\n}",
  },
  { pack: "react", label: "useState hook", value: 'const [value, setValue] = useState("");' },
  {
    pack: "react",
    label: "useEffect hook",
    value: "useEffect(() => {\n  // Run side effects here\n}, []);",
  },
  {
    pack: "html",
    label: "HTML page",
    value:
      '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>New page</title>\n  </head>\n  <body>\n    <main></main>\n  </body>\n</html>',
  },
  {
    pack: "html",
    label: "Accessible button",
    value: '<button type="button" aria-label="Action">Click me</button>',
  },
  {
    pack: "css",
    label: "Responsive layout",
    value:
      ".container {\n  display: grid;\n  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));\n  gap: 1rem;\n}",
  },
  {
    pack: "css",
    label: "Mobile breakpoint",
    value: "@media (max-width: 640px) {\n  .container {\n    grid-template-columns: 1fr;\n  }\n}",
  },
];

const suggestions = [
  "Build a modern landing page for my business",
  "Create a responsive dashboard with charts",
  "Make this project look more professional",
];

function withAgentRequestTimeout<T>(request: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      reject(new Error("The Agent request timed out after 70 seconds. Your message is still visible; retry when the AI gateway is available."));
    }, timeoutMs);
    request.then(
      (value) => {
        window.clearTimeout(timeout);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

function publishedProjectUrl(slug: string) {
  return `https://expertsteam.giize.com/apps/${encodeURIComponent(slug)}`;
}


function TypewriterText({ text, animate, onComplete }: { text: string; animate: boolean; onComplete?: () => void }) {
  const [visibleLength, setVisibleLength] = useState(animate ? 0 : text.length);

  useEffect(() => {
    if (!animate) {
      setVisibleLength(text.length);
      return;
    }
    setVisibleLength(0);
    let index = 0;
    const timer = window.setInterval(() => {
      index += 1;
      setVisibleLength(Math.min(index, text.length));
      if (index >= text.length) window.clearInterval(timer);
    }, 12);
    return () => window.clearInterval(timer);
  }, [text, animate]);

  if (!animate) return <>{text}</>;
  return <>{Array.from(text.slice(0, visibleLength)).map((character, index) => (
    <span key={index} className="et-agent-character" onAnimationEnd={index === visibleLength - 1 ? onComplete : undefined}>
      {character === "\n" ? <br /> : character}
    </span>
  ))}</>;
}

async function compressReferenceImage(file: File): Promise<ReferenceImage> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Could not decode " + file.name + "."));
      element.src = objectUrl;
    });
    const scale = Math.min(1, 1440 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image compression is unavailable in this browser.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let quality = 0.78;
    let blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) => (value ? resolve(value) : reject(new Error("Could not compress image."))),
        "image/jpeg",
        quality,
      ),
    );
    while (blob.size > 520_000 && quality > 0.48) {
      quality -= 0.08;
      blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (value) => (value ? resolve(value) : reject(new Error("Could not compress image."))),
          "image/jpeg",
          quality,
        ),
      );
    }
    if (blob.size > 650_000) throw new Error(file.name + " is too large after compression.");
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error("Could not read compressed " + file.name + "."));
      reader.readAsDataURL(blob);
    });
    return {
      name: file.name.replace(/\.[^.]+$/, "") + ".jpg",
      mimeType: "image/jpeg",
      data: dataUrl.split(",")[1] ?? "",
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function optimizeImportedImage(file: File): Promise<File> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size < 500_000) return file;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.type === "image/png") return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, file.type, file.type === "image/jpeg" ? 0.84 : file.type === "image/webp" ? 0.82 : undefined),
    );
    if (!blob || blob.type !== file.type || blob.size >= file.size * 0.97) return file;
    return new File([blob], file.name, { type: file.type, lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}

const fileIcon = (name: string) => {
  if (name.endsWith(".css")) return "text-sky-400";
  if (name.endsWith(".html")) return "text-orange-400";
  if (name.endsWith(".json")) return "text-yellow-400";
  if (name.endsWith(".ts") || name.endsWith(".tsx")) return "text-blue-400";
  if (name.endsWith(".js") || name.endsWith(".jsx")) return "text-yellow-300";
  return "text-slate-400";
};

export function CodeAgent() {
  const { user, session, profile, isAdmin, isDeveloper } = useAuth();
  const [liveCredits, setLiveCredits] = useState<number | null>(null);
  const liveCreditsRef = useRef<number | null>(null);
  const displayedCredits = liveCredits ?? profile?.ai_credits ?? 0;
  const lowCreditAlertShownRef = useRef(false);
  useEffect(() => {
    if (!user || !profile) return;
    if (displayedCredits <= 2) {
      if (!lowCreditAlertShownRef.current) {
        lowCreditAlertShownRef.current = true;
        toast.warning("Your ExpertAI credit balance is low. Earn credits from partner offers to keep building without interruption.");
      }
    } else {
      lowCreditAlertShownRef.current = false;
    }
  }, [displayedCredits, profile, user]);
  const { data: githubPluginConnection = null } = useQuery({
    queryKey: ["github-plugin-connection", user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = supabase as any;
      const { data, error } = await db
        .from("user_plugin_connections")
        .select("id,display_name,status")
        .eq("user_id", user!.id)
        .eq("provider", "github")
        .eq("status", "connected")
        .order("connected_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error("Could not check the GitHub connection.");
      return data;
    },
  });
  const terminalUsername = (profile?.username || user?.email?.split("@")[0] || "user")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 39) || "user";
  const queryClient = useQueryClient();
  const runCodeAgentRequest = useServerFn(runCodingAgent);
  const runCodeAgent = (input: Parameters<typeof runCodeAgentRequest>[0]) =>
    withAgentRequestTimeout(runCodeAgentRequest(input), 70000);
  const runTerminalCommand = useServerFn(runAgentTerminalCommand);
  const forwardProjectPort = useServerFn(getAgentProjectPortForwardUrl);
  const repairRuntimeError = useServerFn(runAgentSelfHeal);
  const beginGithubOAuth = useServerFn(beginGitHubPluginOAuth);
  const push = useServerFn(pushProjectToGithub);
  const listGithubRepos = useServerFn(listGitHubRepositories);
  const getGithubLink = useServerFn(getProjectGithubLink);
  const listGithubBranches = useServerFn(listProjectGithubBranches);
  const createGithubBranch = useServerFn(createProjectGithubBranch);
  const setGithubActiveBranch = useServerFn(setProjectGithubActiveBranch);
  const linkGithubRepo = useServerFn(linkProjectGithubRepository);
  const setGithubAutoSync = useServerFn(setProjectGithubAutoSync);
  const createGithubPullRequest = useServerFn(createProjectGithubPullRequest);
  const importGithub = useServerFn(importGitHubProject);
  const publish = useServerFn(publishAgentProject);
  const startPreview = useServerFn(startAgentPreview);
  const connectTerminal = useServerFn(startAgentTerminal);
  const stopTerminal = useServerFn(stopAgentTerminal);
  const syncTerminalFiles = useServerFn(syncAgentTerminalFiles);
  const syncTerminalWorkspace = useServerFn(syncAgentTerminalWorkspace);
  const refreshTerminal = useServerFn(refreshAgentTerminal);
  const stopPreview = useServerFn(stopAgentPreview);
  const { data: terminalIdleTimeoutMinutes = 0 } = useQuery({
    queryKey: ["site-settings", "terminal-idle-timeout"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("site_settings")
        .select("site_branding_settings")
        .limit(1)
        .single();
      if (error) throw error;
      const root =
        data.site_branding_settings &&
        typeof data.site_branding_settings === "object" &&
        !Array.isArray(data.site_branding_settings)
          ? (data.site_branding_settings as Record<string, unknown>)
          : {};
      const terminal =
        root.terminalSettings &&
        typeof root.terminalSettings === "object" &&
        !Array.isArray(root.terminalSettings)
          ? (root.terminalSettings as Record<string, unknown>)
          : {};
      const minutes = Number(terminal.idleTimeoutMinutes ?? 0);
      return Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440 ? minutes : 0;
    },
    refetchInterval: 30_000,
    staleTime: 0,
  });

  const [projectId, setProjectId] = useState<string | null>(null);
  // These values are read by the query's enabled expression during this render,
  // so they must be initialized before the query is declared.
  const [githubOpen, setGithubOpen] = useState(false);
  const [githubRepo, setGithubRepo] = useState("");
  const { data: githubLink, refetch: refetchGithubLink } = useQuery({
    queryKey: ["project-github-link", projectId],
    enabled: Boolean(projectId && githubPluginConnection),
    queryFn: async () => getGithubLink({ data: { projectId: projectId! } }),
    staleTime: 15_000,
  });
  const { data: githubBranches = [], refetch: refetchGithubBranches } = useQuery({
    queryKey: ["project-github-branches", projectId, githubRepo],
    enabled: Boolean(projectId && githubOpen && githubPluginConnection && githubRepo.includes("/")),
    queryFn: async () => listGithubBranches({ data: { projectId: projectId!, repo: githubRepo } }),
    staleTime: 15_000,
  });
  useEffect(() => {
    if (!githubLink) return;
    const fullName = githubLink.repo_owner + "/" + githubLink.repo_name;
    setGithubRepo(fullName);
    setGithubBranch(githubLink.active_branch || githubLink.default_branch || "main");
  }, [githubLink?.project_id, githubLink?.active_branch, githubLink?.default_branch, githubLink?.repo_owner, githubLink?.repo_name]);
  const [name, setName] = useState("Untitled project");
  const [files, setFiles] = useState<ProjectFiles>(STARTER_FILES);
  const [activeFile, setActiveFile] = useState("index.html");
  const [openFileTabs, setOpenFileTabs] = useState<string[]>(["index.html"]);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setOpenFileTabs((current) => {
      const existing = current.filter((filePath) => files[filePath] !== undefined);
      if (files[activeFile] !== undefined && !existing.includes(activeFile)) existing.push(activeFile);
      const next = existing.slice(-8);
      return next.length === current.length && next.every((filePath, index) => filePath === current[index])
        ? current
        : next;
    });
  }, [activeFile, files]);
  const lockedFilePaths = useMemo(() => {
    try {
      const parsed: unknown = JSON.parse(files[".experts-locks.json"] ?? "[]");
      return new Set(Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string" && files[value] !== undefined) : []);
    } catch {
      return new Set<string>();
    }
  }, [files]);
  const activeFileLocked = lockedFilePaths.has(activeFile);
  const projectFileTree = useMemo(() => buildProjectFileTree(Object.keys(files).filter((filePath) => !isInternalAgentWorkspaceFile(filePath))), [files]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [typingMessageIndex, setTypingMessageIndex] = useState<number | null>(null);
  const agentChatEndRef = useRef<HTMLDivElement>(null);
  const [agentPanelMode, setAgentPanelMode] = useState<"chat" | "terminal" | "chats">("chat");
  const [prompt, setPrompt] = useState("");
  const [voiceListening, setVoiceListening] = useState(false);
  const speechRecognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  useEffect(() => () => speechRecognitionRef.current?.stop(), []);
  const [agentMode, setAgentMode] = useState<"build" | "plan">("build");
  const [modelTier, setModelTier] = useState<"fast" | "balanced" | "architect">("fast");
  const [tutorMode, setTutorMode] = useState(false);
  const [planDraft, setPlanDraft] = useState<string | null>(null);
  const [planPanelOpen, setPlanPanelOpen] = useState(true);
  const [planChecklist, setPlanChecklist] = useState<Record<number, boolean>>({});
  const [latestFileDiffs, setLatestFileDiffs] = useState<Array<{ path: string; before: string; after: string }>>([]);
  const [referenceImages, setReferenceImages] = useState<ReferenceImage[]>([]);
  const referenceInputRef = useRef<HTMLInputElement>(null);
  const projectFileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const agentRequestIdRef = useRef(0);
  // Incremented synchronously when the user sends a message. An in-flight
  // automatic project restore must never replace a live conversation.
  const chatInteractionVersionRef = useRef(0);
  const [panel, setPanel] = useState<Panel>("preview");
  const [splitTerminalOpen, setSplitTerminalOpen] = useState(false);
  const [device, setDevice] = useState<"desktop" | "tablet" | "mobile" | "custom">("desktop");
  const [customViewportWidth, setCustomViewportWidth] = useState(1024);
  const [themePreset, setThemePreset] = useState("Brand");
  const [fontPreset, setFontPreset] = useState("Inter");
  const [logs, setLogs] = useState<{ type: string; message: string }[]>([]);
  const [consoleFilter, setConsoleFilter] = useState<"all" | "network" | "errors">("all");
  const [selfHealBusy, setSelfHealBusy] = useState(false);
  const [selfHealJustApplied, setSelfHealJustApplied] = useState(false);
  const [selfHealAttempts, setSelfHealAttempts] = useState(0);
  const [autoHealEnabled, setAutoHealEnabled] = useState(true);
  const autoHealAttemptedErrorsRef = useRef(new Set<string>());
  const [previewKey, setPreviewKey] = useState(0);
  const [deploymentOpen, setDeploymentOpen] = useState(false);
  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);
  const [checkpointDiffOpen, setCheckpointDiffOpen] = useState(false);
  const [checkpointDiffLeftId, setCheckpointDiffLeftId] = useState("");
  const [checkpointDiffRightId, setCheckpointDiffRightId] = useState("");
  const [selectedCheckpointDiffPath, setSelectedCheckpointDiffPath] = useState("");
  const [restoringCheckpointId, setRestoringCheckpointId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importRepoUrl, setImportRepoUrl] = useState("");
  const [importToken, setImportToken] = useState("");
  const [importingRepo, setImportingRepo] = useState(false);
  const [vaultImportOpen, setVaultImportOpen] = useState(false);
  const [importingVault, setImportingVault] = useState(false);
  const [githubToken, setGithubToken] = useState("");
  const [githubBranch, setGithubBranch] = useState("main");
  const [githubNewBranch, setGithubNewBranch] = useState("");
  const [githubCommitMessage, setGithubCommitMessage] = useState("");
  const [githubGeneratingMessage, setGithubGeneratingMessage] = useState(false);
  const [githubPrivate, setGithubPrivate] = useState(true);
  const [githubRepoSearch, setGithubRepoSearch] = useState("");
  const [githubRepositories, setGithubRepositories] = useState<{ fullName: string; private: boolean; url: string; defaultBranch: string }[]>([]);
  const [loadingGithubRepositories, setLoadingGithubRepositories] = useState(false);
  const [pullingGithub, setPullingGithub] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [assistantOpen, setAssistantOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(248);
  const [projectFilter, setProjectFilter] = useState("");
  const [fileFilter, setFileFilter] = useState("");
  const [draggedFilePath, setDraggedFilePath] = useState<string | null>(null);
  const [assistantWidth, setAssistantWidth] = useState(420);
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) {
      setSidebarOpen(false);
      setAssistantOpen(false);
    }
  }, []);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickOpenQuery, setQuickOpenQuery] = useState("");
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState("");
  const [globalReplaceQuery, setGlobalReplaceQuery] = useState("");
  const [globalSearchRegex, setGlobalSearchRegex] = useState(false);
  const globalSearch = useMemo(() => {
    const query = globalSearchQuery.trim();
    if (!query) return { results: [] as { path: string; line: number; text: string }[], error: "" };
    let pattern: RegExp;
    try {
      const source = globalSearchRegex ? query : query.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
      pattern = new RegExp(source, "gi");
    } catch (error) {
      return { results: [] as { path: string; line: number; text: string }[], error: error instanceof Error ? error.message : "Invalid regular expression." };
    }
    const results: { path: string; line: number; text: string }[] = [];
    for (const [filePath, content] of Object.entries(files)) {
      if (isInternalAgentWorkspaceFile(filePath)) continue;
      const lines = content.split("\n");
      for (let index = 0; index < lines.length; index++) {
        pattern.lastIndex = 0;
        if (pattern.test(lines[index] ?? "")) {
          results.push({ path: filePath, line: index + 1, text: (lines[index] ?? "").trim().slice(0, 240) });
          if (results.length >= 300) return { results, error: "" };
        }
      }
    }
    return { results, error: "" };
  }, [files, globalSearchQuery, globalSearchRegex]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [inlineEditOpen, setInlineEditOpen] = useState(false);
  const [inlineEditPrompt, setInlineEditPrompt] = useState("");
  const [inlineEditSelection, setInlineEditSelection] = useState("");
  const [newFileName, setNewFileName] = useState("");
  const [renameFileOpen, setRenameFileOpen] = useState(false);
  const [renameFileFrom, setRenameFileFrom] = useState<string | null>(null);
  const [renameFileName, setRenameFileName] = useState("");
  const [extensionsOpen, setExtensionsOpen] = useState(false);
  const [packagesOpen, setPackagesOpen] = useState(false);
  const [formatOnSave, setFormatOnSave] = useState(true);
  const [packageSearchQuery, setPackageSearchQuery] = useState("");
  const [packageSearchResults, setPackageSearchResults] = useState<{ name: string; version: string; description: string }[]>([]);
  const [packageSearchBusy, setPackageSearchBusy] = useState(false);
  const [packageInstallBusy, setPackageInstallBusy] = useState<string | null>(null);
  const [typecheckOpen, setTypecheckOpen] = useState(false);
  const [typecheckBusy, setTypecheckBusy] = useState(false);
  const [typecheckOutput, setTypecheckOutput] = useState("");
  const [typecheckDiagnostics, setTypecheckDiagnostics] = useState<{ path: string; line: number; column: number; code: string; message: string }[]>([]);
  const [webhookTesterOpen, setWebhookTesterOpen] = useState(false);
  const [webhookTestUrl, setWebhookTestUrl] = useState("");
  const [webhookTestMethod, setWebhookTestMethod] = useState<"GET" | "POST" | "PUT" | "PATCH" | "DELETE">("POST");
  const [webhookTestBody, setWebhookTestBody] = useState('{\n  "event": "experts.webhook.test",\n  "test": true\n}');
  const [webhookTestOutput, setWebhookTestOutput] = useState("");
  const [webhookTestBusy, setWebhookTestBusy] = useState(false);
  const [portForwardOpen, setPortForwardOpen] = useState(false);
  const [portForwardPort, setPortForwardPort] = useState("3000");
  const [portForwardUrl, setPortForwardUrl] = useState("");
  const [portForwardBusy, setPortForwardBusy] = useState(false);
  const [completionsOpen, setCompletionsOpen] = useState(false);
  const [enabledEditorPacks, setEnabledEditorPacks] = useState<string[]>(["react", "html", "css"]);
  const [projectNameEditing, setProjectNameEditing] = useState(false);
  const [cloudConnectionId, setCloudConnectionId] = useState<string | null>(null);
  const [environmentPanelOpen, setEnvironmentPanelOpen] = useState(false);
  const [databasePanelOpen, setDatabasePanelOpen] = useState(false);
  const [creditsOfferwallOpen, setCreditsOfferwallOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<"saved" | "saving" | "error">("saved");
  const [autoSaveRetryCount, setAutoSaveRetryCount] = useState(0);
  const lastAutoSaveErrorRef = useRef("");
  const [runtimeBusy, setRuntimeBusy] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [visualSelectMode, setVisualSelectMode] = useState(false);
  const [selectedPreviewElement, setSelectedPreviewElement] = useState<{ tag: string; selector: string; id: string; classes: string; text: string; outerHTML: string; styles: Record<string, string> } | null>(null);
  const [componentTreeOpen, setComponentTreeOpen] = useState(false);
  const [componentTreeNodes, setComponentTreeNodes] = useState<{ tag: string; selector: string; label: string; depth: number }[]>([]);
  const [componentTreeSelectedSelector, setComponentTreeSelectedSelector] = useState("");
  const [visualTextDraft, setVisualTextDraft] = useState("");
  const [visualColorDraft, setVisualColorDraft] = useState("#3b82f6");
  const [visualFontSizeDraft, setVisualFontSizeDraft] = useState("16");
  const [visualWeightDraft, setVisualWeightDraft] = useState("400");
  const [visualPaddingDraft, setVisualPaddingDraft] = useState("0");
  const [visualMarginDraft, setVisualMarginDraft] = useState("0");
  const [visualRadiusDraft, setVisualRadiusDraft] = useState("0");
  useEffect(() => {
    if (!selectedPreviewElement) return;
    setVisualTextDraft(selectedPreviewElement.text);
    const rawColor = selectedPreviewElement.styles.color ?? "";
    const rgb = rawColor.match(/\d+/g)?.map(Number);
    if (rgb && rgb.length >= 3) setVisualColorDraft("#" + rgb.slice(0, 3).map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join(""));
    else setVisualColorDraft("#3b82f6");
    setVisualFontSizeDraft(String(Math.round(Number.parseFloat(selectedPreviewElement.styles.fontSize ?? "16") || 16)));
    setVisualWeightDraft(selectedPreviewElement.styles.fontWeight === "700" || selectedPreviewElement.styles.fontWeight === "bold" ? "700" : selectedPreviewElement.styles.fontWeight === "600" || selectedPreviewElement.styles.fontWeight === "semibold" ? "600" : "400");
    setVisualPaddingDraft(String(Math.min(64, Math.max(0, Number.parseFloat(selectedPreviewElement.styles.padding ?? "0") || 0))));
    setVisualMarginDraft(String(Math.min(64, Math.max(0, Number.parseFloat(selectedPreviewElement.styles.margin ?? "0") || 0))));
    setVisualRadiusDraft(String(Math.min(48, Math.max(0, Number.parseFloat(selectedPreviewElement.styles.borderRadius ?? "0") || 0))));
  }, [selectedPreviewElement]);
  function applyGlobalTheme(themeName: string) {
    const palettes: Record<string, { background: string; text: string; panel: string; accent: string; border: string }> = {
      Light: { background: "#f8fafc", text: "#0f172a", panel: "#ffffff", accent: "#2563eb", border: "#e2e8f0" },
      Dark: { background: "#0b1220", text: "#e2e8f0", panel: "#111827", accent: "#38bdf8", border: "#334155" },
      Cyberpunk: { background: "#0a0618", text: "#f5e8ff", panel: "#180d2b", accent: "#e879f9", border: "#713f8a" },
      Minimal: { background: "#ffffff", text: "#202124", panel: "#f8fafc", accent: "#111827", border: "#e5e7eb" },
      Brand: { background: "#071425", text: "#eaf3ff", panel: "#10243b", accent: "#3b82f6", border: "#1e3a5f" },
    };
    const palette = palettes[themeName];
    const cssPath = Object.keys(files).find((path) => /(^|\/)(index|global|app)\.css$/i.test(path)) ?? Object.keys(files).find((path) => /\.css$/i.test(path));
    if (!palette || !cssPath) {
      toast.error("Add a project CSS file before applying a global theme.");
      return;
    }
    const start = "/* EXPERTSTEAM THEME START */";
    const end = "/* EXPERTSTEAM THEME END */";
    let source = files[cssPath] ?? "";
    const startAt = source.indexOf(start);
    const endAt = startAt >= 0 ? source.indexOf(end, startAt) : -1;
    if (startAt >= 0 && endAt >= 0) source = source.slice(0, startAt) + source.slice(endAt + end.length);
    const block = [
      start,
      ":root { --et-bg: " + palette.background + "; --et-text: " + palette.text + "; --et-panel: " + palette.panel + "; --et-accent: " + palette.accent + "; --et-border: " + palette.border + "; }",
      "body { background-color: var(--et-bg) !important; color: var(--et-text) !important; }",
      "a { color: var(--et-accent); }",
      "button, [role='button'] { border-color: var(--et-border); }",
      end,
    ].join("\n");
    const nextFiles = { ...files, [cssPath]: source + "\n\n" + block + "\n" };
    setFiles(nextFiles);
    setDirty(true);
    setThemePreset(themeName);
    toast.success(themeName + " theme written to " + cssPath + ".");
  }

  function applyGoogleFont(fontName: string) {
    const fonts: Record<string, string> = {
      Inter: "Inter:wght@400;500;600;700",
      Roboto: "Roboto:wght@400;500;700",
      Poppins: "Poppins:wght@400;500;600;700",
      Montserrat: "Montserrat:wght@400;500;600;700",
      "Open Sans": "Open+Sans:wght@400;500;600;700",
    };
    const family = fonts[fontName];
    const cssPath = Object.keys(files).find((path) => /\.css$/i.test(path));
    const htmlPath = Object.keys(files).find((path) => /(^|\/)index\.html$/i.test(path)) ?? "index.html";
    if (!family || !cssPath) {
      toast.error("A project CSS file is required to apply a Google Font.");
      return;
    }
    const link = '<link id="experts-google-font" rel="stylesheet" href="https://fonts.googleapis.com/css2?family=' + family + '&display=swap">';
    let html = files[htmlPath] ?? "<!doctype html><html><head></head><body><div id=\"root\"></div><script type=\"module\" src=\"/src/main.tsx\"></script></body></html>";
    if (/<link[^>]*id=["']experts-google-font["'][^>]*>/i.test(html)) {
      html = html.replace(/<link[^>]*id=["']experts-google-font["'][^>]*>/i, link);
    } else if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, (head) => head + '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' + link);
    } else {
      html = link + html;
    }
    const css = (files[cssPath] ?? "").replace(/\/\* EXPERTSTEAM FONT START \*\/[\s\S]*?\/\* EXPERTSTEAM FONT END \*\//g, "");
    const fontRule = "/* EXPERTSTEAM FONT START */\nbody { font-family: '" + fontName + "', sans-serif !important; }\n/* EXPERTSTEAM FONT END */\n";
    const nextFiles = { ...files, [htmlPath]: html, [cssPath]: css + "\n" + fontRule };
    setFiles(nextFiles);
    setDirty(true);
    setFontPreset(fontName);
    toast.success(fontName + " font applied. Preview requires network access to Google Fonts.");
  }

  function applyVisualElementEdits() {
    const selected = selectedPreviewElement;
    if (!selected) return;
    const nextFiles = { ...files };
    let textChanged = false;
    const originalText = selected.text.trim();
    const replacementText = visualTextDraft.trim();
    if (replacementText && originalText && replacementText !== originalText) {
      const candidates = Object.entries(nextFiles).filter(([path, source]) =>
        /\.(html?|jsx?|tsx?|vue|svelte)$/i.test(path) && source.includes(originalText)
      );
      const matches = candidates.reduce((count, [, source]) => count + source.split(originalText).length - 1, 0);
      if (matches !== 1) {
        toast.error(matches === 0 ? "Could not find this exact text in project source. Use Ask AI to edit it." : "This text appears more than once. Use Ask AI to target the correct source element.");
        return;
      }
      const [sourcePath, source] = candidates[0];
      const safeText = replacementText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      nextFiles[sourcePath] = source.replace(originalText, safeText);
      textChanged = true;
    }
    const cssPath = Object.keys(nextFiles).find((path) => /\.css$/i.test(path));
    const selector = selected.selector.trim();
    if (!cssPath || !selector || /[{};]/.test(selector)) {
      toast.error("A project CSS file and a valid element selector are required for style edits. Text changes were not saved.");
      return;
    }
    const fontSize = Number(visualFontSizeDraft);
    if (!Number.isFinite(fontSize) || fontSize < 8 || fontSize > 96) {
      toast.error("Choose a font size between 8 and 96 pixels.");
      return;
    }
    const color = /^#[0-9a-f]{6}$/i.test(visualColorDraft) ? visualColorDraft : "#3b82f6";
    const padding = Math.min(64, Math.max(0, Number(visualPaddingDraft) || 0));
    const margin = Math.min(64, Math.max(0, Number(visualMarginDraft) || 0));
    const radius = Math.min(48, Math.max(0, Number(visualRadiusDraft) || 0));
    const rule = "\n\n/* ExpertsTeam visual edit */\n" + selector + " {\n  color: " + color + ";\n  font-size: " + fontSize + "px;\n  font-weight: " + visualWeightDraft + ";\n  padding: " + padding + "px;\n  margin: " + margin + "px;\n  border-radius: " + radius + "px;\n}\n";
    nextFiles[cssPath] = (nextFiles[cssPath] ?? "") + rule;
    setFiles(nextFiles);
    setAutoSaveStatus("saved");
    setDirty(true);
    setSelectedPreviewElement(null);
    setVisualSelectMode(false);
    toast.success(textChanged ? "Text and styles updated in project source." : "Styles saved to " + cssPath + ".");
  }

  useEffect(() => {
    if (!previewExpanded) return;
    const restorePreview = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreviewExpanded(false);
    };
    document.addEventListener("keydown", restorePreview);
    return () => document.removeEventListener("keydown", restorePreview);
  }, [previewExpanded]);
  const [panelExpanded, setPanelExpanded] = useState(false);
  const [runtimeUrl, setRuntimeUrl] = useState<string | null>(null);
  const [remoteVisualSelectSupported, setRemoteVisualSelectSupported] = useState(false);
  const [previewAddress, setPreviewAddress] = useState("");
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [thumbnailDialogOpen, setThumbnailDialogOpen] = useState(false);
  const [thumbnailUrlInput, setThumbnailUrlInput] = useState("");
  const [savingThumbnailUrl, setSavingThumbnailUrl] = useState(false);
  const [panelMotionPhase, setPanelMotionPhase] = useState(0);
  const [runtimeStatus, setRuntimeStatus] = useState("Not started");
  const [previewAssetDataUrls, setPreviewAssetDataUrls] = useState<Record<string, string>>({});
  const [terminalReady, setTerminalReady] = useState(false);
  const [showConnectionCinematic, setShowConnectionCinematic] = useState(false);
  const [connectionProgress, setConnectionProgress] = useState(0);
  useEffect(() => {
    if (!showConnectionCinematic) return;
    const progressTimer = window.setInterval(() => {
      setConnectionProgress((current) => Math.min(94, current + Math.max(0.7, (94 - current) * 0.075)));
    }, 320);
    return () => window.clearInterval(progressTimer);
  }, [showConnectionCinematic]);
  const [terminalConnection, setTerminalConnection] = useState<{
    url: string;
    token: string;
    sandboxName: string;
    projectId: string;
    cli: "kilo" | "opencode" | "aider";
    provider?: "daytona";
  } | null>(null);
  const [fileLanguage, setFileLanguage] = useState<Extension[]>([]);
  const runtimeFilesRef = useRef<ProjectFiles>({});
  const projectRestoreStartedRef = useRef(false);
  const [projectRestoring, setProjectRestoring] = useState(false);
  const openTerminalRef = useRef<() => Promise<void>>(async () => {});
  const runtimeSyncQueueRef = useRef<Promise<void>>(Promise.resolve());

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const terminalContainerRef = useRef<HTMLDivElement>(null);
  const legacyTerminalContainerRef = useRef<HTMLDivElement>(null);
  const legacyTerminalRef = useRef<XTerm | null>(null);
  const splitTerminalContainerRef = useRef<HTMLDivElement>(null);
  const splitTerminalRef = useRef<XTerm | null>(null);
  const terminalSocketRef = useRef<WebSocket | null>(null);
  const terminalLastActivityRef = useRef(Date.now());
  const terminalRecoveryFilesRef = useRef<ProjectFiles>(files);
  const terminalSyncedFilesRef = useRef<ProjectFiles>({});
  const terminalSyncPausedRef = useRef(false);
  const terminalSessionClosingRef = useRef(new Set<string>());
  const xtermRef = useRef<XTerm | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<EditorView | null>(null);
  const monacoEditorRef = useRef<MonacoEditorHandle | null>(null);
  const filterProjectTree = (nodes: ProjectTreeNode[], query: string): ProjectTreeNode[] => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return nodes;
    return nodes.flatMap((node) => {
      if (node.folder) {
        const children = filterProjectTree(node.children, normalized);
        return node.name.toLowerCase().includes(normalized) || children.length
          ? [{ ...node, children: node.name.toLowerCase().includes(normalized) ? node.children : children }]
          : [];
      }
      return node.name.toLowerCase().includes(normalized) || node.path.toLowerCase().includes(normalized)
        ? [node]
        : [];
    });
  };
  const visibleProjectFileTree = filterProjectTree(projectFileTree, fileFilter);
  const renderProjectTree = (nodes: ProjectTreeNode[], depth = 0): ReactNode[] =>
    nodes.map((node) => {
      if (node.folder) {
        const isOpen = expandedFolders[node.path] ?? depth === 0;
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() => setExpandedFolders((current) => ({ ...current, [node.path]: !(current[node.path] ?? depth === 0) }))}
              onDragOver={(event) => {
                if (!draggedFilePath) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
              }}
              onDrop={(event) => {
                event.preventDefault();
                const sourcePath = event.dataTransfer.getData("text/plain") || draggedFilePath;
                if (sourcePath) moveFileToFolder(sourcePath, node.path);
                setDraggedFilePath(null);
              }}
              className={`flex w-full items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-[11px] font-medium ${draggedFilePath ? "border border-dashed border-cyan-400/40 bg-cyan-400/[0.06] text-cyan-100" : "text-slate-300 hover:bg-white/[0.05] hover:text-white"}`}
              style={{ paddingLeft: 8 + depth * 14 }}
              aria-expanded={isOpen}
            >
              {isOpen ? <ChevronDown className="h-3 w-3 shrink-0 text-slate-500" /> : <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />}
              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span className="truncate">{node.name}</span>
            </button>
            {isOpen && <div>{renderProjectTree(node.children, depth + 1)}</div>}
          </div>
        );
      }
      const path = node.path;
      return (
        <div key={path} className={`group flex items-center rounded-lg ${path === activeFile ? "bg-white/[0.07]" : "hover:bg-white/[0.04]"}`}>
          <button
            type="button"
            draggable
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", path);
              setDraggedFilePath(path);
            }}
            onDragEnd={() => setDraggedFilePath(null)}
            onClick={() => { setActiveFile(path); switchPanel("code"); }}
            className={`flex min-w-0 flex-1 items-center gap-2 py-1.5 pr-1 text-left text-xs ${draggedFilePath === path ? "opacity-40" : ""} ${path === activeFile ? "text-white" : "text-slate-400"}`}
            style={{ paddingLeft: 26 + depth * 14 }}
          >
            <FileCode2 className={`h-3.5 w-3.5 shrink-0 ${fileIcon(path)}`} />
            <span className="truncate">{node.name}</span>
          </button>
          <button type="button" onClick={() => { setRenameFileFrom(path); setRenameFileName(path); setRenameFileOpen(true); }} className="rounded p-1 text-slate-600 opacity-100 transition hover:bg-cyan-400/10 hover:text-cyan-200 sm:opacity-0 sm:group-hover:opacity-100" aria-label={`Rename ${path}`} title="Rename file">
            <Pencil className="h-3 w-3" />
          </button>
          <button type="button" onClick={() => deleteFile(path)} className="mr-1 rounded p-1 text-slate-600 opacity-100 transition hover:bg-red-500/10 hover:text-red-300 sm:opacity-0 sm:group-hover:opacity-100" aria-label={`Delete ${path}`}>
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      );
    });

  const srcDoc = useMemo(() => buildSrcDocWithConsole(files, previewAssetDataUrls), [files, previewAssetDataUrls]);
  useEffect(() => {
    agentChatEndRef.current?.scrollIntoView({ behavior: busy ? "auto" : "smooth", block: "end" });
  }, [messages, busy]);
  useEffect(() => {
    terminalRecoveryFilesRef.current = files;
  }, [files]);

  useEffect(() => {
    let cancelled = false;
    const language = LanguageDescription.matchFilename(languages, activeFile);
    if (!language) {
      setFileLanguage([]);
      return () => {
        cancelled = true;
      };
    }
    void language
      .load()
      .then((support) => {
        if (!cancelled) setFileLanguage([support]);
      })
      .catch(() => {
        if (!cancelled) setFileLanguage([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeFile]);

  const editorExtensions = useMemo(
    () => [keymap.of([indentWithTab]), ...fileLanguage],
    [fileLanguage],
  );

  useEffect(() => {
    const container = terminalContainerRef.current;
    if (agentPanelMode !== "terminal" || !terminalConnection || !container) return;

    const terminal = new XTerm({
      cursorBlink: true,
      cursorStyle: "bar",
      convertEol: true,
      allowTransparency: false,
      scrollback: 3000,
      fontSize: 14,
      lineHeight: 1.2,
      smoothScrollDuration: 0,
      minimumContrastRatio: 4.5,
      fontFamily: '"Cascadia Code", "Fira Code", Consolas, Menlo, monospace',
      theme: {
        background: "#050a12",
        foreground: "#dbeafe",
        cursor: "#34d399",
        selectionBackground: "#164e63",
        black: "#0b1220",
        green: "#34d399",
        brightGreen: "#6ee7b7",
        cyan: "#67e8f9",
        brightCyan: "#a5f3fc",
      },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(container);
    xtermRef.current = terminal;
    const fitWhenVisible = () => {
      if (container.clientWidth < 2 || container.clientHeight < 2) return;
      fit.fit();
      terminal.refresh(0, Math.max(0, terminal.rows - 1));
    };
    void document.fonts?.ready.then(() => requestAnimationFrame(fitWhenVisible));
    requestAnimationFrame(() => requestAnimationFrame(fitWhenVisible));

    const socket = new WebSocket(terminalConnection.url, [
      "experts-terminal",
      terminalConnection.token,
    ]);
    socket.binaryType = "arraybuffer";
    terminalSocketRef.current = socket;

    socket.onopen = () => {
      terminalLastActivityRef.current = Date.now();
      setTerminalReady(true);
      setShowConnectionCinematic(false);
      terminal.focus();
      terminal.writeln("\r\n[ExpertsTeam Agent workspace restored.]");
      terminal.write("\r\nConnected to your project workspace.\r\n");
      socket.send(
        "\u0000" + JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }),
      );
    };
    socket.onmessage = (event) => {
      // Keep binary PTY frames as bytes. Decoding each WebSocket frame separately
      // can split UTF-8 box-drawing characters and corrupt Kilo's full-screen UI.
      if (typeof event.data === "string") terminal.write(event.data);
      else if (event.data instanceof ArrayBuffer) terminal.write(new Uint8Array(event.data));
    };
    socket.onerror = () => {
      setTerminalReady(false);
      setShowConnectionCinematic(false);
      terminal.writeln("\r\n[connection error]");
    };
    socket.onclose = () => { setTerminalReady(false); setShowConnectionCinematic(false); };

    const markTerminalActivity = () => {
      terminalLastActivityRef.current = Date.now();
    };
    container.addEventListener("pointerdown", markTerminalActivity);
    const input = terminal.onData((value) => {
      markTerminalActivity();
      if (socket.readyState === WebSocket.OPEN) socket.send(value);
    });
    const resize = terminal.onResize(({ cols, rows }) => {
      if (socket.readyState === WebSocket.OPEN)
        socket.send("\u0000" + JSON.stringify({ type: "resize", cols, rows }));
    });
    let resizeFrame = 0;
    const fitAndSync = () => {
      if (container.clientWidth < 2 || container.clientHeight < 2) return;
      fit.fit();
      terminal.refresh(0, Math.max(0, terminal.rows - 1));
      if (socket.readyState === WebSocket.OPEN)
        socket.send(
          "\u0000" + JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }),
        );
    };
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(resizeFrame);
      resizeFrame = window.requestAnimationFrame(fitAndSync);
    });
    observer.observe(container);
    resizeFrame = window.requestAnimationFrame(fitAndSync);

    return () => {
      window.cancelAnimationFrame(resizeFrame);
      observer.disconnect();
      input.dispose();
      resize.dispose();
      container.removeEventListener("pointerdown", markTerminalActivity);
      socket.close();
      terminal.dispose();
      if (terminalSocketRef.current === socket) terminalSocketRef.current = null;
      if (xtermRef.current === terminal) xtermRef.current = null;
      setTerminalReady(false);
    };
  }, [terminalConnection, agentPanelMode]);

  useEffect(() => {
    const container = legacyTerminalContainerRef.current;
    if (panel !== "terminal" || !terminalConnection || !container) return;
    const terminal = new XTerm({
      cursorBlink: true, cursorStyle: "bar", convertEol: true, scrollback: 5000,
      fontSize: 13, lineHeight: 1.2, smoothScrollDuration: 0,
      fontFamily: '"Cascadia Code", "Fira Code", Consolas, Menlo, monospace',
      theme: { background: "#050a12", foreground: "#dbeafe", cursor: "#34d399", selectionBackground: "#164e63" },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(container);
    legacyTerminalRef.current = terminal;
    container.style.width = "100%";
    container.style.height = "100%";
    requestAnimationFrame(() => {
      if (container.clientWidth > 1 && container.clientHeight > 1) fit.fit();
      terminal.focus();
    });
    const socket = new WebSocket(terminalConnection.url, ["experts-terminal-plain", terminalConnection.token]);
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      terminal.writeln("\r\nConnected to your original Linux shell.");
      socket.send("\u0000" + JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }));
      terminal.focus();
    };
    socket.onmessage = (event) => {
      if (typeof event.data === "string") terminal.write(event.data);
      else if (event.data instanceof ArrayBuffer) terminal.write(new Uint8Array(event.data));
    };
    socket.onerror = () => terminal.writeln("\r\n[Linux shell connection error]");
    const input = terminal.onData((value) => { if (socket.readyState === WebSocket.OPEN) socket.send(value); });
    const resize = terminal.onResize(({ cols, rows }) => {
      if (socket.readyState === WebSocket.OPEN) socket.send("\u0000" + JSON.stringify({ type: "resize", cols, rows }));
    });
    let frame = 0;
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        fit.fit();
        if (socket.readyState === WebSocket.OPEN) socket.send("\u0000" + JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }));
      });
    });
    observer.observe(container);
    return () => {
      window.cancelAnimationFrame(frame); observer.disconnect();
      input.dispose(); resize.dispose(); socket.close(); terminal.dispose();
      if (legacyTerminalRef.current === terminal) legacyTerminalRef.current = null;
    };
  }, [panel, terminalConnection]);

  // A second WebSocket creates an independent bash process in the same Daytona workspace.
  useEffect(() => {
    const container = splitTerminalContainerRef.current;
    if (panel !== "terminal" || !splitTerminalOpen || !terminalConnection || !container) return;
    const terminal = new XTerm({
      cursorBlink: true, cursorStyle: "bar", convertEol: true, scrollback: 5000,
      fontSize: 12, lineHeight: 1.2, smoothScrollDuration: 0,
      fontFamily: '"Cascadia Code", "Fira Code", Consolas, Menlo, monospace',
      theme: { background: "#050a12", foreground: "#dbeafe", cursor: "#34d399", selectionBackground: "#164e63" },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(container);
    splitTerminalRef.current = terminal;
    container.style.width = "100%";
    container.style.height = "100%";
    requestAnimationFrame(() => {
      if (container.clientWidth > 1 && container.clientHeight > 1) fit.fit();
      terminal.focus();
    });
    const socket = new WebSocket(terminalConnection.url, ["experts-terminal-plain", terminalConnection.token]);
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      terminal.writeln("\r\nConnected to an independent shell in this project workspace.");
      socket.send("\u0000" + JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }));
      terminal.focus();
    };
    socket.onmessage = (event) => {
      if (typeof event.data === "string") terminal.write(event.data);
      else if (event.data instanceof ArrayBuffer) terminal.write(new Uint8Array(event.data));
    };
    socket.onerror = () => terminal.writeln("\r\n[Second shell connection error]");
    const input = terminal.onData((value) => { if (socket.readyState === WebSocket.OPEN) socket.send(value); });
    const resize = terminal.onResize(({ cols, rows }) => {
      if (socket.readyState === WebSocket.OPEN) socket.send("\u0000" + JSON.stringify({ type: "resize", cols, rows }));
    });
    let frame = 0;
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        fit.fit();
        if (socket.readyState === WebSocket.OPEN) socket.send("\u0000" + JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }));
      });
    });
    observer.observe(container);
    return () => {
      window.cancelAnimationFrame(frame); observer.disconnect();
      input.dispose(); resize.dispose(); socket.close(); terminal.dispose();
      if (splitTerminalRef.current === terminal) splitTerminalRef.current = null;
    };
  }, [panel, splitTerminalOpen, terminalConnection]);

  const { data: projects = [], isLoading: projectsLoading } = useQuery({
    queryKey: ["agent-projects", user?.id],
    enabled: !!user,
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase
        .from("agent_projects")
        .select("id,name,messages,published,slug,deployment_url,thumbnail_url,github_repo,cloud_connection_id,updated_at")
        .eq("user_id", user.id)
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as ProjectRow[];
    },
  });

  useEffect(() => {
    const handleStudioShortcut = (event: KeyboardEvent) => {
      const command = event.ctrlKey || event.metaKey;
      if (command && !event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void persist().catch((error) => toast.error(error instanceof Error ? error.message : "Could not save this project."));
      } else if (command && event.shiftKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setQuickOpen(true);
      } else if (command && event.key === "Enter") {
        event.preventDefault();
        void runProject();
      } else if (command && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setGlobalSearchOpen(true);
      } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "k" && panel === "code") {
        event.preventDefault();
        const monacoSelection = monacoEditorRef.current?.getSelectionText();
        const codeMirrorSelection = editorRef.current?.state.selection.main;
        const selectedCode = monacoSelection ?? (codeMirrorSelection && codeMirrorSelection.from !== codeMirrorSelection.to
          ? editorRef.current?.state.sliceDoc(codeMirrorSelection.from, codeMirrorSelection.to)
          : null);
        if (!selectedCode) {
          toast.info("Select a code block in the editor first, then press Ctrl/Cmd+K.");
          return;
        }
        setInlineEditSelection(selectedCode.slice(0, 12000));
        setInlineEditPrompt("");
        setInlineEditOpen(true);
      } else if (event.key === "F1") {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener("keydown", handleStudioShortcut);
    return () => window.removeEventListener("keydown", handleStudioShortcut);
  }, [panel, persist, runProject]);

  const activeProjectSlug = projects.find((project) => project.id === projectId)?.slug ?? null;

  const { data: cloudConnections = [] } = useQuery({
    queryKey: ["cloud-connections", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_cloud_connections")
        .select("id,display_name,project_ref")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  useEffect(() => {
    if (!cloudConnectionId && cloudConnections.length === 1) setCloudConnectionId(cloudConnections[0]!.id);
  }, [cloudConnectionId, cloudConnections]);
  const databaseProjectRef = cloudConnections.find((connection) => connection.id === cloudConnectionId)?.project_ref ?? null;


  const { data: developerVaultRows = [], isLoading: developerVaultLoading } = useQuery({
    queryKey: ["developer-vault-import-list", user?.id],
    enabled: Boolean(user && (isAdmin || isDeveloper)),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("developer_vault_items")
        .select("group_id,group_name,group_kind,relative_path,created_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const developerVaultGroups = useMemo(() => {
    const grouped = new Map<string, DeveloperVaultGroup>();
    for (const row of developerVaultRows) {
      const current = grouped.get(row.group_id);
      if (current) current.count += 1;
      else grouped.set(row.group_id, {
        id: row.group_id,
        name: row.group_name,
        count: 1,
        kind: row.group_kind,
        createdAt: row.created_at,
      });
    }
    return Array.from(grouped.values());
  }, [developerVaultRows]);

  const { data: checkpoints = [] } = useQuery({
    queryKey: ["agent-project-checkpoints", projectId],
    enabled: Boolean(user && projectId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("agent_project_checkpoints")
        .select("id,name,files,created_at,is_bookmarked")
        .eq("project_id", projectId!)
        .order("is_bookmarked", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return (data ?? []) as unknown as CheckpointRow[];
    },
  });

  const checkpointDiffFiles = useMemo(() => {
    const left = checkpoints.find((checkpoint) => checkpoint.id === checkpointDiffLeftId);
    const right = checkpoints.find((checkpoint) => checkpoint.id === checkpointDiffRightId);
    if (!left || !right) return [];
    const leftFiles = (left.files ?? {}) as ProjectFiles;
    const rightFiles = (right.files ?? {}) as ProjectFiles;
    const paths = new Set([...Object.keys(leftFiles), ...Object.keys(rightFiles)]);
    return [...paths].map((path) => ({
      path,
      before: leftFiles[path] ?? "",
      after: rightFiles[path] ?? "",
      added: !Object.prototype.hasOwnProperty.call(leftFiles, path),
      removed: !Object.prototype.hasOwnProperty.call(rightFiles, path),
    })).filter((item) => item.before !== item.after);
  }, [checkpoints, checkpointDiffLeftId, checkpointDiffRightId]);

  useEffect(() => {
    if (checkpointDiffFiles.length && !checkpointDiffFiles.some((item) => item.path === selectedCheckpointDiffPath)) {
      setSelectedCheckpointDiffPath(checkpointDiffFiles[0]!.path);
    }
  }, [checkpointDiffFiles, selectedCheckpointDiffPath]);

  useEffect(() => {
    if (checkpoints.length >= 2) {
      setCheckpointDiffLeftId((current) => current || checkpoints[1]!.id);
      setCheckpointDiffRightId((current) => current || checkpoints[0]!.id);
    }
  }, [checkpoints]);

  useEffect(() => {
    const session = terminalConnection;
    if (!session) return;
    return () => {
      if (busyRef.current) {
        void stopTerminal({ data: { sandboxName: session.sandboxName } }).catch(() => undefined);
        return;
      }
      if (terminalSessionClosingRef.current.has(session.sandboxName)) {
        terminalSessionClosingRef.current.delete(session.sandboxName);
        return;
      }
      // Leaving Studio persists the authored project files before stopping
      // the disposable VM. If persistence fails, keep the VM alive so the
      // latest edits can still be recovered on the next visit.
      void syncTerminalFiles({
        data: { projectId: session.projectId, sandboxName: session.sandboxName },
      })
        .then(async ({ files: savedFiles }) => {
          if (!user?.id) throw new Error("The signed-in account is no longer available.");
          await saveProjectFiles(session.projectId, user.id, savedFiles);
          const { error } = await supabase.from("agent_projects")
            .update({ updated_at: new Date().toISOString() })
            .eq("id", session.projectId).eq("user_id", user.id);
          if (error) throw error;
          await stopTerminal({ data: { sandboxName: session.sandboxName } });
        })
        .catch(() => undefined);
    };
  }, [syncTerminalFiles, stopTerminal, terminalConnection?.sandboxName, terminalConnection?.projectId, user?.id]);


  // Agent builds run through the server-side Kilo gateway. Do not pull the
  // terminal's older snapshot while that independent request is updating the
  // canonical saved project; persist() pushes those changes into Daytona.

  // Keep the Daytona sandbox's idle timer refreshed while its terminal is open.
  // If the browser disappears unexpectedly, Daytona still auto-stops the workspace.
  useEffect(() => {
    const session = terminalConnection;
    if (!session || session.provider !== "daytona" || session.projectId !== projectId) return;
    const heartbeat = window.setInterval(() => {
      void refreshTerminal({
        data: { projectId: session.projectId, sandboxName: session.sandboxName },
      }).catch(() => undefined);
    }, 5 * 60 * 1000);
    return () => window.clearInterval(heartbeat);
  }, [terminalConnection?.sandboxName, terminalConnection?.projectId, terminalConnection?.provider, projectId, refreshTerminal]);

  // Keep the Daytona preview session warm and recover it after an idle stop.
  // The server checks whether the dev server is already healthy, so this does not
  // restart a working preview on every heartbeat.
  useEffect(() => {
    if (!runtimeUrl || !projectId) return;
    let active = true;
    let checking = false;
    const heartbeat = window.setInterval(
      async () => {
        if (checking || !active) return;
        checking = true;
        try {
          let result: Awaited<ReturnType<typeof startPreview>> | null = null;
          let lastError: unknown;
          for (let attempt = 1; attempt <= 3 && active; attempt++) {
            try {
              result = await startPreview({ data: { projectId } });
              break;
            } catch (error) {
              lastError = error;
              if (attempt < 3) {
                setRuntimeStatus("Preview reconnecting");
                await new Promise((resolve) => window.setTimeout(resolve, attempt * 2500));
              }
            }
          }
          if (!active) return;
          if (!result)
            throw lastError instanceof Error
              ? lastError
              : new Error("Preview health check failed.");
          setRuntimeStatus("Running · Daytona");
          setRemoteVisualSelectSupported(Boolean(result.visualSelectSupported));
          if (result.recovered) {
            setRuntimeUrl(result.url);
            setPreviewKey((value) => value + 1);
            setLogs((current) => [
              ...current.slice(-199),
              {
                type: "runtime",
                message: "Preview automatically recovered after Daytona stopped the workspace.",
              },
            ]);
          }
        } catch (error) {
          if (!active) return;
          const message = error instanceof Error ? error.message : "Preview health check failed.";
          setRuntimeStatus("Preview reconnecting");
          setLogs((current) => [...current.slice(-199), { type: "warn", message }]);
        } finally {
          checking = false;
        }
      },
      10 * 60 * 1000,
    );
    return () => {
      active = false;
      window.clearInterval(heartbeat);
    };
  }, [runtimeUrl, projectId, files, startPreview]);

  useEffect(() => {
    if (!runtimeUrl || !projectId) return;
    if (JSON.stringify(runtimeFilesRef.current) === JSON.stringify(files)) return;
    const nextFiles = files;
    const timer = window.setTimeout(() => {
      runtimeSyncQueueRef.current = runtimeSyncQueueRef.current
        .then(async () => {
          await persist({ files: nextFiles });
          await startPreview({ data: { projectId } });
          runtimeFilesRef.current = { ...nextFiles };
          setRuntimeStatus("Running · files synced");
        })
        .catch((error) => {
          const message = error instanceof Error ? error.message : "Could not sync project files.";
          setLogs((current) => [...current.slice(-199), { type: "error", message }]);
          setRuntimeStatus("Sync failed");
        });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [files, runtimeUrl, projectId]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as {
        __agentConsole?: boolean;
        __agentSelection?: boolean;
        __agentComponentTree?: boolean;
        __agentTreeSelection?: boolean;
        nodes?: { tag: string; selector: string; label: string; depth: number }[];
        __agentInlineTextEdit?: { originalText?: string; newText?: string };
        element?: { tag: string; selector: string; id: string; classes: string; text: string; outerHTML: string; styles: Record<string, string> };
        type?: string;
        message?: string;
      };
      if (data?.__agentInlineTextEdit) {
        const originalText = data.__agentInlineTextEdit.originalText?.trim() ?? "";
        const newText = data.__agentInlineTextEdit.newText?.trim() ?? "";
        const candidates = Object.entries(files).filter(([path, source]) =>
          /\.(html?|jsx?|tsx?|vue|svelte)$/i.test(path) && originalText && source.includes(originalText)
        );
        const matches = candidates.reduce((count, [, source]) => count + source.split(originalText).length - 1, 0);
        if (!originalText || !newText || !matches) {
          toast.error("Could not map the inline text edit back to source. Use the Visual Edit panel instead.");
        } else if (matches !== 1) {
          toast.error("This text appears more than once in source. Use the Visual Edit panel to target it safely.");
        } else {
          const [sourcePath, source] = candidates[0]!;
          const safeText = newText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
          const nextFiles = { ...files, [sourcePath]: source.replace(originalText, safeText) };
          setFiles(nextFiles);
          setDirty(true);
          setVisualSelectMode(false);
          setSelectedPreviewElement(null);
          if (projectId && user) {
            void persist({ files: nextFiles }).then(() => {
              setDirty(false);
              toast.success("Preview text updated and saved · 0 AI credits.");
            }).catch((error) => toast.error(error instanceof Error ? error.message : "Inline text edit could not be saved."));
          } else {
            toast.success("Preview text updated · 0 AI credits.");
          }
        }
        return;
      }
      if (data?.__agentComponentTree && Array.isArray(data.nodes)) {
        setComponentTreeNodes(data.nodes.slice(0, 180));
        return;
      }
      if (data?.__agentTreeSelection && data.element) {
        setSelectedPreviewElement(data.element);
        return;
      }
      if (data?.__agentSelection && data.element) {
        setSelectedPreviewElement(data.element);
        return;
      }
      if (!data?.__agentConsole) return;
      const logType = data.type ?? "log";
      const logMessage = data.message ?? "";
      setLogs((current) => [
        ...current.slice(-199),
        { type: logType, message: logMessage },
      ]);
      if (logType === "error") setPanel("console");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [files, projectId, user?.id, persist]);

  useEffect(() => {
    if (runtimeUrl && !remoteVisualSelectSupported) {
      setVisualSelectMode(false);
      setSelectedPreviewElement(null);
      return;
    }
    iframeRef.current?.contentWindow?.postMessage(
      { __agentVisualSelect: true, enabled: visualSelectMode },
      "*",
    );
  }, [visualSelectMode, previewKey, runtimeUrl, remoteVisualSelectSupported]);

  async function importTerminalChanges() {
    if (!projectId) return;
    try {
      if (!terminalConnection?.sandboxName) throw new Error("The Project builder session is no longer available.");
      if (terminalConnection.projectId !== projectId) throw new Error("This shell is still attached to another project. Switch the shell to this project before importing files.");
      const result = await syncTerminalFiles({ data: { projectId, sandboxName: terminalConnection.sandboxName } });
      const importedFiles = result.files;
      await persist({ files: importedFiles });
      setFiles(importedFiles);
      const nextActiveFile = Object.keys(importedFiles).includes(activeFile)
        ? activeFile
        : Object.keys(importedFiles)[0];
      if (nextActiveFile) setActiveFile(nextActiveFile);
      setDirty(false);
      toast.success("Imported " + Object.keys(importedFiles).length + " project files from Linux");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not import terminal changes.");
    }
  }

  async function closeTerminalSession(): Promise<ProjectFiles | null> {
    const session = terminalConnection;
    let syncedFiles: ProjectFiles | null = null;
    if (session && user) {
      try {
        const result = await syncTerminalFiles({
          data: { projectId: session.projectId, sandboxName: session.sandboxName },
        });
        await saveProjectFiles(session.projectId, user.id, result.files);
        const { error } = await supabase.from("agent_projects")
          .update({ updated_at: new Date().toISOString() })
          .eq("id", session.projectId).eq("user_id", user.id);
        if (error) throw error;
        syncedFiles = result.files;
        if (session.projectId === projectId) {
          terminalRecoveryFilesRef.current = result.files;
          setFiles(result.files);
          setDirty(false);
        }
      } catch (error) {
        // Do not stop or detach a workspace when its final file sync failed.
        // Keeping the session connected gives the user a chance to retry rather
        // than silently throwing away edits that may not have reached storage.
        const detail = error instanceof Error ? error.message : "Unknown sync error";
        throw new Error("Could not safely save the current workspace. The terminal session was kept open. " + detail);
      }
    }
    const sessionName = session?.sandboxName;
    if (sessionName) terminalSessionClosingRef.current.add(sessionName);
    const socket = terminalSocketRef.current;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
    terminalSocketRef.current = null;
    setTerminalConnection(null);
    setTerminalReady(false);
    try {
      if (sessionName) await stopTerminal({ data: { sandboxName: sessionName } });
    } catch {
      // The provider may already have expired the disposable VM.
    }
    return syncedFiles;
  }

  // Keep the project sandbox alive for the full lifetime of ExpertAI Studio.
  // It is stopped by the Studio unmount cleanup, not by idle typing time.

  async function chooseTerminalCli(): Promise<"kilo" | "opencode" | "aider"> {
    // Respect the admin-selected default without interrupting users with a browser prompt.
    try {
      const { data } = await supabase.from("site_settings").select("site_branding_settings").eq("id", 1).single();
      const root = data?.site_branding_settings && typeof data.site_branding_settings === "object" && !Array.isArray(data.site_branding_settings)
        ? data.site_branding_settings as Record<string, unknown> : {};
      const terminal = root.terminalSettings && typeof root.terminalSettings === "object" && !Array.isArray(root.terminalSettings)
        ? root.terminalSettings as Record<string, unknown> : {};
      const enabled = Array.isArray(terminal.enabledClis)
        ? terminal.enabledClis.filter((value): value is "kilo" | "opencode" | "aider" => value === "kilo" || value === "opencode" || value === "aider")
        : ["kilo"];
      const preferred = terminal.defaultCli;
      if (typeof preferred === "string" && enabled.includes(preferred as "kilo" | "opencode" | "aider")) return preferred as "kilo" | "opencode" | "aider";
      return (enabled[0] ?? "kilo") as "kilo" | "opencode" | "aider";
    } catch {
      return "kilo";
    }
  }

  async function openTerminal() {
    if (!DAYTONA_RUNTIME_ENABLED) {
      setAgentPanelMode("terminal");
      setRuntimeStatus("Cloud terminal temporarily unavailable");
      toast.info("The Daytona terminal is temporarily unavailable. Your Agent Builder files remain saved and can still be edited.");
      return;
    }
    // Reuse a live socket. A saved connection object alone is not proof that
    // the browser WebSocket is still open: the PTY can exit while the sandbox
    // and its project files remain available.
    const sameProjectSession = terminalConnection?.projectId === projectId;
    if (sameProjectSession && terminalReady && terminalSocketRef.current?.readyState === WebSocket.OPEN) {
      setShowConnectionCinematic(false);
      setAgentPanelMode("terminal");
      terminalLastActivityRef.current = Date.now();
      return;
    }
    // First launch / page refresh gets the connection animation. Reconnecting
    // an existing workspace or switching projects happens quietly in the background.
    setConnectionProgress(0);
    setShowConnectionCinematic(!terminalConnection);
    try {
      const selectedCli = await chooseTerminalCli();
      let nextFiles = files;
      const previousProjectId = terminalConnection?.projectId;
      if (terminalConnection && !sameProjectSession) {
        const syncedFiles = await closeTerminalSession();
        if (syncedFiles && previousProjectId === projectId) nextFiles = syncedFiles;
      } else if (sameProjectSession && terminalConnection) {
        // Save recoverable files if the sandbox is still reachable, but do not
        // stop the workspace just to reconnect its terminal socket.
        try {
          const synced = await syncTerminalFiles({
            data: { projectId: terminalConnection.projectId, sandboxName: terminalConnection.sandboxName },
          });
          nextFiles = synced.files;
          terminalSyncedFilesRef.current = { ...synced.files };
          terminalSyncPausedRef.current = false;
        } catch {
          // Keep the last saved editor contents; the server will retry workspace startup.
        }
      }
      const activeProjectId = await persist({ files: nextFiles });
      const connection = await connectTerminal({
        data: { projectId: activeProjectId, username: terminalUsername, cli: selectedCli },
      });
      setTerminalConnection({ ...connection, projectId: activeProjectId, cli: selectedCli });
      terminalSyncedFilesRef.current = { ...nextFiles };
      terminalSyncPausedRef.current = false;
      setConnectionProgress(100);
      setShowConnectionCinematic(false);
      setRuntimeStatus("CLI connected");
      if (connection.toolkitStatus === "installing") toast.info("The CTF starter toolkit is installing in the Linux sandbox.");
    } catch (error) {
      setShowConnectionCinematic(false);
      setRuntimeStatus("CLI connection failed");
      const message =
        error instanceof Error ? error.message : "Could not start the project builder.";
      toast.error(message);
    }
  }

  openTerminalRef.current = openTerminal;

  useEffect(() => {
    if (!terminalConnection || terminalConnection.projectId === projectId) return;
    void openTerminalRef.current();
  }, [projectId, terminalConnection?.projectId]);

  // Restore the latest project first, then automatically connect the admin-selected
  // CLI (OpenCode/Kilo/Aider) once the workspace files are ready.
  useEffect(() => {
    if (!user?.id || projectsLoading || projectRestoreStartedRef.current) return;
    if (!projectId && projects.length > 0) {
      const mostRecentSavedProject = projects[0];
      if (mostRecentSavedProject) {
        // Lock the composer before awaiting file restoration. Otherwise a fast
        // first prompt can be overwritten by openProject's later setMessages(savedMessages).
        projectRestoreStartedRef.current = true;
        setProjectRestoring(true);
        void openProject(mostRecentSavedProject).catch((error) => {
          projectRestoreStartedRef.current = false;
          toast.error(error instanceof Error ? error.message : "Could not restore your saved project.");
        }).finally(() => {
          setProjectRestoring(false);
        });
        return;
      }
      toast.error("Your saved projects were found, but none currently contains recoverable source files. No new project was created.");
      return;
    }
    projectRestoreStartedRef.current = true;
  }, [user?.id, projectsLoading, projects, projectId]);

  // Terminal allocation is intentionally user-initiated from the Terminal workspace.

  async function importLocalProjectFiles(selectedFiles: FileList | File[]) {
    const incoming = Array.from(selectedFiles);
    if (!incoming.length || !user) return;
    const nextFiles: ProjectFiles = { ...files };
    const binaryFiles: Array<{ path: string; file: File; mimeType: string }> = [];
    let imported = 0;
    let skipped = 0;
    const mimeByExtension: Record<string, string> = {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
      ico: "image/x-icon", svg: "image/svg+xml", pdf: "application/pdf", zip: "application/zip",
      gz: "application/gzip", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
      mp4: "video/mp4", mp3: "audio/mpeg", wav: "audio/wav", mov: "video/quicktime",
      avi: "video/x-msvideo", wasm: "application/wasm",
    };
    const safePath = (value: string) => {
      const path = value.replace(/\\/g, "/").replace(/^\/+/, "");
      return path && path.length <= 1024 && !path.split("/").some((part) => !part || part === "." || part === ".." || part.startsWith(".")) && !/(^|\/)\.env($|\.)/i.test(path)
        ? path
        : "";
    };

    for (const file of incoming) {
      const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      if (relativePath.toLowerCase().endsWith(".zip")) {
        try {
          const extracted = await extractZipTextFiles(file);
          skipped += extracted.skipped;
          for (const entry of extracted.files) {
            const path = safePath(entry.path);
            if (!path) { skipped += 1; continue; }
            nextFiles[path] = entry.content;
            imported += 1;
          }
          for (const entry of extracted.assets) {
            const path = safePath(entry.path);
            if (!path) { skipped += 1; continue; }
            const buffer = new ArrayBuffer(entry.data.byteLength);
            new Uint8Array(buffer).set(entry.data);
            binaryFiles.push({ path, file: new File([buffer], path, { type: entry.mimeType }), mimeType: entry.mimeType });
            delete nextFiles[path];
            imported += 1;
          }
        } catch { skipped += 1; }
        continue;
      }
      const path = safePath(relativePath);
      if (!path) { skipped += 1; continue; }
      const textLike = file.type.startsWith("text/") || /\.(?:[cm]?[jt]sx?|json|css|scss|html?|md|mdx|xml|ya?ml|toml|ini|py|java|c|h|cpp|cs|go|rs|php|sql|sh|bat|ps1|svg|txt|env\.example)$/i.test(path);
      try {
        if (textLike) {
          nextFiles[path] = await file.text();
        } else {
          const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
          const mimeType = file.type || mimeByExtension[extension] || "application/octet-stream";
          binaryFiles.push({ path, file, mimeType });
          delete nextFiles[path];
        }
        imported += 1;
      } catch { skipped += 1; }
    }

    if (!imported) {
      toast.error("No supported source files or binary assets were imported.");
      return;
    }
    if (!window.confirm("Import " + imported + " file(s) into this project? Existing paths will be replaced. Large JPEG, PNG and WebP assets will be optimized when this can reduce their size without changing file paths.")) return;

    let imageBytesSaved = 0;
    let activeProjectId = projectId;
    for (let index = 0; index < binaryFiles.length; index++) {
      const asset = binaryFiles[index]!;
      if (!asset.mimeType.startsWith("image/")) continue;
      const optimized = await optimizeImportedImage(asset.file);
      if (optimized !== asset.file) {
        imageBytesSaved += asset.file.size - optimized.size;
        binaryFiles[index] = { ...asset, file: optimized };
      }
    }

    try {
      if (!binaryFiles.length) {
        await persist({ files: nextFiles });
      } else {
        // Create a project first when this is a new workspace; existing projects
        // stage the complete tree so text files and binary assets finalize together.
        activeProjectId = activeProjectId ?? await persist({ files: nextFiles });
        const { data: oldAssets, error: oldAssetsError } = await supabase
          .from("agent_project_assets")
          .select("file_path,storage_path,mime_type,size_bytes,sha256")
          .eq("project_id", activeProjectId)
          .eq("user_id", user.id);
        if (oldAssetsError) throw oldAssetsError;

        const importId = crypto.randomUUID();
        const replacedPaths = new Set([...Object.keys(nextFiles), ...binaryFiles.map((asset) => asset.path)]);
        const retainedAssets = (oldAssets ?? []).filter((asset) => !replacedPaths.has(asset.file_path));
        const retainedStoragePaths = new Set(retainedAssets.map((asset) => asset.storage_path));
        const uploadedPaths: string[] = [];
        try {
          const stagedAssets = [
            ...retainedAssets.map((asset) => ({
              import_id: importId,
              project_id: activeProjectId,
              user_id: user.id,
              file_path: asset.file_path,
              storage_path: asset.storage_path,
              mime_type: asset.mime_type,
              size_bytes: asset.size_bytes,
              sha256: asset.sha256,
            })),
          ];
          for (const asset of binaryFiles) {
            const buffer = await asset.file.arrayBuffer();
            const digest = await crypto.subtle.digest("SHA-256", buffer);
            const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
            const storagePath = user.id + "/" + activeProjectId + "/" + importId + "/" + asset.path;
            const { error: uploadError } = await supabase.storage.from("builder-project-assets").upload(
              storagePath,
              new Blob([buffer], { type: asset.mimeType }),
              { contentType: asset.mimeType, cacheControl: "31536000", upsert: false },
            );
            if (uploadError) throw new Error("Could not upload " + asset.path + ": " + uploadError.message);
            uploadedPaths.push(storagePath);
            stagedAssets.push({
              import_id: importId,
              project_id: activeProjectId,
              user_id: user.id,
              file_path: asset.path,
              storage_path: storagePath,
              mime_type: asset.mimeType,
              size_bytes: asset.file.size,
              sha256,
            });
          }

          for (let offset = 0; offset < stagedAssets.length; offset += 50) {
            const { error } = await supabase.from("agent_project_asset_staging").insert(stagedAssets.slice(offset, offset + 50));
            if (error) throw new Error("Could not stage binary assets: " + error.message);
          }
          const textRows = Object.entries(nextFiles).map(([filePath, content]) => ({
            import_id: importId,
            project_id: activeProjectId,
            user_id: user.id,
            file_path: filePath,
            content,
          }));
          for (let offset = 0; offset < textRows.length; offset += 100) {
            const { error } = await supabase.from("agent_project_file_staging").insert(textRows.slice(offset, offset + 100));
            if (error) throw new Error("Could not stage source files: " + error.message);
          }
          if (!textRows.length && !stagedAssets.length) throw new Error("There are no project files to finalize.");
          const { error: finalizeError } = await supabase.rpc("finalize_agent_project_workspace_staging", {
            p_project_id: activeProjectId,
            p_import_id: importId,
          });
          if (finalizeError) throw new Error("Could not finalize imported project assets: " + finalizeError.message);

          const oldPaths = (oldAssets ?? []).map((asset) => asset.storage_path).filter((storagePath) => !retainedStoragePaths.has(storagePath) && !uploadedPaths.includes(storagePath));
          if (oldPaths.length) {
            const { error: cleanupError } = await supabase.storage.from("builder-project-assets").remove(oldPaths);
            if (cleanupError) console.warn("[ExpertsTeam] Previous binary asset cleanup is pending:", cleanupError.message);
          }
        } catch (error) {
          await supabase.from("agent_project_asset_staging").delete().eq("import_id", importId).eq("project_id", activeProjectId).eq("user_id", user.id);
          await supabase.from("agent_project_file_staging").delete().eq("import_id", importId).eq("project_id", activeProjectId).eq("user_id", user.id);
          if (uploadedPaths.length) await supabase.storage.from("builder-project-assets").remove(uploadedPaths);
          throw error;
        }
      }

      if (binaryFiles.length && terminalConnection?.projectId === activeProjectId) {
        try {
          await syncTerminalWorkspace({ data: { projectId: activeProjectId, sandboxName: terminalConnection.sandboxName } });
          terminalSyncedFilesRef.current = { ...nextFiles };
          terminalSyncPausedRef.current = false;
        } catch (error) {
          terminalSyncPausedRef.current = true;
          const message = error instanceof Error ? error.message : "Could not sync imported assets to the terminal.";
          setLogs((current) => [...current.slice(-199), { type: "warn", message: "Imported files are saved, but the terminal needs reconnecting: " + message }]);
        }
      }
      setFiles(nextFiles);
      setActiveFile(Object.keys(nextFiles).find((path) => !Object.prototype.hasOwnProperty.call(files, path)) ?? Object.keys(nextFiles)[0] ?? "index.html");
      setDirty(false);
      setPreviewKey((value) => value + 1);
      toast.success("Imported and auto-saved " + imported + " file(s)" + (skipped ? " · " + skipped + " skipped" : "") + (binaryFiles.length ? " · " + binaryFiles.length + " binary assets" : "") + (imageBytesSaved > 0 ? " · optimized images by " + (imageBytesSaved / 1_000_000).toFixed(2) + " MB" : "") + ".");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Imported files could not be saved.");
    }
  }

  function downloadActiveFile() {
    const content = files[activeFile];
    if (content === undefined) return;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = activeFile.split("/").pop() || "project-file.txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadProjectBundle() {
    const payload = {
      format: "expertsteam-project",
      version: 1,
      name: name.trim() || "Untitled project",
      exportedAt: new Date().toISOString(),
      files,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = (name.trim() || "expertsteam-project").replace(/[^a-z0-9-_]+/gi, "-") + ".expertsteam-project.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success("Project files exported");
  }

  async function createPortForward() {
    if (!projectId || !terminalConnection?.sandboxName || terminalConnection.projectId !== projectId) {
      toast.info("Connect this project's Daytona terminal before forwarding a port.");
      return;
    }
    const port = Number(portForwardPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      toast.error("Enter a valid TCP port between 1 and 65535.");
      return;
    }
    setPortForwardBusy(true);
    setPortForwardUrl("");
    try {
      const result = await forwardProjectPort({
        data: { projectId, sandboxName: terminalConnection.sandboxName, port },
      });
      setPortForwardUrl(result.url);
      toast.success("Port " + port + " is forwarded.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not forward this port.");
    } finally {
      setPortForwardBusy(false);
    }
  }

  async function runWebhookTest() {
    if (!projectId || !terminalConnection?.sandboxName || terminalConnection.projectId !== projectId) {
      toast.info("Connect this project's Daytona terminal before sending a test request.");
      return;
    }
    let target: URL;
    try {
      target = new URL(webhookTestUrl.trim());
    } catch {
      toast.error("Enter a valid HTTPS endpoint URL.");
      return;
    }
    const allowedOrigins = [runtimeUrl, publishedUrl].filter(Boolean).flatMap((value) => {
      try { return [new URL(value!).origin]; } catch { return []; }
    });
    if (target.protocol !== "https:" || target.username || target.password || !allowedOrigins.includes(target.origin)) {
      toast.error("For safety, the tester only sends HTTPS requests to this project's current preview or published origin.");
      return;
    }
    if (webhookTestMethod !== "GET") {
      try { JSON.parse(webhookTestBody); } catch {
        toast.error("The test payload must be valid JSON.");
        return;
      }
    }
    const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
    const bytes = new TextEncoder().encode(webhookTestBody);
    const encodedBody = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
    const writeOut = "'\\nHTTP_STATUS:%{http_code}\\n'";
    const command = webhookTestMethod === "GET"
      ? "curl --silent --show-error --max-time 20 --request GET --write-out " + writeOut + " " + quote(target.toString())
      : "printf '%s' " + quote(encodedBody) + " | base64 -d | curl --silent --show-error --max-time 20 --request " +
        quote(webhookTestMethod) + " --header 'Content-Type: application/json' --data-binary @- --write-out " +
        writeOut + " " + quote(target.toString());
    setWebhookTestBusy(true);
    setWebhookTestOutput("Sending request from the project's Daytona workspace…");
    try {
      const result = await runTerminalCommand({
        data: { projectId, sandboxName: terminalConnection.sandboxName, command },
      });
      const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
      setWebhookTestOutput((output || "(The endpoint returned an empty response.)").slice(0, 12000));
      const statusCode = Number(output.match(/HTTP_STATUS:(\d{3})/)?.[1] ?? 0);
      if (result.exitCode === 0 && statusCode >= 200 && statusCode < 400) {
        toast.success("Webhook test returned HTTP " + statusCode + ".");
      } else {
        toast.warning(statusCode ? "Webhook test returned HTTP " + statusCode + "." : "Webhook test request failed. Review the response below.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Webhook test failed.";
      setWebhookTestOutput(message);
      toast.error(message);
    } finally {
      setWebhookTestBusy(false);
    }
  }

  async function runProjectTypecheck() {
    if (!projectId || !terminalConnection?.sandboxName) {
      toast.info("Connect the project's Linux terminal before running diagnostics.");
      return;
    }
    setTypecheckBusy(true);
    try {
      const result = await runTerminalCommand({
        data: {
          projectId,
          sandboxName: terminalConnection.sandboxName,
          command: "if [ -x node_modules/.bin/tsc ]; then node_modules/.bin/tsc --noEmit --pretty false; else echo 'TypeScript compiler is not installed in this project.'; exit 2; fi",
        },
      });
      const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
      const diagnostics = [...output.matchAll(/^(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s*(.*)$/gm)].map((match) => ({
        path: match[1] ?? "",
        line: Number(match[2] ?? 1),
        column: Number(match[3] ?? 1),
        code: match[5] ?? "TS",
        message: match[6] ?? "",
      }));
      setTypecheckOutput(output);
      setTypecheckDiagnostics(diagnostics);
      setTypecheckOpen(true);
      if (result.exitCode === 0) toast.success("TypeScript check passed.");
      else toast.warning(diagnostics.length ? diagnostics.length + " TypeScript issue(s) found." : "TypeScript check failed. Review the terminal output.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "TypeScript diagnostics failed.");
    } finally {
      setTypecheckBusy(false);
    }
  }

  function openTypecheckDiagnostic(diagnostic: { path: string; line: number; column: number; code: string; message: string }) {
    setActiveFile(diagnostic.path);
    setOpenFileTabs((tabs) => tabs.includes(diagnostic.path) ? tabs : [...tabs, diagnostic.path].slice(-8));
    switchPanel("code");
    requestAnimationFrame(() => {
      if (monacoEditorRef.current) {
        monacoEditorRef.current.revealLine(diagnostic.line);
        return;
      }
      const editor = editorRef.current;
      if (!editor) return;
      const line = Math.min(diagnostic.line, editor.state.doc.lines);
      const position = editor.state.doc.line(Math.max(1, line)).from + Math.max(0, diagnostic.column - 1);
      editor.dispatch({ selection: { anchor: Math.min(position, editor.state.doc.length) }, scrollIntoView: true });
    });
  }

  async function searchNpmPackages() {
    const query = packageSearchQuery.trim();
    if (!query) return;
    setPackageSearchBusy(true);
    try {
      const response = await fetch("https://registry.npmjs.org/-/v1/search?text=" + encodeURIComponent(query) + "&size=8", {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error("npm registry search failed (HTTP " + response.status + ").");
      const payload = await response.json() as { objects?: { package?: { name?: string; version?: string; description?: string } }[] };
      setPackageSearchResults((payload.objects ?? []).flatMap((item) => {
        const entry = item.package;
        if (!entry?.name || !entry.version) return [];
        return [{ name: entry.name, version: entry.version, description: (entry.description ?? "").slice(0, 220) }];
      }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not search npm packages.");
    } finally {
      setPackageSearchBusy(false);
    }
  }

  async function changeNpmPackage(packageName: string, version: string, action: "install" | "remove" = "install") {
    if (!projectId || !terminalConnection?.sandboxName) {
      toast.info("Connect the project's Linux terminal once before managing npm packages.");
      return;
    }
    if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/i.test(packageName) || (action === "install" && !/^[0-9][0-9A-Za-z.+-]*$/.test(version))) {
      toast.error("The package name or version is invalid.");
      return;
    }
    const operationKey = action + ":" + packageName;
    setPackageInstallBusy(operationKey);
    try {
      await persist({ files });
      const command = action === "install"
        ? "npm install --save " + packageName + "@" + version
        : "npm uninstall " + packageName;
      const result = await runTerminalCommand({
        data: { projectId, sandboxName: terminalConnection.sandboxName, command },
      });
      if (result.exitCode !== 0) throw new Error(result.stdout || "npm returned a non-zero exit code.");
      const synced = await syncTerminalFiles({ data: { projectId, sandboxName: terminalConnection.sandboxName } });
      await persist({ files: synced.files });
      setFiles(synced.files);
      setDirty(false);
      setPreviewKey((key) => key + 1);
      await queryClient.invalidateQueries({ queryKey: ["agent-projects", user?.id] });
      toast.success(action === "install" ? "Installed " + packageName + "@" + version : "Removed " + packageName + ".");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The npm operation failed.");
    } finally {
      setPackageInstallBusy(null);
    }
  }

  const installedNpmPackages = useMemo(() => {
    try {
      const manifest = JSON.parse(files["package.json"] ?? "{}") as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      return Object.entries({ ...(manifest.dependencies ?? {}), ...(manifest.devDependencies ?? {}) }).sort(([left], [right]) => left.localeCompare(right));
    } catch {
      return [];
    }
  }, [files]);

  async function downloadProjectZip() {
    try {
      const encoder = new TextEncoder();
      const archive = new Map<string, Uint8Array>();
      for (const [filePath, content] of Object.entries(files)) {
        if (isInternalAgentWorkspaceFile(filePath)) continue;
        archive.set(filePath, encoder.encode(content));
      }
      if (user && projectId) {
        const { data: assets, error } = await supabase
          .from("agent_project_assets")
          .select("file_path,storage_path")
          .eq("project_id", projectId)
          .eq("user_id", user.id);
        if (error) throw error;
        for (const asset of assets ?? []) {
          if (isInternalAgentWorkspaceFile(asset.file_path)) continue;
          const { data, error: downloadError } = await supabase.storage.from("builder-project-assets").download(asset.storage_path);
          if (downloadError || !data) throw new Error("Could not export " + asset.file_path + ": " + (downloadError?.message ?? "asset missing"));
          archive.set(asset.file_path, new Uint8Array(await data.arrayBuffer()));
        }
      }
      if (!archive.size) throw new Error("There are no project files to export.");
      const blob = createStoredZip([...archive.entries()].map(([path, data]) => ({ path, data })));
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = (name.trim() || "expertsteam-project").replace(/[^a-z0-9-_]+/gi, "-") + ".zip";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast.success("Exported " + archive.size + " project file(s) as ZIP.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export project ZIP.");
    }
  }

  function navigatePreview() {
    if (!runtimeUrl) return;
    try {
      const base = new URL(runtimeUrl);
      const target = new URL(previewAddress || runtimeUrl, base);
      if (target.origin !== base.origin) {
        toast.error("The preview browser can only open pages inside this sandbox.");
        return;
      }
      setPreviewAddress(target.toString());
      setPreviewKey((value) => value + 1);
    } catch {
      toast.error("Enter a valid preview path or URL.");
    }
  }

  async function loadPreviewAssetDataUrls(): Promise<Record<string, string>> {
    if (!projectId || !user) return {};
    const { data: assets, error } = await supabase
      .from("agent_project_assets")
      .select("file_path,storage_path,mime_type,size_bytes")
      .eq("project_id", projectId)
      .eq("user_id", user.id);
    if (error) throw new Error("Could not load preview assets: " + error.message);
    const totalBytes = (assets ?? []).reduce((sum, asset) => sum + Number(asset.size_bytes || 0), 0);
    if (totalBytes > 15_000_000) throw new Error("This browser-only preview supports up to 15 MB of binary assets. Reduce the asset size or add a project dev/start script for a server preview.");
    const urls: Record<string, string> = {};
    for (const asset of assets ?? []) {
      const { data: blob, error: downloadError } = await supabase.storage
        .from("builder-project-assets")
        .download(asset.storage_path);
      if (downloadError || !blob) throw new Error("Could not load preview asset " + asset.file_path + ".");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
      }
      urls[asset.file_path.replace(/^\.?\//, "").replace(/^\/+/, "")] =
        "data:" + (asset.mime_type || "application/octet-stream") + ";base64," + btoa(binary);
    }
    return urls;
  }

  async function runProject() {
    const packageManifest = (() => {
      try { return JSON.parse(files["package.json"] ?? "{}") as { scripts?: Record<string, string> }; }
      catch { return {}; }
    })();
    const hasRuntimeScript = Boolean(packageManifest.scripts?.dev || packageManifest.scripts?.start);
    const hasHtmlEntry = Boolean(files["index.html"] || Object.keys(files).some((filePath) => filePath.toLowerCase().endsWith(".html")));

    if (runtimeBusy) return;

    // Plain HTML/CSS/JS runs from srcDoc with no cloud VM or sandbox allocation.
    if (hasHtmlEntry && !hasRuntimeScript) {
      setRuntimeBusy(true);
      try {
        if (projectId && runtimeUrl) {
          try {
            await stopPreview({ data: { projectId } });
          } catch (error) {
            const message = error instanceof Error ? error.message : "The previous Daytona preview could not be stopped.";
            setLogs((current) => [...current.slice(-199), { type: "warn", message }]);
          }
        }
        try {
          setPreviewAssetDataUrls(await loadPreviewAssetDataUrls());
        } catch (error) {
          setPreviewAssetDataUrls({});
          const message = error instanceof Error ? error.message : "Binary assets could not be loaded into the browser preview.";
          setRuntimeStatus("Preview unavailable");
          setLogs([{ type: "error", message }]);
          toast.error(message);
          return;
        }
        switchPanel("preview");
        setRuntimeUrl(null);
        setRemoteVisualSelectSupported(false);
        setPreviewAddress("");
        setRuntimeStatus("Running · browser preview (no cloud VM)");
        setLogs((current) => [...current.slice(-199), { type: "runtime", message: "HTML, CSS and JavaScript are running directly in your browser. No cloud VM or sandbox quota is used." }]);
        setPreviewKey((current) => current + 1);
        toast.success("Browser preview is running");
      } finally {
        setRuntimeBusy(false);
      }
      return;
    }

    setRuntimeBusy(true);
    setRuntimeStatus("Preparing Daytona runtime…");
    switchPanel("preview");
    setLogs([]);
    try {
      const activeProjectId = await persist({ files });
      const result = await startPreview({ data: { projectId: activeProjectId } });
      setRuntimeUrl(result.url);
      setRemoteVisualSelectSupported(Boolean(result.visualSelectSupported));
      setPreviewAddress(result.url);
      setRuntimeStatus("Running · Daytona");
      runtimeFilesRef.current = { ...files };
      if (result.installOutput) setLogs([{ type: "runtime", message: result.installOutput }]);
      toast.success("Daytona preview is running");
    } catch (error) {
      const message = error instanceof Error ? error.message : "The Daytona preview could not start.";
      setRuntimeStatus("Could not start");
      setRuntimeUrl(null);
      setLogs((current) => [...current, { type: "error", message }]);
      toast.error(message);
    } finally {
      setRuntimeBusy(false);
    }
  }

  // Daytona preview starts only when the user presses Run; opening a project does not allocate a sandbox.

  async function stopProject() {
    if (!projectId || runtimeBusy) return;
    setRuntimeBusy(true);
    try {
      await stopPreview({ data: { projectId } });
      setRuntimeUrl(null);
      setPreviewAddress("");
      setRuntimeStatus("Stopped · project files preserved");
      toast.success("Preview stopped");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not stop the preview.");
    } finally {
      setRuntimeBusy(false);
    }
  }

  function resetRuntimeForProjectChange() {
    if (projectId && runtimeUrl) void stopPreview({ data: { projectId } }).catch(() => undefined);
    // Keep the user-scoped terminal connection alive while the project folder changes.
    setRuntimeUrl(null);
    setPreviewAssetDataUrls({});
    setPreviewAddress("");
    setRuntimeStatus("Not started");
    runtimeFilesRef.current = {};
  }

  async function publishProject() {
    if (!DAYTONA_RUNTIME_ENABLED) {
      toast.info("The Daytona runtime is temporarily unavailable. Your saved project and existing published apps are unaffected.");
      return;
    }
    if (publishing) return;
    setPublishing(true);
    setPublishedUrl(null);
    try {
      const activeProjectId = await persist();
      const existingSlug = projects.find((project) => project.id === activeProjectId)?.slug;
      const baseSlug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 48) || "my-app";
      const requestedSlug = window.prompt("Choose your public project URL. Use lowercase letters, numbers and hyphens.", existingSlug || baseSlug);
      if (requestedSlug === null) return;
      const slug = requestedSlug.toLowerCase().trim().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").replace(/-{2,}/g, "-");
      if (!/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(slug)) {
        toast.error("Choose a URL slug with 3–60 characters, using letters, numbers and hyphens.");
        return;
      }
      const requestedEnvironment = window.prompt("Deploy to which environment? Enter production or staging.", "production");
      if (requestedEnvironment === null) return;
      const environment = requestedEnvironment.trim().toLowerCase();
      if (environment !== "production" && environment !== "staging") {
        toast.error("Choose production or staging.");
        return;
      }
      if (environment === "staging") {
        const stagingPassword = window.prompt("Set or confirm the staging password (at least 8 characters).");
        if (stagingPassword === null) return;
        await setStagingPassword({ data: { projectId: activeProjectId, password: stagingPassword } });
      }
      const result = await publish({ data: { projectId: activeProjectId, slug, environment } });
      await queryClient.invalidateQueries({ queryKey: ["agent-projects", user?.id] });
      await queryClient.invalidateQueries({ queryKey: ["agent-project-deployments", activeProjectId] });
      const url = result.publicUrl;
      setPublishedUrl(url);
      toast.success(environment === "staging" ? "Your password-protected staging app is published" : "Your production app is published", {
        action: {
          label: "Open app",
          onClick: () => window.open(url, "_blank", "noopener,noreferrer"),
        },
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not publish this app.");
    } finally {
      setPublishing(false);
    }
  }

  function switchPanel(nextPanel: Panel) {
    setPanel(nextPanel);
    setPanelMotionPhase((phase) => phase === 0 ? 1 : 0);
  }

  useEffect(() => {
    liveCreditsRef.current = null;
    setLiveCredits(null);
  }, [user?.id]);

  useEffect(() => {
    if (liveCreditsRef.current === null && typeof profile?.ai_credits === "number") {
      liveCreditsRef.current = profile.ai_credits;
      setLiveCredits(profile.ai_credits);
    }
  }, [profile?.ai_credits]);

  useEffect(() => {
    if (!user?.id) return;
    const updateCredits = (payload: { new: Record<string, unknown> }) => {
      const next = Number(payload.new.ai_credits);
      if (!Number.isFinite(next)) return;
      const previous = liveCreditsRef.current ?? Number(profile?.ai_credits ?? 0);
      liveCreditsRef.current = next;
      setLiveCredits(next);
      if (next > previous) {
        toast.success("🎉 +" + (next - previous) + " AI credits added", {
          description: "Your ExpertsTeam balance is updated in real time.",
        });
      } else if (next < previous) {
        toast.info("Your AI credit balance was updated.");
      }
    };
    const channel = supabase
      .channel("studio-credit-balance-" + user.id)
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "user_credit_balances",
        filter: "user_id=eq." + user.id,
      }, updateCredits)
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "user_credit_balances",
        filter: "user_id=eq." + user.id,
      }, updateCredits)
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user?.id]);

  async function attemptRuntimeSelfHeal() {
    if (!user || !projectId) {
      toast.info("Save this project before using automatic repair.");
      return;
    }
    if (selfHealBusy) return;
    if (selfHealAttempts >= 3) {
      toast.error("Automatic repair paused after three attempts. Review the error manually before retrying.");
      return;
    }
    const latestError = [...logs].reverse().find((entry) => entry.type === "error" && entry.message.trim());
    if (!latestError) {
      toast.info("No runtime error is available to repair.");
      return;
    }
    setSelfHealBusy(true);
    setSelfHealJustApplied(false);
    setSelfHealAttempts((count) => count + 1);
    try {
      await saveCheckpoint("Before free runtime repair");
      const repairFiles = Object.fromEntries(Object.entries(files).filter(([path]) => !isInternalAgentWorkspaceFile(path)).slice(0, 18));
      const result = await repairRuntimeError({
        data: { projectId, error: { message: latestError.message.slice(0, 3000) }, files: repairFiles },
      });
      if (!Object.keys(result.files).length) {
        toast.warning(result.message || "The repair model could not safely identify a fix. No files were changed.");
        return;
      }
      const nextFiles = { ...files, ...result.files };
      await saveProjectFiles(projectId, user.id, nextFiles);
      setFiles(nextFiles);
      setPreviewKey((key) => key + 1);
      setLogs([]);
      setSelfHealAttempts(0);
      setSelfHealJustApplied(true);
      await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
      toast.success("Free runtime repair applied. Review the preview to confirm the result.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Automatic repair failed. Your previous files were preserved.");
    } finally {
      setSelfHealBusy(false);
    }
  }

  useEffect(() => {
    if (!autoHealEnabled || busy || selfHealBusy || !projectId || selfHealAttempts >= 3) return;
    const latestError = [...logs].reverse().find((entry) => entry.type === "error" && entry.message.trim());
    if (!latestError) return;
    const fingerprint = latestError.message.trim().slice(0, 3000);
    if (!fingerprint || autoHealAttemptedErrorsRef.current.has(fingerprint)) return;
    autoHealAttemptedErrorsRef.current.add(fingerprint);
    void attemptRuntimeSelfHeal();
  }, [autoHealEnabled, busy, selfHealBusy, projectId, selfHealAttempts, logs, attemptRuntimeSelfHeal]);

  async function saveProjectThumbnailUrl() {
    const value = thumbnailUrlInput.trim();
    if (!value) { toast.error("Paste an image URL first."); return; }
    let parsed: URL;
    try { parsed = new URL(value); } catch { toast.error("Enter a valid image URL."); return; }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") { toast.error("Image URLs must start with https:// or http://."); return; }
    if (!user) { toast.error("Sign in to save a project thumbnail."); return; }
    setSavingThumbnailUrl(true);
    try {
      const activeProjectId = projectId ?? (await persist());
      const { error } = await supabase.from("agent_projects").update({ thumbnail_url: parsed.toString() }).eq("id", activeProjectId).eq("user_id", user.id);
      if (error) throw error;
      setThumbnailUrl(parsed.toString());
      await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
      setThumbnailDialogOpen(false);
      toast.success("Project thumbnail URL saved.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not save the thumbnail URL."); }
    finally { setSavingThumbnailUrl(false); }
  }

  async function setProjectThumbnail() {
    if (!user) {
      toast.error("Sign in to add a project thumbnail.");
      return;
    }
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = "image/png,image/jpeg,image/webp,image/gif";
    picker.onchange = () => {
      const file = picker.files?.[0];
      if (!file) return;
      void (async () => {
        if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) {
          toast.error("Choose a PNG, JPG, WebP or GIF image up to 5 MB.");
          return;
        }
        try {
          const activeProjectId = projectId ?? (await persist());
          const extension = file.type === "image/png" ? "png"
            : file.type === "image/webp" ? "webp"
            : file.type === "image/gif" ? "gif" : "jpg";
          const path = `${user.id}/project-thumbnails/${activeProjectId}-${crypto.randomUUID()}.${extension}`;
          const { error: uploadError } = await supabase.storage
            .from("uploads")
            .upload(path, file, {
              cacheControl: "3600",
              upsert: false,
              contentType: file.type,
            });
          if (uploadError) throw uploadError;
          const publicUrl = supabase.storage.from("uploads").getPublicUrl(path).data.publicUrl;
          const { error: saveError } = await supabase
            .from("agent_projects")
            .update({ thumbnail_url: publicUrl })
            .eq("id", activeProjectId)
            .eq("user_id", user.id);
          if (saveError) throw saveError;
          setThumbnailUrl(publicUrl);
          setThumbnailUrlInput(publicUrl);
          setThumbnailDialogOpen(false);
          await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
          toast.success("Project thumbnail or logo uploaded");
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "Could not upload the project thumbnail.");
        }
      })();
    };
    picker.click();
  }

  async function saveProjectName() {
    const nextName = name.trim() || "Untitled project";
    const previousName = projects.find((project) => project.id === projectId)?.name ?? name;
    try {
      if (projectId && user) {
        const { data, error } = await supabase
          .from("agent_projects")
          .update({ name: nextName })
          .eq("id", projectId)
          .eq("user_id", user.id)
          .select("id,name")
          .maybeSingle();
        if (error) throw error;
        if (!data)
          throw new Error(
            "The project was not renamed. It may no longer belong to this account; refresh your projects and try again.",
          );
        setName(data.name);
        await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
      } else {
        // Persist the requested name explicitly. React state updates are asynchronous,
        // so persist() must not read the previous value of name immediately after setName().
        await persist({ extra: { name: nextName } });
        setName(nextName);
      }
      setProjectNameEditing(false);
      toast.success("Project name saved");
    } catch (error) {
      setName(previousName);
      toast.error(error instanceof Error ? error.message : "Could not rename project.");
    }
  }

  async function persist(
    next: {
      files?: ProjectFiles;
      messages?: Message[];
      extra?: Record<string, unknown>;
    } = {},
    targetProjectId?: string,
  ) {
    if (!user) throw new Error("Please sign in to save your project.");

    const filesToSave = next.files ?? files;
    if (!filesToSave || typeof filesToSave !== "object") {
      throw new Error("The workspace file tree is invalid. The saved project was left unchanged.");
    }
    const payload = {
      user_id: user.id,
      name: name.trim() || "Untitled project",
      files: filesToSave as unknown as Json,
      messages: (next.messages ?? messages).slice(-40) as unknown as Json,
      cloud_connection_id: cloudConnectionId,
      ...next.extra,
    };

    const activeProjectId = targetProjectId ?? projectId;
    if (activeProjectId) {
      const { files: _legacyFiles, ...metadataPayload } = payload;
      const { error } = await supabase
        .from("agent_projects")
        .update(metadataPayload)
        .eq("id", activeProjectId)
        .eq("user_id", user.id);
      if (error) throw error;
      await saveProjectFiles(activeProjectId, user.id, filesToSave);
      if (
        terminalConnection?.projectId === activeProjectId &&
        JSON.stringify(terminalSyncedFilesRef.current) !== JSON.stringify(filesToSave)
      ) {
        try {
          await syncTerminalWorkspace({ data: { projectId: activeProjectId, sandboxName: terminalConnection.sandboxName } });
          terminalSyncedFilesRef.current = { ...filesToSave };
          terminalSyncPausedRef.current = false;
        } catch (error) {
          terminalSyncPausedRef.current = true;
          const message = error instanceof Error ? error.message : "Could not sync saved files to the terminal.";
          setLogs((current) => [...current.slice(-199), { type: "warn", message: "Project files are saved in ExpertsTeam, but the terminal sync needs reconnecting: " + message }]);
        }
      }
      await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
      if (JSON.stringify(terminalRecoveryFilesRef.current) === JSON.stringify(filesToSave)) {
        setDirty(false);
      }
      return activeProjectId;
    }

    const { data, error } = await supabase
      .from("agent_projects")
      .insert(payload)
      .select("id")
      .single();

    if (error) throw error;
    await saveProjectFiles(data.id, user.id, filesToSave);
    setProjectId(data.id);
    if (JSON.stringify(terminalRecoveryFilesRef.current) === JSON.stringify(filesToSave)) {
      setDirty(false);
    }
    await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
    return data.id;
  }





  function submitInlineCodeEdit() {
    const instruction = inlineEditPrompt.trim();
    if (!instruction || !inlineEditSelection) return;
    const request = [
      "Edit only the selected code in " + activeFile + ". Preserve all unrelated files and behavior.",
      "SELECTED CODE:",
      inlineEditSelection,
      "REQUESTED CHANGE:",
      instruction,
      "Return the smallest safe patch and keep surrounding interfaces compatible.",
    ].join("\n\n");
    setInlineEditOpen(false);
    void sendPrompt("build", request);
  }

  async function replaceAllSearchMatches() {
    const query = globalSearchQuery.trim();
    if (!query || globalSearch.error) return;
    let pattern: RegExp;
    try {
      const source = globalSearchRegex ? query : query.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
      pattern = new RegExp(source, "gi");
    } catch {
      toast.error("The search expression is invalid.");
      return;
    }
    const nextFiles: ProjectFiles = { ...files };
    let replacements = 0;
    for (const [filePath, content] of Object.entries(files)) {
      if (isInternalAgentWorkspaceFile(filePath)) continue;
      const updated = content.replace(pattern, () => {
        replacements += 1;
        return globalReplaceQuery;
      });
      nextFiles[filePath] = updated;
      pattern.lastIndex = 0;
    }
    if (!replacements) {
      toast.info("No matching text was found to replace.");
      return;
    }
    setFiles(nextFiles);
    setDirty(true);
    try {
      await persist({ files: nextFiles });
      setDirty(false);
      setGlobalSearchOpen(false);
      toast.success("Replaced " + replacements + " match(es) across the project.");
    } catch (error) {
      setFiles(files);
      setDirty(false);
      toast.error(error instanceof Error ? error.message : "Could not save the replacements.");
    }
  }

  async function toggleActiveFileLock() {
    if (!activeFile || files[activeFile] === undefined) return;
    const nextLocked = new Set(lockedFilePaths);
    if (nextLocked.has(activeFile)) nextLocked.delete(activeFile);
    else nextLocked.add(activeFile);
    const nextFiles: ProjectFiles = {
      ...files,
      ".experts-locks.json": JSON.stringify([...nextLocked].sort(), null, 2),
    };
    setFiles(nextFiles);
    setDirty(true);
    try {
      await persist({ files: nextFiles });
      setDirty(false);
      toast.success(nextLocked.has(activeFile) ? "AI edits locked for " + activeFile : "AI edits unlocked for " + activeFile);
    } catch (error) {
      setFiles(files);
      setDirty(false);
      toast.error(error instanceof Error ? error.message : "Could not update the file lock.");
    }
  }

  // Keep files edited by Kilo/OpenCode in the terminal reflected in the editor
  // and saved project record. Manual editor changes take priority while dirty.
  useEffect(() => {
    if (!terminalReady || !projectId || !user || busy || dirty) return;
    let cancelled = false;
    let syncing = false;
    const timer = window.setInterval(async () => {
      if (cancelled || syncing || busy || dirty || terminalSyncPausedRef.current) return;
      syncing = true;
      try {
        if (!terminalConnection?.sandboxName || terminalConnection.projectId !== projectId) return;
        const result = await syncTerminalFiles({ data: { projectId, sandboxName: terminalConnection.sandboxName } });
        if (cancelled) return;
        const importedFiles = result.files;
        const changed =
          Object.keys(importedFiles).length !== Object.keys(files).length ||
          Object.entries(importedFiles).some(([path, content]) => files[path] !== content);
        if (!changed) return;
        await saveProjectFiles(projectId, user.id, importedFiles);
        terminalSyncedFilesRef.current = { ...importedFiles };
        const { error } = await supabase.from("agent_projects")
          .update({ updated_at: new Date().toISOString() })
          .eq("id", projectId).eq("user_id", user.id);
        if (error) throw error;
        setFiles(importedFiles);
        setActiveFile((current) => Object.prototype.hasOwnProperty.call(importedFiles, current)
          ? current
          : Object.keys(importedFiles)[0] ?? "index.html");
        runtimeFilesRef.current = { ...importedFiles };
        setDirty(false);
        await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
        setLogs((current) => [...current.slice(-199), {
          type: "runtime",
          message: "Terminal changes synced and saved to this project.",
        }]);
      } catch (error) {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Terminal auto-sync failed.";
          setLogs((current) => [...current.slice(-199), { type: "warn", message }]);
        }
      } finally {
        syncing = false;
      }
    }, 6000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [terminalReady, terminalConnection?.sandboxName, projectId, user, busy, dirty, files, syncTerminalFiles, queryClient]);

  async function saveCheckpoint(label: string, targetProjectId?: string) {
    if (!user) throw new Error("Sign in to create a checkpoint.");
    const activeProjectId = targetProjectId ?? projectId ?? (await persist());
    const { error } = await supabase.from("agent_project_checkpoints").insert({
      project_id: activeProjectId,
      user_id: user.id,
      name: label.slice(0, 120),
      files: files as unknown as Json,
    });
    if (error) throw error;
    await queryClient.invalidateQueries({
      queryKey: ["agent-project-checkpoints", activeProjectId],
    });
  }

  async function restoreLastCheckpoint() {
    if (!user || !projectId) {
      toast.info("Save this project first to create rollback checkpoints.");
      return;
    }
    const { data, error } = await supabase
      .from("agent_project_checkpoints")
      .select("id,name,files,created_at")
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      toast.error(error.message);
      return;
    }
    if (!data) {
      toast.info("There is no checkpoint to restore yet.");
      return;
    }
    const restored = data.files as unknown as ProjectFiles;
    setFiles(restored);
    setActiveFile(Object.keys(restored)[0] ?? "index.html");
    setAutoSaveStatus("saved");
    setDirty(true);
    setPreviewKey((value) => value + 1);
    try {
      await persist({ files: restored });
      toast.success("Restored checkpoint: " + data.name);
    } catch (restoreError) {
      toast.error(
        restoreError instanceof Error ? restoreError.message : "Could not restore checkpoint.",
      );
    }
  }

  async function duplicateCurrentProject() {
    if (!user) {
      toast.error("Sign in to duplicate this project.");
      return;
    }
    try {
      const { data: duplicate, error } = await supabase
        .from("agent_projects")
        .insert({
          user_id: user.id,
          name: (name.trim() || "Untitled project") + " copy",
          files: files as unknown as Json,
          messages: messages.slice(-40) as unknown as Json,
        })
        .select("id").single();
      if (error) throw error;
      await saveProjectFiles(duplicate.id, user.id, files);
      await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
      toast.success("Project duplicated and saved. Refresh your project list to open the copy.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not duplicate this project.");
    }
  }

  async function forkCheckpoint(checkpoint: CheckpointRow) {
    if (!user) {
      toast.error("Sign in to fork a checkpoint.");
      return;
    }
    try {
      const forkFiles = checkpoint.files as ProjectFiles;
      const { data: duplicate, error } = await supabase
        .from("agent_projects")
        .insert({
          user_id: user.id,
          name: (name.trim() || "Untitled project") + " · " + checkpoint.name + " fork",
          files: forkFiles as unknown as Json,
          messages: [] as unknown as Json,
        })
        .select("id")
        .single();
      if (error) throw error;
      await saveProjectFiles(duplicate.id, user.id, forkFiles);
      await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
      toast.success("Checkpoint fork created as a new project.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not fork this checkpoint.");
    }
  }

  async function toggleCheckpointBookmark(checkpoint: CheckpointRow) {
    if (!user) return;
    const { error } = await supabase
      .from("agent_project_checkpoints")
      .update({ is_bookmarked: !checkpoint.is_bookmarked })
      .eq("id", checkpoint.id)
      .eq("user_id", user.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["agent-project-checkpoints", projectId] });
  }

  async function restoreCheckpoint(checkpoint: CheckpointRow) {
    if (!user || !projectId || restoringCheckpointId) return;
    if (!window.confirm("Restore this version? Your current project will first be saved as a new checkpoint.")) return;
    setRestoringCheckpointId(checkpoint.id);
    try {
      await saveCheckpoint("Before restore");
      const restored = checkpoint.files;
      if (!restored || typeof restored !== "object" || !Object.keys(restored).length) {
        throw new Error("This version contains no recoverable source files.");
      }
      await persist({ files: restored });
      setFiles(restored);
      setActiveFile(Object.keys(restored)[0] ?? "index.html");
      setDirty(false);
      setPreviewKey((value) => value + 1);
      if (terminalConnection?.projectId === projectId) {
        await stopTerminal({ data: { sandboxName: terminalConnection.sandboxName } });
        setTerminalConnection(null);
        setTerminalReady(false);
      }
      setVersionHistoryOpen(false);
      toast.success("Restored version: " + checkpoint.name + ". Reopen the Agent terminal to sync the restored files.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not restore this version.");
    } finally {
      setRestoringCheckpointId(null);
    }
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const formatted = formatOnSave ? await formatProjectSources(files) : { files, formattedCount: 0 };
      if (formatted.formattedCount) setFiles(formatted.files);
      await persist({ files: formatted.files });
      return formatted.formattedCount;
    },
    onSuccess: (formattedCount) => {
      setAutoSaveStatus("saved");
      toast.success(formattedCount ? "Project saved · Prettier formatted " + formattedCount + " file(s)." : "Project saved successfully.");
    },
    onError: (error: Error) => toast.error(error.message),
  });
  useEffect(() => {
    if (!dirty || busy || !user || autoSaveStatus === "saving") return;
    const retryDelay = autoSaveStatus === "error" ? Math.min(30_000, 3_000 * 2 ** Math.min(autoSaveRetryCount, 4)) : 1_200;
    const timeout = window.setTimeout(async () => {
      setAutoSaveStatus("saving");
      try {
        await persist();
        setAutoSaveStatus("saved");
        setAutoSaveRetryCount(0);
        lastAutoSaveErrorRef.current = "";
      } catch (error) {
        setAutoSaveStatus("error");
        setAutoSaveRetryCount((count) => count + 1);
        const message = error instanceof Error ? error.message : "Your changes are still in this workspace.";
        if (lastAutoSaveErrorRef.current !== message) {
          lastAutoSaveErrorRef.current = message;
          toast.error("Auto-save failed: " + message + " Retrying automatically.");
        }
      }
    }, retryDelay);
    return () => window.clearTimeout(timeout);
  }, [dirty, busy, user?.id, projectId, files, messages, name, cloudConnectionId, autoSaveStatus, autoSaveRetryCount, persist]);
  useEffect(() => {
    const handleWorkspaceShortcut = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const modifier = event.ctrlKey || event.metaKey;
      if (!modifier || event.altKey) return;
      if (key === "p") {
        event.preventDefault();
        setQuickOpen(true);
        setQuickOpenQuery("");
        return;
      }
      if (key === "s") {
        event.preventDefault();
        if (!saveMutation.isPending) saveMutation.mutate();
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing = !!target?.closest("input, textarea, select, [contenteditable='true'], .cm-content, .xterm");
      if (key === "enter" && !typing && !runtimeBusy) {
        event.preventDefault();
        void runProject();
      }
    };
    window.addEventListener("keydown", handleWorkspaceShortcut);
    return () => window.removeEventListener("keydown", handleWorkspaceShortcut);
  }, [saveMutation.isPending, saveMutation.mutate, runtimeBusy, runProject]);

  const githubMutation = useMutation({
    mutationFn: async () => {
      const activeProjectId = await persist({ files });
      const result = await push({
        data: {
          projectId: activeProjectId, token: githubToken, repo: githubRepo,
          branch: githubBranch.trim() || undefined, message: githubCommitMessage.trim(), makePrivate: githubPrivate,
        },
      });
      if (!result.ok) throw new Error(result.error || "GitHub push failed");
      await persist({ extra: { github_repo: result.url } });
      return { url: result.url, commitUrl: result.commitUrl, branch: result.branch, commitSha: result.commitSha };
    },
    onSuccess: (result) => {
      setGithubOpen(false);
      setGithubToken("");
      setGithubCommitMessage("");
      toast.success("Committed " + (result.commitSha?.slice(0, 7) || "changes") + " to " + result.branch, {
        action: {
          label: "View commit",
          onClick: () => window.open(result.commitUrl || result.url, "_blank", "noopener,noreferrer"),
        },
      });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  async function importDeveloperVaultProject(groupId: string, groupName: string, groupKind: "file" | "project") {
    if (!user || !(isAdmin || isDeveloper) || importingVault) return;
    setImportingVault(true);
    try {
      if (dirty) await persist();
      const { data: rows, error } = await supabase
        .from("developer_vault_items")
        .select("file_name,relative_path,storage_path,size_bytes")
        .eq("group_id", groupId)
        .eq("group_kind", groupKind)
        .order("relative_path", { ascending: true });
      if (error) throw error;
      const importedFiles: ProjectFiles = {};
      let totalBytes = 0;
      let skipped = 0;
      const textFile = /\.(html?|css|[cm]?[jt]sx?|json|md|txt|ya?ml|toml|py|sql|sh|xml|svg|vue|svelte|go|rs|java|c|h|cpp|hpp|cs|php|rb|ipynb)$/i;
      for (const row of rows ?? []) {
        const path = row.relative_path || row.file_name;
        if (path.toLowerCase().endsWith(".zip")) {
          if (row.size_bytes > 100 * 1024 * 1024) {
            skipped += 1;
            continue;
          }
          const { data: archive, error: archiveError } = await supabase.storage
            .from("developer-vault")
            .download(row.storage_path);
          if (archiveError || !archive) throw archiveError ?? new Error("Could not download " + path);
          const extracted = await extractZipTextFiles(archive);
          skipped += extracted.skipped;
          for (const entry of extracted.files) {
            if (
              Object.keys(importedFiles).length >= 2_000 ||
              totalBytes + entry.sizeBytes > 100 * 1024 * 1024 ||
              Object.prototype.hasOwnProperty.call(importedFiles, entry.path)
            ) {
              skipped += 1;
              continue;
            }
            importedFiles[entry.path] = entry.content;
            totalBytes += entry.sizeBytes;
          }
          continue;
        }
        if (!textFile.test(path) || /(^|\/)\.env($|\.)/i.test(path) || path.split("/").some((part) => part === "..") || row.size_bytes > 25 * 1024 * 1024 || totalBytes + row.size_bytes > 100 * 1024 * 1024) {
          skipped += 1;
          continue;
        }
        if (Object.keys(importedFiles).length >= 2_000) {
          skipped += 1;
          continue;
        }
        const { data: fileData, error: downloadError } = await supabase.storage
          .from("developer-vault")
          .download(row.storage_path);
        if (downloadError || !fileData) throw downloadError ?? new Error("Could not download " + path);
        const content = await fileData.text();
        importedFiles[path] = content;
        totalBytes += row.size_bytes;
      }
      if (!Object.keys(importedFiles).length) {
        throw new Error("This folder has no supported text source files to import. Binary assets and secret files are skipped.");
      }
      const projectName =
        groupKind === "file" && groupName.toLowerCase().endsWith(".zip")
          ? groupName.slice(0, -4)
          : groupName;
      const { data: saved, error: saveError } = await supabase
        .from("agent_projects")
        .insert({
          user_id: user.id,
          name: projectName,
          files: importedFiles as unknown as Json,
          messages: [],
          published: false,
        })
        .select("id")
        .single();
      if (saveError) throw saveError;
      await saveProjectFiles(saved.id, user.id, importedFiles);
      resetRuntimeForProjectChange();
      setProjectId(saved.id);
      setPublishedUrl(null);
      setThumbnailUrl(null);
      setName(projectName);
      setFiles(importedFiles);
      setMessages([]);
      setActiveFile(Object.keys(importedFiles).sort()[0] ?? "README.md");
      setGithubRepo("");
      setLogs([]);
      switchPanel("code");
      setDirty(false);
      setVaultImportOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
      toast.success(
        'Imported "' + projectName + '" from Developer Vault (' + Object.keys(importedFiles).length +
        " source " + (Object.keys(importedFiles).length === 1 ? "file" : "files") + (skipped ? ", " + skipped + " skipped" : "") + ").",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not import this Developer Vault project.");
    } finally {
      setImportingVault(false);
    }
  }

  async function loadGithubRepositories() {
    const token = githubToken.trim();
    setLoadingGithubRepositories(true);
    try {
      const repositories = await listGithubRepos({ data: { token } });
      setGithubRepositories(repositories);
      if (githubRepoSearch.trim()) {
        const needle = githubRepoSearch.trim().toLowerCase();
        setGithubRepositories(repositories.filter((repository) => repository.fullName.toLowerCase().includes(needle)));
      }
      if (!repositories.length) toast.info("No repositories with push access were found.");
      else toast.success("Loaded " + repositories.length + " GitHub repositories.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load GitHub repositories.");
    } finally {
      setLoadingGithubRepositories(false);
    }
  }

  async function openGithubPullRequest() {
    if (!projectId || !githubLink) return;
    try {
      const summary = latestFileDiffs.slice(0, 20).map((diff) =>
        "- " + diff.path + " (" + (diff.before === "" ? "added" : diff.after === "" ? "deleted" : "modified") + ")"
      ).join("\n");
      const ai = await runCodeAgent({ data: {
        prompt: "Write a concise GitHub pull request description in Markdown with Summary and Testing sections. Do not claim tests ran. Describe only these changes:\n" + (summary || "Changes on branch " + githubLink.active_branch),
        mode: "chat", projectId: projectId ?? undefined, modelTier: "fast", files, history: [], groundPackages: [],
      }});
      const pr = await createGithubPullRequest({ data: {
        projectId,
        headBranch: githubLink.active_branch,
        baseBranch: githubLink.default_branch,
        title: githubCommitMessage.trim() || ("feat: " + githubLink.active_branch.replace(/^feature\//, "").replace(/[-_/]+/g, " ")),
        body: ai.message,
      }});
      toast.success("Pull request #" + pr.number + " created.", { action: { label: "Open PR", onClick: () => window.open(pr.url, "_blank", "noopener,noreferrer") } });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not open a GitHub pull request.");
    }
  }

  async function generateGithubCommitMessage() {
    if (githubGeneratingMessage) return;
    setGithubGeneratingMessage(true);
    try {
      const changed = latestFileDiffs.slice(0, 16).map((diff) =>
        diff.path + ": " + (diff.before === "" ? "added" : diff.after === "" ? "deleted" : "modified") +
        "\nAfter: " + diff.after.slice(0, 900)
      ).join("\n\n");
      const result = await runCodeAgent({ data: {
        prompt: "Write one concise Conventional Commit message for these project changes. Return exactly one line, no Markdown or quotes, format type(scope): imperative summary, maximum 72 characters. If the scope is unclear, omit it.\n\nChanged files:\n" +
          (changed || Object.keys(files).slice(0, 20).join("\n")),
        mode: "chat", modelTier: "fast", files, history: [], groundPackages: [],
      }});
      const line = result.message.split("\n").map((value) => value.trim()).find(Boolean)?.replace(/^["'`]+|["'`]+$/g, "");
      if (!line) throw new Error("The AI did not return a commit message.");
      setGithubCommitMessage(line.slice(0, 500));
      toast.success("AI commit message generated.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not generate a commit message.");
    } finally {
      setGithubGeneratingMessage(false);
    }
  }

  async function linkGithubRepository() {
    if (!projectId || !githubRepo.trim()) return;
    try {
      const linked = await linkGithubRepo({ data: { projectId, repo: githubRepo.trim(), branch: githubBranch.trim() || undefined } });
      setGithubBranch(linked.active_branch);
      await Promise.all([refetchGithubLink(), refetchGithubBranches()]);
      toast.success("Linked " + linked.repo_owner + "/" + linked.repo_name + " to this project.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not link this repository.");
    }
  }

  async function switchGithubBranch(branch: string) {
    setGithubBranch(branch);
    if (!projectId || !githubLink) return;
    try {
      await setGithubActiveBranch({ data: { projectId, branch } });
      await refetchGithubLink();
    } catch (error) {
      setGithubBranch(githubLink.active_branch);
      toast.error(error instanceof Error ? error.message : "Could not switch the linked branch.");
    }
  }

  async function createGithubBranchFromStudio() {
    if (!projectId || !githubRepo.trim() || !githubNewBranch.trim()) {
      toast.error("Choose a linked repository and enter a branch name.");
      return;
    }
    try {
      const result = await createGithubBranch({ data: {
        projectId, repo: githubRepo.trim(), branch: githubNewBranch.trim(),
        fromBranch: githubBranch.trim() || githubLink?.default_branch || "main",
      }});
      setGithubBranch(result.branch);
      setGithubNewBranch("");
      await Promise.all([refetchGithubBranches(), refetchGithubLink()]);
      toast.success("Created branch " + result.branch + ".");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create branch.");
    }
  }

  async function toggleGithubAutoSync(enabled: boolean) {
    if (!projectId) return;
    try {
      await setGithubAutoSync({ data: { projectId, enabled } });
      await refetchGithubLink();
      toast.success(enabled ? "Auto-sync enabled." : "Auto-sync paused.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update auto-sync.");
    }
  }

  async function connectGitHubAccount() {
    const popup = window.open("about:blank", "experts-github-oauth", "popup,width=620,height=760,resizable=yes,scrollbars=yes");
    if (!popup) {
      toast.error("Your browser blocked the GitHub popup. Allow popups for ExpertsTeam and try again.");
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.data?.type !== "experts-plugin-oauth" || event.data?.provider !== "github") return;
      window.removeEventListener("message", onMessage);
      if (event.data.success) {
        toast.success("GitHub connected securely.");
        void queryClient.invalidateQueries({ queryKey: ["github-plugin-connection", user?.id] });
        void loadGithubRepositories();
      } else {
        toast.error(typeof event.data.error === "string" ? event.data.error : "GitHub authorization failed.");
      }
    };
    window.addEventListener("message", onMessage);
    try {
      const { url } = await beginGithubOAuth({ data: {} });
      popup.location.href = url;
    } catch (error) {
      window.removeEventListener("message", onMessage);
      popup.close();
      toast.error(error instanceof Error ? error.message : "Could not start GitHub authorization.");
    }
  }

  async function pullLatestFromGithub() {
    if (!user || !projectId || pullingGithub) return;
    const entered = githubRepo.trim();
    const repoUrl = entered
      ? entered.startsWith("https://") ? entered : "https://github.com/" + entered.replace(/^github\.com\//i, "")
      : window.prompt("Enter the GitHub repository (owner/name or full URL):")?.trim() ?? "";
    if (!repoUrl) return;
    if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?\/?$/i.test(repoUrl)) {
      toast.error("Enter a GitHub repository as owner/name or https://github.com/owner/name.");
      return;
    }
    setPullingGithub(true);
    try {
      if (dirty) await persist();
      await saveCheckpoint("Before GitHub pull", projectId);
      const result = await importGithub({
        data: { repoUrl, token: githubToken.trim() || undefined, projectId, branch: githubBranch.trim() || undefined },
      });
      const refreshedFiles = await loadProjectFiles(projectId);
      if (!Object.keys(refreshedFiles).length) throw new Error("GitHub sync completed, but the project files could not be reloaded.");
      const nextActiveFile = refreshedFiles[activeFile] !== undefined ? activeFile : Object.keys(refreshedFiles).sort()[0] ?? "index.html";
      setFiles(refreshedFiles);
      setActiveFile(nextActiveFile);
      setOpenFileTabs((current) => {
        const remaining = current.filter((path) => refreshedFiles[path] !== undefined);
        return remaining.includes(nextActiveFile) ? remaining : [...remaining, nextActiveFile].slice(-8);
      });
      setDirty(false);
      setPreviewKey((current) => current + 1);
      setGithubRepo(result.repoUrl.replace(/^https:\/\/github\.com\//i, "").replace(/\.git$/i, ""));
      await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
      toast.success("Pulled " + result.fileCount + " GitHub file(s) from " + result.branch + " into this project.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not pull the latest GitHub changes.");
    } finally {
      setPullingGithub(false);
    }
  }

  async function cloneGithubRepository() {
    if (!user || importingRepo) return;
    const repoUrl = importRepoUrl.trim();
    if (!repoUrl) {
      toast.error("Paste a GitHub repository URL.");
      return;
    }
    setImportingRepo(true);
    try {
      // Preserve the workspace currently open before switching to the imported repository.
      if (dirty) await persist();
      const imported = await importGithub({
        data: { repoUrl, token: importToken.trim() || undefined },
      });
      const importedFiles = await loadProjectFiles(imported.id);
      if (!Object.keys(importedFiles).length) {
        throw new Error("The repository was imported, but its saved files could not be loaded.");
      }
      resetRuntimeForProjectChange();
      setProjectId(imported.id);
      setPublishedUrl(null);
      setThumbnailUrl(null);
      setName(imported.name);
      setFiles(importedFiles);
      setMessages([]);
      setActiveFile(Object.keys(importedFiles).sort()[0] ?? "README.md");
      setGithubRepo(imported.name);
      setLogs([]);
      switchPanel("code");
      setDirty(false);
      setImportOpen(false);
      setImportRepoUrl("");
      setImportToken("");
      await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
      toast.success(
        'Imported "' + imported.name + '" as a project folder (' + imported.fileCount + " files).",
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not clone this GitHub repository.",
      );
    } finally {
      setImportingRepo(false);
    }
  }

  async function attachReferenceImages(fileList: FileList | null) {
    const selected = Array.from(fileList ?? []).slice(0, 3);
    if (!selected.length) return;
    try {
      const compressed = await Promise.all(selected.map(compressReferenceImage));
      setReferenceImages((current) => [...current, ...compressed].slice(0, 3));
      toast.success("Visual reference attached.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not attach that image.");
    }
  }

  function toggleVoicePrompt() {
    if (voiceListening) {
      speechRecognitionRef.current?.stop();
      setVoiceListening(false);
      return;
    }
    const speechWindow = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRecognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast.info("Voice input is not supported in this browser. Try Chrome or Edge.");
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results).map((result) => result[0]?.transcript ?? "").join(" ").trim();
      if (transcript) setPrompt((current) => [current.trim(), transcript].filter(Boolean).join(current.trim() ? " " : ""));
    };
    recognition.onerror = () => {
      setVoiceListening(false);
      toast.error("Voice input stopped. Check microphone permission and try again.");
    };
    recognition.onend = () => setVoiceListening(false);
    speechRecognitionRef.current = recognition;
    try {
      recognition.start();
      setVoiceListening(true);
    } catch {
      setVoiceListening(false);
      toast.error("Could not start voice input. Check microphone permission.");
    }
  }

  function expandSlashCommand(value: string) {
    const match = value.match(/^\/(fix|refactor|seo|responsive|explain|test|docs|svg|auth|api|pwa|payments|optimize)(?:\s+([\s\S]*))?$/i);
    if (!match) return value;
    const command = match[1]!.toLowerCase();
    const detail = match[2]?.trim() ?? "";
    const instructions: Record<string, string> = {
      fix: "Diagnose the latest runtime or build error using the supplied logs and project files. Make the smallest safe fix and preserve unrelated behavior.",
      refactor: "Refactor the requested area for maintainability, clarity, and performance while preserving every existing behavior and public interface.",
      seo: "Audit and implement production SEO: metadata, canonical URLs, Open Graph, Twitter cards, structured data, sitemap, robots rules, and accessible semantic markup.",
      responsive: "Audit the full app at desktop, tablet, and mobile widths. Fix overflow, clipped content, touch targets, and layout breakpoints without removing features.",
      explain: "Explain the relevant project architecture and code in clear steps. Do not modify files.",
      test: "Add or improve meaningful automated tests for the requested behavior, then inspect related code for likely regressions. Do not claim tests ran unless verified.",
      docs: "Use the live npm registry documentation supplied with this request to verify current package versions, installation steps, and APIs before changing code.",
      svg: "Generate polished, optimized, accessible SVG assets for the requested design. Create reusable SVG files with viewBox, scalable paths, accessible titles, and no unnecessary embedded raster data.",
      auth: "Implement a production-ready Supabase authentication flow with email/password, Google OAuth, and magic links. Add protected routes, session handling, logout, secure environment variables, and least-privilege RLS policies. Never hardcode secrets; document provider setup that requires external credentials.",
      api: "Scaffold a production-ready server-side API route or Supabase Edge Function for this request. Validate inputs, authenticate and authorize callers, handle errors, add rate limits where appropriate, and keep secrets server-side.",
      pwa: "Make this app installable as a Progressive Web App. Add a valid web app manifest, service worker with safe update behavior, install metadata, offline fallback, and app icon assets. Do not cache private authenticated API responses.",
      payments: "Scaffold secure payment adapters for Stripe, MTN Mobile Money, and Airtel Money as applicable. Keep credentials server-side, verify webhook signatures, implement idempotency, and use clearly named environment placeholders. Do not claim payment providers are connected until credentials and merchant accounts are configured.",
      optimize: "Profile the production build before changing code. Identify the largest JavaScript chunks, duplicate dependencies, render-blocking assets, oversized images, and unnecessary client-side work. Apply safe code splitting, lazy loading, tree-shaking, responsive modern image formats, explicit image dimensions, and caching where supported. Preserve behavior and accessibility, avoid adding paid services, then run the production build and report before/after bundle and asset sizes.",
    };
    return [detail, instructions[command]].filter(Boolean).join("\n\n");
  }

  function pinMentionedContext(value: string) {
    const mentions = [...value.matchAll(/@([a-zA-Z0-9_./-]+)/g)].map((match) => match[1]!.replace(/\/$/, ""));
    if (!mentions.length) return value;
    const pinned = new Set<string>();
    for (const mention of mentions) {
      if (mention.toLowerCase() === "docs") {
        for (const filePath of Object.keys(files)) if (filePath === "README.md" || filePath.startsWith("docs/")) pinned.add(filePath);
      } else {
        for (const filePath of Object.keys(files)) {
          if (filePath === mention || filePath.startsWith(mention + "/")) pinned.add(filePath);
        }
      }
    }
    if (!pinned.size) return value;
    return value + "\n\nPINNED PROJECT CONTEXT (prioritize these exact paths):\n" + [...pinned].slice(0, 40).join("\n");
  }

  function dismissPlanDraft() {
    const planPrefix = "Plan ready for your review. No project files were changed.\n\n";
    const updatedMessages = messages.map((message) => message.role === "assistant" && message.content.startsWith(planPrefix)
      ? { ...message, content: "Plan discarded. No project files were changed.\n\n" + message.content.slice(planPrefix.length) }
      : message);
    setPlanDraft(null);
    setMessages(updatedMessages);
    void persist({ messages: updatedMessages }).catch(() => undefined);
  }

  function isAgentBuildRequest(value: string) {
    const request = value.trim();
    // Questions and requests for explanations belong in chat, even when they
    // mention implementation verbs ("how do I build...", "what should I change?").
    if (/^(?:how|why|what|when|where|who|which)\b/i.test(request)) return false;
    if (/^(?:(?:please|can you|could you|would you)\s+)?(?:explain|tell me|describe|show me how|help me understand)\b/i.test(request)) return false;
    if (/^(?:can|could|would)\s+you\s+(?:please\s+)?(?:explain|tell me|describe|show me how|help me understand)\b/i.test(request)) return false;
    return /\b(build|create|make|implement|add|remove|delete|fix|change|update|refactor|debug|design|generate|write code|develop|integrate|connect|deploy|publish|test|run|install|upgrade|migrate|optimi[sz]e|redesign|rebuild)\b/i.test(request);
  }

  function handleSendMessage() { void sendPrompt(); }

  async function sendPrompt(modeOverride: "build" | "plan" = agentMode, promptOverride?: string) {
    if (CODING_AGENT_UNDER_DEVELOPMENT) return;
    if (projectRestoring) {
      toast.info("Your project is still loading. Please send your message when the workspace is ready.");
      return;
    }
    const text = (promptOverride ?? prompt).trim();
    if (!text || busy) return;

    // A submitted message must always have a visible conversation surface.
    // This also reopens the mobile drawer if it was initially closed.
    setAgentPanelMode("chat");
    setAssistantOpen(true);
    chatInteractionVersionRef.current += 1;
    const docsCommand = text.match(/^\/docs\s+(.+)$/i);
    const groundPackages = docsCommand ? docsCommand[1]!.split(/[\s,]+/).filter(Boolean).slice(0, 3) : [];
    const expandedPrompt = pinMentionedContext(expandSlashCommand(text));
    const agentPrompt = tutorMode
      ? expandedPrompt + "\n\nTutor Mode is enabled: after implementing this request, include a concise beginner-friendly explanation of the important files and concepts changed, one practical next exercise, and a relevant link to https://expertsteam.giize.com/learn. Do not claim a lesson was completed."
      : expandedPrompt;

    // Both Plan and Build use the server-side Kilo Gateway; neither needs a CLI sandbox.
    const planPrefix = "Plan ready for your review. No project files were changed.\n\n";
    const conversationMessages = modeOverride === "build"
      ? messages.map((message) => message.role === "assistant" && message.content.startsWith(planPrefix)
          ? { ...message, content: "Plan approved; implementation requested.\n\n" + message.content.slice(planPrefix.length) }
          : message)
      : messages;
    const nextMessages: Message[] = [...conversationMessages, { role: "user", content: text }];
    setMessages(nextMessages);
    setPrompt("");
    setBusy(true);
    const requestId = ++agentRequestIdRef.current;
    let activeProjectId: string | null = projectId;

    try {
      // Ordinary conversation must never create a checkpoint, touch files, or start a terminal.
      if (modeOverride === "build" && !isAgentBuildRequest(text) && !/^\/(fix|refactor|seo|responsive|test|docs|svg|auth|api|pwa|payments)\b/i.test(text) && referenceImages.length === 0) {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 60_000);
        let result: { reply: string; updatedFiles: Record<string, string | null> };
        try {
          const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
          if (sessionError || !sessionData.session?.access_token) throw new Error("API Error (401): Your session is missing or expired. Sign in again.");
          const response = await fetch("/api/ai/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + sessionData.session.access_token },
            body: JSON.stringify({ prompt: agentPrompt, modelTier, files, history: messages.slice(-8).map((message) => ({ ...message, content: message.content.slice(-3000) })) }),
            signal: controller.signal,
          });
          const payload = await response.json().catch(() => ({})) as { reply?: string; updatedFiles?: Record<string, string | null>; error?: string };
          if (!response.ok) throw new Error("API Error (" + response.status + "): " + (payload.error || response.statusText || "Request failed"));
          if (!payload.reply || typeof payload.reply !== "string") throw new Error("API Error (500): Invalid chat response.");
          result = { reply: payload.reply, updatedFiles: payload.updatedFiles ?? {} };
        } catch (error) {
          if (controller.signal.aborted) throw new Error("ExpertAI timed out after 60 seconds. Please try again.");
          if (error instanceof TypeError) throw new Error("Could not reach /api/ai/chat. Check your connection and try again.");
          throw error;
        } finally { window.clearTimeout(timeoutId); }
        if (requestId !== agentRequestIdRef.current) return;
        setReferenceImages([]);
        const finalMessages: Message[] = [...nextMessages, { role: "assistant", content: result.reply }];
        setMessages(finalMessages);
        setTypingMessageIndex(finalMessages.length - 1);
        if (Object.keys(result.updatedFiles).length) {
          const updatedFiles = { ...files };
          for (const [path, content] of Object.entries(result.updatedFiles)) {
            if (content === null) delete updatedFiles[path];
            else updatedFiles[path] = content;
          }
          setFiles(updatedFiles);
          setDirty(true);
          setPreviewKey((value) => value + 1);
          void persist({ files: updatedFiles, messages: finalMessages }, activeProjectId ?? undefined).catch(() => undefined);
        }
        // Render the reply immediately. Conversation persistence must never keep
        // the composer in a permanent loading state if Supabase is slow.
        void persist({ messages: finalMessages }, activeProjectId ?? undefined).catch((saveError) => {
          toast.error("Reply received, but chat history could not be saved: " + (saveError instanceof Error ? saveError.message : "unknown error"));
        });
        void queryClient.invalidateQueries({ queryKey: ["profile"] });
        return;
      }

      activeProjectId = activeProjectId ?? (await persist());
      if (requestId !== agentRequestIdRef.current) return;
      if (modeOverride === "build") await saveCheckpoint(`Before: ${text.slice(0, 96)}`, activeProjectId);
      if (requestId !== agentRequestIdRef.current) return;

      if (modeOverride === "plan") {
        const result = await runCodeAgent({
          data: {
            mode: "plan",
            projectId: activeProjectId,
            modelTier,
            groundPackages,
            prompt: agentPrompt,
            files,
            history: messages.slice(-8).map((message) => ({ ...message, content: message.content.slice(-3000) })),
            referenceImages,
          },
        });
        if (requestId !== agentRequestIdRef.current) return;
        setReferenceImages([]);
        const planMessage = "Plan ready for your review. No project files were changed.\n\n" + result.message;
        const finalMessages: Message[] = [...nextMessages, { role: "assistant", content: planMessage }];
        setPlanDraft(result.message);
        setMessages(finalMessages);
        setTypingMessageIndex(finalMessages.length - 1);
        await persist({ messages: finalMessages }, activeProjectId);
        await queryClient.invalidateQueries({ queryKey: ["profile"] });
        return;
      }

      // Kilo receives the current project source and recent Agent conversation.
      // Its response is a file patch: omitted files stay untouched, null deletes.
      const result = await runCodeAgent({
        data: {
          prompt: agentPrompt,
          projectId: activeProjectId,
          modelTier,
          groundPackages,
          files,
          history: messages.slice(-8).map((message) => ({ ...message, content: message.content.slice(-3000) })),
          referenceImages,
        },
      });
      if (requestId !== agentRequestIdRef.current) return;
      setReferenceImages([]);
      setPlanDraft(null);

      const updatedFiles: ProjectFiles = { ...files };
      const changed: string[] = [];
      for (const [path, content] of Object.entries(result.files)) {
        if (content === null) {
          if (Object.prototype.hasOwnProperty.call(updatedFiles, path)) {
            delete updatedFiles[path];
            changed.push(path);
          }
          continue;
        }
        if (updatedFiles[path] !== content) changed.push(path);
        updatedFiles[path] = content;
      }

      const answer = `${result.message}${changed.length ? `\n\nUpdated files:\n${changed.map((path) => `- ${path}`).join("\n")}` : ""}`;
      const finalMessages: Message[] = [...nextMessages, { role: "assistant", content: answer }];
      setLatestFileDiffs(changed.map((path) => ({ path, before: files[path] ?? "", after: updatedFiles[path] ?? "" })));
      setFiles(updatedFiles);
      setMessages(finalMessages);
      setTypingMessageIndex(finalMessages.length - 1);
      if (changed.length) {
        setDirty(true);
        const firstExistingFile = changed.find((path) => updatedFiles[path] !== undefined);
        if (firstExistingFile) {
          setActiveFile(firstExistingFile);
          switchPanel("code");
        }
        setPreviewKey((value) => value + 1);
      }
      // Persist the complete resulting project tree and conversation before
      // reporting success, so Explorer, editor and preview share saved files.
      await persist({ files: updatedFiles, messages: finalMessages }, activeProjectId);
      if (changed.length && activeProjectId && githubPluginConnection && githubLink?.auto_sync_enabled) {
        try {
          const sync = await push({ data: {
            projectId: activeProjectId,
            repo: githubLink.repo_owner + "/" + githubLink.repo_name,
            branch: githubLink.active_branch,
            message: "feat: sync AI workspace changes",
            makePrivate: true,
          }});
          if (!sync.ok) throw new Error(sync.error || "GitHub auto-sync failed.");
          await queryClient.invalidateQueries({ queryKey: ["project-github-link", activeProjectId] });
          toast.success("AI changes synced to GitHub · " + sync.commitSha.slice(0, 7));
        } catch (syncError) {
          toast.warning("Your AI changes are saved in ExpertsTeam, but GitHub auto-sync failed: " + (syncError instanceof Error ? syncError.message : "unknown error"));
        }
      }
      await queryClient.invalidateQueries({ queryKey: ["profile"] });
    } catch (error) {
      if (requestId !== agentRequestIdRef.current) return;
      const detail = error instanceof Error ? error.message : "ExpertAI could not complete that request.";
      const failedMessages: Message[] = [
        ...nextMessages,
        { role: "assistant", content: `I couldn't finish that change.\n\n${detail}`, error: true },
      ];
      setMessages(failedMessages);
      setTypingMessageIndex(failedMessages.length - 1);
      setDirty(true);
      toast.error(detail);
      void persist({ messages: failedMessages }, activeProjectId ?? undefined).catch(() => undefined);
    } finally {
      if (requestId === agentRequestIdRef.current) setBusy(false);
    }
  }

  function createProject() {
    resetRuntimeForProjectChange();
    setProjectId(null);
    setCloudConnectionId(null);
    setPublishedUrl(null);
    setThumbnailUrl(null);
    setName("Untitled project");
    setFiles(STARTER_FILES);
    setMessages([]);
    setPlanDraft(null);
    setAgentMode("build");
    setActiveFile("index.html");
    setLogs([]);
    switchPanel("preview");
    setDirty(false);
    toast.success("New workspace created");
  }

  async function openProject(project: ProjectRow) {
    // If a message is sent while this async restore is in flight, preserve that
    // conversation instead of replacing it with the older saved message array.
    const chatVersionAtRestoreStart = chatInteractionVersionRef.current;
    // Prefer independently persisted file rows. Fall back to the legacy JSONB
    // snapshot for projects created before the per-file migration.
    let sourceFiles: ProjectFiles = {};
    try {
      sourceFiles = await loadProjectFiles(project.id);
    } catch {
      sourceFiles = {};
    }
    if (!Object.keys(sourceFiles).length) {
      const { data: legacyProject, error } = await supabase
        .from("agent_projects")
        .select("files")
        .eq("id", project.id)
        .eq("user_id", user?.id ?? "")
        .maybeSingle();
      if (error) throw error;
      if (legacyProject?.files && typeof legacyProject.files === "object" && !Array.isArray(legacyProject.files)) {
        sourceFiles = legacyProject.files as ProjectFiles;
        if (user?.id && Object.keys(sourceFiles).length) {
          await saveProjectFiles(project.id, user.id, sourceFiles);
        }
      }
    }
    // Older workspaces may already contain terminal bookkeeping from before
    // the server-side filter was added. Hide those entries when restoring too.
    const cleanedFiles = Object.fromEntries(
      Object.entries(sourceFiles).filter(([filePath]) => !isInternalAgentWorkspaceFile(filePath)),
    ) as ProjectFiles;
    const savedFiles = Object.keys(cleanedFiles).length ? cleanedFiles : null;
    if (!savedFiles) {
      toast.error("This saved project has no recoverable source files. No new starter project was created.");
      return;
    }
    resetRuntimeForProjectChange();
    setProjectId(project.id);
    setCloudConnectionId(project.cloud_connection_id ?? null);
    setPublishedUrl(project.published && project.slug ? publishedProjectUrl(project.slug) : null);
    setThumbnailUrl(project.thumbnail_url);
    setName(project.name);
    setFiles(savedFiles);
    const savedMessages = Array.isArray(project.messages)
      ? project.messages.filter((message): message is Message =>
          Boolean(
            message &&
            typeof message === "object" &&
            (message.role === "user" || message.role === "assistant") &&
            typeof message.content === "string" &&
            message.content.trim().length > 0,
          ),
        ).slice(-100)
      : [];
    const planPrefix = "Plan ready for your review. No project files were changed.\n\n";
    const latestPlan = [...savedMessages].reverse().find((message) => message.role === "assistant" && message.content.startsWith(planPrefix));
    setPlanDraft(latestPlan ? latestPlan.content.slice(planPrefix.length) : null);
    setAgentMode("build");
    if (chatInteractionVersionRef.current === chatVersionAtRestoreStart) {
      setMessages(savedMessages);
    }
    setActiveFile(Object.keys(savedFiles)[0] ?? "index.html");
    setGithubRepo(project.github_repo?.split("/").pop() ?? "");
    setLogs([]);
    switchPanel("preview");
    setDirty(false);
  }

  async function deleteProject(project: ProjectRow) {
    const confirmed = window.confirm(
      `Delete "${project.name}" permanently? This removes its saved project and files.`,
    );
    if (!confirmed || !user) return;

    const { error } = await supabase
      .from("agent_projects")
      .delete()
      .eq("id", project.id)
      .eq("user_id", user.id);

    if (error) {
      toast.error(error.message);
      return;
    }

    if (projectId === project.id) {
      resetRuntimeForProjectChange();
      setProjectId(null);
      setName("Untitled project");
      setFiles(STARTER_FILES);
      setMessages([]);
      setActiveFile("index.html");
      setLogs([]);
      setDirty(false);
    }

    await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] });
    toast.success("Project deleted");
  }

  const availableEditorSnippets = EDITOR_SNIPPETS.filter(
    (snippet) =>
      enabledEditorPacks.includes(snippet.pack) &&
      (snippet.pack === "react"
        ? /\.tsx?$|\.jsx?$/.test(activeFile)
        : snippet.pack === "html"
          ? activeFile.endsWith(".html")
          : activeFile.endsWith(".css")),
  );

  function insertEditorSnippet(value: string) {
    if (monacoEditorRef.current) {
      monacoEditorRef.current.replaceSelection(value);
      setCompletionsOpen(false);
      return;
    }
    const editor = editorRef.current;
    if (!editor) return;
    const { from, to } = editor.state.selection.main;
    editor.dispatch({
      changes: { from, to, insert: value },
      selection: { anchor: from + value.length },
      scrollIntoView: true,
    });
    editor.focus();
    setCompletionsOpen(false);
  }

  function beginPanelResize(
    event: React.PointerEvent<HTMLDivElement>,
    target: "sidebar" | "assistant",
  ) {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = target === "sidebar" ? sidebarWidth : assistantWidth;

    const onMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      if (target === "sidebar") {
        setSidebarWidth(Math.min(420, Math.max(190, startWidth + delta)));
      } else {
        setAssistantWidth(Math.min(560, Math.max(340, startWidth - delta)));
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function closeEditorTab(filePath: string) {
    if (openFileTabs.length <= 1) return;
    const remaining = openFileTabs.filter((item) => item !== filePath);
    setOpenFileTabs(remaining);
    if (activeFile === filePath) {
      setActiveFile(remaining.at(-1) ?? Object.keys(files).find((item) => item !== filePath) ?? filePath);
    }
  }

  function createFile() {
    const path = newFileName.trim().replace(/^\/+/, "");
    if (!path || path.includes("..") || path.startsWith(".")) {
      toast.error("Enter a valid file name.");
      return;
    }
    if (files[path] !== undefined) {
      toast.error("That file already exists.");
      return;
    }
    setFiles((current) => ({ ...current, [path]: "" }));
    setActiveFile(path);
    setNewFileName("");
    setNewFileOpen(false);
    switchPanel("code");
    setAutoSaveStatus("saved");
    setDirty(true);
  }

  function renameFile() {
    if (!renameFileFrom) return;
    const nextPath = renameFileName.trim().replace(/^\/+/, "");
    if (!nextPath || nextPath.includes("..") || nextPath.startsWith(".")) {
      toast.error("Enter a valid file path.");
      return;
    }
    if (nextPath !== renameFileFrom && files[nextPath] !== undefined) {
      toast.error("A file with that name already exists.");
      return;
    }
    const updated = { ...files, [nextPath]: files[renameFileFrom] };
    delete updated[renameFileFrom];
    setFiles(updated);
    if (activeFile === renameFileFrom) setActiveFile(nextPath);
    setAutoSaveStatus("saved");
    setDirty(true);
    setRenameFileOpen(false);
    setRenameFileFrom(null);
    toast.success("File renamed");
  }

  function deleteFile(path: string) {
    if (!Object.prototype.hasOwnProperty.call(files, path)) return;
    const updated = { ...files };
    delete updated[path];
    setFiles(updated);
    if (activeFile === path) setActiveFile(Object.keys(updated)[0] ?? "");
    setOpenFileTabs((current) => current.filter((filePath) => filePath !== path));
    setAutoSaveStatus("saved");
    setDirty(true);
  }

  function updateFile(value: string) {
    setFiles((current) => ({ ...current, [activeFile]: value }));
    setAutoSaveStatus("saved");
    setDirty(true);
  }

  if (!user) {
    return (
      <div className="flex min-h-[620px] items-center justify-center rounded-2xl border border-border bg-card p-8 text-center">
        <div className="max-w-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Sparkles className="h-7 w-7" />
          </div>
          <h2 className="mt-5 text-xl font-semibold">Your ExpertAI development studio</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Sign in to create projects, work with the AI agent and save your code.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="expert-agent-shell not-prose relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#0B0F17] text-slate-100">
      <style>{`@keyframes et-agent-character-fade { from { opacity: 0; filter: blur(1px); } to { opacity: 1; filter: blur(0); } } .et-agent-character { display: inline; animation: et-agent-character-fade 180ms ease-out both; }`}</style>
      {showConnectionCinematic && (
        <div className="et-ai-link-cinematic absolute inset-0 z-[100] flex items-center justify-center overflow-hidden" role="status" aria-live="polite">
          <div className="et-ai-link-backdrop absolute inset-0" />
          <div className="et-ai-link-vortex absolute inset-0" />
          <div className="relative z-10 mx-5 flex max-w-lg flex-col items-center text-center">
            <div aria-hidden="true" className="et-ai-egg mb-7"><span /></div>
            <div className="et-ai-link-kicker mb-3 text-[10px] font-bold uppercase tracking-[.42em]">ExpertsTeam Intelligence</div>
            <h2 className="text-3xl font-semibold tracking-tight text-white sm:text-5xl">Establishing connection</h2>
            <p className="mt-3 text-sm text-white/70">Preparing your workspace and bringing the builder online</p>
            <div className="mt-7 flex w-64 items-center justify-between text-[11px] font-medium tracking-[.16em] text-cyan-100/80"><span>CONNECTING</span><span>{Math.round(connectionProgress)}%</span></div>
            <div className="et-ai-link-progress mt-2 h-1 w-64 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-label="Workspace connection progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(connectionProgress)}><span style={{ width: `${connectionProgress}%` }} /></div>
          </div>
        </div>
      )}
      <ProjectEnvironmentPanel projectId={projectId} open={environmentPanelOpen} onOpenChange={setEnvironmentPanelOpen} />
      <SupabaseDatabasePanel projectRef={databaseProjectRef} open={databasePanelOpen} onOpenChange={setDatabasePanelOpen} onOpenEnvironment={() => setEnvironmentPanelOpen(true)} connections={cloudConnections} selectedConnectionId={cloudConnectionId} onSelectConnection={(id) => { setCloudConnectionId(id || null); if (projectId) void persist({ extra: { cloud_connection_id: id || null } }).catch((error) => toast.error(error instanceof Error ? error.message : "Could not save the Supabase connection.")); }} projectId={projectId} projectFiles={files} onMigrationApplied={async (sql) => {
        const timestamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
        const filePath = "supabase/migrations/" + timestamp + "_expert_ai_migration.sql";
        const nextFiles = { ...files, [filePath]: sql.trim() + "\n" };
        setFiles(nextFiles);
        setDirty(true);
        await persist({ files: nextFiles });
        setDirty(false);
      }} />
      {/* Workspace top bar */}
      <header className="expert-agent-topbar relative z-30 flex h-12 min-h-12 shrink-0 flex-nowrap items-center justify-between gap-2 overflow-visible border-b border-white/[0.08] bg-[#0d1523] px-4 py-0">
        <div className="flex min-w-0 items-center gap-3">
          <img
            src="/agent-mark.svg"
            alt="ExpertAI coding agent"
            className="expert-agent-brand-mark h-9 w-9 shrink-0 rounded-xl shadow-lg shadow-cyan-500/10"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">
                ExpertsTeam
              </span>
              <span className="rounded-full border border-cyan-400/20 bg-cyan-400/10 px-2 py-0.5 text-[9px] font-semibold text-cyan-200">
                EXPERTAI STUDIO
              </span>
            </div>
            <div className="flex items-center gap-2">
              {projectNameEditing ? (
                <Input
                  autoFocus
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onBlur={() => void saveProjectName()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    }
                    if (event.key === "Escape") setProjectNameEditing(false);
                  }}
                  className="h-6 w-48 border-white/10 bg-white/5 px-2 text-sm"
                />
              ) : (
                <button
                  onClick={() => setProjectNameEditing(true)}
                  className="max-w-[220px] truncate text-sm font-semibold hover:text-cyan-200"
                  title="Rename project"
                >
                  {name}
                </button>
              )}
              <select
                aria-label="Switch project"
                value={projectId ?? ""}
                onChange={(event) => { const selected = projects.find((project) => project.id === event.target.value); if (selected) void openProject(selected); }}
                className="et-studio-project-switcher h-7 max-w-[170px] rounded-md border border-slate-700 bg-[#0B0F17] px-2 text-[10px] text-slate-200"
              >
                <option value="">New project · {name}</option>
                {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
              </select>
              <span className={dirty ? "rounded-full border border-amber-400/20 bg-amber-400/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200" : "rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-200"}>
                {dirty ? (autoSaveStatus === "saving" ? "Saving…" : autoSaveStatus === "error" ? "Save failed" : "Unsaved") : "✓ Saved"}
              </span>
            </div>
          </div>
        </div>

        <input
          ref={projectFileInputRef}
          type="file"
          multiple
          accept="*/*"
          className="hidden"
          onChange={(event) => { if (event.target.files?.length) void importLocalProjectFiles(event.target.files); event.target.value = ""; }}
        />
        <div className="et-studio-header-center relative z-20 flex min-w-0 flex-1 items-center justify-center gap-2">
          <Button type="button" size="sm" onClick={() => void runProject()} disabled={runtimeBusy} className="h-8 shrink-0 bg-emerald-500 px-3 text-[11px] font-semibold text-white hover:bg-emerald-400">
            {runtimeBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Play className="mr-1.5 h-3.5 w-3.5" />}{runtimeBusy ? "Starting…" : "Run"}
          </Button>
          <div className="flex h-8 items-center gap-0.5 rounded-lg border border-slate-700/80 bg-[#0B0F17] p-0.5" role="tablist" aria-label="Workbench view">
            {([["preview", Eye, "Preview"], ["code", Code2, "<> Code"], ["terminal", TerminalSquare, ">_ Terminal"]] as const).map(([value, Icon, label]) => (
              <button key={value} type="button" role="tab" aria-selected={panel === value} onClick={() => switchPanel(value)} className={`flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[10px] font-medium transition ${panel === value ? "bg-slate-700 text-white shadow-sm" : "text-slate-400 hover:bg-white/5 hover:text-slate-100"}`}><Icon className="h-3 w-3" />{label}</button>
            ))}
          </div>
        </div>
        <div className="et-studio-header-actions relative z-20 flex shrink-0 items-center justify-end gap-1.5 whitespace-nowrap">
          <Button type="button" size="sm" variant="outline" onClick={() => setCreditsOfferwallOpen(true)} className="h-8 border-amber-300/25 bg-amber-300/[0.08] px-3 text-[10px] font-semibold text-amber-100 hover:bg-amber-300/[0.14]" title="Earn free AI credits"><Coins className="mr-1 h-3.5 w-3.5" />{displayedCredits} · Earn Free</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setDatabasePanelOpen(true)} className="h-8 border-slate-700 bg-slate-800/70 px-3 text-[11px] text-slate-200 hover:border-blue-500/50 hover:bg-slate-700"><Settings2 className="mr-1.5 h-3.5 w-3.5" />DB &amp; Auth</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setGithubOpen(true)} aria-label={githubLink ? "GitHub linked on " + githubLink.active_branch : "Connect GitHub"} className="h-8 border-slate-700 bg-slate-800/70 px-3 text-[11px] text-slate-200 hover:border-blue-500/50 hover:bg-slate-700"><Github className="mr-1.5 h-3.5 w-3.5" />GitHub{githubLink && <><span className="ml-1 rounded bg-white/10 px-1.5 py-0.5 text-[10px]">{githubLink.active_branch}</span><span className={"ml-1 h-1.5 w-1.5 rounded-full " + (dirty ? "bg-amber-400" : "bg-emerald-400")} /></>}</Button>
          <Button type="button" size="sm" onClick={() => setDeploymentOpen(true)} className="h-8 bg-blue-600 px-3 text-[11px] font-semibold text-white hover:bg-blue-500"><ExternalLink className="mr-1.5 h-3.5 w-3.5" />Deploy ↑</Button>
          <Dialog open={deploymentOpen} onOpenChange={setDeploymentOpen}>
            <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto border-slate-700 bg-[#0b1422] text-white">
              <DialogHeader><DialogTitle>Deployment &amp; Custom Domains</DialogTitle></DialogHeader>
              <div className="grid gap-3 sm:grid-cols-2">
                {projectId && <section className="rounded-xl border border-slate-700 p-3"><p className="mb-2 text-xs font-semibold text-slate-200">Deploy history</p><DeploymentHistoryPanel projectId={projectId} /></section>}
                {projectId && <>
                  <section className="rounded-xl border border-slate-700 p-3"><p className="mb-2 text-xs font-semibold text-slate-200">Custom domains · Netlify</p><CustomDomainPanel projectId={projectId} /></section>
                  <section className="rounded-xl border border-slate-700 p-3"><VercelCustomDomainPanel projectId={projectId} /></section>
                </>}
                <section className="rounded-xl border border-slate-700 p-3"><p className="mb-2 text-xs font-semibold text-slate-200">Forward port</p><Button type="button" variant="outline" className="w-full" onClick={() => { setPortForwardUrl(""); setPortForwardOpen(true); }}>Forward port from workspace</Button></section>
                <section className="rounded-xl border border-slate-700 p-3"><p className="mb-2 text-xs font-semibold text-slate-200">Webhook test</p><Button type="button" variant="outline" className="w-full" onClick={() => { setWebhookTestUrl((runtimeUrl || publishedUrl || "") + "/api/webhook"); setWebhookTestOutput(""); setWebhookTesterOpen(true); }}>Open webhook tester</Button></section>
                <section className="rounded-xl border border-slate-700 p-3 sm:col-span-2"><p className="mb-2 text-xs font-semibold text-slate-200">Cron builder</p><CronBuilderPanel /></section>
              </div>
              {publishedUrl && <div className="rounded-lg border border-emerald-400/20 bg-emerald-400/[0.06] p-3 text-xs"><span className="font-semibold text-emerald-200">Live URL</span><a href={publishedUrl} target="_blank" rel="noopener noreferrer" className="ml-2 break-all text-emerald-100 underline">{publishedUrl}</a></div>}
              <div className="flex justify-end"><Button type="button" onClick={() => void publishProject()} disabled={publishing} className="bg-blue-600 text-white hover:bg-blue-500">{publishing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ExternalLink className="mr-2 h-4 w-4" />}{publishing ? "Deploying…" : "Deploy project"}</Button></div>
            </DialogContent>
          </Dialog>
        </div>
      </header>

      {/* Main workspace */}
      <div
        className={`expert-agent-workspace-grid grid min-h-0 flex-1 grid-cols-1 overflow-hidden ${sidebarOpen ? "lg:grid-cols-[var(--sidebar-width)_5px_minmax(0,1fr)]" : "lg:grid-cols-1"}`}
        style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
      >
        {/* Project files remain accessible from the Code workspace; keep the canvas free of a wide explorer column. */}
        {sidebarOpen && !sidebarOpen && <button type="button" className="expert-agent-mobile-backdrop" onClick={() => setSidebarOpen(false)} aria-label="Close project explorer" />}
        {sidebarOpen && !sidebarOpen && (
          <aside className="expert-agent-sidebar expert-agent-sidebar-drawer flex min-h-0 flex-col overflow-hidden border-b border-white/[0.08] bg-[#0b1320] lg:border-b-0 lg:border-r">
            <div className="flex items-center justify-between px-4 pb-3 pt-4">
              <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
                Workspace
              </span>
              <button
                onClick={() => setSidebarOpen(false)}
                className="rounded p-1 text-slate-500 hover:bg-white/10 hover:text-white"
                aria-label="Hide sidebar"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mb-3 flex items-center gap-2 px-1">
              <Folder className="h-3.5 w-3.5 text-amber-300" />
              <span className="min-w-0 truncate text-xs font-semibold text-slate-200" title={name}>{name || "Current project"}</span>
              <span className="ml-auto text-[10px] text-slate-500">Files</span>
            </div>

            <div className="expert-agent-files-section flex min-h-0 flex-1 flex-col overflow-hidden px-3">
              <div className="mb-2 flex shrink-0 items-center justify-between px-1">
                <span className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                  <Folder className="h-3.5 w-3.5 text-amber-300" />
                  Project files
                </span>
                <button
                  onClick={() => setNewFileOpen(true)}
                  className="rounded p-1 text-slate-500 hover:bg-white/10 hover:text-cyan-300"
                  aria-label="Add file"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <input
                type="search"
                value={fileFilter}
                onChange={(event) => setFileFilter(event.target.value)}
                placeholder="Find a file or folder…"
                aria-label="Search project files"
                className="mb-2 h-8 w-full shrink-0 rounded-lg border border-white/10 bg-[#08111e] px-2.5 text-xs text-slate-200 placeholder:text-slate-600 outline-none transition focus:border-cyan-400/40 focus:ring-2 focus:ring-cyan-400/10"
              />
              <div className="expert-agent-file-tree min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain pr-1">
                {visibleProjectFileTree.length ? renderProjectTree(visibleProjectFileTree) : (
                  <p className="px-2 py-3 text-[11px] text-slate-500">{fileFilter.trim() ? "No files or folders match your search." : "No project files yet."}</p>
                )}
              </div>
            </div>

            <div className="mx-3 my-3 border-t border-white/[0.07]" />
            <div className="grid grid-cols-5 gap-1 px-3">
              <Button size="sm" variant="outline" onClick={() => projectFileInputRef.current?.click()} className="h-8 border-white/10 bg-white/[0.03] px-2 text-[10px] text-slate-300" title="Add files"><FolderInput className="h-3.5 w-3.5" /></Button>
              <Button size="sm" variant="outline" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending} className="h-8 border-cyan-400/20 bg-cyan-400/[0.06] px-2 text-[10px] text-cyan-100" title="Save project">{saveMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}</Button>
              <Button size="sm" variant="outline" onClick={() => setVersionHistoryOpen(true)} disabled={!projectId} className="h-8 border-white/10 bg-white/[0.03] px-2 text-[10px] text-slate-300" title="Version history"><History className="h-3.5 w-3.5" /></Button>
              <Button size="sm" variant="outline" onClick={() => void duplicateCurrentProject()} className="h-8 border-white/10 bg-white/[0.03] px-2 text-[10px] text-slate-300" title="Duplicate project"><CopyPlus className="h-3.5 w-3.5" /></Button>
            </div>

            <div className="mt-auto p-3">
              <div className="rounded-xl border border-white/[0.07] bg-[#101c2d] p-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                  <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
                  ExpertAI workspace
                </div>
                <p className="mt-2 text-[11px] leading-5 text-slate-500">
                  Use the interactive project builder to create apps, run commands, and sync changes into this project.
                </p>
              </div>
            </div>
          </aside>
        )}
        {sidebarOpen && !sidebarOpen && <div role="separator" aria-label="Resize project sidebar" />}

        {/* Centre and assistant area */}
        <nav className="et-studio-activity-rail" aria-label="Studio tools">
          <button type="button" onClick={() => { setAssistantOpen(true); setAgentPanelMode("chat"); }} title="AI Agent Chat" aria-label="AI Agent Chat"><Bot /></button>
          <button type="button" onClick={() => setVersionHistoryOpen(true)} title="Version history and checkpoints" aria-label="Version history"><History /></button>
          <button type="button" onClick={() => setDatabasePanelOpen(true)} title="Supabase tables and rows" aria-label="Database tables"><Database /></button>
          <button type="button" onClick={() => setEnvironmentPanelOpen(true)} title="Database and secrets" aria-label="Database and secrets"><Settings2 /></button>
          <a href="/community" title="Community Remix and Showcase" aria-label="Community Remix"><Sparkles /></a>
          <button type="button" onClick={() => setEnvironmentPanelOpen(true)} title="Studio settings and help" aria-label="Studio settings"><MoreHorizontal /></button>
        </nav>
        <main className="expert-agent-stage flex min-h-0 min-w-0 flex-col overflow-hidden">
          {/* Toolbar */}
          <div className="expert-agent-toolbar flex min-h-[48px] flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0d1726] px-3 py-2">
            <div className="flex items-center gap-1">
              {!sidebarOpen && (
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => setSidebarOpen(true)}
                  className="h-8 w-8 text-slate-400"
                >
                  <Folder className="h-4 w-4" />
                </Button>
              )}
              <span className="hidden items-center gap-1.5 text-xs text-slate-500 sm:flex">
                <ChevronRight className="h-3 w-3" />
                {activeFile}
              </span>
              <button
                type="button"
                onClick={() => { setQuickOpenQuery(""); setQuickOpen(true); }}
                className="ml-1 inline-flex h-7 items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.03] px-2 text-[10px] text-slate-400 transition hover:border-blue-400/30 hover:bg-blue-400/10 hover:text-blue-100"
                title="Quick open any project file (Ctrl+P)"
              >
                <Command className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Quick open</span>
                <kbd className="hidden rounded border border-white/10 px-1 py-0.5 font-mono text-[9px] md:inline">Ctrl P</kbd>
              </button>
            </div>

            <div className="flex items-center gap-1">
              {(
                [
                  ["preview", Eye, "Preview"],
                  ["code", Code2, "Code"],
                  ["console", Terminal, "Console"],
                  ["terminal", TerminalSquare, "Terminal"],
                ] as const
              ).map(([value, Icon, label]) => (
                <button
                  key={value}
                  onClick={() => switchPanel(value)}
                  className={`expert-agent-workspace-tab flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    panel === value
                      ? "bg-cyan-400/10 text-cyan-200"
                      : "text-slate-500 hover:bg-white/[0.05] hover:text-slate-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className={`expert-agent-workspace-tab flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${sidebarOpen ? "bg-blue-400/10 text-blue-200" : "text-slate-500 hover:bg-white/[0.05] hover:text-slate-200"}`}
                title="Open project explorer"
              >
                <Folder className="h-3.5 w-3.5" />
                Explorer
              </button>
            </div>

            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const linkedRepo = projects.find((project) => project.id === projectId)?.github_repo;
                  if (linkedRepo) {
                    try {
                      const repoName = new URL(linkedRepo).pathname.split("/").filter(Boolean).at(-1)?.replace(/\.git$/i, "");
                      if (repoName) setGithubRepo(repoName);
                    } catch {
                      // A malformed legacy repository URL should not block opening GitHub settings.
                    }
                  }
                  setGithubOpen(true);
                }}
                className="h-8 border-white/10 bg-white/[0.04] px-3 text-xs text-slate-200 hover:border-blue-400/30 hover:bg-blue-400/10"
                title="Connect GitHub or push this project"
              >
                <Github className="mr-1.5 h-3.5 w-3.5" /> GitHub
              </Button>
              <Button
                size="sm"
                onClick={() => void publishProject()}
                disabled={publishing}
                className="ml-1 h-8 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-white hover:bg-emerald-400"
                title="Publish this project"
              >
                {publishing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="mr-1.5 h-3.5 w-3.5" />}
                {publishing ? "Publishing…" : "Publish"}
              </Button>
            </div>

            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void runProject()}
                disabled={runtimeBusy}
                className="h-8 border-cyan-400/25 bg-cyan-400/10 px-2.5 text-cyan-100 hover:bg-cyan-400/20"
                title="Install dependencies and run this project"
              >
                {runtimeBusy ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="mr-1.5 h-3.5 w-3.5" />
                )}
                {runtimeBusy ? "Starting…" : runtimeUrl ? "Restart" : "Run"}
              </Button>
              {runtimeUrl && !runtimeBusy && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void stopProject()}
                  className="h-8 px-2 text-slate-400 hover:text-white"
                  title="Stop cloud sandbox and save the workspace"
                >
                  <Square className="mr-1 h-3 w-3" />
                  Stop
                </Button>
              )}
              {panel === "preview" && (
                <>
                  {(
                    [
                      ["desktop", Monitor],
                      ["tablet", Tablet],
                      ["mobile", Smartphone],
                    ] as const
                  ).map(([value, Icon]) => (
                    <button
                      key={value}
                      onClick={() => setDevice(value)}
                      className={`rounded-lg p-2 ${
                        device === value
                          ? "bg-white/10 text-cyan-200"
                          : "text-slate-500 hover:bg-white/5"
                      }`}
                      aria-label={`${value} preview`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  ))}
                  <button
                    onClick={() => setPreviewKey((value) => value + 1)}
                    className="rounded-lg p-2 text-slate-500 hover:bg-white/5 hover:text-white"
                    aria-label="Reload preview"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </>
              )}

              {panel === "console" && (
                <button
                  onClick={() => setLogs([])}
                  className="rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-white/5 hover:text-white"
                >
                  Clear
                </button>
              )}
              {panel === "code" && (
                <>
                  <button
                    onClick={() => {
                      void copyTextToSystemClipboard(files[activeFile] ?? "")
                        .then(() => toast.success("Active file copied"))
                        .catch((error) => toast.error(error instanceof Error ? error.message : "Could not copy file."));
                    }}
                    className="rounded-lg p-2 text-slate-500 hover:bg-white/5 hover:text-white"
                    aria-label="Copy active file to computer clipboard"
                    title="Copy active file"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={downloadActiveFile}
                    className="rounded-lg p-2 text-slate-500 hover:bg-white/5 hover:text-white"
                    aria-label="Download active file to computer"
                    title="Download active file"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => void downloadProjectZip()}
                    className="rounded-lg p-2 text-slate-500 hover:bg-white/5 hover:text-white"
                    aria-label="Export project ZIP"
                    title="Export clean project ZIP"
                  >
                    <Archive className="h-3.5 w-3.5" />
                  </button>
                </>
              )}

              <button
                onClick={() => { if (window.matchMedia("(max-width: 767px)").matches) setAssistantOpen(true); else setAssistantOpen((value) => !value); }}
                className={`ml-1 rounded-lg p-2 ${
                  assistantOpen ? "bg-cyan-400/10 text-cyan-200" : "text-slate-500 hover:bg-white/5"
                }`}
                aria-label="Toggle ExpertAI builder"
              >
                <Bot className="h-4 w-4" /><span className="hidden text-[10px] font-semibold lg:inline">Agent</span>
              </button>
              {panel !== "preview" && (
                <button
                  type="button"
                  onClick={() => setPanelExpanded((value) => !value)}
                  className="ml-1 rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-cyan-200"
                  aria-label={panelExpanded ? "Restore workspace panel" : "Expand workspace panel"}
                  title={panelExpanded ? "Restore panel" : "Expand panel vertically and horizontally"}
                >
                  <Maximize2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Work area */}
          <div
            className={`grid min-h-0 flex-1 grid-cols-1 overflow-hidden ${assistantOpen ? "xl:grid-cols-[minmax(0,1fr)_5px_var(--assistant-width)]" : "xl:grid-cols-1"}`}
            style={{ "--assistant-width": `${assistantWidth}px` } as CSSProperties}
          >
            <section
              style={{ animation: panel === "terminal" ? (panelMotionPhase ? "expertTerminalRevealB 1050ms cubic-bezier(.16,1,.3,1) both" : "expertTerminalRevealA 1050ms cubic-bezier(.16,1,.3,1) both") : (panelMotionPhase ? "expertStudioTabB 420ms cubic-bezier(.2,.8,.2,1) both" : "expertStudioTabA 420ms cubic-bezier(.2,.8,.2,1) both") }}
              className={
                previewExpanded && panel === "preview"
                  ? "expert-agent-canvas fixed inset-x-0 top-0 z-[100] flex h-[100dvh] min-h-0 min-w-0 flex-col overflow-hidden bg-[#080e19] shadow-2xl"
                  : panelExpanded && panel !== "preview"
                    ? "expert-agent-canvas fixed inset-0 z-[110] flex h-[100dvh] min-h-0 min-w-0 flex-col overflow-hidden bg-[#080e19] shadow-2xl"
                    : "expert-agent-canvas relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-[#080e19]"
              }
            >
              {panel === "preview" && (
                <>
                  <div className="expert-agent-preview-subbar flex h-9 shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/60 px-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${runtimeUrl ? "bg-emerald-400" : "bg-amber-400"}`} />
                      <span className="truncate rounded-md border border-slate-700/70 bg-[#0B0F17] px-2 py-1 font-mono text-[10px] text-slate-300">{runtimeUrl || publishedUrl || `expertsteam.giize.com/apps/${activeProjectSlug || "your-project"}`}</span>
                      <button type="button" onClick={() => void copyTextToSystemClipboard(runtimeUrl || publishedUrl || `https://expertsteam.giize.com/apps/${activeProjectSlug || "your-project"}`).then(() => toast.success("App URL copied")).catch(() => toast.error("Could not copy URL"))} className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" aria-label="Copy app URL"><Copy className="h-3.5 w-3.5" /></button>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                                            <select aria-label="Global theme preset" value={themePreset} onChange={(event) => applyGlobalTheme(event.target.value)} className="h-7 max-w-[92px] rounded-md border border-slate-700 bg-[#0B0F17] px-1.5 text-[10px] text-slate-300">
                        {["Brand", "Light", "Dark", "Cyberpunk", "Minimal"].map((value) => <option key={value}>{value}</option>)}
                      </select>
                      <select aria-label="Google font preset" value={fontPreset} onChange={(event) => applyGoogleFont(event.target.value)} className="h-7 max-w-[92px] rounded-md border border-slate-700 bg-[#0B0F17] px-1.5 text-[10px] text-slate-300">
                        {["Inter", "Roboto", "Poppins", "Montserrat", "Open Sans"].map((value) => <option key={value}>{value}</option>)}
                      </select>
{(!runtimeUrl || remoteVisualSelectSupported) && <button type="button" onClick={() => { setSelectedPreviewElement(null); setVisualSelectMode((enabled) => !enabled); }} className={visualSelectMode ? "inline-flex h-7 items-center gap-1 rounded-md border border-blue-400/40 bg-blue-400/15 px-2 text-[10px] font-semibold text-blue-200" : "inline-flex h-7 items-center gap-1 rounded-md border border-slate-700 px-2 text-[10px] font-semibold text-slate-300 hover:bg-white/5"} title="Click elements to edit them"><MousePointer2 className="h-3 w-3" />Visual Edit</button>}
                      {(!runtimeUrl || remoteVisualSelectSupported) && <button type="button" onClick={() => { const opening = !componentTreeOpen; setComponentTreeOpen(opening); if (opening) { setComponentTreeNodes([]); iframeRef.current?.contentWindow?.postMessage({ __agentGetComponentTree: true }, "*"); } }} className={componentTreeOpen ? "inline-flex h-7 items-center gap-1 rounded-md border border-cyan-400/40 bg-cyan-400/15 px-2 text-[10px] font-semibold text-cyan-100" : "inline-flex h-7 items-center gap-1 rounded-md border border-slate-700 px-2 text-[10px] font-semibold text-slate-300 hover:bg-white/5"} title="Inspect the rendered component hierarchy"><Code2 className="h-3 w-3" />Tree</button>}
                      {([["desktop", Monitor], ["tablet", Tablet], ["mobile", Smartphone]] as const).map(([value, Icon]) => <button key={value} type="button" onClick={() => setDevice(value)} className={device === value ? "rounded-md bg-slate-700 p-1.5 text-white" : "rounded-md p-1.5 text-slate-400 hover:bg-white/5"} aria-label={`${value} viewport`}><Icon className="h-3.5 w-3.5" /></button>)}<button type="button" onClick={() => setDevice("custom")} className={device === "custom" ? "rounded-md bg-slate-700 px-2 py-1.5 text-[10px] text-white" : "rounded-md px-2 py-1.5 text-[10px] text-slate-400 hover:bg-white/5"} aria-label="Custom viewport width">Custom</button>
                      <button type="button" onClick={() => setPreviewExpanded((expanded) => !expanded)} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" aria-label={previewExpanded ? "Exit fullscreen preview" : "Fullscreen preview"} title="Fullscreen preview">{previewExpanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}</button>
                    </div>
                  </div>
                  {device === "custom" && (
                    <div className="flex shrink-0 items-center gap-3 border-b border-white/[0.07] bg-[#0a111d] px-3 py-2">
                      <span className="text-[10px] text-slate-400">Viewport width</span>
                      <input type="range" min="320" max="1600" step="10" value={customViewportWidth} onChange={(event) => setCustomViewportWidth(Number(event.target.value))} className="min-w-0 flex-1 accent-blue-500" />
                      <span className="w-16 text-right font-mono text-[10px] text-cyan-200">{customViewportWidth}px</span>
                    </div>
                  )}
                  {runtimeUrl && (
                    <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.07] bg-[#0a111d] px-3 py-2">
                      <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Preview URL</span>
                      <input
                        aria-label="Preview address"
                        value={previewAddress || runtimeUrl}
                        onChange={(event) => setPreviewAddress(event.target.value)}
                        onKeyDown={(event) => { if (event.key === "Enter") navigatePreview(); }}
                        className="h-8 min-w-0 flex-1 rounded-md border border-white/10 bg-black/30 px-2 text-xs text-cyan-100 outline-none"
                      />
                      <Button size="sm" variant="ghost" className="h-8 shrink-0 px-2 text-slate-300" onClick={navigatePreview}>Go</Button>
                      <Button size="sm" variant="ghost" className="h-8 shrink-0 px-2 text-slate-300" onClick={() => void navigator.clipboard.writeText(previewAddress || runtimeUrl).then(() => toast.success("Preview URL copied")).catch(() => toast.error("Could not copy the preview URL"))}>
                        <Copy className="mr-1 h-3.5 w-3.5" /> Copy
                      </Button>
                      <Button size="sm" variant="ghost" className="h-8 shrink-0 px-2 text-slate-300" onClick={() => window.open(previewAddress || runtimeUrl, "_blank", "noopener,noreferrer")}>
                        <ExternalLink className="mr-1 h-3.5 w-3.5" /> Open
                      </Button>
                    </div>
                  )}
                  <div className="relative flex min-h-0 flex-1 items-stretch justify-center overflow-hidden bg-[#111a29] p-2 sm:p-3">
                    <iframe
                      ref={iframeRef}
                      key={previewKey}
                      title="ExpertsTeam project preview"
                      onLoad={() => { if (!runtimeUrl || remoteVisualSelectSupported) iframeRef.current?.contentWindow?.postMessage({ __agentVisualSelect: true, enabled: visualSelectMode }, "*"); }}
                      src={runtimeUrl ? previewAddress || runtimeUrl : undefined}
                      srcDoc={runtimeUrl ? undefined : srcDoc}
                      sandbox={
                        runtimeUrl
                          ? "allow-scripts allow-forms allow-modals allow-popups allow-same-origin allow-downloads"
                          : "allow-scripts allow-forms allow-modals allow-popups"
                      }
                      className="h-full min-h-0 max-w-full rounded-lg border border-slate-300/20 bg-white shadow-2xl"
                      style={{
                        width:
                          device === "desktop" ? "100%" : device === "tablet" ? "768px" : device === "mobile" ? "375px" : customViewportWidth + "px",
                      }}
                    />
                    {componentTreeOpen && (
                      <div className="absolute bottom-3 left-3 top-3 z-30 flex w-[min(300px,calc(100%-24px))] flex-col overflow-hidden rounded-xl border border-cyan-400/20 bg-[#091321]/95 shadow-2xl backdrop-blur">
                        <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/10 px-3">
                          <div><p className="text-[11px] font-semibold text-slate-100">Component tree</p><p className="text-[9px] text-slate-500">{componentTreeNodes.length} rendered elements</p></div>
                          <button type="button" onClick={() => setComponentTreeOpen(false)} className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white" aria-label="Close component tree"><X className="h-3.5 w-3.5" /></button>
                        </div>
                        <div className="min-h-0 flex-1 overflow-auto p-1.5">
                          {componentTreeNodes.length ? componentTreeNodes.map((node, index) => (
                            <button key={node.selector + ":" + index} type="button" onClick={() => { setComponentTreeSelectedSelector(node.selector); iframeRef.current?.contentWindow?.postMessage({ __agentHighlightSelector: node.selector }, "*"); }} title={node.selector} className={componentTreeSelectedSelector === node.selector ? "flex w-full items-center gap-2 rounded-md bg-cyan-400/15 px-2 py-1.5 text-left text-cyan-100" : "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-slate-300 hover:bg-white/[0.06]"} style={{ paddingLeft: 8 + Math.min(node.depth, 7) * 12 }}>
                              <span className="shrink-0 font-mono text-[9px] text-cyan-300">&lt;{node.tag}&gt;</span>
                              <span className="min-w-0 flex-1 truncate text-[10px]">{node.label}</span>
                            </button>
                          )) : <p className="px-3 py-6 text-center text-[10px] text-slate-500">No elements found yet. Reload the preview or try again.</p>}
                        </div>
                        <div className="border-t border-white/10 px-3 py-2 text-[9px] text-slate-500">Select an element to highlight it in the preview</div>
                      </div>
                    )}
                    {selectedPreviewElement && (
                      <div className="et-visual-property-popover" role="dialog" aria-label="Visual element properties">
                        <div className="flex items-center justify-between gap-3 border-b border-slate-700/80 pb-2">
                          <div className="min-w-0"><p className="text-[11px] font-semibold text-slate-100">Edit {selectedPreviewElement.tag}</p><p className="truncate font-mono text-[9px] text-slate-400">{selectedPreviewElement.selector}</p></div>
                          <button type="button" onClick={() => setSelectedPreviewElement(null)} className="rounded-md p-1 text-slate-400 hover:bg-slate-700 hover:text-white" aria-label="Close visual editor"><X className="h-3.5 w-3.5" /></button>
                        </div>
                        <label className="block pt-2 text-[10px] font-medium text-slate-300">Text content</label>
                        <textarea value={visualTextDraft} onChange={(event) => setVisualTextDraft(event.target.value)} rows={2} className="mt-1 w-full resize-y rounded-lg border border-slate-700 bg-[#0B0F17] px-2.5 py-2 text-[11px] text-slate-100 outline-none focus:border-blue-500" />
                        <div className="mt-2 grid grid-cols-2 gap-3">
                          <label className="block text-[10px] font-medium text-slate-300">Text color
                            <div className="mt-1 flex h-9 items-center gap-2 rounded-lg border border-slate-700 bg-[#0B0F17] px-2"><input aria-label="Text color" type="color" value={visualColorDraft} onChange={(event) => setVisualColorDraft(event.target.value)} className="h-6 w-7 cursor-pointer border-0 bg-transparent p-0" /><span className="font-mono text-[10px] text-slate-400">{visualColorDraft}</span></div>
                          </label>
                          <label className="block text-[10px] font-medium text-slate-300">Font size
                            <div className="mt-1 flex h-9 items-center rounded-lg border border-slate-700 bg-[#0B0F17] px-2"><input aria-label="Font size in pixels" type="number" min="8" max="96" value={visualFontSizeDraft} onChange={(event) => setVisualFontSizeDraft(event.target.value)} className="w-full bg-transparent text-[11px] text-slate-100 outline-none" /><span className="text-[10px] text-slate-500">px</span></div>
                          </label>
                        </div>
                        <label className="mt-2 block text-[10px] font-medium text-slate-300">Style
                          <select value={visualWeightDraft} onChange={(event) => setVisualWeightDraft(event.target.value)} className="mt-1 h-9 w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-2 text-[11px] text-slate-100 outline-none focus:border-blue-500">
                            <option value="400">Regular</option><option value="600">Semibold</option><option value="700">Bold</option>
                          </select>
                        </label>
                        <div className="mt-3 space-y-2 border-t border-slate-700/80 pt-3">
                          {([["Padding", visualPaddingDraft, setVisualPaddingDraft, 64], ["Margin", visualMarginDraft, setVisualMarginDraft, 64], ["Radius", visualRadiusDraft, setVisualRadiusDraft, 48]] as const).map(([label, value, setter, max]) => (
                            <label key={label} className="flex items-center gap-2 text-[10px] text-slate-300">
                              <span className="w-14 shrink-0">{label}</span>
                              <input type="range" min="0" max={max} value={value} onChange={(event) => setter(event.target.value)} className="min-w-0 flex-1 accent-blue-500" />
                              <span className="w-8 text-right font-mono text-slate-500">{value}px</span>
                            </label>
                          ))}
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-2">
                          <button type="button" onClick={() => { const item = selectedPreviewElement; setPrompt("Edit this selected element in my project.\nSelector: " + item.selector + "\nTag: " + item.tag + "\nCurrent text: " + item.text + "\nCurrent HTML: " + item.outerHTML + "\nCurrent styles: " + JSON.stringify(item.styles) + "\nMake the requested changes only to this element and preserve the rest of the page."); setSelectedPreviewElement(null); setVisualSelectMode(false); switchPanel("chat"); }} className="rounded-lg border border-slate-700 px-2.5 py-2 text-[10px] font-medium text-slate-300 hover:bg-slate-700">Ask AI</button>
                          <button type="button" onClick={applyVisualElementEdits} className="rounded-lg bg-blue-600 px-3 py-2 text-[10px] font-semibold text-white hover:bg-blue-500">Apply edits</button>
                        </div>
                        <p className="mt-2 text-[9px] leading-4 text-slate-500">Direct source edits; no AI credits. Ambiguous text changes are blocked.</p>
                      </div>
                    )}
                  </div>
                </>
              )}

              {panel === "code" && (
                <>
                  <div className="flex h-10 items-center justify-between gap-2 border-b border-white/[0.07] px-4">
                    <span className="flex min-w-0 items-center gap-2 truncate text-xs text-slate-300">
                      <File className={`h-3.5 w-3.5 ${fileIcon(activeFile)}`} />
                      {activeFile || "Select a file"}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void toggleActiveFileLock()}
                        disabled={!activeFile || files[activeFile] === undefined}
                        title={activeFileLocked ? "Allow AI edits to this file" : "Prevent AI from editing this file"}
                        className={activeFileLocked ? "h-7 px-2 text-[10px] text-amber-300" : "h-7 px-2 text-[10px] text-slate-400"}
                      >
                        {activeFileLocked ? <Unlock className="mr-1 h-3 w-3" /> : <Lock className="mr-1 h-3 w-3" />}
                        {activeFileLocked ? "Unlock" : "Lock file"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => {
                        const monacoSelection = monacoEditorRef.current?.getSelectionText();
                        const codeMirrorSelection = editorRef.current?.state.selection.main;
                        const selectedCode = monacoSelection ?? (codeMirrorSelection && codeMirrorSelection.from !== codeMirrorSelection.to
                          ? editorRef.current?.state.sliceDoc(codeMirrorSelection.from, codeMirrorSelection.to)
                          : null);
                        if (!selectedCode) { toast.info("Select code first, then press Ctrl/Cmd+K."); return; }
                        setInlineEditSelection(selectedCode.slice(0, 12000));
                        setInlineEditPrompt("");
                        setInlineEditOpen(true);
                      }} className="h-7 px-2 text-[10px] text-slate-400" title="AI edit selected code · Ctrl/Cmd+K">
                        <Sparkles className="mr-1 h-3 w-3" /> Inline AI
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setGlobalSearchOpen(true)} className="h-7 px-2 text-[10px] text-slate-400" title="Search across project files · Ctrl+Shift+F">
                        <Search className="mr-1 h-3 w-3" /> Search
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setShortcutsOpen(true)} className="h-7 px-2 text-[10px] text-slate-400" title="Keyboard shortcuts · F1">
                        <Command className="mr-1 h-3 w-3" /> Shortcuts
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setCompletionsOpen((value) => !value)}
                        className="h-7 px-2 text-[10px] text-slate-400"
                      >
                        Autocomplete
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setFormatOnSave((enabled) => !enabled)} className={formatOnSave ? "h-7 px-2 text-[10px] text-emerald-300" : "h-7 px-2 text-[10px] text-slate-500"} title="Prettier formats supported source files on manual Save (Ctrl/Cmd+S)">
                        <Sparkles className="mr-1 h-3 w-3" /> Prettier {formatOnSave ? "On" : "Off"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void runProjectTypecheck()} disabled={typecheckBusy} className="h-7 px-2 text-[10px] text-slate-400" title="Run TypeScript diagnostics in the connected Linux workspace">
                        {typecheckBusy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Zap className="mr-1 h-3 w-3" />} Typecheck
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setPackagesOpen(true)} className="h-7 px-2 text-[10px] text-slate-400">
                        <Plus className="mr-1 h-3 w-3" /> Packages
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setExtensionsOpen(true)}
                        className="h-7 px-2 text-[10px] text-slate-400"
                      >
                        <Settings2 className="mr-1 h-3 w-3" /> Extensions
                      </Button>
                    </div>
                  </div>
                  <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
                    <aside className="expert-agent-code-explorer flex w-[220px] min-w-[220px] shrink-0 flex-col overflow-hidden border-r border-[#1E293B] bg-[#0b1320]">
                      <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/[0.07] px-3">
                        <span className="flex items-center gap-2 text-[11px] font-semibold text-slate-200">
                          <Folder className="h-3.5 w-3.5 text-amber-300" />
                          Files
                        </span>
                        <button type="button" onClick={() => setNewFileOpen(true)} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-cyan-200" aria-label="New file" title="New file">
                          <FilePlus2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="p-2">
                        <input type="search" value={fileFilter} onChange={(event) => setFileFilter(event.target.value)} placeholder="Filter files…" aria-label="Filter project files" className="h-8 w-full rounded-md border border-white/10 bg-[#080e19] px-2 text-[10px] text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40" />
                      </div>
                      <div className="expert-agent-file-tree min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                        {visibleProjectFileTree.length ? (
                          renderProjectTree(visibleProjectFileTree)
                        ) : (
                          <p className="px-2 py-3 text-[10px] text-slate-500">
                            {fileFilter.trim() ? "No files match your search." : "No project files yet."}
                          </p>
                        )}
                      </div>
                      <button type="button" onClick={() => setNewFileOpen(true)} className="m-2 inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-white/10 bg-white/[0.03] text-[10px] font-medium text-slate-300 hover:border-cyan-400/30 hover:bg-cyan-400/[0.06] hover:text-cyan-100">
                        <Plus className="h-3 w-3" />
                        New File
                      </button>
                    </aside>
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                  <div className="expert-agent-editor-tabs flex h-10 shrink-0 items-end gap-1 overflow-x-auto border-b border-white/[0.07] bg-[#0d1520] px-2" role="tablist" aria-label="Open project files">
                    {openFileTabs.map((filePath) => (
                      <div key={filePath} className={`group flex h-8 max-w-56 shrink-0 items-center gap-1 rounded-t-md border border-b-0 px-2 ${activeFile === filePath ? "border-white/10 bg-[#182538] text-slate-100" : "border-transparent text-slate-500 hover:bg-white/[0.04] hover:text-slate-200"}`}>
                        <button type="button" role="tab" aria-selected={activeFile === filePath} onClick={() => setActiveFile(filePath)} className="flex min-w-0 items-center gap-2 text-[11px]">
                          <File className={`h-3 w-3 shrink-0 ${fileIcon(filePath)}`} />
                          <span className="truncate">{filePath.split("/").at(-1)}</span>
                        </button>
                        <button type="button" onClick={() => closeEditorTab(filePath)} disabled={openFileTabs.length <= 1} className="rounded p-0.5 text-slate-500 opacity-100 transition hover:bg-white/10 hover:text-white sm:opacity-0 sm:group-hover:opacity-100 disabled:pointer-events-none" aria-label={`Close ${filePath}`}>
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#080e19]">
                    <div className="select-none border-r border-white/[0.06] px-3 py-3 text-right font-mono text-xs leading-6 text-slate-600">
                      {Array.from(
                        { length: Math.max(1, (files[activeFile] ?? "").split("\n").length) },
                        (_, index) => (
                          <div key={index}>{index + 1}</div>
                        ),
                      )}
                    </div>
                    {completionsOpen && (
                      <div className="absolute right-3 top-3 z-20 w-64 overflow-hidden rounded-lg border border-slate-700 bg-[#111c2c] shadow-2xl">
                        <div className="border-b border-white/10 px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Built-in completions · Ctrl+Space
                        </div>
                        {availableEditorSnippets.map((snippet) => (
                          <button
                            key={snippet.label}
                            type="button"
                            onClick={() => insertEditorSnippet(snippet.value)}
                            className="block w-full px-3 py-2 text-left text-xs text-slate-200 hover:bg-cyan-400/10"
                          >
                            {snippet.label}
                            <span className="ml-2 text-[10px] text-slate-500">{snippet.pack}</span>
                          </button>
                        ))}
                        {!availableEditorSnippets.length && (
                          <p className="px-3 py-3 text-xs text-slate-500">
                            Enable a matching snippet pack in Extensions.
                          </p>
                        )}
                      </div>
                    )}
                    <div className="flex h-7 shrink-0 items-center gap-1 overflow-hidden border-b border-white/[0.06] bg-[#080f1b] px-3 text-[10px] text-slate-500">
                      {activeFile.split("/").map((segment, index, parts) => (
                        <span key={index} className={index === parts.length - 1 ? "truncate text-slate-200" : "shrink-0"}>
                          {index > 0 && <span className="mr-1 text-slate-700">/</span>}{segment}
                        </span>
                      ))}
                    </div>
                    <div className="min-h-0 min-w-0 flex-1 overflow-auto text-sm">
                      <MonacoEditor
                        value={files[activeFile] ?? ""}
                        filePath={activeFile}
                        editable={Boolean(activeFile)}
                        onChange={updateFile}
                        onEditorReady={(editor) => {
                          monacoEditorRef.current = editor;
                          if (editor) editorRef.current = null;
                        }}
                        className="h-full min-h-full text-[13px]"
                        fallback={
                          <CodeMirror
                            value={files[activeFile] ?? ""}
                            height="100%"
                            theme={oneDark}
                            extensions={editorExtensions}
                            onCreateEditor={(view) => {
                              editorRef.current = view;
                            }}
                            onChange={(value) => updateFile(value)}
                            editable={Boolean(activeFile)}
                            basicSetup={{
                              lineNumbers: true,
                              foldGutter: true,
                              highlightActiveLine: true,
                              highlightActiveLineGutter: true,
                              bracketMatching: true,
                              autocompletion: true,
                              closeBrackets: true,
                              indentOnInput: true,
                              tabSize: 2,
                            }}
                            className="h-full min-h-full text-[13px]"
                            placeholder="Select a file to start editing…"
                          />
                        }
                      />
                    </div>
                  </div>
                    </div>
                  </div>
                </>
              )}

              {panel === "terminal" && (
                <div className="flex min-h-0 flex-1 flex-col bg-[#050a12]">
                  <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/[0.07] px-4">
                    <span className="flex items-center gap-2 text-xs text-slate-300"><TerminalSquare className="h-3.5 w-3.5 text-emerald-300" /> Original Linux terminal</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] text-slate-500">Independent shell · same project workspace</span>
                      <button type="button" onClick={() => setSplitTerminalOpen((open) => !open)} aria-pressed={splitTerminalOpen} className={splitTerminalOpen ? "rounded-md border border-cyan-400/30 bg-cyan-400/10 px-2 py-1 text-[9px] text-cyan-200" : "rounded-md border border-slate-700 px-2 py-1 text-[9px] text-slate-400 hover:text-white"}>{splitTerminalOpen ? "Close split" : "Split terminal"}</button>
                    </div>
                  </div>
                  <div className={splitTerminalOpen ? "flex min-h-0 flex-1 divide-x divide-slate-800 overflow-hidden" : "min-h-0 flex-1 overflow-hidden"}>
                    <div ref={legacyTerminalContainerRef} className={splitTerminalOpen ? "min-h-0 w-1/2 overflow-hidden px-2 py-3" : "min-h-0 h-full w-full overflow-hidden px-3 py-3"} />
                    {splitTerminalOpen && <div className="min-h-0 w-1/2 overflow-hidden px-2 py-3"><div ref={splitTerminalContainerRef} className="h-full w-full overflow-hidden" /></div>}
                  </div>
                </div>
              )}
              {panel === "console" && (
                <>
                  <div className="flex h-10 items-center justify-between border-b border-white/[0.07] px-4">
                    <span className="flex items-center gap-2 text-xs text-slate-300">
                      <Terminal className="h-3.5 w-3.5 text-cyan-300" />
                      Browser console &amp; network
                    </span>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => setAutoHealEnabled((enabled) => !enabled)} aria-pressed={autoHealEnabled} className={autoHealEnabled ? "rounded-md border border-emerald-300/20 bg-emerald-300/[0.06] px-2 py-1 text-[9px] text-emerald-200" : "rounded-md border border-slate-700 px-2 py-1 text-[9px] text-slate-500"} title="Automatically attempt guarded zero-credit repairs when preview errors appear">{autoHealEnabled ? "Auto-fix on" : "Auto-fix off"}</button>
                      <div className="flex items-center gap-1 rounded-md border border-slate-800 p-0.5">
                        {(["all", "errors", "network"] as const).map((filter) => (
                          <button key={filter} type="button" onClick={() => setConsoleFilter(filter)} aria-pressed={consoleFilter === filter} className={consoleFilter === filter ? "rounded bg-slate-700 px-2 py-1 text-[9px] font-semibold text-white" : "rounded px-2 py-1 text-[9px] text-slate-500 hover:text-slate-200"}>{filter === "all" ? "All" : filter === "errors" ? "Errors" : "Network"}</button>
                        ))}
                      </div>
                      <button type="button" onClick={() => setLogs([])} className="rounded-md border border-slate-800 px-2 py-1 text-[9px] text-slate-500 hover:text-slate-200">Clear</button>
                      {logs.some((entry) => entry.type === "error") && (
                        <button
                          type="button"
                          onClick={() => void attemptRuntimeSelfHeal()}
                          disabled={selfHealBusy || !projectId || selfHealAttempts >= 3}
                          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-emerald-300/25 bg-emerald-300/[0.08] px-2.5 text-[10px] font-semibold text-emerald-200 transition hover:bg-emerald-300/[0.15] disabled:cursor-not-allowed disabled:opacity-40"
                          title="Create a checkpoint and attempt a guarded repair without charging user credits"
                        >
                          {selfHealBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                          {selfHealBusy ? "Repairing…" : "Free auto-fix"}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="min-h-0 flex-1 overflow-auto bg-[#050a12] p-4 font-mono text-xs">
                    {logs.length === 0 && (
                      <div className="py-8 text-center text-slate-600">
                        <Terminal className="mx-auto mb-3 h-6 w-6 opacity-50" />
                        <p>No browser console messages yet.</p>
                        <p className="mt-1 text-[10px]">
                          Run the preview to see JavaScript logs and errors here.
                        </p>
                      </div>
                    )}
                    {logs.filter((log) => consoleFilter === "all" || (consoleFilter === "network" ? log.type === "network" : log.type === "error" || log.type === "warn")).map((log, index) => (
                      <div
                        key={index}
                        className={`border-b border-white/[0.05] py-2 ${
                          log.type === "error"
                            ? "text-red-300"
                            : log.type === "warn"
                              ? "text-amber-300"
                              : log.type === "network"
                                ? "text-cyan-200"
                                : "text-slate-300"
                        }`}
                      >
                        <span className="mr-2 text-slate-600">[{log.type}]</span>
                        {log.message}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>

            <style>{`
              .et-agent-chat-v2{display:flex!important;flex-direction:column!important;min-width:320px!important;min-height:0!important;overflow:hidden!important;background:#0b1220!important;border-left:1px solid #263449!important}
              .et-agent-chat-v2>.et-agent-chat-header{height:58px!important;min-height:58px!important;padding:0 16px!important;background:linear-gradient(105deg,#111d30,#101827)!important;border-bottom:1px solid #263449!important}
              .et-agent-chat-v2>.et-agent-chat-header p:first-child{font-size:13px!important;letter-spacing:-.01em}
              .et-agent-chat-feed{display:flex!important;flex:1 1 0!important;flex-direction:column!important;gap:16px!important;min-height:0!important;overflow-y:auto!important;overscroll-behavior:contain!important;padding:22px 16px!important;background:radial-gradient(ellipse at 50% 0%,rgba(37,99,235,.08),transparent 55%),#0b1220!important;scrollbar-gutter:stable}
              .et-agent-chat-feed>div:first-child:has(p){width:100%;max-width:460px;margin:auto;padding:28px 20px!important;border:1px solid #263449;border-radius:20px;background:linear-gradient(145deg,rgba(30,41,59,.5),rgba(15,23,42,.25))}
              .et-agent-chat-feed>div:first-child:has(p)>div:first-child{width:52px;height:52px;border-radius:16px;background:rgba(59,130,246,.14)!important;color:#93c5fd!important}
              .et-agent-chat-feed>div:first-child:has(p)>p:first-of-type{font-size:19px!important;font-weight:650;letter-spacing:-.04em;color:#f8fafc!important}
              .et-agent-chat-feed>div:first-child:has(p)>p:nth-of-type(2){font-size:12px!important;line-height:1.7;color:#94a3b8!important}
              .et-agent-chat-feed>div:first-child:has(p) button{border-color:#334155!important;background:#111d30!important;color:#cbd5e1!important;font-size:11px!important;transition:all .15s ease}
              .et-agent-chat-feed>div:first-child:has(p) button:hover{border-color:#60a5fa!important;background:#1d3556!important;color:#eff6ff!important}
              .et-agent-message-row{width:100%;animation:etAgentMessageIn .18s ease-out both}
              .et-agent-message{max-width:min(92%,620px)!important;padding:12px 15px!important;border-radius:16px!important;font-size:13px!important;line-height:1.75!important;box-shadow:0 6px 24px rgba(0,0,0,.12)}
              .et-agent-message-user{background:linear-gradient(135deg,#1d4ed8,#2563eb)!important;color:#fff!important;border:1px solid rgba(147,197,253,.25)!important;border-bottom-right-radius:5px!important}
              .et-agent-message-assistant{background:#121d2d!important;border:1px solid #29384d!important;color:#e2e8f0!important;border-bottom-left-radius:5px!important}
              .et-agent-message-error{background:rgba(127,29,29,.2)!important;border:1px solid rgba(248,113,113,.3)!important;color:#fecaca!important}
              .et-agent-message>div:first-child{font-size:9px!important;letter-spacing:.12em;color:#93a4ba!important}
              .et-agent-chat-composer{padding:12px 14px 14px!important;background:#0e1726!important;border-top:1px solid #263449!important}
              .et-agent-chat-composer form{padding:10px!important;border-radius:15px!important;border:1px solid #34445b!important;background:#0a1220!important;box-shadow:0 10px 35px rgba(0,0,0,.22)!important}
              .et-agent-chat-composer textarea{min-height:76px!important;max-height:180px!important;padding:12px 54px 12px 12px!important;font-size:13px!important;line-height:1.6!important;color:#f1f5f9!important}
              .et-agent-chat-composer textarea::placeholder{color:#64748b!important}
              .et-agent-chat-composer form:focus-within{border-color:#3b82f6!important;box-shadow:0 0 0 3px rgba(59,130,246,.1)!important}
              .et-agent-chat-composer form>div:last-child{gap:7px!important;padding-top:10px!important}
              .et-agent-chat-composer form>div:last-child button,.et-agent-chat-composer form>div:last-child label{min-height:32px!important;border-radius:9px!important}
              .et-agent-chat-composer form button:disabled{opacity:.38!important}
              .et-agent-chat-composer>p{color:#64748b!important}
              @keyframes etAgentMessageIn{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}
              @media(max-width:767px){.et-agent-chat-v2{min-width:0!important;width:auto!important;max-width:none!important;top:56px!important;bottom:104px!important;left:8px!important;right:8px!important;height:auto!important;border-radius:16px!important}.et-agent-chat-feed{padding:16px 12px!important}.et-agent-message{max-width:96%!important}.et-agent-chat-composer{padding:10px!important}.et-agent-chat-composer form>div:last-child{max-height:110px;overflow-y:auto}}
              @media(prefers-reduced-motion:reduce){.et-agent-message-row{animation:none!important}}
            `}</style>
            {/* AI panel */}
            <aside className={`${assistantOpen ? "flex" : "hidden"} expert-agent-assistant expert-agent-assistant-drawer et-agent-chat-v2 min-h-0 min-w-0 flex-col overflow-hidden border-t border-white/[0.08] bg-[#080f1b] xl:border-l xl:border-t-0`}>
              <div className="et-agent-chat-header flex h-12 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400/20 to-blue-500/20 text-cyan-200">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">AI Agent Chat</p>
                    <p className="text-[10px] text-slate-500">{isAdmin ? "Workspace controls · project builder" : "AI-powered project builder"}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setPlanPanelOpen((open) => !open)} aria-expanded={planPanelOpen} className="rounded-md border border-slate-700 px-2.5 py-1.5 text-[10px] font-medium text-slate-300 hover:bg-white/5">Plan &amp; Architecture <ChevronDown className={`ml-1 inline h-3 w-3 transition-transform ${planPanelOpen ? "rotate-180" : ""}`} /></button>
                  <button type="button" onClick={() => setAssistantOpen(false)} className="expert-agent-mobile-close rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white" aria-label="Close builder panel"><X className="h-4 w-4" /></button>
                </div>
              </div>
              <div className="hidden" aria-hidden="true" />
              {agentPanelMode === "chat" ? (
                <>
                  <div className="et-agent-chat-feed min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-4" aria-live="polite" aria-label="Conversation">
                    {messages.length === 0 ? (
                      <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-5 text-center">
                        <div className="mb-4 grid h-12 w-12 place-items-center rounded-2xl border border-cyan-400/20 bg-cyan-400/10 text-cyan-200"><Sparkles className="h-6 w-6" /></div>
                        <p className="text-sm font-semibold text-white">What should we build?</p>
                        <p className="mt-2 max-w-xs text-xs leading-5 text-slate-500">Describe a feature, fix, or complete app. ExpertsTeam Agent will work directly with your project files.</p>
                        <div className="mt-4 flex flex-wrap justify-center gap-2">
                          {suggestions.map((item) => <button key={item} type="button" onClick={() => setPrompt(item)} className="rounded-full border border-white/10 px-3 py-2 text-[10px] text-slate-300 transition hover:border-cyan-300/30 hover:bg-cyan-300/10">{item}</button>)}
                        </div>
                      </div>
                    ) : messages.map((message, index) => (
                      <div key={`${message.role}-${index}-${message.content}`} className={`et-agent-message-row flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                        <div
                          className={`et-agent-message max-w-[94%] rounded-2xl px-3.5 py-3 text-xs leading-6 ${message.role === "user" ? "et-agent-message-user rounded-br-md bg-cyan-400/15 text-cyan-50" : message.error ? "et-agent-message-error rounded-bl-md border border-red-400/40 bg-red-500/10 text-red-100" : "et-agent-message-assistant rounded-bl-md border border-white/[0.07] bg-white/[0.035] text-slate-200"}`}
                        >
                          <div className="mb-1.5 text-[9px] font-semibold uppercase tracking-wider text-slate-500">{message.role === "user" ? "You" : "ExpertsTeam Agent"}</div>
                          <p className="whitespace-pre-wrap break-words"><TypewriterText text={message.content} animate={message.role === "assistant" && typingMessageIndex === index} onComplete={() => setTypingMessageIndex((current) => current === index ? null : current)} /></p>
                        </div>
                      </div>
                    ))}
                    {selfHealJustApplied && (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-400/25 bg-emerald-400/[0.08] px-3 py-2">
                        <span className="flex items-center gap-2 text-[10px] font-semibold text-emerald-200"><span className="grid h-5 w-5 place-items-center rounded-full bg-emerald-400/15">✓</span>Free Auto-Fix Applied</span>
                        <span className="text-[9px] text-emerald-100/70">Review preview</span>
                      </div>
                    )}
                    <button type="button" onClick={() => setVersionHistoryOpen(true)} className="flex w-full items-center justify-between rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2 text-left hover:border-blue-400/30">
                      <span className="flex items-center gap-2 text-[10px] text-slate-300"><History className="h-3.5 w-3.5 text-blue-300" /> Latest checkpoint</span>
                      <span className="text-[10px] font-semibold text-blue-300">Restore →</span>
                    </button>
                    {planDraft && (
                      <details id="et-agent-plan-details" open={planPanelOpen} onToggle={(event) => setPlanPanelOpen(event.currentTarget.open)} className="rounded-xl border border-blue-400/25 bg-blue-500/[0.07] p-3">
                        <summary className="cursor-pointer list-none text-[11px] font-semibold text-blue-100">Plan &amp; Architecture <span className="ml-2 font-normal text-slate-400">Review before building</span></summary>
                        <div className="mt-3 space-y-2">
                          {planDraft.split("\n").map((line, index) => line.trim() && !/^#{1,4}\s/.test(line) ? (
                            <label key={index} className="flex items-start gap-2 text-[10px] leading-5 text-slate-300">
                              <input type="checkbox" checked={Boolean(planChecklist[index])} onChange={(event) => setPlanChecklist((current) => ({ ...current, [index]: event.target.checked }))} className="mt-1 accent-blue-500" />
                              <span>{line.replace(/^[-*]\s*/, "").replace(/^\d+[.)]\s*/, "")}</span>
                            </label>
                          ) : null)}
                        </div>
                        <div className="mt-3 flex justify-end gap-2 border-t border-blue-400/15 pt-3">
                          <button type="button" onClick={dismissPlanDraft} className="rounded-lg px-2.5 py-1.5 text-[10px] text-slate-400 hover:bg-white/5">Discard</button>
                          <button type="button" onClick={() => { const approved = planDraft; setPlanDraft(null); setPlanChecklist({}); setAgentMode("build"); void sendPrompt("build", "Implement this approved plan. Follow the steps in order and verify the result:\n\n" + approved); }} disabled={busy} className="rounded-lg bg-blue-600 px-3 py-1.5 text-[10px] font-semibold text-white disabled:opacity-40">Implement plan</button>
                        </div>
                      </details>
                    )}
                    {latestFileDiffs.length > 0 && (
                      <div className="overflow-hidden rounded-xl border border-slate-700 bg-[#0b1220]">
                        <div className="flex items-center justify-between border-b border-slate-700 px-3 py-2">
                          <span className="text-[10px] font-semibold text-slate-200">File diff</span>
                          <span className="text-[9px] text-emerald-300">{latestFileDiffs.length} files · +{latestFileDiffs.reduce((sum, diff) => sum + countLineChanges(diff.before, diff.after).added, 0)} added / −{latestFileDiffs.reduce((sum, diff) => sum + countLineChanges(diff.before, diff.after).removed, 0)} removed</span>
                        </div>
                        {latestFileDiffs.map((diff) => {
                          const lineChanges = countLineChanges(diff.before, diff.after);
                          const beforeCounts = new Map<string, number>();
                          for (const line of diff.before.split("\n")) beforeCounts.set(line, (beforeCounts.get(line) ?? 0) + 1);
                          const added: string[] = [];
                          for (const line of diff.after.split("\n")) {
                            const count = beforeCounts.get(line) ?? 0;
                            if (count > 0) beforeCounts.set(line, count - 1);
                            else added.push(line);
                          }
                          const afterCounts = new Map<string, number>();
                          for (const line of diff.after.split("\n")) afterCounts.set(line, (afterCounts.get(line) ?? 0) + 1);
                          const removed: string[] = [];
                          for (const line of diff.before.split("\n")) {
                            const count = afterCounts.get(line) ?? 0;
                            if (count > 0) afterCounts.set(line, count - 1);
                            else removed.push(line);
                          }
                          return (
                            <details key={diff.path} className="border-b border-slate-800 last:border-0">
                              <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 font-mono text-[10px] text-slate-300 hover:bg-white/[0.03]">
                                <FileCode2 className="h-3 w-3 text-blue-300" />
                                <span className="min-w-0 flex-1 truncate">{diff.path}</span>
                                <span className="text-emerald-300">+{lineChanges.added}</span>
                                <span className="text-rose-300">−{lineChanges.removed}</span>
                              </summary>
                              <div className="max-h-48 overflow-auto bg-[#080d16] px-3 py-2 font-mono text-[9px] leading-5">
                                {removed.slice(0, 80).map((line, index) => <div key={"r" + index} className="whitespace-pre-wrap break-all text-red-300"><span className="mr-2 text-red-500">−</span>{line || " "}</div>)}
                                {added.slice(0, 80).map((line, index) => <div key={"a" + index} className="whitespace-pre-wrap break-all text-emerald-300"><span className="mr-2 text-emerald-500">+</span>{line || " "}</div>)}
                                {!removed.length && !added.length && <div className="text-slate-500">File updated · open Code to inspect the full source</div>}
                              </div>
                            </details>
                          );
                        })}
                      </div>
                    )}
                    {busy && <div className="flex justify-start" role="status" aria-live="polite"><div className="flex items-center gap-2 rounded-2xl border border-cyan-400/20 bg-cyan-400/[0.07] px-3.5 py-3 text-xs text-cyan-100"><Loader2 className="h-3.5 w-3.5 animate-spin" /> ExpertAI is thinking...</div></div>}
                    <div ref={agentChatEndRef} />
                  </div>
                  {referenceImages.length > 0 && <div className="flex shrink-0 flex-wrap gap-2 border-t border-white/[0.06] px-3 pt-2">{referenceImages.map((image) => <span key={image.name} className="rounded-md bg-white/5 px-2 py-1 text-[10px] text-slate-300">{image.name}</span>)}</div>}
                  <div className="et-agent-chat-composer shrink-0 border-t border-white/[0.08] bg-[#0a1422] p-3 px-3">
                    {displayedCredits < 3 && !isAdmin && (
                      <div className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-3 py-2">
                        <span className="min-w-0 text-[10px] leading-4 text-amber-100/90">Low balance · {displayedCredits} AI credits left. Earn more with partner offers.</span>
                        <button type="button" onClick={() => setCreditsOfferwallOpen(true)} className="shrink-0 rounded-md bg-amber-300/15 px-2.5 py-1.5 text-[10px] font-semibold text-amber-100 hover:bg-amber-300/25">Earn credits</button>
                      </div>
                    )}
                    <form onSubmit={(event) => { event.preventDefault(); handleSendMessage(); }} className="rounded-xl border border-slate-700 bg-[#0B0F17] p-2 shadow-[0_-8px_30px_rgba(0,0,0,.16)] focus-within:border-blue-400/50">
                      <div className="relative">
                        <Textarea value={prompt} onChange={(event) => { setPrompt(event.target.value); event.target.style.height = "auto"; event.target.style.height = Math.min(event.target.scrollHeight, 160) + "px"; }} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); if (!busy && !projectRestoring) handleSendMessage(); } }} placeholder={projectRestoring ? "Loading your project…" : "Ask ExpertAI anything..."} className="min-h-[72px] max-h-40 resize-y border-0 bg-transparent pb-10 pr-14 text-xs leading-5 text-white shadow-none focus-visible:ring-0" disabled={projectRestoring} />
                        {busy ? <button type="button" onClick={() => { agentRequestIdRef.current += 1; setBusy(false); toast.info("Stopped waiting for the Agent response. Any late result will be ignored."); }} className="absolute bottom-2 right-2 inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-400/30 bg-rose-500/15 px-3 text-[10px] font-semibold text-rose-100 shadow-lg hover:bg-rose-500/25"><Square className="h-3 w-3 fill-current" />Stop</button> : <button type="button" onClick={() => handleSendMessage()} disabled={!prompt.trim() || projectRestoring || busy} className="absolute bottom-2 right-2 inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-[10px] font-semibold text-white shadow-lg hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40"><Send className="h-3.5 w-3.5" />Send</button>}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/60 px-1 pt-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <button type="button" onClick={toggleVoicePrompt} disabled={busy} aria-pressed={voiceListening} title={voiceListening ? "Stop voice input" : "Voice to prompt"} className={voiceListening ? "inline-flex items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-400/10 px-2.5 py-2 text-[10px] text-rose-200" : "inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-2 text-[10px] text-slate-400 hover:bg-white/5 hover:text-white"}><Mic className="h-3 w-3" />{voiceListening ? "Listening…" : "Voice"}</button>
                          <label className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1.5 text-[10px] text-slate-300"><span className="text-slate-500">Model</span><select aria-label="AI model tier" value={modelTier} onChange={(event) => setModelTier(event.target.value as "fast" | "balanced" | "architect")} disabled={busy} className="max-w-[112px] bg-transparent text-[10px] text-white outline-none"><option value="fast" className="bg-[#0B0F17] text-white">Fast · 1 EC</option><option value="balanced" className="bg-[#0B0F17] text-white">Balanced · 2 EC</option><option value="architect" className="bg-[#0B0F17] text-white">Architect · 3 EC</option></select></label>
                          <AgentPromptLibrary currentPrompt={prompt} onUse={setPrompt} />
                          <label className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1.5 text-[10px] text-slate-300">
                            <span className="text-slate-500">Mode</span>
                            <select aria-label="Agent mode" value={agentMode} onChange={(event) => setAgentMode(event.target.value as "build" | "plan")} disabled={busy} className="max-w-[92px] bg-[#0B0F17] text-[10px] text-white outline-none">
                              <option value="build" className="bg-[#0B0F17] text-white">Build</option>
                              <option value="plan" className="bg-[#0B0F17] text-white">Plan</option>
                            </select>
                          </label>
                          <button type="button" onClick={() => { setSelectedPreviewElement(null); setVisualSelectMode(true); switchPanel("preview"); }} disabled={busy} aria-pressed={visualSelectMode} className={visualSelectMode ? "inline-flex items-center gap-1.5 rounded-lg border border-blue-400/40 bg-blue-400/15 px-2.5 py-2 text-[10px] font-semibold text-blue-200" : "inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-2 text-[10px] text-slate-400 hover:bg-white/5 hover:text-white"}><MousePointer2 className="h-3 w-3" /> Select Element</button>
                          <button type="button" onClick={() => { setTutorMode((enabled) => !enabled); }} disabled={busy} aria-pressed={tutorMode} className={tutorMode ? "rounded-lg border border-blue-300/30 bg-blue-300/10 px-2.5 py-2 text-[10px] font-semibold text-blue-200" : "rounded-lg border border-white/10 px-2.5 py-2 text-[10px] text-slate-400 hover:bg-white/5 hover:text-white"}>Tutor Mode</button>
                          <input ref={referenceInputRef} type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden" onChange={(event) => { void attachReferenceImages(event.target.files); event.currentTarget.value = ""; }} />
                          <button type="button" onClick={() => referenceInputRef.current?.click()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-2 text-[10px] text-slate-400 hover:bg-white/5 hover:text-white disabled:opacity-40" title="Attach visual references"><ImagePlus className="h-3 w-3" /> Attach</button>
                          <span className="rounded-lg border border-blue-400/20 bg-blue-400/10 px-2.5 py-1.5 text-[10px] font-semibold text-blue-200">Expert 1.0</span>
                        </div>
                        <span className="text-[9px] text-slate-500">{agentMode === "plan" ? "Plan mode" : "Build mode"}</span>
                      </div>
                    </form>
                    <p className="mt-2 text-center text-[9px] text-slate-600">Usage display shows your remaining ExpertsTeam AI credits.</p>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] px-3 py-2">
                    <span className="text-[10px] text-slate-500">{DAYTONA_RUNTIME_ENABLED ? `Advanced CLI session · ${terminalConnection?.cli ?? "not connected"}` : "Cloud CLI paused · project files remain saved"}</span>
                    <div className="flex items-center gap-1.5">
                      <button type="button" disabled={!terminalReady} onClick={() => xtermRef.current?.clear()} className="rounded px-2 py-1 text-[10px] text-slate-500 hover:bg-white/5 hover:text-white disabled:opacity-30">Clear</button>
                      <button type="button" disabled={!terminalReady} onClick={() => void importTerminalChanges()} className="rounded border border-cyan-400/20 px-2 py-1 text-[10px] text-cyan-200 hover:bg-cyan-400/10 disabled:opacity-30">Save files</button>
                      {!terminalReady && <button type="button" onClick={() => void openTerminal()} className="rounded-md bg-cyan-400/15 px-2.5 py-1 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-400/25">{DAYTONA_RUNTIME_ENABLED ? "Connect CLI" : "Unavailable"}</button>}
                    </div>
                  </div>
                  <div ref={terminalContainerRef} role="region" aria-label="Advanced coding CLI terminal" className="expert-agent-kilo-surface min-h-0 flex-1 overflow-hidden" onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }} onDrop={(event) => { event.preventDefault(); if (event.dataTransfer.files.length) void importLocalProjectFiles(event.dataTransfer.files); }} onPaste={(event) => { const pastedFiles = event.clipboardData?.files; if (pastedFiles?.length) { event.preventDefault(); void importLocalProjectFiles(pastedFiles); } }} />
                  <div className="flex shrink-0 items-center justify-between gap-2 border-t border-white/[0.06] px-3 py-2 text-[9px] text-slate-600"><span>CLI output · project files sync automatically</span><span>{Object.keys(files).length} files</span></div>
                </>
              )}
            </aside>
          </div>

          {/* Bottom status bar */}
          <footer className="expert-agent-statusbar flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#0d1523] px-4 py-2">
            <div className="flex items-center gap-4 text-[10px] text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Workspace ready
              </span>
              <span>{Object.keys(files).length} files</span>
              <span className="text-cyan-300">{displayedCredits} AI credits</span>
              <span>{activeFile || "No file selected"}</span>
            </div>
            <span className="text-[10px] text-slate-600">ExpertsTeam · ExpertAI Studio</span>
          </footer>
        </main>
      </div>

      <nav className="expert-agent-mobile-dock" aria-label="Workspace navigation">
        <div className="expert-agent-mobile-actions">
          <Button size="sm" onClick={() => void runProject()} disabled={runtimeBusy} className="h-9 flex-1 bg-cyan-400 text-slate-950 hover:bg-cyan-300"><Play className="mr-1.5 h-4 w-4" />{runtimeBusy ? "Starting…" : "Run"}</Button>
          <Button size="sm" onClick={() => void publishProject()} disabled={publishing} className="h-9 flex-1 bg-emerald-500 text-white hover:bg-emerald-400"><ExternalLink className="mr-1.5 h-4 w-4" />{publishing ? "Publishing…" : "Publish"}</Button>
        </div>
        <div className="expert-agent-mobile-tabs">
          <button type="button" onClick={() => { setAssistantOpen(false); setPanelExpanded(false); switchPanel("preview"); }} className={panel === "preview" && !assistantOpen ? "active" : ""}><Eye /><span>Preview</span></button>
          <button type="button" onClick={() => { setAssistantOpen(false); setSidebarOpen(true); }} className={sidebarOpen ? "active" : ""}><Folder /><span>Files</span></button>
          <button type="button" onClick={() => { setAssistantOpen(false); switchPanel("console"); }} className={panel === "console" && !assistantOpen ? "active" : ""}><Terminal /><span>Console</span></button>
          <button type="button" onClick={() => { setAssistantOpen(false); switchPanel("terminal"); }} className={panel === "terminal" && !assistantOpen ? "active" : ""}><TerminalSquare /><span>Terminal</span></button>
          <button type="button" onClick={() => { setSidebarOpen(false); setAssistantOpen(true); }} className={assistantOpen ? "active" : ""}><Bot /><span>Agent</span></button>
        </div>
      </nav>

      <style>{`\n        @keyframes et-agent-answer-reveal { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: translateY(0); } }\n        .et-agent-answer-reveal { animation: et-agent-answer-reveal 360ms ease-out both; }\n        @media (prefers-reduced-motion: reduce) { .et-agent-answer-reveal { animation: none; } }\n        @keyframes expertStudioTabA { from { opacity: .35; transform: translate3d(0, 13px, 0) scale(.992); filter: blur(3px); } to { opacity: 1; transform: translate3d(0,0,0) scale(1); filter: blur(0); } }\n        @keyframes expertStudioTabB { from { opacity: .35; transform: translate3d(0, -10px, 0) scale(.992); filter: blur(3px); } to { opacity: 1; transform: translate3d(0,0,0) scale(1); filter: blur(0); } }\n        @keyframes expertTerminalRevealA { 0% { opacity: 0; transform: perspective(1200px) translateY(34px) scale(.965); filter: blur(12px) brightness(.45); box-shadow: inset 0 0 0 1px rgba(34,211,238,0); } 38% { opacity: 1; filter: blur(1px) brightness(1.45); box-shadow: inset 0 0 90px rgba(34,211,238,.18); } 100% { opacity: 1; transform: perspective(1200px) translateY(0) scale(1); filter: blur(0) brightness(1); box-shadow: inset 0 0 0 rgba(34,211,238,0); } }\n        @keyframes expertTerminalRevealB { 0% { opacity: 0; transform: perspective(1200px) translateY(-30px) scale(.965); filter: blur(12px) brightness(.45); box-shadow: inset 0 0 0 1px rgba(59,130,246,0); } 38% { opacity: 1; filter: blur(1px) brightness(1.5); box-shadow: inset 0 0 100px rgba(59,130,246,.2); } 100% { opacity: 1; transform: perspective(1200px) translateY(0) scale(1); filter: blur(0) brightness(1); box-shadow: inset 0 0 0 rgba(59,130,246,0); } }\n        .expert-agent-light { background:#f5f7fb!important; color:#172033!important; color-scheme:light; }
        .expert-agent-light .expert-agent-topbar { background:#ffffff!important; border-color:#dce3ed!important; color:#172033!important; }
        .expert-agent-light .expert-agent-sidebar { background:#f0f3f8!important; border-color:#dce3ed!important; }
        .expert-agent-light .expert-agent-toolbar { background:#ffffff!important; border-color:#dce3ed!important; }
        .expert-agent-light .expert-agent-canvas { background:#f8fafc!important; color:#172033!important; }
        .expert-agent-light .expert-agent-assistant { background:#f2f5fa!important; border-color:#dce3ed!important; color:#172033!important; }
        .expert-agent-light [class*="border-white/"] { border-color:#dce3ed!important; }
        .expert-agent-light [class*="text-white"], .expert-agent-light [class*="text-slate-100"], .expert-agent-light [class*="text-slate-200"], .expert-agent-light [class*="text-slate-300"] { color:#263449!important; }
        .expert-agent-light [class*="text-slate-400"], .expert-agent-light [class*="text-slate-500"], .expert-agent-light [class*="text-slate-600"] { color:#66758a!important; }
        .expert-agent-light [class*="bg-[#0"], .expert-agent-light [class*="bg-[#1"], .expert-agent-light [class*="bg-black/"] { background-color:#edf1f7!important; }
        .expert-agent-light .expert-agent-canvas iframe { background:#fff!important; border-color:#d6deea!important; }
        .expert-agent-light .expert-agent-assistant textarea, .expert-agent-light .expert-agent-assistant input { background:#fff!important; color:#172033!important; border-color:#d6deea!important; }
        .expert-agent-light .expert-agent-assistant button:hover, .expert-agent-light .expert-agent-sidebar button:hover { background-color:#e5ebf4!important; }
        .expert-agent-kilo-surface .xterm { height: 100%; }
        .expert-agent-kilo-surface .xterm-viewport { overflow-y: scroll !important; overscroll-behavior: contain; scrollbar-width: thin; touch-action: pan-y; }
        @media (prefers-reduced-motion: reduce) { .expert-agent-canvas { animation: none !important; } }
        @media (min-width: 1280px) {
          .expert-agent-topbar { height:48px; min-height:48px; padding-top:0; padding-bottom:0; flex-wrap:nowrap; }
          .expert-agent-toolbar { min-height:52px; flex-wrap:nowrap; padding-top:6px; padding-bottom:6px; gap:6px; }
          .expert-agent-toolbar > div { flex-shrink:0; }
          .expert-agent-toolbar button { white-space:nowrap; }
        }
        .expert-agent-mobile-dock,.expert-agent-mobile-close,.expert-agent-mobile-backdrop { display:none; }
        @media (max-width: 767px) {
          .expert-agent-shell { height:100%; min-height:0; overflow:hidden; }
          .expert-agent-topbar { min-height:56px; padding:8px 12px; gap:8px; }
          .expert-agent-brand-mark { width:32px; height:32px; }
          .expert-agent-topbar .text-sm.font-semibold { max-width:48vw; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
          .expert-agent-workspace-grid { display:flex; min-height:0; flex:1 1 auto; overflow:hidden; padding-bottom:108px; }
          .expert-agent-stage { min-height:0; width:100%; flex:1 1 auto; }
          .expert-agent-toolbar,.expert-agent-statusbar { display:none !important; }
          .expert-agent-sidebar-drawer { position:fixed; top:56px; bottom:108px; left:0; z-index:91; width:min(86vw,340px); max-width:calc(100vw - 36px); border:1px solid rgba(148,163,184,.2); border-left:0; border-radius:0 18px 18px 0; box-shadow:24px 0 70px rgba(0,0,0,.55); }
          .expert-agent-mobile-backdrop { display:block; position:fixed; inset:56px 0 108px; z-index:90; border:0; background:rgba(2,6,15,.62); backdrop-filter:blur(3px); }
          .expert-agent-assistant-drawer { position:fixed; top:56px; right:8px; bottom:108px; left:8px; z-index:92; width:auto; border:1px solid rgba(34,211,238,.22); border-radius:18px; box-shadow:0 24px 80px rgba(0,0,0,.65); }
          .expert-agent-mobile-close { display:inline-flex; align-items:center; justify-content:center; }
          .expert-agent-mobile-dock { position:fixed; z-index:95; right:0; bottom:0; left:0; display:flex; flex-direction:column; gap:7px; padding:8px 10px calc(7px + env(safe-area-inset-bottom)); border-top:1px solid rgba(148,163,184,.18); background:rgba(7,14,26,.97); backdrop-filter:blur(18px); box-shadow:0 -12px 40px rgba(0,0,0,.28); }
          .expert-agent-mobile-actions { display:flex; gap:8px; }
          .expert-agent-mobile-tabs { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:2px; }
          .expert-agent-mobile-tabs button { display:flex; min-width:0; flex-direction:column; align-items:center; justify-content:center; gap:3px; padding:5px 2px; border-radius:9px; color:#94a3b8; font-size:10px; font-weight:600; }
          .expert-agent-mobile-tabs button svg { width:17px; height:17px; }
          .expert-agent-mobile-tabs button.active { color:#67e8f9; background:rgba(34,211,238,.12); }
          .expert-agent-canvas { min-height:0; flex:1 1 auto; }
          .expert-agent-canvas iframe { width:100% !important; max-width:100% !important; }
          .expert-agent-assistant .min-h-0.flex-1 { overscroll-behavior:contain; }
          .expert-agent-kilo-surface { min-height:0; }
        }
        @media (min-width: 768px) and (max-width: 1279px) {
          .expert-agent-assistant-drawer { position:fixed; top:56px; right:12px; bottom:12px; left:auto; z-index:92; width:min(460px,calc(100vw - 24px)); border:1px solid rgba(34,211,238,.22); border-radius:18px; box-shadow:0 24px 80px rgba(0,0,0,.55); }
        }
        @media (min-width: 768px) and (max-width: 1023px) {
          .expert-agent-workspace-grid { display:flex; min-height:0; flex:1 1 auto; overflow:hidden; }
          .expert-agent-sidebar-drawer { position:fixed; top:56px; bottom:12px; left:0; z-index:91; width:min(340px,86vw); border:1px solid rgba(148,163,184,.2); border-left:0; border-radius:0 18px 18px 0; box-shadow:24px 0 70px rgba(0,0,0,.55); }
          .expert-agent-mobile-backdrop { display:block; position:fixed; inset:56px 0 0; z-index:90; border:0; background:rgba(2,6,15,.62); backdrop-filter:blur(3px); }
        }
        @media (max-width: 380px) {
          .expert-agent-mobile-tabs button { font-size:9px; }
          .expert-agent-mobile-tabs button svg { width:16px; height:16px; }
          .expert-agent-assistant-drawer { left:5px; right:5px; }
        }

        /* Bolt-inspired, ExpertsTeam-branded builder workspace */
        .expert-agent-shell {
          --et-builder-accent: #5b9cff;
          --et-builder-accent-soft: rgba(91,156,255,.13);
          --et-builder-line: #273344;
          background: #0b111b !important;
          color: #e7edf6;
          font-family: Inter, ui-sans-serif, system-ui, sans-serif;
          letter-spacing: -.01em;
        }
        .expert-agent-topbar {
          height: 48px !important; min-height: 48px !important; padding: 0 14px !important; gap: 8px !important;
          background: #111a27 !important; border-color: var(--et-builder-line) !important;
          box-shadow: 0 1px 0 rgba(0,0,0,.16);
        }
        .expert-agent-brand-mark { width: 30px !important; height: 30px !important; border-radius: 8px !important; }
        .expert-agent-topbar [class*="text-[10px]"].font-bold { letter-spacing: .12em; color: #8bbcff !important; }
        .expert-agent-topbar [class*="border-cyan-400/20"] { border-color: rgba(91,156,255,.24) !important; background: var(--et-builder-accent-soft) !important; color: #a9ceff !important; }
        .expert-agent-topbar .text-sm.font-semibold { font-size: 13px !important; font-weight: 600 !important; color: #edf3fb !important; }
        .expert-agent-topbar select, .expert-agent-topbar button, .expert-agent-topbar a { border-radius: 7px !important; }
        .expert-agent-workspace-grid { background: #0b111b; }
        .expert-agent-sidebar { background: #101925 !important; border-color: var(--et-builder-line) !important; scrollbar-width: thin; scrollbar-color: #34445a transparent; }
        .expert-agent-sidebar > div:first-child { padding-top: 13px; }
        .expert-agent-sidebar [class*="text-[10px]"].font-bold { color: #7f91a8 !important; letter-spacing: .13em; }
        .expert-agent-sidebar .text-xs.font-semibold { color: #d7e1ef !important; }
        .expert-agent-sidebar .max-h-64 { max-height: 34vh; }
        .expert-agent-sidebar button { transition: background-color .14s ease, color .14s ease; }
        .expert-agent-sidebar .mt-auto > div { background: #162235 !important; border-color: #2b3c53 !important; border-radius: 9px !important; }
        .expert-agent-stage { background: #0b111b !important; }
        .expert-agent-toolbar { min-height: 48px !important; padding: 6px 12px !important; gap: 8px !important; background: #111a27 !important; border-color: var(--et-builder-line) !important; }
        .expert-agent-workspace-tab { min-height: 32px; border: 1px solid transparent; border-radius: 7px !important; padding: 6px 11px !important; color: #91a0b4 !important; }
        .expert-agent-workspace-tab:hover { color: #e4edf8 !important; background: rgba(255,255,255,.045) !important; }
        .expert-agent-workspace-tab[class*="bg-cyan-400/10"] { color: #b8d7ff !important; background: rgba(91,156,255,.14) !important; border-color: rgba(91,156,255,.2) !important; }
        .expert-agent-toolbar > div:last-child button { border-radius: 7px !important; }
        .expert-agent-toolbar > div:last-child button[class*="bg-emerald-500"] { background: #2563b8 !important; color: white !important; }
        .expert-agent-toolbar > div:last-child button[class*="border-cyan-400"] { background: rgba(91,156,255,.14) !important; border-color: rgba(91,156,255,.28) !important; color: #c1dcff !important; }
        .expert-agent-assistant { background: #111a27 !important; border-color: var(--et-builder-line) !important; }
        .expert-agent-assistant > div:first-child { min-height: 52px; border-color: var(--et-builder-line) !important; }
        .expert-agent-assistant > div:nth-child(2), .expert-agent-assistant > div:nth-child(3) { background: #0e1723 !important; border-color: var(--et-builder-line) !important; }
        .expert-agent-assistant .bg-gradient-to-br { background: rgba(91,156,255,.15) !important; color: #a9ceff !important; }
        .expert-agent-assistant textarea { min-height: 92px !important; line-height: 1.55 !important; }
        .expert-agent-assistant [class*="border-white/10"] { background: #0d1622 !important; border-color: #33445b !important; border-radius: 11px !important; }
        .expert-agent-assistant button[class*="bg-cyan-400"] { background: #4f91ed !important; color: #07111e !important; }
        .expert-agent-assistant button[class*="bg-cyan-400"]:hover { background: #75adfa !important; }
        .expert-agent-canvas { background: #e8edf4 !important; }
        .expert-agent-canvas iframe { border-color: #2b3748 !important; border-radius: 8px !important; }
        .expert-agent-statusbar { min-height: 30px; padding: 5px 12px !important; background: #111a27 !important; border-color: var(--et-builder-line) !important; }
        .expert-agent-kilo-surface { background: #080e17 !important; }
        .expert-agent-editor-tabs { scrollbar-width: thin; scrollbar-color: #34445a transparent; }
        .expert-agent-editor-tabs > div { transition: background-color .12s ease, color .12s ease; }
        .expert-agent-light .expert-agent-editor-tabs { background: #f0f3f8 !important; border-color: #dce3ed !important; }
        .expert-agent-light .expert-agent-editor-tabs > div[class*="bg-[#182538]"] { background: #ffffff !important; border-color: #dce3ed !important; color: #1e293b !important; }
        .expert-agent-mobile-dock { background: rgba(14,22,34,.98) !important; border-color: var(--et-builder-line) !important; }
        @media (min-width: 1280px) {
          .expert-agent-topbar { flex-wrap: wrap !important; }
          .expert-agent-sidebar { min-width: 0; }
          .expert-agent-toolbar { flex-wrap: nowrap !important; }
          .expert-agent-assistant { min-width: 340px; }
        }
        @media (max-width: 1279px) { .expert-agent-assistant-drawer { background: #111a27 !important; } }
        @media (max-width: 767px) {
          .expert-agent-topbar { background: #111a27 !important; }
          .expert-agent-sidebar-drawer { background: #101925 !important; }
        }

        /* Bolt-style composition: AI agent on the left, live workspace on the right. */
        @media (min-width: 768px) {
          .expert-agent-workspace-grid { display:grid !important; grid-template-columns:minmax(0,1fr) !important; }
          .expert-agent-sidebar-drawer {
            position:fixed !important; top:64px !important; bottom:14px !important; left:12px !important;
            z-index:130 !important; width:min(var(--sidebar-width),calc(100vw - 24px)) !important;
            border:1px solid rgba(91,156,255,.25) !important; border-radius:12px !important;
            box-shadow:0 24px 80px rgba(0,0,0,.58) !important;
          }
          .expert-agent-mobile-backdrop {
            display:block !important; position:fixed !important; inset:56px 0 0 !important;
            z-index:125 !important; border:0 !important; background:rgba(3,9,18,.52) !important;
            backdrop-filter:blur(2px) !important;
          }
          .expert-agent-stage > .grid:has(> aside.expert-agent-assistant) {
            grid-template-columns:var(--assistant-width) 5px minmax(0,1fr) !important;
          }
          .expert-agent-stage > .grid:has(> aside.expert-agent-assistant) > .expert-agent-canvas { grid-column:3 !important; grid-row:1 !important; }
          .expert-agent-stage > .grid:has(> aside.expert-agent-assistant) > [aria-label="Resize ExpertAI panel"] { grid-column:2 !important; grid-row:1 !important; }
          .expert-agent-stage > .grid > aside.expert-agent-assistant {
            grid-column:1 !important; grid-row:1 !important; border-right:1px solid var(--et-builder-line) !important;
            border-left:0 !important; border-top:0 !important;
          }
          .expert-agent-stage > .grid:not(:has(> aside.expert-agent-assistant)) { grid-template-columns:minmax(0,1fr) !important; }
          .expert-agent-assistant { min-width:280px !important; }
        }
        @media (min-width:768px) and (max-width:1279px) {
          .expert-agent-assistant-drawer {
            position:relative !important; inset:auto !important; width:auto !important; max-width:none !important;
            border-radius:0 !important; box-shadow:none !important;
          }
        }
        .expert-agent-shell.expert-agent-light {
          --et-builder-line: #dce3ed;
          background: #f5f7fb !important;
          color: #172033 !important;
        }
        .expert-agent-light .expert-agent-stage { background: #f5f7fb !important; }
        .expert-agent-light .expert-agent-toolbar,
        .expert-agent-light .expert-agent-statusbar { background: #ffffff !important; border-color: #dce3ed !important; }
        .expert-agent-light .expert-agent-workspace-tab[class*="bg-cyan-400/10"] {
          background: rgba(59,130,246,.12) !important;
          border-color: rgba(59,130,246,.2) !important;
          color: #1d4ed8 !important;
        }
        .expert-agent-light .expert-agent-workspace-tab { color: #64748b !important; }
        .expert-agent-light .expert-agent-workspace-tab:hover { color: #1e293b !important; background: #edf2f8 !important; }
        .expert-agent-light .expert-agent-mobile-dock { background: rgba(255,255,255,.98) !important; border-color: #dce3ed !important; }
        @media (prefers-reduced-motion: reduce) {
          .expert-agent-shell *, .expert-agent-shell *::before, .expert-agent-shell *::after {
            scroll-behavior: auto !important; animation-duration: .01ms !important; animation-iteration-count: 1 !important;
          }
        }
        /* ExpertsTeam Studio — unified dark IDE workspace */
        .expert-agent-shell {
          --et-studio-bg:#0B0F17; --et-studio-panel:#111827; --et-studio-line:#1E293B;
          background:var(--et-studio-bg)!important;color:#e5edf8!important;
          font-family:Inter,ui-sans-serif,system-ui,sans-serif;color-scheme:dark;
        }
        .expert-agent-shell.expert-agent-light { background:#0B0F17!important;color:#e5edf8!important; }
        .expert-agent-topbar {
          display:grid!important;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr)!important;
          box-sizing:border-box;height:48px!important;min-height:48px!important;max-height:48px!important;
          flex:0 0 48px!important;flex-wrap:nowrap!important;gap:8px!important;padding:0 12px!important;
          align-items:center!important;overflow:hidden;background:#111827!important;border-bottom:1px solid #1E293B!important;box-shadow:none!important;
        }
        .expert-agent-topbar .expert-agent-brand-mark { width:27px!important;height:27px!important; }
        .expert-agent-topbar > div:first-child { min-width:0;flex:1 1 auto;gap:9px!important; }
        .expert-agent-topbar > div:first-child > div { min-width:0; }
        .expert-agent-topbar > div:first-child > div > div:first-child { display:none!important; }
        .expert-agent-topbar > div:first-child > div > div:nth-child(2) { gap:7px!important; }
        .expert-agent-topbar .text-sm.font-semibold { max-width:190px;color:#f1f5f9!important; }
        .expert-agent-topbar .et-studio-header-center { justify-self:center;min-width:0; }
        .expert-agent-topbar .et-studio-header-actions { display:flex;align-items:center;justify-self:end;gap:7px;min-width:0; }
        .expert-agent-topbar > div:nth-of-type(2) { gap:7px!important;flex:0 0 auto; }
        .expert-agent-topbar > div:nth-of-type(2) > a,.expert-agent-topbar > div:nth-of-type(2) > span { display:none!important; }
        .expert-agent-topbar button,.expert-agent-topbar a { white-space:nowrap; }
        .expert-agent-workspace-grid { display:grid!important;grid-template-columns:48px minmax(0,1fr)!important;min-height:0!important;background:#0B0F17!important; }
        .et-studio-activity-rail {
          grid-column:1;grid-row:1;display:flex;min-height:0;flex-direction:column;align-items:center;gap:8px;
          padding:10px 6px;background:#0d1421;border-right:1px solid #1E293B;z-index:4;
        }
        .et-studio-activity-rail button,.et-studio-activity-rail a {
          display:flex;width:34px;height:34px;align-items:center;justify-content:center;border:1px solid transparent;
          border-radius:9px;color:#94a3b8;background:transparent;transition:all .15s ease;
        }
        .et-studio-activity-rail svg { width:17px;height:17px; }
        .et-studio-activity-rail button:hover,.et-studio-activity-rail a:hover {
          color:#dbeafe;background:rgba(59,130,246,.13);border-color:rgba(59,130,246,.24);
        }
        .et-studio-activity-spacer { flex:1 1 auto; }
        .expert-agent-workspace-grid > .expert-agent-stage { grid-column:2;grid-row:1;min-width:0;background:#0B0F17!important; }
        .expert-agent-sidebar-drawer { z-index:30!important; }
        .expert-agent-stage > .expert-agent-toolbar {
          min-height:46px!important;height:46px!important;flex:0 0 46px!important;flex-wrap:nowrap!important;
          padding:0 12px!important;background:#111827!important;border-bottom:1px solid #1E293B!important;
        }
        .expert-agent-stage > .expert-agent-toolbar > div:first-child { display:none!important; }
        .expert-agent-stage > .expert-agent-toolbar > div:nth-child(2) { margin-right:auto; }
        .expert-agent-stage > .expert-agent-toolbar > div:nth-child(2) .expert-agent-workspace-tab {
          height:32px;border-radius:7px!important;padding:0 12px!important;color:#94a3b8!important;
        }
        .expert-agent-stage > .expert-agent-toolbar > div:nth-child(2) .expert-agent-workspace-tab[class*="bg-cyan-400/10"] {
          color:#bfdbfe!important;background:rgba(59,130,246,.13)!important;border:1px solid rgba(59,130,246,.26)!important;
        }
        .expert-agent-stage > .expert-agent-toolbar > div:last-child { gap:5px!important; }
        .expert-agent-stage > .expert-agent-toolbar > div:last-child > button[aria-label="Toggle ExpertAI builder"],
        .expert-agent-stage > .expert-agent-toolbar > div:last-child > a { display:none!important; }
        .expert-agent-stage > .grid:has(> aside.expert-agent-assistant) {
          grid-template-columns:minmax(300px,var(--assistant-width,420px)) 5px minmax(0,1fr)!important;background:#0B0F17!important;
        }
        .expert-agent-stage > .grid:has(> aside.expert-agent-assistant) > aside.expert-agent-assistant {
          grid-column:1!important;grid-row:1!important;min-width:0!important;width:auto!important;
          background:#111827!important;border:0!important;border-right:1px solid #1E293B!important;
        }
        .expert-agent-stage > .grid:has(> aside.expert-agent-assistant) > [aria-label="Resize ExpertAI panel"] {
          grid-column:2!important;grid-row:1!important;background:#1E293B!important;
        }
        .expert-agent-stage > .grid:has(> aside.expert-agent-assistant) > .expert-agent-canvas {
          grid-column:3!important;grid-row:1!important;min-width:0!important;background:#0B0F17!important;
        }
        .expert-agent-assistant > div:first-child {
          height:48px!important;min-height:48px!important;padding:0 14px!important;
          background:#111827!important;border-bottom:1px solid #1E293B!important;
        }
        .expert-agent-assistant > div:first-child .bg-gradient-to-br { background:rgba(59,130,246,.16)!important;color:#93c5fd!important; }
        .expert-agent-assistant > div:nth-child(2) { display:none!important; }
        .expert-agent-assistant > div:nth-child(3) { min-height:38px!important;padding:6px 12px!important;background:#111827!important;border-color:#1E293B!important; }
        .expert-agent-assistant > div:nth-child(3) > div { color:#94a3b8!important; }
        .expert-agent-assistant > div:nth-child(3) > span { color:#6ee7b7!important; }
        .expert-agent-assistant .min-h-0.flex-1 { padding:14px!important;scrollbar-width:thin;scrollbar-color:#334155 transparent; }
        .expert-agent-assistant .min-h-0.flex-1 > div > div { border-radius:12px!important; }
        .expert-agent-assistant .shrink-0.border-t { background:#111827!important;border-color:#1E293B!important; }
        .expert-agent-assistant .shrink-0.border-t > div { border-radius:12px!important;background:#0B0F17!important;border:1px solid #334155!important; }
        .expert-agent-assistant textarea { min-height:68px!important;font-size:12px!important;line-height:1.5!important; }
        .expert-agent-assistant button[class*="bg-cyan-400"] { background:#3B82F6!important;color:white!important; }
        .expert-agent-assistant button[class*="bg-cyan-400"]:hover { background:#2563eb!important; }
        .expert-agent-canvas { background:#0B0F17!important; }
        .expert-agent-canvas > div:first-child { min-height:40px!important;background:#111827!important;border-color:#1E293B!important; }
        .expert-agent-canvas iframe { border:1px solid #1E293B!important;border-radius:10px!important; }
        .expert-agent-canvas > div:has(> iframe) { padding:12px!important;background:#0B0F17!important; }
        .expert-agent-topbar > div:first-child > div > div:nth-child(2) > select {
          display:block!important;max-width:138px!important;height:26px!important;padding:0 6px!important;
          border-color:#334155!important;background:#0B0F17!important;color:#cbd5e1!important;font-size:10px!important;
        }
        .expert-agent-topbar > div:first-child > div > div:nth-child(2) > button:last-of-type { display:none!important; }
        .expert-agent-workspace-grid > [aria-label="Resize project sidebar"] { display:none!important; }
        .expert-agent-statusbar,.expert-agent-mobile-dock { display:none!important; }
        @media (min-width:768px) {
          .expert-agent-topbar { flex-wrap:nowrap!important; }
          .expert-agent-sidebar-drawer { top:48px!important;left:48px!important;bottom:0!important; }
          .expert-agent-mobile-backdrop { inset:48px 0 0 48px!important; }
        }
        @media (max-width:1100px) {
          .expert-agent-stage > .grid:has(> aside.expert-agent-assistant) { grid-template-columns:minmax(260px,var(--assistant-width,360px)) 5px minmax(0,1fr)!important; }
          .expert-agent-topbar .et-studio-header-actions button:first-child { font-size:0!important;gap:0!important;padding:0 8px!important; }
          .expert-agent-topbar .et-studio-header-actions button:first-child svg { margin:0!important; }
        }
        @media (max-width:767px) {
          .expert-agent-workspace-grid { padding-bottom:0!important; }
          .expert-agent-sidebar-drawer { top:48px!important;bottom:0!important;left:0!important; }
          .expert-agent-mobile-backdrop { inset:48px 0 0!important; }
          .expert-agent-stage > .expert-agent-toolbar > div:last-child > button[aria-label="Toggle ExpertAI builder"] { display:inline-flex!important; }
          .expert-agent-topbar { height:48px!important;min-height:48px!important;max-height:48px!important;padding:0 8px!important; }
          .expert-agent-topbar .et-studio-header-actions button:first-child { display:none!important; }
          .expert-agent-workspace-grid { display:flex!important; }
          .et-studio-activity-rail { display:none!important; }
          .expert-agent-stage { width:100%; }
          .expert-agent-stage > .grid:has(> aside.expert-agent-assistant) { display:flex!important; }
          .expert-agent-stage > .grid:has(> aside.expert-agent-assistant) > .expert-agent-canvas { display:none!important; }
          .expert-agent-stage > .grid:has(> aside.expert-agent-assistant) > aside.expert-agent-assistant {
            display:flex!important;position:fixed!important;inset:48px 0 0!important;width:100%!important;z-index:92!important;border-radius:0!important;
          }
          .expert-agent-topbar .et-studio-header-actions button { height:30px!important;font-size:10px!important; }
        }
        .et-visual-property-popover {
          position:absolute;z-index:35;top:16px;right:16px;width:min(330px,calc(100% - 32px));
          max-height:calc(100% - 32px);overflow:auto;padding:13px;border:1px solid rgba(96,165,250,.34);
          border-radius:14px;background:rgba(15,23,42,.94);backdrop-filter:blur(18px);
          box-shadow:0 18px 55px rgba(0,0,0,.48),inset 0 1px rgba(255,255,255,.04);
        }
        .et-visual-property-popover input[type="color"]::-webkit-color-swatch-wrapper { padding:0; }
        .et-visual-property-popover input[type="color"]::-webkit-color-swatch { border:0;border-radius:5px; }
        .expert-agent-assistant .min-h-0.flex-1 { font-family:Inter,ui-sans-serif,system-ui,sans-serif; }
        .expert-agent-kilo-surface,.expert-agent-canvas .cm-editor { font-family:"JetBrains Mono",ui-monospace,monospace; }

        /* Final three-column Studio layout: 48px activity rail, resizable Agent,
           and a full-bleed workbench. The explorer is intentionally not a column. */
        .expert-agent-shell { height:100dvh!important;min-height:0!important;max-height:100dvh!important; }
        .expert-agent-topbar {
          height:48px!important;min-height:48px!important;max-height:48px!important;flex:0 0 48px!important;
          display:flex!important;align-items:center!important;justify-content:space-between!important;
          gap:12px!important;padding:0 16px!important;overflow:hidden!important;
          background:#111827!important;border-bottom:1px solid #1E293B!important;
        }
        .expert-agent-topbar > div:first-child { flex:1 1 0!important;min-width:0!important; }
        .expert-agent-topbar .et-studio-header-center { flex:0 1 auto!important;justify-content:center!important; }
        .expert-agent-topbar .et-studio-header-actions { flex:1 1 0!important;justify-content:flex-end!important;min-width:0!important; }
        .expert-agent-topbar > input[type="file"] { display:none!important; }
        .expert-agent-topbar > div:first-child > div > div:first-child { display:none!important; }
        .expert-agent-topbar > div:first-child .et-studio-project-switcher { max-width:150px!important; }
        .expert-agent-topbar > div:first-child .text-sm.font-semibold { max-width:180px!important; }
        .expert-agent-topbar .et-studio-header-actions button { white-space:nowrap!important; }
        .expert-agent-workspace-grid {
          display:grid!important;grid-template-columns:48px minmax(340px,min(32%,460px)) minmax(0,1fr)!important;
          grid-template-rows:minmax(0,1fr)!important;gap:0!important;min-height:0!important;min-width:0!important;
          height:calc(100dvh - 48px)!important;flex:1 1 0!important;overflow:hidden!important;padding:0!important;
        }
        .expert-agent-workspace-grid > .expert-agent-sidebar,
        .expert-agent-workspace-grid > [aria-label="Resize project sidebar"],
        .expert-agent-workspace-grid > .expert-agent-mobile-backdrop { display:none!important; }
        .expert-agent-workspace-grid > .et-studio-activity-rail {
          display:flex!important;grid-column:1!important;grid-row:1!important;width:48px!important;min-width:48px!important;
          height:100%!important;align-items:center!important;gap:8px!important;padding:10px 6px!important;
          background:#0F1623!important;border-right:1px solid #1E293B!important;
        }
        .expert-agent-stage { display:contents!important; }
        .expert-agent-stage > .expert-agent-toolbar,
        .expert-agent-stage > .expert-agent-statusbar,
        .expert-agent-stage > footer { display:none!important; }
        .expert-agent-stage > .grid { display:contents!important; }
        .expert-agent-stage .expert-agent-canvas {
          display:flex!important;grid-column:3!important;grid-row:1!important;position:relative!important;
          inset:auto!important;width:auto!important;height:auto!important;min-width:0!important;min-height:0!important;
          max-height:none!important;overflow:hidden!important;background:#0B0F17!important;
        }
        .expert-agent-stage .expert-agent-assistant {
          display:flex!important;grid-column:2!important;grid-row:1!important;position:relative!important;
          inset:auto!important;width:auto!important;height:100%!important;min-width:0!important;min-height:0!important;
          max-height:none!important;border:0!important;border-right:1px solid #1E293B!important;border-radius:0!important;
          background:#0F1623!important;box-shadow:none!important;overflow:hidden!important;
        }
        .expert-agent-stage .expert-agent-assistant.hidden { display:none!important; }
        .expert-agent-stage [aria-label="Resize ExpertAI panel"] {
          display:block!important;grid-column:3!important;grid-row:1!important;width:5px!important;min-width:5px!important;
          cursor:col-resize!important;background:#1E293B!important;border:0!important;
        }
        .expert-agent-workspace-grid:has(.expert-agent-assistant.hidden) { grid-template-columns:48px minmax(0,1fr)!important; }
        .expert-agent-workspace-grid:has(.expert-agent-assistant.hidden) .expert-agent-canvas { grid-column:2!important; }
        .expert-agent-assistant > div:first-child {
          height:48px!important;min-height:48px!important;background:#0F1623!important;border-bottom:1px solid #1E293B!important;
        }
        .expert-agent-assistant > div:nth-child(2),
        .expert-agent-assistant > div:nth-child(3) { display:none!important; }
        .expert-agent-assistant .min-h-0.flex-1 { min-height:0!important;flex:1 1 0!important;overflow-y:auto!important;padding:16px!important; }
        .expert-agent-assistant .shrink-0.border-t { flex:0 0 auto!important;margin-top:auto!important;padding:12px!important;background:#0F1623!important;border-color:#1E293B!important; }
        .expert-agent-assistant .shrink-0.border-t > div { width:100%!important;max-width:none!important; }
        .expert-agent-assistant textarea { width:100%!important;min-height:72px!important;max-height:160px!important; }
        .expert-agent-preview-subbar { height:36px!important;min-height:36px!important;max-height:36px!important; }
        .expert-agent-canvas > div:has(input[aria-label="Preview address"]) { display:none!important; }
        .expert-agent-canvas > div:has(> iframe) {
          display:flex!important;flex:1 1 0!important;min-height:0!important;min-width:0!important;
          align-items:stretch!important;justify-content:center!important;padding:0!important;margin:0!important;
          overflow:hidden!important;background:#0B0F17!important;
        }
        .expert-agent-canvas iframe {
          display:block!important;height:100%!important;min-height:0!important;max-height:100%!important;
          border:0!important;border-radius:0!important;box-shadow:none!important;background:white!important;
        }
        @media (max-width:1100px) and (min-width:768px) {
          .expert-agent-workspace-grid { grid-template-columns:48px minmax(340px,min(32%,460px)) minmax(0,1fr)!important; }
          .expert-agent-topbar { padding-inline:9px!important;gap:6px!important; }
          .expert-agent-topbar .et-studio-project-switcher { max-width:105px!important; }
          .expert-agent-topbar .et-studio-header-actions { gap:4px!important; }
          .expert-agent-topbar .et-studio-header-actions button { padding-inline:7px!important;font-size:10px!important; }
        }
        @media (max-width:767px) {
          .expert-agent-topbar { padding-inline:7px!important;gap:5px!important; }
          .expert-agent-topbar > div:first-child { flex:1 1 auto!important; }
          .expert-agent-topbar .et-studio-header-center { gap:4px!important; }
          .expert-agent-topbar .et-studio-header-center > button { padding-inline:7px!important; }
          .expert-agent-topbar .et-studio-header-center [role="tablist"] button { padding-inline:6px!important;font-size:9px!important; }
          .expert-agent-topbar .et-studio-header-actions { flex:0 0 auto!important;gap:3px!important; }
          .expert-agent-topbar .et-studio-header-actions button { width:30px!important;min-width:30px!important;padding:0!important;overflow:hidden!important;font-size:0!important; }
          .expert-agent-topbar .et-studio-header-actions button svg { margin:0!important; }
          .expert-agent-workspace-grid { display:grid!important;grid-template-columns:48px minmax(0,1fr)!important; }
          .expert-agent-workspace-grid > .et-studio-activity-rail { display:flex!important; }
          .expert-agent-stage .expert-agent-canvas { grid-column:2!important; }
          .expert-agent-stage .expert-agent-assistant:not(.hidden) {
            position:fixed!important;z-index:92!important;inset:48px 0 0 48px!important;width:auto!important;height:auto!important;
            grid-column:auto!important;border-left:1px solid #1E293B!important;
          }
          .expert-agent-stage [aria-label="Resize ExpertAI panel"] { display:none!important; }
          .expert-agent-preview-subbar { gap:4px!important;padding-inline:6px!important; }
          .expert-agent-preview-subbar > div:last-child { gap:0!important; }
          .expert-agent-preview-subbar button { padding:5px!important; }
        }
        /* Three direct workspace tracks: activity rail, persistent agent chat, workbench. */
        .expert-agent-workspace-grid {
          display:flex!important;flex-direction:row!important;align-items:stretch!important;
          width:100%!important;height:calc(100dvh - 48px)!important;
          min-width:0!important;min-height:0!important;gap:0!important;
          overflow:hidden!important;padding:0!important;
        }
        .expert-agent-workspace-grid > .et-studio-activity-rail {
          display:flex!important;order:0!important;flex:0 0 48px!important;flex-shrink:0!important;
          width:48px!important;min-width:48px!important;max-width:48px!important;height:100%!important;
        }
        .expert-agent-stage { display:contents!important; }
        .expert-agent-stage > .grid { display:contents!important; }
        .expert-agent-stage > .expert-agent-toolbar,
        .expert-agent-stage > .expert-agent-statusbar,
        .expert-agent-stage > footer,
        .expert-agent-stage [aria-label="Resize ExpertAI panel"] { display:none!important; }
        .expert-agent-stage .expert-agent-assistant:not(.hidden) {
          display:flex!important;order:1!important;position:relative!important;inset:auto!important;
          flex:0 0 32%!important;width:32%!important;min-width:340px!important;max-width:440px!important;
          height:100%!important;min-height:0!important;flex-shrink:0!important;
          border:0!important;border-right:1px solid #1E293B!important;border-radius:0!important;
          overflow:hidden!important;
        }
        .expert-agent-stage .expert-agent-canvas {
          display:flex!important;order:2!important;position:relative!important;inset:auto!important;
          flex:1 1 0!important;width:auto!important;min-width:0!important;max-width:none!important;
          height:100%!important;min-height:0!important;overflow:hidden!important;
        }
        .expert-agent-workspace-grid:has(.expert-agent-assistant.hidden) .expert-agent-canvas { flex:1 1 0!important; }
        .expert-agent-assistant > div:first-child { flex:0 0 48px!important; }
        .expert-agent-assistant .min-h-0.flex-1 {
          flex:1 1 0!important;min-height:0!important;overflow-y:auto!important;padding:16px!important;
        }
        .expert-agent-assistant .shrink-0.border-t {
          flex:0 0 auto!important;margin-top:auto!important;padding:12px!important;padding-inline:12px!important;
          border-top:1px solid #1E293B!important;
        }
        .expert-agent-assistant .shrink-0.border-t > div { width:100%!important;max-width:none!important; }
        .expert-agent-assistant .shrink-0.border-t > div.rounded-xl { padding-inline:12px!important; }
        .expert-agent-code-explorer {
          flex:0 0 220px!important;width:220px!important;min-width:220px!important;max-width:220px!important;
          border-right:1px solid #1E293B!important;
        }
        .expert-agent-editor-tabs { flex:0 0 40px!important; }
        .expert-agent-canvas > div:has(> span) { min-width:0!important; }
        .expert-agent-canvas .legacy-terminal-container,
        .expert-agent-canvas [aria-label="Original Linux terminal"] { width:100%!important;height:100%!important;min-width:0!important;min-height:0!important; }
        .expert-agent-canvas .xterm { width:100%!important;height:100%!important; }
        @media (max-width:767px) {
          .expert-agent-workspace-grid { display:flex!important;flex-direction:row!important;height:calc(100dvh - 48px)!important; }
          .expert-agent-stage .expert-agent-assistant:not(.hidden) {
            position:fixed!important;inset:48px 0 0 48px!important;width:auto!important;
            min-width:0!important;max-width:none!important;height:auto!important;z-index:92!important;
          }
          .expert-agent-stage .expert-agent-canvas { flex:1 1 0!important;min-width:0!important; }
        }
        @media (prefers-reduced-motion:reduce) {
          .expert-agent-workspace-grid,.expert-agent-stage .expert-agent-canvas,.expert-agent-assistant { transition:none!important; }
        }
        .expert-agent-topbar > div.mt-2 { display:none!important; }
        .expert-agent-assistant > div:first-child p.text-\\[10px\\] { display:none!important; }
        /* Authoritative desktop layout: rail | chat | workbench.
           Override older grid-column and flex-basis rules above. */
        @media (min-width:768px) {
          .expert-agent-workspace-grid {
            display:flex!important;flex-direction:row!important;align-items:stretch!important;
            min-width:0!important;min-height:0!important;overflow:hidden!important;
          }
          .expert-agent-workspace-grid > .et-studio-activity-rail {
            flex:0 0 48px!important;width:48px!important;min-width:48px!important;max-width:48px!important;
          }
          .expert-agent-workspace-grid > .expert-agent-stage {
            display:flex!important;flex:1 1 0!important;flex-direction:column!important;
            width:auto!important;min-width:0!important;min-height:0!important;height:100%!important;
          }
          .expert-agent-stage > .grid {
            display:flex!important;flex:1 1 0!important;flex-direction:row!important;
            width:100%!important;min-width:0!important;min-height:0!important;height:100%!important;
            overflow:hidden!important;
          }
          .expert-agent-stage > .grid > aside.expert-agent-assistant:not(.hidden) {
            display:flex!important;position:relative!important;inset:auto!important;
            order:0!important;flex:0 0 clamp(320px,32%,420px)!important;
            width:clamp(320px,32%,420px)!important;min-width:320px!important;max-width:420px!important;
            height:100%!important;min-height:0!important;max-height:none!important;
            grid-column:auto!important;grid-row:auto!important;overflow:hidden!important;
            border:0!important;border-right:1px solid #1E293B!important;
          }
          .expert-agent-stage > .grid > .expert-agent-canvas {
            display:flex!important;position:relative!important;inset:auto!important;
            order:2!important;flex:1 1 0!important;width:auto!important;min-width:0!important;
            max-width:none!important;height:100%!important;min-height:0!important;
            grid-column:auto!important;grid-row:auto!important;overflow:hidden!important;
          }
          .expert-agent-stage > .grid > [aria-label="Resize ExpertAI panel"] { display:none!important; }
          .expert-agent-stage > .grid:has(> aside.expert-agent-assistant.hidden) > .expert-agent-canvas {
            flex:1 1 0!important;
          }
        }
        @media (max-width:767px) {
          .expert-agent-workspace-grid { display:flex!important;flex-direction:row!important; }
          .expert-agent-stage { display:contents!important; }
          .expert-agent-stage > .grid { display:contents!important; }
        }
        @media (max-width:767px) {
          .expert-agent-topbar .et-studio-header-actions button:first-child { display:inline-flex!important; }
          .expert-agent-topbar .et-studio-header-actions button { width:auto!important;min-width:28px!important; }
          .expert-agent-topbar .et-studio-header-actions button:first-child { width:30px!important;min-width:30px!important;font-size:0!important; }
        }
      `}</style>

      <Dialog open={thumbnailDialogOpen} onOpenChange={setThumbnailDialogOpen}>
        <DialogContent className="border-slate-700 bg-[#101a29] text-white sm:max-w-lg">
          <DialogHeader><DialogTitle>Project thumbnail</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-xs text-slate-400">Paste a public image URL or upload an image from your device.</p>
            <div className="space-y-1.5"><Label htmlFor="project-thumbnail-url">Image URL</Label><Input id="project-thumbnail-url" value={thumbnailUrlInput} onChange={(event) => setThumbnailUrlInput(event.target.value)} placeholder="https://example.com/project-cover.png" className="border-white/10 bg-white/5" /></div>
            {thumbnailUrlInput.trim() && <img src={thumbnailUrlInput} alt="Thumbnail preview" referrerPolicy="no-referrer" className="h-36 w-full rounded-lg border border-white/10 bg-black/20 object-cover" onError={(event) => { event.currentTarget.style.visibility = "hidden"; }} onLoad={(event) => { event.currentTarget.style.visibility = "visible"; }} />}
            <div className="flex flex-wrap gap-2"><Button onClick={() => void saveProjectThumbnailUrl()} disabled={savingThumbnailUrl} className="flex-1 bg-cyan-400 text-slate-950 hover:bg-cyan-300">{savingThumbnailUrl ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Save image URL</Button><Button variant="outline" onClick={() => void setProjectThumbnail()} className="border-white/15 bg-white/5 text-white hover:bg-white/10"><ImagePlus className="mr-2 h-4 w-4" />Upload image</Button></div>
            {thumbnailUrl && <Button variant="ghost" className="w-full text-slate-400 hover:text-red-300" onClick={async () => { if (!user || !projectId) { setThumbnailUrl(null); setThumbnailUrlInput(""); setThumbnailDialogOpen(false); return; } const { error } = await supabase.from("agent_projects").update({ thumbnail_url: null }).eq("id", projectId).eq("user_id", user.id); if (error) { toast.error(error.message); return; } setThumbnailUrl(null); setThumbnailUrlInput(""); await queryClient.invalidateQueries({ queryKey: ["agent-projects", user.id] }); setThumbnailDialogOpen(false); toast.success("Project thumbnail removed."); }}>Remove thumbnail</Button>}
          </div>
        </DialogContent>
      </Dialog>

      {/* New file dialog */}
      <Dialog open={typecheckOpen} onOpenChange={setTypecheckOpen}>
        <DialogContent className="max-w-3xl border-slate-700 bg-[#0b1320] text-white">
          <DialogHeader><DialogTitle>TypeScript diagnostics · {typecheckDiagnostics.length} issue(s)</DialogTitle></DialogHeader>
          <div className="max-h-[48vh] space-y-2 overflow-auto">
            {typecheckDiagnostics.map((diagnostic, index) => (
              <div key={diagnostic.path + ":" + diagnostic.line + ":" + index} className="rounded-lg border border-rose-400/15 bg-rose-400/[0.04] p-3">
                <button type="button" onClick={() => openTypecheckDiagnostic(diagnostic)} className="mb-1 text-left font-mono text-[10px] text-cyan-200 hover:underline">{diagnostic.path}:{diagnostic.line}:{diagnostic.column} · {diagnostic.code}</button>
                <p className="text-[10px] text-slate-300">{diagnostic.message}</p>
                <div className="mt-2 flex justify-end"><Button size="sm" variant="outline" className="h-7 border-slate-700 px-2 text-[9px]" onClick={() => { setActiveFile(diagnostic.path); setOpenFileTabs((tabs) => tabs.includes(diagnostic.path) ? tabs : [...tabs, diagnostic.path].slice(-8)); switchPanel("chat"); void sendPrompt("build", "/fix Resolve " + diagnostic.code + " in " + diagnostic.path + ":" + diagnostic.line + ". Error: " + diagnostic.message + ". Make the smallest safe correction."); }}>Fix with ExpertAI</Button></div>
              </div>
            ))}
            {!typecheckDiagnostics.length && <p className="py-5 text-center text-xs text-slate-400">{typecheckOutput ? "No parsed TypeScript diagnostics were returned." : "Run Typecheck to inspect the project."}</p>}
          </div>
          {typecheckOutput && <details className="rounded-lg border border-slate-800"><summary className="cursor-pointer px-3 py-2 text-[10px] text-slate-400">Raw compiler output</summary><pre className="max-h-40 overflow-auto whitespace-pre-wrap p-3 text-[9px] text-slate-400">{typecheckOutput}</pre></details>}
          <div className="flex justify-end"><Button variant="outline" onClick={() => setTypecheckOpen(false)}>Close</Button></div>
        </DialogContent>
      </Dialog>
      <Dialog open={packagesOpen} onOpenChange={setPackagesOpen}>
        <DialogContent className="max-w-2xl border-slate-700 bg-[#0b1320] text-white">
          <DialogHeader><DialogTitle>npm Package Manager</DialogTitle></DialogHeader>
          <div className="flex gap-2">
            <Input value={packageSearchQuery} onChange={(event) => setPackageSearchQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void searchNpmPackages(); }} placeholder="Search npm packages…" className="border-slate-700 bg-[#080e19] text-white" />
            <Button onClick={() => void searchNpmPackages()} disabled={!packageSearchQuery.trim() || packageSearchBusy}>{packageSearchBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Search</Button>
          </div>
          <div className="max-h-64 space-y-2 overflow-auto">
            {packageSearchResults.map((item) => (
              <div key={item.name} className="flex items-center gap-3 rounded-lg border border-slate-800 bg-[#080e19] p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-xs text-cyan-200">{item.name} <span className="text-slate-500">v{item.version}</span></p>
                  <p className="mt-1 line-clamp-2 text-[10px] text-slate-400">{item.description}</p>
                </div>
                <Button size="sm" onClick={() => void changeNpmPackage(item.name, item.version)} disabled={packageInstallBusy !== null} className="h-7 px-2 text-[10px]">{packageInstallBusy === "install:" + item.name ? <Loader2 className="h-3 w-3 animate-spin" /> : "Install"}</Button>
              </div>
            ))}
            {!packageSearchResults.length && <p className="py-5 text-center text-xs text-slate-500">Search the live npm registry to find packages and versions.</p>}
          </div>
          <div className="border-t border-slate-800 pt-3">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Installed in package.json · {installedNpmPackages.length}</p>
            <div className="max-h-40 space-y-1 overflow-auto">
              {installedNpmPackages.map(([packageName, version]) => (
                <div key={packageName} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/[0.03]">
                  <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-slate-300">{packageName} <span className="text-slate-500">{version}</span></span>
                  <button type="button" onClick={() => void changeNpmPackage(packageName, version, "remove")} disabled={packageInstallBusy !== null} className="rounded px-2 py-1 text-[9px] text-rose-300 hover:bg-rose-400/10 disabled:opacity-40">Remove</button>
                </div>
              ))}
              {!installedNpmPackages.length && <p className="text-[10px] text-slate-500">No package dependencies found.</p>}
            </div>
          </div>
          <p className="text-[9px] leading-4 text-slate-500">Package installs run in your connected Linux workspace and sync the updated manifest back into this project.</p>
        </DialogContent>
      </Dialog>
      <Dialog open={portForwardOpen} onOpenChange={setPortForwardOpen}>
        <DialogContent className="max-w-lg border-slate-700 bg-[#0b1320] text-white">
          <DialogHeader><DialogTitle>Daytona port forwarding</DialogTitle></DialogHeader>
          <p className="text-xs leading-5 text-slate-400">Expose a development server or service running on another TCP port in this project's Daytona workspace. Start the service in the terminal first.</p>
          <div className="space-y-1.5">
            <Label htmlFor="port-forward-number" className="text-slate-300">Local workspace port</Label>
            <Input id="port-forward-number" type="number" min="1" max="65535" value={portForwardPort} onChange={(event) => setPortForwardPort(event.target.value)} className="border-slate-700 bg-[#080e19] font-mono text-white" />
          </div>
          <div className="flex justify-end">
            <Button type="button" onClick={() => void createPortForward()} disabled={portForwardBusy || !terminalConnection || terminalConnection.projectId !== projectId}>
              {portForwardBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="mr-1.5 h-3.5 w-3.5" />}
              {portForwardBusy ? "Forwarding…" : "Forward port"}
            </Button>
          </div>
          {portForwardUrl && <div className="space-y-2 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.06] p-3">
            <p className="text-xs font-semibold text-emerald-200">Port {portForwardPort} is exposed</p>
            <a href={portForwardUrl} target="_blank" rel="noopener noreferrer" className="block break-all text-xs text-emerald-100 underline underline-offset-2">{portForwardUrl}</a>
            <Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(portForwardUrl).then(() => toast.success("Forwarded URL copied.")).catch(() => toast.error("Could not copy the URL."))}>Copy URL</Button>
          </div>}
        </DialogContent>
      </Dialog>
      <Dialog open={webhookTesterOpen} onOpenChange={setWebhookTesterOpen}>
        <DialogContent className="max-w-2xl border-slate-700 bg-[#0b1320] text-white">
          <DialogHeader><DialogTitle>Webhook / API route tester</DialogTitle></DialogHeader>
          <p className="text-xs leading-5 text-slate-400">Send a real test request from this project's Daytona workspace. Requests are restricted to the current preview or published HTTPS origin. Use a test endpoint that does not trigger live payments or production side effects.</p>
          <div className="grid gap-3 sm:grid-cols-[1fr_130px]">
            <div className="space-y-1.5"><Label htmlFor="webhook-test-url" className="text-slate-300">Endpoint URL</Label><Input id="webhook-test-url" value={webhookTestUrl} onChange={(event) => setWebhookTestUrl(event.target.value)} placeholder="https://your-preview.example/api/webhook" className="border-slate-700 bg-[#080e19] font-mono text-xs text-white" /></div>
            <div className="space-y-1.5"><Label htmlFor="webhook-test-method" className="text-slate-300">Method</Label><select id="webhook-test-method" value={webhookTestMethod} onChange={(event) => setWebhookTestMethod(event.target.value as typeof webhookTestMethod)} className="h-10 w-full rounded-md border border-slate-700 bg-[#080e19] px-3 text-sm text-white"><option>POST</option><option>GET</option><option>PUT</option><option>PATCH</option><option>DELETE</option></select></div>
          </div>
          {webhookTestMethod !== "GET" && <div className="space-y-1.5"><Label htmlFor="webhook-test-body" className="text-slate-300">JSON payload</Label><Textarea id="webhook-test-body" rows={7} value={webhookTestBody} onChange={(event) => setWebhookTestBody(event.target.value)} className="border-slate-700 bg-[#080e19] font-mono text-xs text-white" /></div>}
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] text-slate-500">Requires an active Daytona terminal for this project.</p>
            <Button type="button" onClick={() => void runWebhookTest()} disabled={webhookTestBusy || !webhookTestUrl.trim() || !terminalConnection || terminalConnection.projectId !== projectId}>
              {webhookTestBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Zap className="mr-1.5 h-3.5 w-3.5" />}
              {webhookTestBusy ? "Sending…" : "Send test request"}
            </Button>
          </div>
          {webhookTestOutput && <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-800 bg-black/40 p-3 text-[10px] leading-5 text-cyan-100">{webhookTestOutput}</pre>}
        </DialogContent>
      </Dialog>
      <Dialog open={inlineEditOpen} onOpenChange={setInlineEditOpen}>
        <DialogContent className="max-w-2xl border-slate-700 bg-[#0b1320] text-white">
          <DialogHeader><DialogTitle>AI edit selected code</DialogTitle></DialogHeader>
          <p className="text-xs text-slate-400">Only the selected block from <span className="font-mono text-cyan-200">{activeFile}</span> is targeted. Review the resulting diff before saving.</p>
          <pre className="max-h-48 overflow-auto rounded-lg border border-slate-700 bg-[#080e19] p-3 text-[10px] text-slate-300">{inlineEditSelection}</pre>
          <Textarea value={inlineEditPrompt} onChange={(event) => setInlineEditPrompt(event.target.value)} placeholder="Describe the code change…" rows={3} className="border-slate-700 bg-[#080e19] text-white" />
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setInlineEditOpen(false)}>Cancel</Button><Button onClick={submitInlineCodeEdit} disabled={!inlineEditPrompt.trim()}>Send to ExpertAI</Button></div>
        </DialogContent>
      </Dialog>
      <Dialog open={globalSearchOpen} onOpenChange={setGlobalSearchOpen}>
        <DialogContent className="max-w-3xl border-slate-700 bg-[#0b1320] text-white">
          <DialogHeader><DialogTitle>Search &amp; Replace Project</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Input value={globalSearchQuery} onChange={(event) => setGlobalSearchQuery(event.target.value)} placeholder="Search text or regular expression…" className="border-slate-700 bg-[#080e19] text-white" autoFocus />
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-xs text-slate-400"><input type="checkbox" checked={globalSearchRegex} onChange={(event) => setGlobalSearchRegex(event.target.checked)} /> Regular expression</label>
              <span className="ml-auto text-[10px] text-slate-500">{globalSearch.results.length}{globalSearch.results.length === 300 ? "+" : ""} matches</span>
            </div>
            <Input value={globalReplaceQuery} onChange={(event) => setGlobalReplaceQuery(event.target.value)} placeholder="Replace with…" className="border-slate-700 bg-[#080e19] text-white" />
            {globalSearch.error && <p className="text-xs text-rose-300">{globalSearch.error}</p>}
            <div className="max-h-[42vh] overflow-auto rounded-lg border border-slate-700">
              {globalSearch.results.map((result, index) => (
                <button key={result.path + ":" + result.line + ":" + index} type="button" onClick={() => { setActiveFile(result.path); setOpenFileTabs((tabs) => tabs.includes(result.path) ? tabs : [...tabs, result.path].slice(-8)); switchPanel("code"); setGlobalSearchOpen(false); }} className="flex w-full items-start gap-3 border-b border-slate-800 px-3 py-2 text-left hover:bg-white/5">
                  <span className="shrink-0 font-mono text-[10px] text-cyan-300">{result.path}:{result.line}</span>
                  <span className="truncate font-mono text-[10px] text-slate-300">{result.text}</span>
                </button>
              ))}
              {!globalSearch.results.length && !globalSearch.error && <p className="px-3 py-6 text-center text-xs text-slate-500">{globalSearchQuery ? "No matches found." : "Type a search expression to scan all project source files."}</p>}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setGlobalSearchOpen(false)}>Close</Button>
              <Button onClick={() => void replaceAllSearchMatches()} disabled={!globalSearchQuery.trim() || !globalSearch.results.length || Boolean(globalSearch.error)}>Replace all matches</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="max-w-lg border-slate-700 bg-[#0b1320] text-white">
          <DialogHeader><DialogTitle>ExpertsTeam Studio Shortcuts</DialogTitle></DialogHeader>
          <div className="space-y-2 text-xs">
            {[
              ["Ctrl / Cmd + Shift + F", "Search and replace across project files"],
              ["Ctrl / Cmd + K", "Ask ExpertAI to edit selected code"],
              ["Ctrl / Cmd + Shift + P", "Quick-open a project file"],
              ["Ctrl / Cmd + Enter", "Run the current project"],
              ["F1", "Open this keyboard shortcut guide"],
              ["Ctrl / Cmd + S", "Save current project"],
              ["Enter", "Send Agent prompt"],
              ["Shift + Enter", "Add a new line to the prompt"],
              ["Esc", "Close the current dialog or popover"],
            ].map(([key, description]) => <div key={key} className="flex items-center justify-between gap-4 border-b border-slate-800 py-2"><kbd className="rounded border border-slate-700 bg-[#080e19] px-2 py-1 font-mono text-[10px] text-cyan-200">{key}</kbd><span className="text-right text-slate-300">{description}</span></div>)}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={quickOpen} onOpenChange={setQuickOpen}>
        <DialogContent className="border-slate-700 bg-[#101a29] p-0 text-white sm:max-w-xl">
          <DialogHeader className="border-b border-white/10 px-4 py-3">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Command className="h-4 w-4 text-blue-300" /> Quick open file
              <span className="ml-auto rounded border border-white/10 px-1.5 py-0.5 text-[10px] font-normal text-slate-500">Ctrl Shift P</span>
            </DialogTitle>
          </DialogHeader>
          <div className="p-3">
            <Input
              autoFocus
              value={quickOpenQuery}
              onChange={(event) => setQuickOpenQuery(event.target.value)}
              placeholder="Search project files by name or path…"
              className="border-white/10 bg-white/5 text-sm"
            />
            <div className="mt-3 max-h-[min(55vh,420px)] space-y-1 overflow-y-auto">
              {Object.keys(files)
                .filter((filePath) => filePath.toLowerCase().includes(quickOpenQuery.trim().toLowerCase()))
                .sort((left, right) => left.localeCompare(right))
                .map((filePath) => (
                  <button
                    key={filePath}
                    type="button"
                    onClick={() => {
                      setOpenFileTabs((current) => current.includes(filePath) ? current : [...current, filePath]);
                      setActiveFile(filePath);
                      switchPanel("code");
                      setQuickOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-slate-300 transition hover:bg-blue-400/10"
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-blue-300" />
                    <span className="min-w-0 flex-1 truncate">{filePath}</span>
                    {activeFile === filePath && <span className="text-[10px] text-blue-300">Active</span>}
                  </button>
                ))}
              {!Object.keys(files).some((filePath) => filePath.toLowerCase().includes(quickOpenQuery.trim().toLowerCase())) && (
                <p className="px-3 py-8 text-center text-xs text-slate-500">No matching files found.</p>
              )}
            </div>
            <p className="mt-2 text-[10px] text-slate-500">Search includes complete folder paths across this project</p>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={newFileOpen} onOpenChange={setNewFileOpen}>
        <DialogContent className="border-slate-700 bg-[#101a29] text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New project file</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-file-name">File name</Label>
              <Input
                id="new-file-name"
                autoFocus
                value={newFileName}
                onChange={(event) => setNewFileName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") createFile();
                }}
                placeholder="src/App.tsx"
                className="border-white/10 bg-white/5"
              />
            </div>
            <Button
              onClick={createFile}
              className="w-full bg-cyan-400 text-slate-950 hover:bg-cyan-300"
            >
              <Plus className="mr-2 h-4 w-4" />
              Create file
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Rename file dialog */}
      <Dialog open={renameFileOpen} onOpenChange={setRenameFileOpen}>
        <DialogContent className="border-slate-700 bg-[#101a29] text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Rename project file</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="rename-file-name">New file path</Label>
              <Input
                id="rename-file-name"
                autoFocus
                value={renameFileName}
                onChange={(event) => setRenameFileName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") renameFile();
                }}
                placeholder="src/App.tsx"
                className="border-white/10 bg-white/5"
              />
            </div>
            <Button
              onClick={renameFile}
              className="w-full bg-cyan-400 text-slate-950 hover:bg-cyan-300"
            >
              Rename file
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Built-in editor extension packs */}
      <Dialog open={extensionsOpen} onOpenChange={setExtensionsOpen}>
        <DialogContent className="border-slate-700 bg-[#101a29] text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Editor extensions</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-slate-400">
            Enable lightweight built-in completion and snippet packs for the languages you use.
          </p>
          <p className="text-xs leading-5 text-slate-400">
            Syntax highlighting and language modes load automatically from file extensions.
            Supported modes include JavaScript, TypeScript, JSX, TSX, HTML, CSS, JSON, Markdown,
            Python, Java, C, C++, C#, Go, Rust, PHP, SQL, YAML, XML, Vue, Svelte and more. These are
            editor language modes, not marketplace extensions or guaranteed runtimes.
          </p>
          <div className="space-y-2">
            {[
              {
                id: "react",
                title: "React & TypeScript",
                detail: "Components and common React hooks",
              },
              {
                id: "html",
                title: "HTML & accessibility",
                detail: "Page structure and accessible elements",
              },
              {
                id: "css",
                title: "CSS & responsive layouts",
                detail: "Grid, media queries and layout snippets",
              },
            ].map((pack) => {
              const enabled = enabledEditorPacks.includes(pack.id);
              return (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() =>
                    setEnabledEditorPacks((current) =>
                      enabled ? current.filter((item) => item !== pack.id) : [...current, pack.id],
                    )
                  }
                  className="flex w-full items-center justify-between rounded-lg border border-white/10 p-3 text-left hover:bg-white/5"
                >
                  <span>
                    <span className="block text-sm font-medium">{pack.title}</span>
                    <span className="mt-1 block text-xs text-slate-500">{pack.detail}</span>
                  </span>
                  <span
                    className={
                      enabled
                        ? "rounded-full bg-emerald-400/15 px-2 py-1 text-[10px] text-emerald-300"
                        : "rounded-full bg-white/5 px-2 py-1 text-[10px] text-slate-500"
                    }
                  >
                    {enabled ? "Enabled" : "Disabled"}
                  </span>
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>

      {/* Import a shared project folder from the approved Developer Vault */}
      <Dialog open={vaultImportOpen} onOpenChange={setVaultImportOpen}>
        <DialogContent className="border-slate-700 bg-[#101a29] text-white sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderInput className="h-5 w-5" />
              Import from Developer Vault
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm leading-6 text-slate-400">
              Select a project folder, a source file or a ZIP archive (up to 100 MB). ExpertsTeam Studio
              imports supported text files into a new project. Binary assets and secret files are skipped.
            </p>
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {developerVaultLoading ? (
                <p className="py-6 text-center text-sm text-slate-400">Loading team projects…</p>
              ) : developerVaultGroups.length ? developerVaultGroups.map((group) => (
                <div key={group.id} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <Folder className="h-5 w-5 shrink-0 text-amber-300" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{group.name}</p>
                    <p className="text-[11px] text-slate-400">{group.kind === "project" ? "Project folder · " : group.name.toLowerCase().endsWith(".zip") ? "ZIP archive · " : "File · "}{group.count} stored {group.count === 1 ? "file" : "files"}</p>
                  </div>
                  <Button
                    size="sm"
                    disabled={importingVault}
                    onClick={() => void importDeveloperVaultProject(group.id, group.name, group.kind)}
                  >
                    {importingVault ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Import"}
                  </Button>
                </div>
              )) : (
                <p className="py-6 text-center text-sm text-slate-400">
                  No project folders are in the Developer Vault yet. Upload one from the team workspace.
                </p>
              )}
            </div>
            <p className="text-[11px] leading-5 text-slate-500">
              Imports up to 2,000 text files, 25 MB per file and 100 MB total source text. ZIP archives can be up to 100 MB. Files are
              copied into your own ExpertsAI Agent project; the shared vault copy is unchanged.
            </p>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={creditsOfferwallOpen} onOpenChange={setCreditsOfferwallOpen}>
        <DialogContent className="max-h-[92dvh] max-w-5xl overflow-y-auto border-slate-700 bg-[#101a29] p-4 text-white sm:p-6">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Coins className="h-5 w-5 text-amber-300" /> Earn free ExpertAI credits
            </DialogTitle>
          </DialogHeader>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/20 bg-amber-300/[0.06] px-4 py-3">
            <div>
              <p className="text-xs text-slate-400">Your available balance</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-amber-100">{displayedCredits} credits</p>
            </div>
            <a href="/earn" className="text-xs font-semibold text-cyan-200 underline underline-offset-4 hover:text-cyan-100">Open full rewards history</a>
          </div>
          <MyLeadOfferwall />
        </DialogContent>
      </Dialog>

      {/* Clone repository dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="border-slate-700 bg-[#101a29] text-white sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Github className="h-5 w-5" />
              Clone a GitHub repository
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm leading-6 text-slate-400">
              Import a repository into your Project Explorer. It will become its own folder and open
              in the editor.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="clone-repo-url">GitHub repository URL</Label>
              <Input
                id="clone-repo-url"
                value={importRepoUrl}
                onChange={(event) => setImportRepoUrl(event.target.value)}
                placeholder="https://github.com/owner/repository"
                className="border-white/10 bg-white/5"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="clone-github-token">
                GitHub access token{" "}
                <span className="font-normal text-slate-500">(private repositories only)</span>
              </Label>
              <Input
                id="clone-github-token"
                type="password"
                autoComplete="off"
                value={importToken}
                onChange={(event) => setImportToken(event.target.value)}
                placeholder="Optional token for private repositories"
                className="border-white/10 bg-white/5"
              />
              <Button type="button" variant="outline" className="w-full border-white/15 bg-white/5 text-white hover:bg-white/10" onClick={() => void connectGitHubAccount()}>
                <Github className="mr-2 h-4 w-4" />{githubPluginConnection ? "GitHub connected" : "Connect GitHub for private repositories"}
              </Button>
              <p className="text-[11px] leading-5 text-slate-500">
                Public repositories work without authorization. Connecting GitHub uses the OAuth
                session token; a one-time token can still be pasted above if needed.
              </p>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-3 text-xs leading-5 text-slate-400">
              Imports up to 2,000 text files and 100 MB of source text per project (maximum 25 MB per
              file, subject to the cloud runtime's own limits). Generated folders, binary assets and
              secret files are skipped. Your GitHub repository is not modified.
            </div>
            <Button
              className="w-full bg-white text-slate-950 hover:bg-slate-200"
              disabled={importingRepo || !importRepoUrl.trim()}
              onClick={() => void cloneGithubRepository()}
            >
              {importingRepo ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Folder className="mr-2 h-4 w-4" />
              )}
              {importingRepo ? "Cloning repository…" : "Clone into Project Explorer"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* GitHub dialog */}
      <Dialog open={githubOpen} onOpenChange={setGithubOpen}>
        <DialogContent className="border-slate-700 bg-[#101a29] text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Github className="h-5 w-5" />
              GitHub · Two-way sync
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {githubLink && <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.06] px-3 py-2 text-xs">
              <a href={"https://github.com/" + githubLink.repo_owner + "/" + githubLink.repo_name} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-2 text-emerald-200 hover:underline">
                <Github className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{githubLink.repo_owner}/{githubLink.repo_name}</span><ExternalLink className="h-3 w-3 shrink-0" />
              </a>
              <span className="shrink-0 text-[10px] text-emerald-300">Linked</span>
            </div>}
            <div className="space-y-1.5">
              <Label htmlFor="github-repo">Repository (owner/name)</Label>
              <Input
                id="github-repo"
                value={githubRepo}
                onChange={(event) => setGithubRepo(event.target.value)}
                placeholder="your-account/my-awesome-project"
                className="border-white/10 bg-white/5"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="github-repository-picker">Your repositories</Label>
                <Button type="button" size="sm" variant="outline" className="h-7 border-white/15 bg-white/5 px-2 text-xs text-white hover:bg-white/10" onClick={() => void loadGithubRepositories()} disabled={loadingGithubRepositories || !(githubToken.trim() || githubPluginConnection)}>
                  {loadingGithubRepositories ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <Github className="mr-1.5 h-3 w-3" />}
                  Refresh list
                </Button>
              </div>
              <Input value={githubRepoSearch} onChange={(event) => setGithubRepoSearch(event.target.value)} placeholder="Search repositories…" className="border-white/10 bg-white/5" />
              <select
                id="github-repository-picker"
                value={githubRepo}
                onChange={(event) => setGithubRepo(event.target.value)}
                className="h-10 w-full rounded-md border border-white/10 bg-[#0b1320] px-3 text-sm text-slate-100"
              >
                <option value="">Choose a repository…</option>
                {githubRepositories.filter((repository) => repository.fullName.toLowerCase().includes(githubRepoSearch.trim().toLowerCase())).map((repository) => (
                  <option key={repository.fullName} value={repository.fullName}>
                    {repository.fullName}{repository.private ? " · Private" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="github-token">GitHub personal access token</Label>
              <Input
                id="github-token"
                type="password"
                autoComplete="off"
                value={githubToken}
                onChange={(event) => setGithubToken(event.target.value)}
                placeholder="Paste token for this push"
                className="border-white/10 bg-white/5"
              />
              <Button type="button" variant="outline" className="w-full border-white/15 bg-white/5 text-white hover:bg-white/10" onClick={() => void connectGitHubAccount()}>
                <Github className="mr-2 h-4 w-4" />{githubPluginConnection ? "GitHub connected" : "Connect GitHub account"}
              </Button>
              <p className="text-[11px] leading-5 text-slate-500">
                OAuth is preferred. A one-time personal access token is only used for this operation
                and is not saved in your project.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="github-branch">Active branch</Label>
              <select id="github-branch" value={githubBranch} onChange={(event) => void switchGithubBranch(event.target.value)} className="h-10 w-full rounded-md border border-white/10 bg-[#0b1320] px-3 text-sm text-slate-100">
                {(githubBranches.length ? githubBranches.map((branch) => branch.name) : [githubLink?.active_branch || githubLink?.default_branch || "main"]).map((branch) => <option key={branch} value={branch} className="bg-[#0b1320] text-white">{branch}</option>)}
              </select>
              <div className="flex gap-2">
                <Input value={githubNewBranch} onChange={(event) => setGithubNewBranch(event.target.value)} placeholder="feature/new-feature" className="border-white/10 bg-white/5" />
                <Button type="button" variant="outline" onClick={() => void createGithubBranchFromStudio()} disabled={!githubRepo.trim() || !githubNewBranch.trim() || !githubPluginConnection}>+ Branch</Button>
              </div>
            </div>
            {!githubLink && <Button type="button" variant="outline" className="w-full border-emerald-400/30 text-emerald-200" onClick={() => void linkGithubRepository()} disabled={!projectId || !githubPluginConnection || !githubRepo.trim()}>Link repository to this project</Button>}
            <label className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
              <span>Auto-sync Studio builds and GitHub pushes</span>
              <input type="checkbox" checked={githubLink?.auto_sync_enabled ?? false} onChange={(event) => void toggleGithubAutoSync(event.target.checked)} disabled={!githubLink} className="accent-cyan-400" />
            </label>
            <p className="px-1 text-[10px] leading-4 text-slate-400">Enabling this installs a signed GitHub push webhook. Remote changes sync only when the Studio project has no newer unsynced edits. Your GitHub token must allow repository webhook administration.</p>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2"><Label htmlFor="github-commit-message">Commit message</Label>
                  <Button type="button" size="sm" variant="outline" className="h-7 border-cyan-400/20 px-2 text-[10px] text-cyan-100" onClick={() => void generateGithubCommitMessage()} disabled={githubGeneratingMessage}>
                    {githubGeneratingMessage ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Sparkles className="mr-1 h-3 w-3" />}AI Write
                  </Button>
                </div>
                <Input id="github-commit-message" value={githubCommitMessage} onChange={(event) => setGithubCommitMessage(event.target.value)} placeholder="feat: describe your changes" className="border-white/10 bg-white/5" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="github-branch-state">Selected branch</Label>
                <Input id="github-branch-state" value={githubBranch} readOnly className="border-white/10 bg-white/5" />
              </div>
            </div>
            {githubLink?.last_synced_sha && <p className="text-[10px] text-slate-500">Last synced: {githubLink.last_synced_sha.slice(0, 7)} · {githubLink.active_branch}</p>}
            <label className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
              <span>New repository visibility</span>
              <select value={githubPrivate ? "private" : "public"} onChange={(event) => setGithubPrivate(event.target.value === "private")} className="rounded-md border border-white/10 bg-[#0b1320] px-2 py-1 text-xs text-slate-100">
                <option value="private">Private</option><option value="public">Public</option>
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              className="w-full border-cyan-400/30 bg-cyan-400/[0.06] text-cyan-100 hover:bg-cyan-400/[0.12]"
              disabled={pullingGithub || !projectId || !(githubToken.trim() || githubPluginConnection)}
              onClick={() => void pullLatestFromGithub()}
            >
              {pullingGithub ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              {pullingGithub ? "Pulling latest…" : "Pull latest from GitHub"}
            </Button>
            {githubLink && githubLink.active_branch !== githubLink.default_branch && <Button type="button" variant="outline" className="w-full border-violet-400/30 text-violet-200" onClick={() => void openGithubPullRequest()} disabled={!githubPluginConnection}>
              <ExternalLink className="mr-2 h-4 w-4" />Open Pull Request
            </Button>}
            <Button
              className="w-full bg-white text-slate-950 hover:bg-slate-200"
              disabled={githubMutation.isPending || !(githubToken.trim() || githubPluginConnection) || !githubRepo.trim()}
              onClick={() => githubMutation.mutate()}
            >
              {githubMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Github className="mr-2 h-4 w-4" />
              )}
              Push files to GitHub
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={versionHistoryOpen} onOpenChange={setVersionHistoryOpen}>
        <DialogContent className="max-h-[80dvh] overflow-hidden border-slate-700 bg-[#101a29] text-white sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><History className="h-5 w-5" /> Project version history</DialogTitle>
          </DialogHeader>
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 bg-white/[0.03] p-2">
            <select value={checkpointDiffLeftId} onChange={(event) => setCheckpointDiffLeftId(event.target.value)} className="min-w-0 flex-1 rounded-md border border-slate-700 bg-[#080e19] px-2 py-2 text-[10px] text-slate-200">
              {checkpoints.map((checkpoint) => <option key={checkpoint.id} value={checkpoint.id}>{checkpoint.name} · {new Date(checkpoint.created_at).toLocaleString()}</option>)}
            </select>
            <span className="text-[9px] text-slate-500">to</span>
            <select value={checkpointDiffRightId} onChange={(event) => setCheckpointDiffRightId(event.target.value)} className="min-w-0 flex-1 rounded-md border border-slate-700 bg-[#080e19] px-2 py-2 text-[10px] text-slate-200">
              {checkpoints.map((checkpoint) => <option key={checkpoint.id} value={checkpoint.id}>{checkpoint.name} · {new Date(checkpoint.created_at).toLocaleString()}</option>)}
            </select>
            <Button size="sm" onClick={() => setCheckpointDiffOpen(true)} disabled={!checkpointDiffLeftId || !checkpointDiffRightId || checkpointDiffLeftId === checkpointDiffRightId} className="h-8 text-[10px]">Compare</Button>
          </div>
          <div className="min-h-0 space-y-2 overflow-y-auto">
            {checkpoints.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-6 text-center text-sm text-slate-400">
                No saved versions yet. ExpertsTeam automatically creates a checkpoint before each Agent change.
              </div>
            ) : checkpoints.map((checkpoint) => (
              <div key={checkpoint.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-100">{checkpoint.name}</p>
                  <p className="mt-1 text-[11px] text-slate-500">{new Date(checkpoint.created_at).toISOString().replace("T", " ").slice(0, 16)} UTC · {Object.keys(checkpoint.files ?? {}).length} files</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button type="button" onClick={() => void toggleCheckpointBookmark(checkpoint)} className={checkpoint.is_bookmarked ? "rounded-lg bg-amber-300/10 p-2 text-amber-300" : "rounded-lg p-2 text-slate-500 hover:bg-white/5 hover:text-amber-300"} title={checkpoint.is_bookmarked ? "Remove bookmark" : "Bookmark version"} aria-label={checkpoint.is_bookmarked ? "Remove version bookmark" : "Bookmark version"}>
                    <Star className="h-4 w-4" />
                  </button>
                  <Button size="sm" variant="outline" disabled={restoringCheckpointId !== null} onClick={() => void restoreCheckpoint(checkpoint)} className="shrink-0 border-cyan-400/20 text-cyan-100">
                    {restoringCheckpointId === checkpoint.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Restore"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void forkCheckpoint(checkpoint)} className="shrink-0 px-2 text-[10px] text-slate-400">Fork</Button>
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={checkpointDiffOpen} onOpenChange={setCheckpointDiffOpen}>
        <DialogContent className="max-h-[90vh] max-w-6xl overflow-hidden border-slate-700 bg-[#101a29] text-white">
          <DialogHeader><DialogTitle>Checkpoint comparison · {checkpointDiffFiles.length} changed file(s)</DialogTitle></DialogHeader>
          {checkpointDiffFiles.length ? (
            <>
              <select value={selectedCheckpointDiffPath} onChange={(event) => setSelectedCheckpointDiffPath(event.target.value)} className="w-full rounded-md border border-slate-700 bg-[#080e19] px-3 py-2 font-mono text-[10px] text-slate-200">
                {checkpointDiffFiles.map((item) => <option key={item.path} value={item.path}>{item.path}{item.added ? " · added" : item.removed ? " · removed" : ""}</option>)}
              </select>
              {(() => {
                const selected = checkpointDiffFiles.find((item) => item.path === selectedCheckpointDiffPath);
                if (!selected) return null;
                const beforeLines = selected.before.split("\n");
                const afterLines = selected.after.split("\n");
                const removed = beforeLines.filter((line) => !afterLines.includes(line));
                const added = afterLines.filter((line) => !beforeLines.includes(line));
                return (
                  <div className="grid min-h-0 grid-cols-1 gap-2 overflow-hidden md:grid-cols-2">
                    <div className="min-h-0 overflow-hidden rounded-lg border border-slate-800">
                      <div className="border-b border-slate-800 px-3 py-2 text-[10px] text-rose-300">Previous · −{removed.length} lines</div>
                      <pre className="max-h-[58vh] overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-[9px] leading-5 text-slate-400">{selected.before || "(file did not exist)"}</pre>
                    </div>
                    <div className="min-h-0 overflow-hidden rounded-lg border border-slate-800">
                      <div className="border-b border-slate-800 px-3 py-2 text-[10px] text-emerald-300">Selected version · +{added.length} lines</div>
                      <pre className="max-h-[58vh] overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-[9px] leading-5 text-slate-300">{selected.after || "(file was deleted)"}</pre>
                    </div>
                  </div>
                );
              })()}
            </>
          ) : <p className="py-8 text-center text-xs text-slate-500">No file differences between these checkpoints.</p>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
