/* eslint-disable no-control-regex, @typescript-eslint/no-explicit-any */
import { scanProjectSecurity } from "@/lib/project-security-scan";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Code2, Eye, FileCode2, Play, Save, SquareTerminal, TerminalSquare, Database, Github, Upload, FilePlus2, X, Trash2, PlugZap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { StudioPlanCheckoutButton } from "@/components/studio-plan-checkout";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { loadProjectBinaryAssets, loadProjectFiles, saveProjectFiles } from "@/lib/project-files";
import { uploadViaDriveChunks } from "@/lib/upload";
import { deployNodeProjectToDaytona, getProjectPublicEnvironment, startAgentTerminal, syncAgentTerminalFiles, pushAgentTerminalFiles, refreshAgentTerminal, touchAgentTerminal, stopAgentTerminal } from "@/lib/agent.functions";
import { getBrowserRuntime, resetBrowserRuntime, isGeneratedVitePreviewManifest, openIndependentBrowserTerminal, startBrowserPreview, stopBrowserPreview, syncBrowserProject, beginBrowserProjectPublish, watchBrowserProject, getBrowserPreviewDiagnostics, subscribeBrowserPreviewDiagnostics, clearBrowserPreviewDiagnostics, type BrowserPreviewPort } from "@/lib/browser-webcontainer";
import type { BrowserPreviewDiagnostic } from "@/lib/preview-diagnostics";
import CodeMirror from "@uiw/react-codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { EditorView } from "@codemirror/view";
import { Terminal } from "@xterm/xterm";
import { BoltFileTree } from "@/components/bolt-port/FileTree";
import { MonacoEditor } from "@/components/monaco-editor";
import { BoltPreviewPanel } from "@/components/bolt-port/Preview";
import { WorkspaceControls, type WorkspaceModal } from "@/components/WorkspaceControls";
import { FitAddon } from "@xterm/addon-fit";
import { baseProjectSlug } from "@/lib/agent-project-slug";
import { getReconnectSafeTerminalInput, normalizeTerminalInput } from "@/lib/terminal-input";
import { getPluginCenterData } from "@/lib/plugin-center.functions";
import { beginGitHubPluginOAuth, beginInstaBoxPluginOAuth } from "@/lib/plugin-oauth.functions";
import { getDevStudioProviderConnections, saveDevStudioProviderConnection, disconnectDevStudioProvider, attachUpstashToProject, detachUpstashFromProject } from "@/lib/devstudio-provider-connections.functions";
import { getGitHubCodespaceInfo, prepareGitHubCodespaceBranch, discardGitHubCodespaceBranch, createGitHubCodespace, stopGitHubCodespace, deleteGitHubCodespace } from "@/lib/github-codespaces.functions";
import { syncAgentProjectGitHub } from "@/lib/github-import.functions";
import { PluginCenterPanel } from "@/components/plugin-center";
import "@xterm/xterm/css/xterm.css";

type ProjectFiles = Record<string, string>;
async function uploadPublishedAppFile(
  file: { path: string; body: Blob; size: number; contentType: string },
  token: string,
  projectId: string,
  releaseId: string,
  userId: string,
): Promise<{ objectId: string; storage: string }> {
  try {
    const uploadFile = new File([file.body], file.path.split("/").pop() || "published-file", { type: file.body.type || "application/octet-stream" });
    const objectId = await uploadViaDriveChunks({
      file: uploadFile, token, category: "app", scope: "published",
      projectId, releaseId, relativePath: file.path,
    });
    return { objectId, storage: "drive" };
  } catch (error) {
    // Google Drive is the preferred platform store, but quota/instance or SDK
    // failures must not make publishing impossible. The partially uploaded
    // Drive object is removed by uploadViaDriveChunks before it rejects.
    console.warn("[Agent Studio] Drive upload unavailable; falling back to Supabase Storage:", error);
  }
  const objectPath = "Published_Apps/" + userId + "/" + projectId + "/" + releaseId + "/" + file.path;
  const { error: uploadError } = await supabase.storage.from("published-apps").upload(objectPath, file.body, {
    contentType: file.body.type || "application/octet-stream", cacheControl: "31536000", upsert: false,
  });
  if (uploadError) throw new Error("Could not upload published file " + file.path + ": " + uploadError.message);
  const registration = await fetch("/api/platform-media/register-published", {
    method: "POST",
    headers: { authorization: "Bearer " + token, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, "content-type": "application/json" },
    body: JSON.stringify({ projectId, releaseId, relativePath: file.path, mimeType: file.body.type || "application/octet-stream", sizeBytes: file.size }),
  });
  const result = await registration.json().catch(() => ({})) as { objectId?: string; error?: string };
  if (!registration.ok || !result.objectId) {
    await supabase.storage.from("published-apps").remove([objectPath]);
    throw new Error(result.error || "Could not register published file " + file.path + ".");
  }
  return { objectId: result.objectId, storage: "supabase" };
}

type WorkbenchTab = "chat" | "preview" | "code" | "terminal";

function editorLanguage(path: string) {
  const extension = path.split(".").pop()?.toLowerCase();
  if (extension === "html" || extension === "htm") return html();
  if (extension === "css" || extension === "scss") return css();
  if (extension === "json") return json();
  if (["js", "jsx", "ts", "tsx", "mjs", "cjs"].includes(extension ?? "")) {
    return javascript({ typescript: extension === "ts" || extension === "tsx", jsx: extension === "jsx" || extension === "tsx" });
  }
  return javascript();
}

const VISUAL_INSPECTOR_SCRIPT = String.raw`<script id="experts-visual-inspector">(()=>{let active=false;let hovered=null;const outline=(el)=>{if(hovered&&hovered!==el)hovered.style.outline=hovered.dataset.expertsOldOutline||"";hovered=el;if(el){if(el.dataset.expertsOldOutline===undefined)el.dataset.expertsOldOutline=el.style.outline;el.style.outline="2px solid #3B82F6";}};window.addEventListener("message",e=>{if(e.data?.type==="experts:visual-edit"){active=!!e.data.enabled;document.documentElement.style.cursor=active?"crosshair":"";if(!active)outline(null);}});document.addEventListener("pointerover",e=>{if(active&&e.target instanceof HTMLElement)outline(e.target);},true);document.addEventListener("click",e=>{if(!active)return;e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();const el=e.target instanceof HTMLElement?e.target:null;if(!el)return;const parts=[];let node=el;while(node&&node!==document.body&&parts.length<4){let selector=node.tagName.toLowerCase();if(node.id)selector+="#"+node.id;else if(node.classList.length)selector+="."+Array.from(node.classList).slice(0,2).join(".");parts.unshift(selector);node=node.parentElement;}const detail="Selector: "+parts.join(" > ")+"\nElement: "+el.outerHTML.slice(0,1800);parent.postMessage({type:"experts:element-selected",detail},"*");active=false;document.documentElement.style.cursor="";outline(null);},true);})();</script>`;

function stripVisualInspector(html: string) {
  const start = html.indexOf('<script id="experts-visual-inspector">');
  if (start < 0) return html;
  const end = html.indexOf("</script>", start);
  return end < 0 ? html : html.slice(0, start) + html.slice(end + 9);
}

function withVisualInspector(files: Record<string, string | Uint8Array>) {
  const previewFiles = { ...files };
  const html = previewFiles["index.html"];
  if (typeof html !== "string" || html.includes("experts-visual-inspector")) return previewFiles;
  const closingBody = html.toLowerCase().lastIndexOf("</body>");
  previewFiles["index.html"] = closingBody >= 0
    ? html.slice(0, closingBody) + VISUAL_INSPECTOR_SCRIPT + html.slice(closingBody)
    : html + VISUAL_INSPECTOR_SCRIPT;
  return previewFiles;
}


const expertsEditorTheme = EditorView.theme({
  "&": { backgroundColor: "#0B0F17", color: "#E2E8F0" },
  ".cm-content": { caretColor: "#3B82F6" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#3B82F6" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "rgba(37,99,235,.25)" },
  ".cm-gutters": { backgroundColor: "#111827", color: "#94A3B8", borderRight: "1px solid #1E293B" },
  ".cm-activeLine": { backgroundColor: "rgba(37,99,235,.08)" },
  ".cm-activeLineGutter": { backgroundColor: "rgba(37,99,235,.12)" },
});

function extensionLanguage(path: string) {
  const ext = path.split(".").pop()?.toLowerCase();
  if (ext === "html") return "html";
  if (ext === "css" || ext === "scss") return "css";
  if (ext === "json") return "json";
  return "javascript";
}

function hasPackageDevServer(projectFiles: ProjectFiles) {
  if (isGeneratedVitePreviewManifest(projectFiles["package.json"])) return false;
  try {
    const manifest = JSON.parse(projectFiles["package.json"] ?? "{}") as { scripts?: Record<string, unknown> };
    return Boolean(manifest.scripts && (typeof manifest.scripts.dev === "string" || typeof manifest.scripts.start === "string"));
  } catch { return false; }
}

function buildStaticPreviewDocument(
  projectFiles: ProjectFiles,
  binaryAssets: Record<string, Uint8Array> = {},
) {
  let document = projectFiles["index.html"] ?? Object.entries(projectFiles).find(([path]) => /\.html?$/i.test(path))?.[1] ?? "<!doctype html><html><head></head><body></body></html>";
  // Static srcDoc previews have an opaque sandbox origin, so the browser's
  // navigator.serviceWorker getter can throw SecurityError. Shadow it before
  // project scripts run: service workers are unavailable in static previews,
  // but this must not crash otherwise-working applications just by probing it.
  const serviceWorkerPreviewGuard = `<script>
    try {
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: undefined
      });
    } catch (error) {
      console.warn("[DevStudio Preview] Service workers are unavailable in isolated static preview. Run the project server to test service-worker features.", error);
    }
  </script>`;
  if (/<head\\b[^>]*>/i.test(document)) {
    document = document.replace(/<head\\b[^>]*>/i, (head) => head + serviceWorkerPreviewGuard);
  } else {
    document = serviceWorkerPreviewGuard + document;
  }
  let embeddedBytes = 0;
  const normalizeAssetPath = (reference: string) => {
    const clean = (reference.split(/[?#]/, 1)[0] ?? "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\//, "");
    const parts: string[] = [];
    for (const part of clean.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") parts.pop();
      else parts.push(part);
    }
    return parts.join("/");
  };
  const resolveProjectAsset = (reference: string) => {
    const clean = normalizeAssetPath(reference);
    try { return projectFiles[clean] ?? projectFiles[decodeURIComponent(clean)] ?? null; }
    catch { return projectFiles[clean] ?? null; }
  };
  const toDataUrl = (reference: string): string | null => {
    const clean = normalizeAssetPath(reference);
    const bytes = binaryAssets[clean];
    if (bytes?.byteLength && bytes.byteLength <= 4_000_000 && embeddedBytes + bytes.byteLength <= 12_000_000) {
      const extension = clean.split(".").pop()?.toLowerCase() ?? "";
      const mime = ({
        png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
        webp: "image/webp", avif: "image/avif", ico: "image/x-icon", bmp: "image/bmp",
        mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav",
        ogg: "audio/ogg", pdf: "application/pdf", woff: "font/woff", woff2: "font/woff2",
        ttf: "font/ttf", otf: "font/otf",
      } as Record<string, string>)[extension] ?? "application/octet-stream";
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      }
      embeddedBytes += bytes.byteLength;
      return "data:" + mime + ";base64," + btoa(binary);
    }
    const textAsset = resolveProjectAsset(reference);
    if (textAsset !== null && /\.svg(?:$|[?#])/i.test(reference)) {
      return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(textAsset);
    }
    return null;
  };
  const rewriteCssUrls = (value: string) => value.replace(/url\((["']?)([^"')]+)\1\)/gi, (tag, _quote, reference) => {
    if (/^(?:https?:|\/\/|data:|blob:|#)/i.test(reference)) return tag;
    const dataUrl = toDataUrl(reference);
    return dataUrl ? "url('" + dataUrl + "')" : tag;
  });

  document = document.replace(/<link\b([^>]*?)href=["']([^"']+\.css(?:[?#][^"']*)?)["']([^>]*)>/gi, (tag, before, href, after) => {
    if (/^(?:https?:|\/\/|data:|#)/i.test(href)) return tag;
    const cssText = resolveProjectAsset(href);
    return cssText === null ? tag : "<style>\n" + rewriteCssUrls(cssText) + "\n</style>";
  });
  document = document.replace(/<script\b([^>]*?)src=["']([^"']+\.m?js(?:[?#][^"']*)?)["']([^>]*)>\s*<\/script>/gi, (tag, before, src, after) => {
    if (/^(?:https?:|\/\/|data:|#)/i.test(src)) return tag;
    const jsText = resolveProjectAsset(src);
    if (jsText === null) return tag;
    const type = /type=["']module["']/i.test(before + after) ? ' type="module"' : "";
    const async = /\basync\b/i.test(before + after) ? " async" : "";
    const defer = /\bdefer\b/i.test(before + after);
    const safeJs = defer && !type
      ? 'document.addEventListener("DOMContentLoaded", function() {\n' + jsText + '\n});'
      : jsText;
    return "<script" + type + async + (defer && type ? " defer" : "") + ">\n" + safeJs + "\n</script>";
  });
  document = document.replace(/\b(src|poster|href)=["']([^"']+)["']/gi, (tag, attribute, reference) => {
    if (/^(?:https?:|\/\/|data:|blob:|#|javascript:|mailto:|tel:)/i.test(reference)) return tag;
    if (attribute.toLowerCase() === "href" && /\.html?(?:$|[?#])/i.test(reference)) return tag;
    const dataUrl = toDataUrl(reference);
    return dataUrl ? attribute + '="' + dataUrl + '"' : tag;
  });
  document = document.replace(/\bsrcset=["']([^"']+)["']/gi, (_tag, value) => {
    const rewritten = value.split(",").map((candidate: string) => {
      const [reference, ...descriptor] = candidate.trim().split(/\s+/);
      if (!reference || /^(?:https?:|\/\/|data:|blob:)/i.test(reference)) return candidate.trim();
      const dataUrl = toDataUrl(reference);
      return [dataUrl ?? reference, ...descriptor].join(" ");
    }).join(", ");
    return 'srcset="' + rewritten + '"';
  });
  document = rewriteCssUrls(document);
  // srcDoc combines separate project scripts into one document. Give each
  // classic script its own lexical block so repeated top-level const/let
  // declarations (for example, multiple scripts defining "$") do not collide.
  // Keep module, JSON, import-map, and other data scripts untouched.
  document = document.replace(/(<script([^>]*)>)([\s\S]*?)(<\/script>)/gi, (tag, opening, attributes, body, closing) => {
    const typeMatch = /\btype=["']([^"']+)["']/i.exec(attributes);
    const type = (typeMatch?.[1] ?? "").toLowerCase();
    if (type === "module" || (type && !/(?:javascript|ecmascript)/.test(type))) return tag;
    return opening + "\n{\n" + body + "\n}\n" + closing;
  });
  if (!document.includes("experts-visual-inspector")) {
    const closingBody = document.toLowerCase().lastIndexOf("</body>");
    document = closingBody >= 0
      ? document.slice(0, closingBody) + VISUAL_INSPECTOR_SCRIPT + document.slice(closingBody)
      : document + VISUAL_INSPECTOR_SCRIPT;
  }
  return document;
}

function isGenericStarterIndexHtml(value: string) {
  const html = value.trim().toLowerCase();
  if (!html || html.length > 18_000) return false;
  return [
    /<title>\s*(?:vite\s*\+\s*vanilla|vite app|create\s+.*app|welcome to react|react app)\s*<\/title>/,
    /<h1>\s*(?:vite \+ vanilla|hello world|welcome to vite|welcome to react)\s*<\/h1>/,
    /edit\s+<code>src\/app\.(?:tsx|jsx)<\/code>/,
    /you can start editing the page by modifying/,
    /<div id=["']root["']><\/div>\s*<script[^>]+src=["'][^"']*\/src\/main\.[jt]sx?["']/,
  ].some((pattern) => pattern.test(html));
}

function mergeTerminalFilesWithoutClobberingEntryPoint(saved: ProjectFiles, incoming: ProjectFiles) {
  const next = { ...saved, ...incoming };
  const savedIndex = saved["index.html"];
  const incomingIndex = incoming["index.html"];
  if (savedIndex && incomingIndex && savedIndex !== incomingIndex && isGenericStarterIndexHtml(incomingIndex)) {
    next["index.html"] = savedIndex;
    console.warn("[Agent Studio] Blocked a generic starter-template overwrite of the saved index.html.");
  }
  return next;
}
function projectFilesEqual(left: ProjectFiles | null, right: ProjectFiles) {
  if (left === right) return true;
  if (!left) return false;
  const leftPaths = Object.keys(left);
  const rightPaths = Object.keys(right);
  return leftPaths.length === rightPaths.length && rightPaths.every((path) => left[path] === right[path]);
}

function preferredProjectPath(projectFiles: Record<string, string>) {
  const visible = Object.keys(projectFiles).filter((path) => {
    const parts = path.replace(/\\/g, "/").split("/");
    const base = parts[parts.length - 1] ?? "";
    return !parts.some((part) => [".config", ".daytona", ".local", "sessions"].includes(part))
      && !/^entrypoint/i.test(base) && base !== "cmd.sh";
  }).sort((a, b) => a.localeCompare(b));
  return visible.includes("index.html") ? "index.html"
    : visible.includes("js/main.js") ? "js/main.js"
    : visible.includes("main.js") ? "main.js" : visible[0] ?? "";
}

export function AgentStudioWorkspace({ projectId }: { projectId: string }) {
  const { user, loading: authLoading, profile, isCreator } = useAuth();
  const queryClient = useQueryClient();
  const deployNodeProject = useServerFn(deployNodeProjectToDaytona);
  const stopAgentTerminalServer = useServerFn(stopAgentTerminal);
  const touchAgentTerminalServer = useServerFn(touchAgentTerminal);
  const getPluginData = useServerFn(getPluginCenterData);
  const beginInstaBoxOAuth = useServerFn(beginInstaBoxPluginOAuth);
  const beginGitHubOAuth = useServerFn(beginGitHubPluginOAuth);
  const getProviderConnections = useServerFn(getDevStudioProviderConnections);
  const saveProviderConnection = useServerFn(saveDevStudioProviderConnection);
  const disconnectProvider = useServerFn(disconnectDevStudioProvider);
  const attachUpstash = useServerFn(attachUpstashToProject);
  const detachUpstash = useServerFn(detachUpstashFromProject);
  const getCodespaceInfo = useServerFn(getGitHubCodespaceInfo);
  const prepareCodespaceBranch = useServerFn(prepareGitHubCodespaceBranch);
  const discardCodespaceBranch = useServerFn(discardGitHubCodespaceBranch);
  const createCodespace = useServerFn(createGitHubCodespace);
  const stopCodespace = useServerFn(stopGitHubCodespace);
  const deleteCodespace = useServerFn(deleteGitHubCodespace);
  const syncProjectToGitHub = useServerFn(syncAgentProjectGitHub);
  const [showConnectionsCenter, setShowConnectionsCenter] = useState(false);
  const [showPlansModal, setShowPlansModal] = useState(false);
  const [upstashRestUrl, setUpstashRestUrl] = useState("");
  const [upstashRestToken, setUpstashRestToken] = useState("");
  const [selectedAgentProvider, setSelectedAgentProvider] = useState<"instabox" | "daytona" | "codespaces">("instabox");
  const [savingConnection, setSavingConnection] = useState<"upstash" | null>(null);
  const [codespaceBusy, setCodespaceBusy] = useState<"sync" | "create" | "stop" | "delete" | null>(null);
  const [confirmDeleteCodespace, setConfirmDeleteCodespace] = useState(false);
  const instaboxConnectionQuery = useQuery({
    queryKey: ["plugin-center", user?.id],
    enabled: Boolean(user),
    queryFn: () => getPluginData({ data: {} }),
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
  const instaboxConnected = (instaboxConnectionQuery.data?.connections ?? []).some((connection: any) => connection.provider === "instabox" && connection.status === "connected");
  const githubConnection = (instaboxConnectionQuery.data?.connections ?? []).find((connection: any) => connection.provider === "github" && connection.status === "connected");
  const providerConnectionsQuery = useQuery({
    queryKey: ["devstudio-provider-connections", user?.id],
    enabled: Boolean(user),
    queryFn: () => getProviderConnections({ data: {} }),
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
  const daytonaConnected = Boolean(providerConnectionsQuery.data?.daytona);
  const upstashConnected = Boolean(providerConnectionsQuery.data?.upstash);
  const codespaceInfoQuery = useQuery({
    queryKey: ["devstudio-github-codespace", projectId],
    enabled: Boolean(user && projectId),
    queryFn: () => getCodespaceInfo({ data: { projectId } }),
    staleTime: 20_000,
    refetchOnWindowFocus: true,
  });
  useEffect(() => { const params = new URLSearchParams(window.location.search); if (params.has("plugin_connected") || params.has("plugin_error")) setShowConnectionsCenter(true); }, []);
  const connectInstaBox = async () => { try { const result = await beginInstaBoxOAuth({ data: { projectId } }); window.location.assign(result.url); } catch (error) { toast.error(error instanceof Error ? error.message : "Could not start InstaBox connection."); } };
  const connectGitHub = async () => { try { const result = await beginGitHubOAuth({ data: { projectId } }); window.location.assign(result.url); } catch (error) { toast.error(error instanceof Error ? error.message : "Could not start GitHub connection."); } };
  const saveUpstashConnection = async () => {
    if (!upstashRestUrl.trim() || !upstashRestToken.trim() || savingConnection) return;
    setSavingConnection("upstash");
    try {
      await saveProviderConnection({ data: { provider: "upstash", restUrl: upstashRestUrl.trim(), restToken: upstashRestToken.trim() } });
      setUpstashRestToken("");
      await queryClient.invalidateQueries({ queryKey: ["devstudio-provider-connections", user?.id] });
      toast.success("Upstash Redis connection verified and encrypted.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not connect Upstash."); }
    finally { setSavingConnection(null); }
  };
  const attachUpstashToCurrentProject = async () => {
    try {
      await attachUpstash({ data: { projectId } });
      toast.success("Upstash credentials were added to this project's encrypted server environment.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not attach Upstash to this project."); }
  };
  const detachUpstashFromCurrentProject = async () => {
    try {
      await detachUpstash({ data: { projectId } });
      toast.success("Upstash credentials were removed from this project's encrypted environment.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not remove Upstash from this project."); }
  };
  const disconnectProviderConnection = async (provider: "daytona" | "upstash") => {
    try {
      await disconnectProvider({ data: { provider } });
      await queryClient.invalidateQueries({ queryKey: ["devstudio-provider-connections", user?.id] });
      toast.success(provider === "daytona" ? "Daytona credentials removed. Existing workspaces may remain until their idle-stop/TTL." : "Upstash account disconnected. Remove project variables separately if you no longer want the project to use them.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not disconnect provider."); }
  };
  const [saveStatus, setSaveStatus] = useState<"loading" | "saving" | "saved" | "error">("loading");

  const launchGitHubCodespace = async () => {
    if (saveStatus !== "saved") {
      toast.error("Save your current DevStudio edits before starting or upgrading the Codespaces runtime.");
      return;
    }
    if (codespaceBusy) return;
    setCodespaceBusy("sync");
    const progressToastId = "devstudio-codespaces-runtime";
    toast.loading("Preparing your Codespaces runtime…", { id: progressToastId, description: "Checking the project branch and saving your latest files." });
    try {
      const prepared = await prepareCodespaceBranch({ data: { projectId } });
      if (!prepared.preserveExistingWorkspace) {
        try {
          await syncProjectToGitHub({ data: { projectId, direction: "push", targetBranch: prepared.branchName } });
        } catch (syncError) {
          if (!prepared.reused) {
            await discardCodespaceBranch({ data: { projectId, branchName: prepared.branchName } }).catch(() => undefined);
          }
          throw syncError;
        }
      } else {
        toast.info("The previous Codespace branch is being carried forward without overwriting its committed work.");
      }
      setCodespaceBusy("create");
      toast.loading("Starting the headless runtime…", { id: progressToastId, description: "GitHub is provisioning the workspace. This can take several minutes; DevStudio will keep checking the same Codespace." });
      const result = await createCodespace({ data: { projectId, branchName: prepared.branchName } });
      await queryClient.invalidateQueries({ queryKey: ["devstudio-github-codespace", projectId] });
      let lastState = result.state;
      for (let attempt = 0; attempt < 72; attempt += 1) {
        const info = await getCodespaceInfo({ data: { projectId } });
        queryClient.setQueryData(["devstudio-github-codespace", projectId], info);
        const codespace = info.codespace;
        if (!codespace) throw new Error("GitHub no longer has this Codespace. Refresh the workspace and try again.");
        lastState = codespace.state;
        toast.loading("Waiting for the runtime handshake…", { id: progressToastId, description: "Codespace: " + codespace.state + ". Waiting for the private server and terminal bridge." });
        if (codespace.runtime_version >= 3 && codespace.runtime_bootstrap_ready && codespace.state === "Available") {
          launchAgentWithProvider("codespaces");
          toast.success("Your headless Expert Agent runtime is ready. The CLI is opening in the existing DevStudio terminal.", { id: progressToastId });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
      throw new Error(lastState === "Available"
        ? "The Codespace is running, but the Expert Agent server has not completed its handshake. Check the runtime status and retry; your project files are safe."
        : "GitHub is still preparing your Codespace (" + lastState + "). Retry shortly; your project files are safe.");
    } catch (error) {
      await queryClient.invalidateQueries({ queryKey: ["devstudio-github-codespace", projectId] });
      toast.error(error instanceof Error ? error.message : "Could not launch the headless Expert Agent Codespace.", { id: progressToastId });
    } finally { setCodespaceBusy(null); }
  };
  const resumeGitHubCodespace = async () => {
    if (codespaceBusy) return;
    setCodespaceBusy("create");
    try {
      const initialResume = await createCodespace({ data: { projectId } });
      let startRequested = ["Starting", "Queued", "Provisioning", "Available"].includes(initialResume.state);
      let lastState = initialResume.state || "Starting";
      for (let attempt = 0; attempt < 72; attempt += 1) {
        const info = await getCodespaceInfo({ data: { projectId } });
        queryClient.setQueryData(["devstudio-github-codespace", projectId], info);
        const codespace = info.codespace;
        if (!codespace) throw new Error("GitHub no longer has this Codespace. Refresh the workspace and try again.");
        lastState = codespace.state;
        if (codespace.runtime_version >= 3 && codespace.runtime_bootstrap_ready && codespace.state === "Available") {
          launchAgentWithProvider("codespaces");
          toast.success("Your headless Expert Agent CLI is connected in DevStudio.");
          return;
        }
        // GitHub may finish shutting down after the initial Resume request.
        // Re-enter the server-side resume action once it reaches Shutdown;
        // polling alone cannot start a stopped Codespace.
        if (!startRequested && (codespace.state === "Shutdown" || codespace.state === "Stopped")) {
          const restarted = await createCodespace({ data: { projectId } });
          lastState = restarted.state;
          startRequested = ["Starting", "Queued", "Provisioning", "Available"].includes(restarted.state);
          await queryClient.invalidateQueries({ queryKey: ["devstudio-github-codespace", projectId] });
        }
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
      throw new Error(lastState === "Available"
        ? "The Codespace is running, but its secure Expert Agent connection is not ready yet. Retry Resume in a moment."
        : "GitHub is still preparing your Codespace (" + lastState + "). DevStudio waited six minutes; your existing Codespace and project files are safe. Check GitHub Codespaces for its creation status before retrying.");
    } catch (error) {
      await queryClient.invalidateQueries({ queryKey: ["devstudio-github-codespace", projectId] });
      toast.error(error instanceof Error ? error.message : "Could not resume GitHub Codespaces.");
    } finally { setCodespaceBusy(null); }
  };
  const stopGitHubCodespaceSession = async () => {
    if (codespaceBusy) return;
    setCodespaceBusy("stop");
    try {
      await stopCodespace({ data: { projectId } });
      await queryClient.invalidateQueries({ queryKey: ["devstudio-github-codespace", projectId] });
      toast.success("GitHub Codespace stopped. Its compute usage has paused.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not stop Codespace."); }
    finally { setCodespaceBusy(null); }
  };

  const deleteGitHubCodespaceSession = async () => {
    if (codespaceBusy) return;
    setCodespaceBusy("delete");
    try {
      await deleteCodespace({ data: { projectId } });
      setConfirmDeleteCodespace(false);
      await queryClient.invalidateQueries({ queryKey: ["devstudio-github-codespace", projectId] });
      toast.success("GitHub Codespace deleted.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not delete Codespace."); }
    finally { setCodespaceBusy(null); }
  };
  const launchAgentWithProvider = (provider: "instabox" | "daytona" | "codespaces") => {
    setSelectedAgentProvider(provider);
    setTerminalError(false);
    setTerminalStartupSeconds(0);
    setAgentLaunchProgress(5);
    setAgentLaunchStage("1/5 · PREP");
    setAgentLaunchRequested(true);
  };
  const [files, setFiles] = useState<ProjectFiles>({});
  const [binaryAssets, setBinaryAssets] = useState<Record<string, Uint8Array>>({});
  const [activePath, setActivePath] = useState("");
  const [openPaths, setOpenPaths] = useState<string[]>([]);
  const [newFileName, setNewFileName] = useState("");
  const [showNewFile, setShowNewFile] = useState(false);
  const [tab, setTab] = useState<WorkbenchTab>("preview");
  const [mobilePane, setMobilePane] = useState<"chat" | "workbench">("workbench");
  const [chatPanelWidth, setChatPanelWidth] = useState(320);
  const [explorerPanelWidth, setExplorerPanelWidth] = useState(220);
  const [isResizingPanels, setIsResizingPanels] = useState(false);
  const [panelSizesLoaded, setPanelSizesLoaded] = useState(false);
  const chatResizeStart = useRef<{ x: number; width: number } | null>(null);
  const manualChatWidthRef = useRef(false);
  const explorerResizeStart = useRef<{ x: number; width: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [filesReady, setFilesReady] = useState(false);
  const [previewBooting, setPreviewBooting] = useState(false);
  const previewBootingRef = useRef(false);
  const [previewVisualEdit, setPreviewVisualEdit] = useState(false);
  const [workspaceModal, setWorkspaceModal] = useState<WorkspaceModal>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewHtml, setPreviewHtml] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [publishedUrl, setPublishedUrl] = useState("");
  const [previewPorts, setPreviewPorts] = useState<BrowserPreviewPort[]>([]);
  const [selectedPreviewPort, setSelectedPreviewPort] = useState<number | null>(null);
  const chatTerminalPanel = useRef<HTMLElement>(null);
  const chatTerminalHost = useRef<HTMLDivElement>(null);
  const browserTerminalHost = useRef<HTMLDivElement>(null);
  const chatTerminalRef = useRef<Terminal | null>(null);
  const browserTerminalRef = useRef<Terminal | null>(null);
  const browserTerminalStartedRef = useRef(false);
  const browserTerminalDisposeRef = useRef<(() => void) | null>(null);
  const terminalSessionRef = useRef<{ write: (value: string) => void; resize: (size: { cols: number; rows: number }) => void; close: () => void; exit?: Promise<number>; isAlive?: () => boolean } | null>(null);
  const chatTerminalInputRef = useRef<((value: string) => void) | null>(null);
  const runtimeActiveRef = useRef(false);
  const [runtimeOutput, setRuntimeOutput] = useState("");
  const [previewDiagnostics, setPreviewDiagnostics] = useState<BrowserPreviewDiagnostic[]>([]);
  const autoForwardedPreviewDiagnosticIdsRef = useRef(new Set<string>());


  const [runtimeReady, setRuntimeReady] = useState(false);
  const [terminalConnected, setTerminalConnected] = useState(false);
  const [terminalError, setTerminalError] = useState(false);

  const sendPreviewDiagnosticToAgent = useCallback((diagnostic: BrowserPreviewDiagnostic, automatic = false) => {
    const writeToAgent = chatTerminalInputRef.current;
    if (!terminalConnected || !writeToAgent) {
      setMobilePane("chat");
      toast.error("Launch the Agent terminal before sending a preview issue.");
      return;
    }
    const isSupabasePermissionError = /permission denied for table|permission denied for relation|\b42501\b|row-level security policy/i.test(diagnostic.message);
    const prompt = [
      "Please diagnose and fix this browser preview issue in the active project.",
      "Do not change unrelated files. Reproduce the failure using the project's actual framework runtime.",
      "Never assume index.html is the app entry point. If this is TanStack Start, preserve its router and server runtime.",
      ...(isSupabasePermissionError ? [
        "This is a Supabase/Postgres authorization failure. Diagnose it against the exact Supabase project attached to this DevStudio project.",
        "Verify the app runtime is configured for that same project; inspect the failing table grants, effective database role, RLS state and policies, and the relevant query before changing anything.",
        "Do not ask the user to inspect DevTools, copy credentials, or run SQL manually. Never disable RLS or grant broad anonymous access as a shortcut.",
        "Apply the narrowest correct permission/policy/schema fix through the connected Supabase migration workflow, read back the resulting grants/policies, then retest the original app flow.",
      ] : []),
      "Issue type: " + diagnostic.kind,
      "Route: " + diagnostic.pathname,
      "Port: " + (diagnostic.port ?? "unknown"),
      "Error: " + diagnostic.message,
      diagnostic.stack ? "Stack: " + diagnostic.stack.slice(0, 1800) : "",
      "After fixing, run relevant tests/build checks and verify the preview again.",
    ].filter(Boolean).join(" ");
    // Automatically submit captured errors to the active Agent session;
    // manual handoff keeps the existing insert-and-review behavior.
    writeToAgent(prompt + (automatic ? "\r" : ""));
    setMobilePane("chat");
    toast.info(automatic ? "Agent detected a preview error and is investigating it automatically." : "Preview issue inserted into the Agent terminal. Review it and press Enter to submit.");
  }, [terminalConnected]);

  const [agentLaunchRequested, setAgentLaunchRequested] = useState(false);
  
  const [agentLaunchProgress, setAgentLaunchProgress] = useState(0);
  const [agentLaunchStage, setAgentLaunchStage] = useState("Waiting to launch");
  const [terminalStartupSeconds, setTerminalStartupSeconds] = useState(0);
  useEffect(() => {
    if (!agentLaunchRequested || terminalConnected || terminalError) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setTerminalStartupSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [agentLaunchRequested, terminalConnected, terminalError]);
  const [agentSandboxName, setAgentSandboxName] = useState<string | null>(null);
  const stopAgentRuntime = async () => {
    const sandboxName = agentSandboxName;
    if (sandboxName) {
      try {
        await stopAgentTerminalServer({ data: { projectId, sandboxName } });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not delete the temporary runtime.");
        return;
      }
    }
    setAgentLaunchRequested(false);
    setTerminalConnected(false);
    setTerminalError(false);
    setAgentLaunchProgress(0);
    setAgentLaunchStage("Stopped");
    setTerminalStartupSeconds(0);
    setAgentSandboxName(null);
    toast.success(selectedAgentProvider === "daytona" ? "Daytona sandbox disconnected and deleted. No snapshot is retained." : "Runtime disconnected.");
  };

  const lastTerminalEditorFilesRef = useRef<{ sandboxName: string; files: Record<string, string> } | null>(null);
  const hydratedRef = useRef("");
  const persistedFilesRef = useRef<ProjectFiles | null>(null);
  const latestFilesRef = useRef<ProjectFiles>(files);
  latestFilesRef.current = files;
  const latestBinaryAssetsRef = useRef<Record<string, Uint8Array>>(binaryAssets);
  latestBinaryAssetsRef.current = binaryAssets;
  const autoBootStarted = useRef(false);
  const previewRetryCount = useRef(0);

  // Tab and route remounts must not stop the shared browser runtime.
  // The WebContainer/dev server belongs to the project session, not this view.

  const projectQuery = useQuery({
    queryKey: ["agent-studio-workspace", projectId, user?.id, isCreator],
    enabled: Boolean(projectId && user),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () => {
      if (!user) throw new Error("Sign in to open this private project.");
      const { data, error } = await supabase.from("agent_projects")
        .select("id,user_id,name,framework,updated_at,slug,published,deployment_url")
        .eq("id", projectId)
        .maybeSingle();
      if (!data) throw new Error("Project not found or you do not have access.");
      if (data.user_id !== user.id && !isCreator) throw new Error("Project not found or you do not have access.");
      if (error) throw error;
      const files = await loadProjectFiles(projectId);
      return { project: data, files };
    },
  });

  const workspaceOwnerId = projectQuery.data?.project.user_id ?? user?.id ?? "";
  // Project routes can reuse this component instance. Reset readiness before
  // the next project's query result is committed so stale files can never autosave.
  const [hydratedFilesKey, setHydratedFilesKey] = useState("");
  useEffect(() => {
    setFilesReady(false);
    setSaveStatus("loading");
    setHydratedFilesKey("");
    setAgentLaunchRequested(false);
    setTerminalConnected(false);
    setTerminalError(false);
    hydratedRef.current = "";
    persistedFilesRef.current = null;
  }, [projectId]);

  useEffect(() => {
    try {
      const savedChatWidth = Number(window.localStorage.getItem("experts-studio-chat-width-manual:" + projectId));
      const legacyChatWidth = Number(window.localStorage.getItem("experts-studio-chat-width:" + projectId));
      const manualWidth = Number.isFinite(savedChatWidth) && savedChatWidth >= 260 ? savedChatWidth : (Number.isFinite(legacyChatWidth) && legacyChatWidth >= 260 && legacyChatWidth !== 380 ? legacyChatWidth : 0);
      manualChatWidthRef.current = Boolean(manualWidth);
      const balancedWidth = Math.floor(window.innerWidth * 0.30);
      if (manualWidth) setChatPanelWidth(Math.max(300, Math.min(manualWidth, Math.floor(window.innerWidth * 0.34))));
      else setChatPanelWidth(Math.max(300, balancedWidth));
      const savedExplorerWidth = Number(window.localStorage.getItem("experts-studio-explorer-width:" + projectId));
      if (Number.isFinite(savedExplorerWidth) && savedExplorerWidth >= 160) setExplorerPanelWidth(Math.max(160, Math.min(400, savedExplorerWidth)));
    } catch { /* storage may be unavailable in private browsing */ }
    setPanelSizesLoaded(true);
  }, [projectId]);

  useEffect(() => {
    const syncBalancedWorkspaceWidth = () => {
      if (window.innerWidth >= 1024 && !chatResizeStart.current) {
        setChatPanelWidth((current) => manualChatWidthRef.current
          ? Math.max(300, Math.min(current, Math.floor(window.innerWidth * 0.34)))
          : Math.max(300, Math.floor(window.innerWidth * 0.30)));
      }
    };
    window.addEventListener("resize", syncBalancedWorkspaceWidth);
    return () => window.removeEventListener("resize", syncBalancedWorkspaceWidth);
  }, [projectId]);

  useEffect(() => {
    if (!panelSizesLoaded) return;
    try { window.localStorage.setItem("experts-studio-explorer-width:" + projectId, String(explorerPanelWidth)); } catch { /* storage may be unavailable */ }
  }, [explorerPanelWidth, panelSizesLoaded, projectId]);

  const saveTimerRef = useRef<number | null>(null);
  const latestSaveRef = useRef<{ projectId: string; userId: string | null; files: ProjectFiles; shouldSave: boolean; skipDrive: boolean }>({
    projectId, userId: workspaceOwnerId || null, files, shouldSave: false, skipDrive: false,
  });
  latestSaveRef.current = {
    projectId,
    userId: workspaceOwnerId || null,
    files,
    skipDrive: false,
    shouldSave: Boolean(
      user && projectQuery.data && filesReady &&
      hydratedRef.current === `${projectId}:${projectQuery.data.project.updated_at}` &&
      !projectFilesEqual(persistedFilesRef.current, files)
    ),
  };

  // Flush only genuinely changed editor contents when the workspace closes
  // or is navigated away from, so the debounce cannot drop final edits.
  useEffect(() => () => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    const latest = latestSaveRef.current;
    if (latest.shouldSave && latest.userId) {
      void saveProjectFiles(latest.projectId, latest.userId, latest.files, latest.skipDrive).catch((error) => {
        console.error("[Agent Studio] Final workspace save failed:", error);
      });
    }
  }, []);

  useEffect(() => {
    setPreviewDiagnostics(getBrowserPreviewDiagnostics(projectId));
    return subscribeBrowserPreviewDiagnostics((diagnostic) => {
      if (diagnostic.projectId !== projectId) return;
      setPreviewDiagnostics((current) => current.some((item) => item.id === diagnostic.id)
        ? current
        : [...current, diagnostic].slice(-40));
    });
  }, [projectId]);

  // Automatically forward each captured browser error once the Agent session
  // is connected. Diagnostics captured earlier remain queued in component state.
  useEffect(() => {
    if (!terminalConnected || !chatTerminalInputRef.current) return;
    for (const diagnostic of previewDiagnostics) {
      if (autoForwardedPreviewDiagnosticIdsRef.current.has(diagnostic.id)) continue;
      autoForwardedPreviewDiagnosticIdsRef.current.add(diagnostic.id);
      sendPreviewDiagnosticToAgent(diagnostic, true);
    }
  }, [previewDiagnostics, terminalConnected, sendPreviewDiagnosticToAgent]);

  // Binary assets are not required to render the workspace UI or start the AI
  // panel. Fetch them in the background so large image/media projects do not
  // block the initial workspace mount.
  useEffect(() => {
    const loadedProject = projectQuery.data;
    if (!loadedProject) return;
    let cancelled = false;
    void loadProjectBinaryAssets(projectId, loadedProject.project.user_id, isCreator)
      .then((assets) => {
        if (cancelled) return;
        setBinaryAssets(assets);
        if (runtimeActiveRef.current) {
          const latestFiles = persistedFilesRef.current ?? loadedProject.files;
          void syncBrowserProject(projectId, withVisualInspector({ ...latestFiles, ...assets }))
            .catch((error) => console.warn("[Agent Studio] Late binary asset sync failed:", error));
        }
      })
      .catch((error) => {
        if (!cancelled) console.warn("[Agent Studio] Binary assets are still unavailable:", error);
      });
    return () => { cancelled = true; };
  }, [projectQuery.data, projectId, isCreator]);

  useEffect(() => {
    if (!projectQuery.data) return;
    const hydrationKey = `${projectId}:${projectQuery.data.project.updated_at}`;
    if (hydratedRef.current === hydrationKey) return;
    hydratedRef.current = hydrationKey;
    setFiles(projectQuery.data.files);
    persistedFilesRef.current = projectQuery.data.files;
    setBinaryAssets({});
    if (projectQuery.data.project.published && projectQuery.data.project.slug) setPublishedUrl(window.location.origin + "/apps/" + projectQuery.data.project.slug);
    else setPublishedUrl("");
    if (["node", "node.js", "nodejs"].includes(String(projectQuery.data.project.framework).toLowerCase())) {
      setPreviewUrl(projectQuery.data.project.published ? projectQuery.data.project.deployment_url ?? "" : "");
    }
    const preferredPath = preferredProjectPath(projectQuery.data.files);
    setActivePath(preferredPath);
    setOpenPaths([...new Set([preferredPath, ...Object.keys(projectQuery.data.files).sort().slice(0, 3)])].filter(Boolean));
    // Do not enable autosave until React has committed this exact file tree.
    setFilesReady(false);
    setHydratedFilesKey("");
    setSaveStatus("loading");
  }, [projectQuery.data, projectId, projectQuery.data?.project.updated_at]);

  useEffect(() => {
    if (!projectQuery.data) return;
    const hydrationKey = `${projectId}:${projectQuery.data.project.updated_at}`;
    if (hydratedRef.current !== hydrationKey || !projectFilesEqual(files, projectQuery.data.files)) return;
    setHydratedFilesKey(hydrationKey);
    setFilesReady(true);
    setSaveStatus("saved");
  }, [files, projectQuery.data, projectId]);

  useEffect(() => {
    if (!user || !projectQuery.data || !filesReady || hydratedFilesKey !== `${projectId}:${projectQuery.data.project.updated_at}` || hydratedRef.current !== `${projectId}:${projectQuery.data.project.updated_at}` || projectFilesEqual(persistedFilesRef.current, files)) return;
    const timer = window.setTimeout(async () => {
      saveTimerRef.current = null;
      setSaveStatus("saving");
      try {
        if (!projectFilesEqual(persistedFilesRef.current, files)) {
          setSaveStatus("saving");
          let lastError: unknown = null;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
              await saveProjectFiles(projectId, workspaceOwnerId, files);
              lastError = null;
              break;
            } catch (error) {
              lastError = error;
              if (attempt < 2) await new Promise((resolve) => window.setTimeout(resolve, 700 * (attempt + 1)));
            }
          }
          if (lastError) throw lastError;
          persistedFilesRef.current = files;
          setSaveStatus("saved");
        }
      } catch (error) {
        console.error("[Agent Studio] Autosave failed after retries:", error);
        setSaveStatus("error");
      }
    }, 2000);
    saveTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (saveTimerRef.current === timer) saveTimerRef.current = null;
    };
  }, [files, filesReady, isCreator, projectId, projectQuery.data, user, workspaceOwnerId]);

  const paths = useMemo(() => Object.keys(files)
    .filter((path) => {
      const parts = path.replace(/\\/g, "/").split("/");
      const base = parts[parts.length - 1] ?? "";
      return !parts.some((part) => [".config", ".daytona", ".local", "sessions"].includes(part))
        && !/^entrypoint/i.test(base) && base !== "cmd.sh";
    })
    .sort((a, b) => a.localeCompare(b)), [files]);
  const activeContent = files[activePath] ?? "";

  const openEditorFile = useCallback((path: string) => {
    setActivePath(path);
    setOpenPaths((current) => current.includes(path) ? current : [...current, path]);
    setTab("code");
  }, []);

  const createEditorFile = useCallback(() => {
    const path = newFileName.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    if (!path || path.split("/").some((part) => !part || part === "." || part === "..")) {
      toast.error("Enter a valid project-relative file path.");
      return;
    }
    if (Object.prototype.hasOwnProperty.call(files, path)) {
      openEditorFile(path);
      setNewFileName("");
      setShowNewFile(false);
      return;
    }
    setFiles((current) => ({ ...current, [path]: "" }));
    openEditorFile(path);
    setNewFileName("");
    setShowNewFile(false);
  }, [files, newFileName, openEditorFile]);

  const closeEditorTab = useCallback((path: string) => {
    const next = openPaths.filter((item) => item !== path);
    setOpenPaths(next);
    if (activePath === path) setActivePath(next[next.length - 1] ?? "");
  }, [activePath, openPaths]);

  const deleteEditorFile = useCallback(() => {
    if (!activePath) return;
    const next = { ...files };
    delete next[activePath];
    setFiles(next);
    setOpenPaths((current) => current.filter((path) => path !== activePath));
    setActivePath(paths.find((path) => path !== activePath) ?? "");
  }, [activePath, files, paths]);

  useEffect(() => {
    // Publishing owns a frozen, saved file snapshot. Do not let the editor's
    // debounced preview sync race the production build and remove/replace files
    // while npm is reading the project manifest.
    if (publishing || !runtimeActiveRef.current && !browserTerminalRef.current) return;
    const timer = window.setTimeout(() => {
      void syncBrowserProject(projectId, withVisualInspector({ ...files, ...binaryAssets })).catch((error) => {
        console.error("[Agent Studio] Browser runtime file sync failed:", error);
        setRuntimeOutput((current) => (current + "\nPreview file sync failed: " + (error instanceof Error ? error.message : String(error))).slice(-12000));
      });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [files, binaryAssets, projectId, publishing]);

  useEffect(() => {
    if (!previewHtml) return;
    setPreviewHtml(buildStaticPreviewDocument(files, binaryAssets));
  }, [files, binaryAssets, previewHtml]);

  useEffect(() => {
    if (!runtimeReady) return;
    let disposed = false;
    let closeWatcher: (() => void) | null = null;
    void watchBrowserProject((path, contents) => {
      if (disposed) return;
      const sourceContents = path === "index.html" && contents !== null ? stripVisualInspector(contents) : contents;
      setFiles((current) => {
        if (sourceContents === null) {
          if (!(path in current)) return current;
          const next = { ...current };
          delete next[path];
          return next;
        }
        if (current[path] === sourceContents) return current;
        return { ...current, [path]: sourceContents };
      });
    }).then((close) => {
      if (disposed) close();
      else closeWatcher = close;
    }).catch((error) => {
      console.error("[Agent Studio] Browser filesystem watcher failed:", error);
    });
    return () => {
      disposed = true;
      closeWatcher?.();
    };
  }, [runtimeReady, projectId]);



  const openPreview = useCallback(async (): Promise<boolean> => {
    if (previewBootingRef.current) {
      const waitStartedAt = Date.now();
      while (previewBootingRef.current && Date.now() - waitStartedAt < 180_000) {
        await new Promise((resolve) => window.setTimeout(resolve, 250));
      }
      return runtimeActiveRef.current;
    }
    const isNodeProject = ["node", "node.js", "nodejs"].includes(String(projectQuery.data?.project.framework ?? "").toLowerCase());
    if (isNodeProject) {
      if (!projectQuery.data?.project.published) {
        setRuntimeOutput("Deploy this Node.js API before opening its public server preview.");
        return false;
      }
      previewBootingRef.current = true;
      setPreviewBooting(true);
      setTab("preview");
      setRuntimeOutput("");
      try {
        const deployment = await deployNodeProject({ data: { projectId, recordDeployment: false } });
        setPreviewUrl(deployment.deploymentUrl);
        setPublishedUrl(new URL("/apps/" + deployment.slug, window.location.origin).toString());
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not restart the Node.js server.";
        console.error("[Agent Studio] Node.js preview failed:", error);
        setRuntimeOutput(message);
        return false;
      } finally {
        previewBootingRef.current = false;
        setPreviewBooting(false);
      }
      return false;
    }

    previewBootingRef.current = true;
    setPreviewBooting(true);
    setTab("preview");
    clearBrowserPreviewDiagnostics(projectId);
    setPreviewDiagnostics([]);
    setRuntimeOutput("Preparing project preview…");
    setPreviewUrl("");
    setPreviewHtml("");
    setPreviewPorts([]);
    setSelectedPreviewPort(null);
    try {
      const sourceFiles = { ...files };
      if (sourceFiles["index.html"] && isGeneratedVitePreviewManifest(sourceFiles["package.json"])) {
        delete sourceFiles["package.json"];
      }
      // Never manufacture or persist an index.html: it can mask a framework
      // entry point and make the preview render a blank placeholder.
      const hasHtmlEntry = Object.keys(sourceFiles).some((path) => /\.html?$/i.test(path));
      if (!sourceFiles["package.json"] && !hasHtmlEntry) {
        throw new Error("This project has no runnable package.json or HTML entry file. Add the real project files before starting Preview.");
      }
      if (sourceFiles["package.json"] && !hasPackageDevServer(sourceFiles)) {
        let manifest: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } = {};
        try { manifest = JSON.parse(sourceFiles["package.json"]) as typeof manifest; }
        catch { throw new Error("package.json contains invalid JSON. Fix it in Code before starting Preview."); }
        if (Object.keys(manifest.dependencies ?? {}).length || Object.keys(manifest.devDependencies ?? {}).length) {
          throw new Error("package.json has dependencies but no dev or start script. Add a development script; static HTML fallback is disabled.");
        }
      }
      if (!hasHtmlEntry && !hasPackageDevServer(sourceFiles)) {
        throw new Error("package.json has no dev or start script and the project has no HTML entry file. Add a runnable script before starting Preview.");
      }
      if (!projectFilesEqual(persistedFilesRef.current, sourceFiles)) {
        setSaveStatus("saving");
        await saveProjectFiles(projectId, workspaceOwnerId, sourceFiles);
        persistedFilesRef.current = sourceFiles;
        setFiles(sourceFiles);
        setSaveStatus("saved");
      }
      if (!hasPackageDevServer(sourceFiles)) {
        stopBrowserPreview();
        runtimeActiveRef.current = false;
        setPreviewHtml(buildStaticPreviewDocument(sourceFiles, binaryAssets));
        setPreviewUrl("");
        setPreviewPorts([]);
        setSelectedPreviewPort(null);
        setRuntimeOutput("Static HTML preview is ready.");
        return true;
      }
      setPreviewHtml("");
      if (!window.crossOriginIsolated) {
        const reloadKey = "experts-agent-preview-isolation-reload:" + window.location.pathname;
        const failureKey = "experts-agent-preview-isolation-failed:" + window.location.pathname;
        try {
          if (window.sessionStorage.getItem(failureKey) === "1") {
            throw new Error("Browser preview still needs the COOP/COEP isolation headers after a full page reload. The deployment must serve this /agent page with COOP: same-origin and COEP: credentialless.");
          }
          window.sessionStorage.setItem(reloadKey, "1");
          window.location.replace(window.location.href);
          return false;
        } catch (isolationError) {
          if (isolationError instanceof Error && isolationError.message.includes("COOP/COEP")) throw isolationError;
          throw new Error("Browser preview needs a full page load with COOP: same-origin and COEP: credentialless headers. Reload the workspace after the deployment finishes.");
        }
      }
      try {
        window.sessionStorage.removeItem("experts-agent-preview-isolation-reload:" + window.location.pathname);
        window.sessionStorage.removeItem("experts-agent-preview-isolation-failed:" + window.location.pathname);
      } catch { /* session storage may be disabled */ }
      const publicEnvironment = await getProjectPublicEnvironment({ data: { projectId } });
      const result = await startBrowserPreview(
        projectId,
        withVisualInspector({ ...sourceFiles, ...binaryAssets }),
        publicEnvironment,
        (chunk) => setRuntimeOutput((current) => (current + chunk).slice(-12000)),
        (url) => setPreviewUrl(url ?? ""),
        (ports) => {
          setPreviewPorts(ports);
          setSelectedPreviewPort((current) => current && ports.some((port) => port.port === current)
            ? current : ports.find((port) => port.ready)?.port ?? null);
        },
      );
      runtimeActiveRef.current = true;
      previewRetryCount.current = 0;
      setRuntimeReady(true);
      setPreviewUrl(result.url);
      setPreviewPorts(result.ports);
      setSelectedPreviewPort(result.ports.find((port) => port.ready)?.port ?? null);
      setRuntimeOutput("Browser preview is running.");
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not start browser preview.";
      if (/unreachable|webcontainer.*(?:runtime|instance)|already.*booted/i.test(message)) {
        resetBrowserRuntime();
        setRuntimeReady(false);
        setPreviewPorts([]);
        setSelectedPreviewPort(null);
      }
      console.error("[Agent Studio] Browser preview failed:", error);
      setRuntimeOutput((current) => (current + "\n" + message).slice(-12000));
      setPreviewUrl("");
      return false;
    } finally {
      previewBootingRef.current = false;
      setPreviewBooting(false);
    }
  }, [binaryAssets, files, isCreator, projectId, projectQuery.data, workspaceOwnerId]);

  useEffect(() => {
    const reloadKey = "experts-agent-preview-isolation-reload:" + window.location.pathname;
    const failureKey = "experts-agent-preview-isolation-failed:" + window.location.pathname;
    try {
      if (window.sessionStorage.getItem(reloadKey) !== "1") return;
      if (!window.crossOriginIsolated) {
        window.sessionStorage.removeItem(reloadKey);
        window.sessionStorage.setItem(failureKey, "1");
        setRuntimeOutput("Browser preview cannot start because the /agent page is still missing its COOP/COEP isolation headers after a full reload. Static HTML previews do not require these headers.");
        return;
      }
      const timer = window.setTimeout(() => {
        window.sessionStorage.removeItem(reloadKey);
        window.sessionStorage.removeItem(failureKey);
        void openPreview();
      }, 80);
      return () => window.clearTimeout(timer);
    } catch (error) {
      console.warn("[Agent Studio] Could not restore the pending preview after isolation navigation:", error);
      return undefined;
    }
  }, [filesReady, openPreview, projectId, projectQuery.data, user]);

  // Keep Project Chat lightweight: start the browser runtime only when the user
  // explicitly opens Preview or clicks Run preview. This avoids background
  // WebContainer startup competing with chat, Advanced Terminal, or Expert Agent.

  // Keep the active InstaBox filesystem in sync with editor changes without
  // overwriting unrelated files changed by the coding agent.
  useEffect(() => {
    const sandboxName = agentSandboxName;
    if (!sandboxName?.startsWith("instabox:") || !terminalConnected || !filesReady) {
      if (!terminalConnected) lastTerminalEditorFilesRef.current = null;
      return;
    }
    const previous = lastTerminalEditorFilesRef.current;
    if (!previous || previous.sandboxName !== sandboxName) {
      lastTerminalEditorFilesRef.current = { sandboxName, files: { ...files } };
      return;
    }
    const changedFiles = Object.fromEntries(
      Object.entries(files).filter(([filePath, value]) => previous.files[filePath] !== value),
    );
    const deletePaths = Object.keys(previous.files).filter((filePath) => !(filePath in files));
    if (!Object.keys(changedFiles).length && !deletePaths.length) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void pushAgentTerminalFiles({
        data: { projectId, sandboxName, files: changedFiles, deletePaths },
      }).then((result) => {
        if (!cancelled) {
          lastTerminalEditorFilesRef.current = { sandboxName, files: { ...files } };
          const workspaceSync = (result as { workspaceSync?: string } | undefined)?.workspaceSync;
          if (sandboxName.startsWith("codespaces:") && workspaceSync === "deferred") {
            toast.info("Your editor changes are saved to GitHub. The Codespaces workspace has local edits, so they were not pulled over them.");
          } else if (sandboxName.startsWith("codespaces:") && workspaceSync === "offline") {
            toast.info("Your editor changes are saved to the GitHub branch and will sync when the CLI reconnects.");
          }
        }
      }).catch((error) => {
        if (!cancelled) console.warn("[Agent Studio] Editor-to-terminal sync failed:", error);
      });
    }, 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [agentSandboxName, files, filesReady, projectId, terminalConnected, touchAgentTerminalServer]);

  // Retry transient browser-worker failures without asking the user to reload.
  // The saved project snapshot is already persisted before the runtime boots.
  useEffect(() => {
    if (!filesReady || !runtimeOutput || runtimeActiveRef.current || previewBootingRef.current) return;
    if (previewRetryCount.current >= 2) return;
    if (!/(unreachable|worker.*(?:closed|terminated)|runtime.*(?:crash|unreachable)|already.*booted|timed?\s*out|service.?worker)/i.test(runtimeOutput)) return;
    const timer = window.setTimeout(() => {
      if (runtimeActiveRef.current || previewBootingRef.current || previewRetryCount.current >= 2) return;
      previewRetryCount.current += 1;
      console.info("[Agent Studio] Retrying preview startup automatically (attempt " + previewRetryCount.current + "/2).");
      void openPreview();
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [filesReady, runtimeOutput, openPreview]);

  const publishProject = async (): Promise<void> => {
    if (publishing) return;
    setPublishing(true);
    const uploadedObjectIds: string[] = [];
    let uploadBearer = "";
    let releaseRuntimePublishLock: (() => void) | null = null;
    try {
      if (!user) throw new Error("Sign in to publish this project.");
      // Persist the exact editor snapshot before either deployment target reads it.
      // The synthetic Vite manifest used only for static preview must never be
      // mistaken for a real runnable project during publishing.
      const publishFiles = { ...files };
      const securityReport = scanProjectSecurity(publishFiles);
      if (securityReport.blocked) {
        throw new Error(
          "Security check blocked publishing: " + securityReport.counts.critical +
          " critical issue(s). Open Deploy → Project security checks, remove environment files or hard-coded credentials, then retry.",
        );
      }
      if (publishFiles["index.html"] && isGeneratedVitePreviewManifest(publishFiles["package.json"])) {
        delete publishFiles["package.json"];
      }
      await saveProjectFiles(projectId, workspaceOwnerId, publishFiles);
      persistedFilesRef.current = publishFiles;
      setFiles(publishFiles);
      const projectFramework = String(projectQuery.data?.project.framework ?? "").toLowerCase();
      if (["node", "node.js", "nodejs"].includes(projectFramework)) {
        const deployed = await deployNodeProject({ data: { projectId, recordDeployment: true } });
        const publicUrl = window.location.origin + "/apps/" + deployed.slug;
        setPreviewUrl(deployed.deploymentUrl);
        setPublishedUrl(publicUrl);
        await queryClient.invalidateQueries({ queryKey: ["agent-project-deployments", projectId] });
        await queryClient.invalidateQueries({ queryKey: ["agent-studio-projects", workspaceOwnerId] });
        toast.success("Node.js API deployed successfully. Its server follows the Admin idle-timeout policy (" + deployed.idleTimeoutMinutes + " minutes).");
        return;
      }
      if (!runtimeActiveRef.current) {
        const previewStarted = await openPreview();
        if (!previewStarted) {
          const detail = runtimeOutput.trim();
          throw new Error(detail
            ? "Browser preview could not start. " + detail.slice(-1800)
            : "Browser preview could not start. Open the Preview tab for the startup diagnostics, then retry.");
        }
      }
      // Static HTML previews render directly from srcDoc and intentionally do
      // not start a dev-server process. Publishing still needs a populated
      // WebContainer filesystem for the release walker/build pipeline, so sync
      // the exact saved snapshot here instead of treating preview visibility
      // as proof that a dev server is active.
      releaseRuntimePublishLock = await beginBrowserProjectPublish();
      await syncBrowserProject(projectId, withVisualInspector({ ...publishFiles, ...binaryAssets }), { allowDuringPublish: true });
      runtimeActiveRef.current = true;
      setRuntimeReady(true);
      const runtime = await getBrowserRuntime();
      const manifestText = await runtime.fs.readFile(runtime.workdir + "/package.json", "utf-8").catch(() => "");
      let manifest: { scripts?: Record<string, string>; packageManager?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } = {};
      if (manifestText) {
        try { manifest = JSON.parse(manifestText) as { scripts?: Record<string, string>; packageManager?: string }; }
        catch { throw new Error("The project's package.json is invalid."); }
      }
      const buildScript = manifest.scripts?.build;
      const serverDependencies = ["express", "fastify", "@nestjs/core", "koa", "hono", "elysia"];
      const hasServerDependency = serverDependencies.some((name) => manifest.dependencies?.[name] || manifest.devDependencies?.[name]);
      if (hasServerDependency && !manifest.dependencies?.vite && !manifest.devDependencies?.vite && !manifest.dependencies?.next && !manifest.devDependencies?.next && !manifest.dependencies?.["@sveltejs/kit"] && !manifest.devDependencies?.["@sveltejs/kit"] && !manifest.dependencies?.["@tanstack/react-start"] && !manifest.devDependencies?.["@tanstack/react-start"]) {
        throw new Error("This project appears to be a Node.js API server. Static publishing cannot run server endpoints; use a server deployment target.");
      }
      const declaredManager = manifest.packageManager?.split("@")[0];
      const manager = declaredManager === "pnpm" || declaredManager === "yarn" || declaredManager === "npm" ? declaredManager : (files["pnpm-lock.yaml"] ? "pnpm" : files["yarn.lock"] ? "yarn" : "npm");
      const releaseId = new Date().toISOString().replace(/\D/g, "").slice(0, 14) + "-" + crypto.randomUUID().slice(0, 8);
      if (!user) throw new Error("Sign in to publish this project.");
      const publicReleasePath = "/api/published-app/" + workspaceOwnerId + "/" + projectId + "/" + releaseId;
      const publicReleaseBase = window.location.origin + publicReleasePath;
      const publicAppBasePath = publicReleasePath;
      const { data: sessionData } = await supabase.auth.getSession();
      uploadBearer = sessionData.session?.access_token || "";
      if (!uploadBearer) throw new Error("Your session expired. Sign in again before publishing.");
      const readConfig = async (candidates: string[]) => {
        for (const path of candidates) {
          const source = await runtime.fs.readFile(runtime.workdir + "/" + path, "utf-8").catch(() => "");
          if (source) return { path, source };
        }
        return null;
      };
      const insertConfigProperties = (source: string, properties: string) => {
        const objectStart = /(?:const\s+\w+\s*(?::[^=]+)?=\s*|module\.exports\s*=\s*|export\s+default\s*)\{/;
        if (!objectStart.test(source)) throw new Error("The framework config uses a dynamic function export that cannot be safely adapted for static publishing. Configure its official static adapter and try again.");
        return source.replace(objectStart, (match) => match + "\n  " + properties + "\n");
      };

      if (projectFramework === "nextjs") {
        const config = await readConfig(["next.config.js", "next.config.mjs", "next.config.ts", "next.config.cjs"]);
        let source = config?.source ?? "/** ExpertsTeam static export configuration */\nconst nextConfig = {};\nexport default nextConfig;\n";
        if (/output\s*:/.test(source)) {
          if (!/output\s*:\s*["']export["']/.test(source)) {
            source = source.replace(/output\s*:\s*[^,}]+/, 'output: "export"');
            if (!/output\s*:\s*["']export["']/.test(source)) throw new Error("Set output: 'export' in next.config to publish this Next.js project as a static site.");
          }
        } else {
          source = insertConfigProperties(source, 'output: "export",');
        }
        if (/assetPrefix\s*:/.test(source)) {
          source = source.replace(/assetPrefix\s*:\s*[^,}]+/, 'assetPrefix: "' + publicReleaseBase + '"');
        } else {
          source = insertConfigProperties(source, 'assetPrefix: "' + publicReleaseBase + '",');
        }
        if (/basePath\s*:/.test(source)) {
          source = source.replace(/basePath\s*:\s*[^,}]+/, 'basePath: "' + publicAppBasePath + '"');
        } else {
          source = insertConfigProperties(source, 'basePath: "' + publicAppBasePath + '",');
        }
        if (!/images\s*:/.test(source)) {
          source = insertConfigProperties(source, 'images: { unoptimized: true },');
        } else if (/images\s*:\s*\{/.test(source) && !/unoptimized\s*:/.test(source)) {
          source = source.replace(/images\s*:\s*\{/, 'images: { unoptimized: true,');
        }
        await runtime.fs.writeFile(runtime.workdir + "/" + (config?.path ?? "next.config.mjs"), source);
      } else if (projectFramework === "tanstack") {
        const config = await readConfig(["vite.config.ts", "vite.config.js", "vite.config.mts", "vite.config.mjs"]);
        if (!config) throw new Error("TanStack Start publishing needs a vite.config file so the workspace can enable the official SPA output mode.");
        let source = config.source;
        if (/tanstackStart\s*\(\s*\)/.test(source)) {
          source = source.replace(/tanstackStart\s*\(\s*\)/, 'tanstackStart({ spa: { enabled: true } })');
        } else if (/tanstackStart\s*\(\s*\{/.test(source) && !/spa\s*:/.test(source)) {
          source = source.replace(/tanstackStart\s*\(\s*\{/, 'tanstackStart({ spa: { enabled: true },');
        } else if (/spa\s*:\s*false/.test(source)) {
          source = source.replace(/spa\s*:\s*false/, "spa: { enabled: true }");
        } else if (/spa\s*:\s*\{/.test(source)) {
          if (/enabled\s*:\s*false/.test(source)) source = source.replace(/enabled\s*:\s*false/, "enabled: true");
          else if (!/enabled\s*:/.test(source)) source = source.replace(/spa\s*:\s*\{/, "spa: { enabled: true,");
        } else if (!/tanstackStart\s*\(/.test(source)) {
          throw new Error("Could not locate the tanstackStart() plugin in vite.config. Enable spa: { enabled: true } to publish this project.");
        }
        await runtime.fs.writeFile(runtime.workdir + "/" + config.path, source);
        const routerSource = Object.entries(files).find(([path, content]) =>
          path.startsWith("src/") && /\.(?:tsx?|jsx?)$/.test(path) && content.includes("createRouter(")
        );
        if (!routerSource) throw new Error("Could not find the TanStack createRouter() call to configure the published app base path.");
        let routerConfig = await runtime.fs.readFile(runtime.workdir + "/" + routerSource[0], "utf-8");
        if (/basepath\s*:/.test(routerConfig)) {
          routerConfig = routerConfig.replace(/basepath\s*:\s*[^,}]+/, 'basepath: "' + publicAppBasePath + '"');
        } else if (/createRouter\s*\(\s*\{/.test(routerConfig)) {
          routerConfig = routerConfig.replace(/createRouter\s*\(\s*\{/, 'createRouter({ basepath: "' + publicAppBasePath + '",');
        } else {
          throw new Error("Could not safely add the TanStack Router basepath.");
        }
        await runtime.fs.writeFile(runtime.workdir + "/" + routerSource[0], routerConfig);
      } else if (projectFramework === "sveltekit") {
        const config = await readConfig(["svelte.config.js", "svelte.config.mjs", "svelte.config.ts", "svelte.config.cjs"]);
        let source = config?.source ?? "export default { kit: {} };\n";
        const adapterImport = /import\s+(\w+)\s+from\s+["']@sveltejs\/adapter-(?:auto|static)["']/;
        const adapterMatch = source.match(adapterImport);
        const adapterName = adapterMatch?.[1] ?? "adapter";
        if (adapterMatch) {
          source = source.replace(adapterImport, 'import ' + adapterName + ' from "@sveltejs/adapter-static"');
        } else {
          source = 'import adapter from "@sveltejs/adapter-static";\n' + source;
        }
        if (/adapter\s*:\s*\w+\s*\(\s*\)/.test(source)) {
          source = source.replace(/adapter\s*:\s*(\w+)\s*\(\s*\)/, 'adapter: $1({ fallback: "200.html", strict: false })');
        } else if (/adapter\s*:\s*\w+\s*\(/.test(source)) {
          if (!/fallback\s*:/.test(source)) source = source.replace(/(adapter\s*:\s*\w+\s*\(\s*\{)/, '$1 fallback: "200.html", strict: false,');
        } else if (/kit\s*:\s*\{/.test(source)) {
          source = source.replace(/kit\s*:\s*\{/, 'kit: { adapter: adapter({ fallback: "200.html", strict: false }),');
        } else if (/export\s+default\s*\{/.test(source)) {
          source = source.replace(/export\s+default\s*\{/, 'export default { kit: { adapter: adapter({ fallback: "200.html", strict: false }) },');
        } else {
          throw new Error("Could not safely add adapter-static to svelte.config. Configure @sveltejs/adapter-static and try again.");
        }
        if (/adapter\s*:\s*\w+\s*\(\s*\{/.test(source)) {
          if (!/fallback\s*:/.test(source)) source = source.replace(/(adapter\s*:\s*\w+\s*\(\s*\{)/, '$1 fallback: "200.html",');
          if (/strict\s*:/.test(source)) source = source.replace(/strict\s*:\s*(?:true|false)/, "strict: false");
          else source = source.replace(/(adapter\s*:\s*\w+\s*\(\s*\{)/, "$1 strict: false,");
        }
        if (/paths\s*:\s*\{/.test(source)) {
          if (/base\s*:/.test(source)) source = source.replace(/base\s*:\s*[^,}]+/, 'base: "' + publicAppBasePath + '"');
          else source = source.replace(/paths\s*:\s*\{/, 'paths: { base: "' + publicAppBasePath + '",');
          if (/assets\s*:/.test(source)) source = source.replace(/assets\s*:\s*[^,}]+/, 'assets: "' + publicReleaseBase + '"');
          else source = source.replace(/paths\s*:\s*\{/, 'paths: { assets: "' + publicReleaseBase + '",');
        } else if (/kit\s*:\s*\{/.test(source)) {
          source = source.replace(/kit\s*:\s*\{/, 'kit: { paths: { base: "' + publicAppBasePath + '", assets: "' + publicReleaseBase + '" },');
        }
        await runtime.fs.writeFile(runtime.workdir + "/" + (config?.path ?? "svelte.config.js"), source);
        if (!manifest.dependencies?.["@sveltejs/adapter-static"] && !manifest.devDependencies?.["@sveltejs/adapter-static"]) {
          toast.message("Installing SvelteKit's static adapter…");
          const installArgs = manager === "pnpm" ? ["add", "-D", "@sveltejs/adapter-static"] : manager === "yarn" ? ["add", "-D", "@sveltejs/adapter-static"] : ["install", "--save-dev", "@sveltejs/adapter-static"];
          const install = await runtime.spawn(manager, installArgs);
          const installExit = await install.exit;
          if (installExit !== 0) throw new Error("Could not install @sveltejs/adapter-static. Check the package registry connection and try publishing again.");
        }
      }

      if (!buildScript && !["html", "vite", "vue"].includes(projectFramework)) {
        throw new Error("This framework needs a production build script before it can be published.");
      }
      let outputDirectory = runtime.workdir;
      if (buildScript) {
        toast.message("Building a production release…");
        const publicEnvironment = await getProjectPublicEnvironment({ data: { projectId } });
        const isViteProject = Boolean(manifest.dependencies?.vite || manifest.devDependencies?.vite);
        const buildArgs = ["run", "build", ...(isViteProject ? ["--", "--base=./"] : [])];
        // WebContainer's process default directory is not a reliable project-root
        // contract across runtime restores. Verify the real manifest immediately
        // before spawning and pin npm/yarn/pnpm to the same directory that was
        // inspected above; never let a publish command run from an empty /home.
        const publishRoot = runtime.workdir.replace(/\/$/, "");
        const publishManifestPath = publishRoot + "/package.json";
        // Reassert the manifest from the immutable, just-saved publish snapshot
        // after framework-specific preparation and immediately before npm runs.
        // The editor's debounced sync is paused for the duration of publishing.
        const snapshotManifest = publishFiles["package.json"];
        if (typeof snapshotManifest === "string" && snapshotManifest.length > 0) {
          await runtime.fs.writeFile(publishManifestPath, snapshotManifest);
        }
        const publishManifestText = await runtime.fs.readFile(publishManifestPath, "utf-8").catch(() => "");
        if (!publishManifestText) {
          const rootEntries = await runtime.fs.readdir(publishRoot).catch(() => []);
          throw new Error(
            "Production build stopped: package.json is missing from the publish root " + publishRoot +
            ". Root files: " + rootEntries.map((entry) => typeof entry === "string" ? entry : String(entry)).join(", ") +
            ". DevStudio will not create a placeholder package.json or index.html.",
          );
        }
        let verifiedManifest: { scripts?: Record<string, string> } = {};
        try { verifiedManifest = JSON.parse(publishManifestText) as { scripts?: Record<string, string> }; }
        catch { throw new Error("The package.json in the publish root is invalid JSON."); }
        if (verifiedManifest.scripts?.build !== buildScript) {
          throw new Error("The project package.json changed during publishing. Save the latest files and retry the production release.");
        }
        const build = await runtime.spawn(manager, buildArgs, { cwd: publishRoot, env: publicEnvironment });
        let buildOutput = "";
        const reader = build.output.getReader();
        const outputReader = (async () => {
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (value) buildOutput = (buildOutput + value).slice(-8000);
            }
          } catch (error) { console.debug("[Agent Studio] Build output stream closed.", error); }
        })();
        const exitCode = await build.exit;
        await outputReader;
        if (exitCode !== 0) throw new Error("Production build failed. " + buildOutput.slice(-1800));
        const candidates = projectFramework === "nextjs"
          ? ["out"]
          : projectFramework === "sveltekit"
            ? ["build", "dist"]
            : projectFramework === "tanstack"
              ? ["dist/client", "dist/public", "dist", "build", "out"]
              : ["dist", "build", "out"];
        let found = false;
        for (const candidate of candidates) {
          try {
            await runtime.fs.readdir(runtime.workdir + "/" + candidate);
            outputDirectory = runtime.workdir + "/" + candidate;
            found = true;
            break;
          } catch (error) { console.debug("[Agent Studio] Build output directory not found:", candidate, error); }
        }
        if (!found) throw new Error("Build completed, but no supported static output folder was created. Next.js requires output: 'export' (out/), SvelteKit requires adapter-static (build/), and TanStack Start requires SPA mode (dist/client/).");
      }
      const publishedFiles: Array<{ path: string; body: Blob; size: number; contentType: string }> = [];
      const mimeType = (path: string) => {
        const ext = path.split(".").pop()?.toLowerCase();
        return ({ html: "text/html", css: "text/css", js: "application/javascript", mjs: "application/javascript", cjs: "application/javascript", json: "application/json", map: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", wasm: "application/wasm", txt: "text/plain", xml: "application/xml" } as Record<string,string>)[ext ?? ""] ?? "application/octet-stream";
      };
      const walk = async (directory: string, relative = ""): Promise<void> => {
        const entries = await runtime.fs.readdir(directory);
        for (const entry of entries) {
          const name = typeof entry === "string" ? entry : String(entry);
          if (["node_modules", ".git", ".next", ".turbo", ".kilo", ".kilocode", ".config", ".supabase", ".aws", ".ssh", ".firebase", "coverage"].includes(name)) continue;
          const absolute = directory + "/" + name;
          const nextRelative = relative ? relative + "/" + name : name;
          const childEntries = await runtime.fs.readdir(absolute).catch(() => null);
          if (childEntries !== null) {
            await walk(absolute, nextRelative);
            continue;
          }
          const pathSegments = nextRelative.split("/").map(segment => segment.toLowerCase());
          const fileName = pathSegments[pathSegments.length - 1] ?? "";
          if (pathSegments.some(segment => segment === ".env" || segment.startsWith(".env.") || [".npmrc", ".netrc", ".pypirc", "id_rsa", "id_ed25519", "credentials.json", "secrets.json"].includes(segment) || (segment.startsWith("service-account") && segment.endsWith(".json"))) || ["pem", "key", "p12", "pfx", "crt", "cer", "secret"].includes(fileName.split(".").pop() ?? "")) continue;
          const bytes = nextRelative === "index.html"
            ? new TextEncoder().encode(stripVisualInspector(await runtime.fs.readFile(absolute, "utf-8")))
            : await runtime.fs.readFile(absolute);
          if (bytes.byteLength > 49_000_000) throw new Error("The file " + nextRelative + " exceeds the 49 MB publish limit.");
          const body = new Blob([bytes.slice().buffer as ArrayBuffer], { type: mimeType(nextRelative) });
          publishedFiles.push({ path: nextRelative, body, size: bytes.byteLength, contentType: mimeType(nextRelative) });
          if (publishedFiles.length > 1000) throw new Error("This release contains more than 1,000 files.");
        }
      };
      if (projectFramework === "tanstack") {
        const rootIndex = await runtime.fs.readFile(outputDirectory + "/index.html", "utf-8").then(() => true).catch(() => false);
        if (!rootIndex) {
          const shellHtml = await runtime.fs.readFile(outputDirectory + "/_shell.html", "utf-8").catch(() => "");
          if (shellHtml) await runtime.fs.writeFile(outputDirectory + "/index.html", shellHtml);
        }
      }
      if (projectFramework === "sveltekit") {
        const rootIndex = await runtime.fs.readFile(outputDirectory + "/index.html", "utf-8").then(() => true).catch(() => false);
        if (!rootIndex) {
          const fallbackHtml = await runtime.fs.readFile(outputDirectory + "/200.html", "utf-8").catch(() => "");
          if (fallbackHtml) await runtime.fs.writeFile(outputDirectory + "/index.html", fallbackHtml);
        }
      }
      await walk(outputDirectory);
      // Storage releases are nested under a per-project prefix, so rewrite
      // root-relative HTML/CSS asset references to that release directory.
      for (let index = 0; index < publishedFiles.length; index++) {
        const file = publishedFiles[index];
        if (!file) continue;
        if (file.contentType !== "text/html" && file.contentType !== "text/css") continue;
        let source = await file.body.text();
        source = source
          .replace(/((?:src|href|poster|action)\s*=\s*["'])(\/[^"']*)(["'])/gi, (match, prefix, value, suffix) => {
            const path = value.slice(1);
            return value.startsWith("//") || path.startsWith(publicReleasePath.slice(1)) ? match : prefix + "./" + path + suffix;
          })
          .replace(/(srcset\s*=\s*["'])([^"']+)(["'])/gi, (_match, prefix, value, suffix) =>
            prefix + value.split(",").map((candidate: string) => {
              const parts = candidate.trim().split(/\s+/);
              if (parts[0]?.startsWith("/") && !parts[0].startsWith("//") && !parts[0].slice(1).startsWith(publicReleasePath.slice(1))) {
                parts[0] = "./" + parts[0].slice(1);
              }
              return parts.join(" ");
            }).join(", ") + suffix
          )
          .replace(/(url\(\s*["']?)\/(?!\/)([^)"']+)/gi, (match, prefix, path) =>
            path.startsWith(publicReleasePath.slice(1)) ? match : prefix + "./" + path
          )
          .replace(/(@import\s+["'])\/(?!\/)([^"']+)/gi, (match, prefix, path) =>
            path.startsWith(publicReleasePath.slice(1)) ? match : prefix + "./" + path
          );
        if (projectFramework === "nextjs" || projectFramework === "sveltekit") {
          source = source.replace(/(href\s*=\s*["']\.\/[^"'?#]+)\/([?#]?)/gi, "$1$2");
        }
        if (file.contentType === "text/html") {
          const baseTag = '<base href="' + publicReleaseBase + '/">';
          source = source.replace(/<base\b[^>]*>/i, "");
          source = /<head\b[^>]*>/i.test(source)
            ? source.replace(/<head\b[^>]*>/i, (head) => head + baseTag)
            : "<head>" + baseTag + "</head>" + source;
        }
        publishedFiles[index] = { ...file, body: new Blob([source], { type: file.contentType }), size: new TextEncoder().encode(source).byteLength };
      }
      if (projectFramework === "nextjs" || projectFramework === "sveltekit" || projectFramework === "tanstack") {
        const existingPaths = new Set(publishedFiles.map((file) => file.path));
        const routeAliases: typeof publishedFiles = [];
        for (const file of publishedFiles) {
          if (file.contentType !== "text/html") continue;
          let aliasPath = "";
          if (file.path.endsWith("/index.html")) aliasPath = file.path.slice(0, -"/index.html".length);
          else if (file.path.endsWith(".html") && file.path !== "index.html" && file.path !== "200.html" && file.path !== "_shell.html") aliasPath = file.path.slice(0, -".html".length);
          if (aliasPath) {
            if (projectFramework === "nextjs" || projectFramework === "sveltekit") aliasPath = "index.html/" + aliasPath;
            if (!existingPaths.has(aliasPath)) {
              existingPaths.add(aliasPath);
              routeAliases.push({ ...file, path: aliasPath });
            }
          }
        }
        if (projectFramework === "sveltekit") {
          for (const file of publishedFiles) {
            if (!file.path.includes("/") || file.path === "200.html" || file.path.endsWith(".html") ||
              file.path.startsWith("_app/") || file.path.startsWith("assets/") || file.path.startsWith("static/")) continue;
            const aliasPath = "index.html/" + file.path;
            if (existingPaths.has(aliasPath)) continue;
            existingPaths.add(aliasPath);
            routeAliases.push({ ...file, path: aliasPath });
          }
        }
        if (projectFramework === "tanstack") {
          const shell = publishedFiles.find((file) => file.path === "index.html");
          if (!shell) throw new Error("TanStack Start SPA build did not produce its _shell.html application shell.");
          for (const routeFile of Object.keys(files).filter((path) => path.startsWith("src/routes/") && /\.(?:tsx?|jsx?)$/.test(path))) {
            const routeName = routeFile.replace(/^src\/routes\//, "").replace(/\.(?:tsx?|jsx?)$/, "");
            const segments = routeName.split(/[./]/).filter((part) => part && part !== "index" && part !== "__root" && !part.startsWith("_"));
            if (!segments.length || segments.some((part) => part.startsWith("$"))) continue;
            const aliasPath = "index.html/" + segments.join("/");
            if (existingPaths.has(aliasPath)) continue;
            existingPaths.add(aliasPath);
            routeAliases.push({ ...shell, path: aliasPath });
          }
        }
        publishedFiles.push(...routeAliases);
      }
      if (!publishedFiles.some(file => file.path === "index.html")) throw new Error("The static production output must contain an index.html file. Next.js needs output: 'export', SvelteKit needs a prerendered root page, and TanStack Start needs SPA mode.");
      const totalBytes = publishedFiles.reduce((total, file) => total + file.size, 0);
      if (totalBytes > 45_000_000) throw new Error("The production output exceeds the 45 MB total publish limit.");
      const slug = projectQuery.data!.project.slug || (baseProjectSlug(projectQuery.data!.project.name).slice(0, 48).replace(/-+$/,"") + "-" + projectId.slice(0, 6));
      let releaseStorage = "";
      for (let index = 0; index < publishedFiles.length; index += 3) {
        const batch = publishedFiles.slice(index, index + 3);
        const results = await Promise.allSettled(batch.map(async file => {
          const uploaded = await uploadPublishedAppFile(file, uploadBearer, projectId, releaseId, workspaceOwnerId);
          uploadedObjectIds.push(uploaded.objectId);
          if (releaseStorage && releaseStorage !== uploaded.storage) throw new Error("A release cannot mix storage providers.");
          releaseStorage = uploaded.storage;
        }));
        const failedUpload = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
        if (failedUpload) throw failedUpload.reason;
      }
      const servedDeploymentUrl = publicReleasePath + "/index.html";
      const publicUrl = window.location.origin + "/apps/" + slug;
      const { error: recordError } = await supabase.rpc("record_agent_project_deployment", {
        p_project_id: projectId, p_slug: slug, p_environment: "production", p_release_id: releaseId,
        p_deployment_url: servedDeploymentUrl, p_public_url: publicUrl, p_file_count: publishedFiles.length,
      });
      if (recordError) throw new Error("Files uploaded, but the production release could not be recorded: " + recordError.message);
      setPublishedUrl(publicUrl);
      await queryClient.invalidateQueries({ queryKey: ["agent-project-deployments", projectId] });
      toast.success("Your app is published: " + publicUrl);
    } catch (error) {
      if (uploadedObjectIds.length && uploadBearer) {
        const apiKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
        const cleanup = await Promise.allSettled(uploadedObjectIds.map((id) => fetch("/api/platform-media/" + id, {
          method: "DELETE",
          headers: { authorization: "Bearer " + uploadBearer, apikey: apiKey },
        })));
        if (cleanup.some((result) => result.status === "rejected")) console.warn("[Agent Studio] Some incomplete published files could not be cleaned up.");
      }
      toast.error(error instanceof Error ? error.message : "Could not publish this project.");
    } finally {
      releaseRuntimePublishLock?.();
      setPublishing(false);
    }
  };

  const openWorkbenchTab = async (nextTab: WorkbenchTab) => {
    if (nextTab === tab) return;
    if (nextTab === "terminal") {
      // Mount the terminal panel immediately; shell startup runs after its host exists.
      setTab("terminal");
      return;
    }
    if (nextTab === "preview") {
      const isNodeProject = ["node", "node.js", "nodejs"].includes(String(projectQuery.data?.project.framework ?? "").toLowerCase());
      if (!previewUrl && !previewHtml && !runtimeReady && (!isNodeProject || projectQuery.data?.project.published)) {
        await openPreview();
        return;
      }
      setTab("preview");
      return;
    }
    if (nextTab === "chat") {
      if (!user) return;
      setBusy(true);
      try {
        if (!projectFilesEqual(persistedFilesRef.current, files)) {
          setSaveStatus("saving");
          await saveProjectFiles(projectId, workspaceOwnerId, files);
          persistedFilesRef.current = files;
          setSaveStatus("saved");
        }
        setTab(nextTab);
      } catch (error) {
        console.error("[Agent Studio] Workspace tab switch failed:", error);
        setSaveStatus("error");
      } finally {
        setBusy(false);
      }
      return;
    }
    setTab(nextTab);
  };

  const syncTerminalFiles = async () => {
    if (!agentSandboxName || !user) return;
    setBusy(true);
    try {
      const result = await syncAgentTerminalFiles({ data: { projectId, sandboxName: agentSandboxName } });
      const savedFiles = persistedFilesRef.current ?? latestFilesRef.current;
      const safeFiles = mergeTerminalFilesWithoutClobberingEntryPoint(savedFiles, result.files);
      await saveProjectFiles(projectId, workspaceOwnerId, safeFiles);
      const syncedBinaryAssets = await loadProjectBinaryAssets(projectId, workspaceOwnerId, isCreator);
      persistedFilesRef.current = safeFiles;
      setFiles(safeFiles);
      setBinaryAssets(syncedBinaryAssets);
      setActivePath((current) => current && current in safeFiles ? current : preferredProjectPath(safeFiles));
      setSaveStatus("saved");
      toast.success("Project workspace files and " + result.binaryAssetCount + " binary assets synced to the editor.");
    } catch (error) {
      console.error("[Agent Studio] Manual InstaBox file sync failed:", error);
      const detail = error instanceof Error
        ? error.message
        : error && typeof error === "object" && "message" in error && typeof error.message === "string"
          ? error.message
          : typeof error === "string" ? error : "Unknown sync error";
      toast.error("Workspace sync failed. " + detail + " Your saved project files remain in the project storage.");
    } finally { setBusy(false); }
  };

  useEffect(() => {
    if (!agentSandboxName) return;
    let disposed = false;
    let syncing = false;
    let activitySyncTimer: number | null = null;
    let lastSyncActivityTouchAt = 0;
    const syncAgentChanges = async () => {
      const expectedHydrationKey = projectQuery.data
        ? `${projectId}:${projectQuery.data.project.updated_at}`
        : "";
      if (disposed || syncing
        || !filesReady || !terminalConnected || !expectedHydrationKey
        || hydratedFilesKey !== expectedHydrationKey || hydratedRef.current !== expectedHydrationKey) return;
      syncing = true;
      try {
        const result = await syncAgentTerminalFiles({ data: { projectId, sandboxName: agentSandboxName } });
        if (disposed) return;
        const terminalFiles = result.files;
        if (!Object.keys(terminalFiles).length) {
          console.warn("[Agent Studio] Ignoring an empty InstaBox file snapshot; saved project files are preserved.");
          return;
        }
        // Automatic sync is additive/update-only. A partially initialized or stale
        // sandbox must never delete files from the saved project. Explicit "Sync files"
        // remains the path for intentional deletions.
        const savedFiles = persistedFilesRef.current ?? latestFilesRef.current;
        const nextFiles = mergeTerminalFilesWithoutClobberingEntryPoint(savedFiles, terminalFiles);
        if (!projectFilesEqual(savedFiles, nextFiles)) {
          if (Date.now() - lastSyncActivityTouchAt > 60 * 1000) {
            lastSyncActivityTouchAt = Date.now();
            void touchAgentTerminalServer({ data: { projectId, sandboxName: agentSandboxName } })
              .catch((error) => console.warn("[Agent Studio] Could not extend active Agent session:", error));
          }
          await saveProjectFiles(projectId, workspaceOwnerId, nextFiles);
          if (disposed) return;
          persistedFilesRef.current = nextFiles;
          setFiles(nextFiles);
          setActivePath((current) => current && current in nextFiles ? current : preferredProjectPath(nextFiles));
          setSaveStatus("saved");
        }
        if (result.binaryAssetCount > 0) {
          const nextAssets = await loadProjectBinaryAssets(projectId, workspaceOwnerId, isCreator);
          if (!disposed) setBinaryAssets(nextAssets);
        }
      } catch (error) {
        if (!disposed) console.warn("[Agent Studio] Automatic project workspace sync failed:", error);
      } finally {
        syncing = false;
      }
    };
    const scheduleActivitySync = () => {
      if (activitySyncTimer !== null) window.clearTimeout(activitySyncTimer);
      activitySyncTimer = window.setTimeout(() => {
        activitySyncTimer = null;
        void syncAgentChanges();
      }, 750);
    };
    void syncAgentChanges();
    // Terminal input/output triggers a debounced sync. This slower fallback
    // catches silent background writes without repeatedly rotating port tokens.
    const syncInterval = window.setInterval(() => { void syncAgentChanges(); }, 15 * 1000);
    const onTerminalActivity = () => scheduleActivitySync();
    const onVisible = () => { if (document.visibilityState === "visible") void syncAgentChanges(); };
    window.addEventListener("expersteam-terminal-activity", onTerminalActivity);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      if (activitySyncTimer !== null) window.clearTimeout(activitySyncTimer);
      window.removeEventListener("expersteam-terminal-activity", onTerminalActivity);
      window.clearInterval(syncInterval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [agentSandboxName, filesReady, hydratedFilesKey, isCreator, projectId, projectQuery.data, terminalConnected, touchAgentTerminalServer, user?.id, workspaceOwnerId]);

  const projectLoaded = Boolean(projectQuery.data);

  // Keep one terminal emulator mounted and automatically reattach its socket
  // when Chrome suspends a background tab or the network briefly drops.
  useEffect(() => {
    if (!agentLaunchRequested || !chatTerminalHost.current || !filesReady || !projectLoaded) return;
    const terminal = new Terminal({ cursorBlink: true, cursorStyle: "block", convertEol: false, fontSize: 12, fontWeight: "500", fontWeightBold: "700", lineHeight: 1.12, letterSpacing: 0.15, fontFamily: "\"JetBrains Mono\", \"SFMono-Regular\", Consolas, monospace", scrollback: 20000, scrollSensitivity: 6, fastScrollSensitivity: 20, minimumContrastRatio: 4.5, drawBoldTextInBrightColors: true, allowTransparency: false, theme: { background: "#0B0F17", foreground: "#E5EDF9", cursor: "#60A5FA", cursorAccent: "#0B0F17", selectionBackground: "#3B82F666", black: "#111827", red: "#F87171", green: "#10B981", yellow: "#F59E0B", blue: "#3B82F6", magenta: "#60A5FA", cyan: "#38BDF8", white: "#E5EDF9", brightBlack: "#71839D", brightRed: "#FCA5A5", brightGreen: "#6EE7B7", brightYellow: "#FCD34D", brightBlue: "#93C5FD", brightMagenta: "#BFDBFE", brightCyan: "#7DD3FC", brightWhite: "#FFFFFF" } });
    terminal.attachCustomKeyEventHandler((event: KeyboardEvent) => { if (event.type !== "keydown") return true; const key = event.key.toLowerCase(); const copy = (event.ctrlKey && key === "c" && terminal.hasSelection()) || (event.ctrlKey && event.shiftKey && key === "c") || (event.ctrlKey && key === "insert"); const paste = (event.ctrlKey && key === "v") || (event.ctrlKey && event.shiftKey && key === "v") || (event.shiftKey && key === "insert"); if (copy) { const selected = terminal.getSelection(); if (selected) { if (!navigator.clipboard?.writeText) toast.error("Clipboard access is unavailable in this browser."); else void navigator.clipboard.writeText(selected).then(() => toast.success("Copied terminal selection")).catch(() => toast.error("Clipboard access was blocked by the browser.")); } return false; } if (paste) { if (!navigator.clipboard?.readText) toast.error("Clipboard access is unavailable in this browser."); else void navigator.clipboard.readText().then((value) => { if (value) terminal.paste(value); }).catch(() => toast.error("Clipboard paste was blocked. Allow clipboard access for this site.")); return false; } return true; });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(chatTerminalHost.current);
    // Support OSC 52 clipboard writes from remote CLI/TUI applications. This
    // keeps sandbox copy actions connected to the user's local browser clipboard.
    const clipboardOscSubscription = terminal.parser.registerOscHandler(52, (data) => {
      const separator = data.indexOf(";");
      if (separator < 0) return false;
      const encoded = data.slice(separator + 1);
      if (!encoded || encoded === "?" || encoded.length > 1_400_000) return false;
      try {
        const binary = atob(encoded);
        const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
        const value = new TextDecoder().decode(bytes);
        if (!navigator.clipboard?.writeText) return false;
        void navigator.clipboard.writeText(value).catch((error) => {
          console.warn("[Agent Studio] Remote CLI clipboard write was blocked by the browser.", error);
        });
        return true;
      } catch {
        return false;
      }
    });
    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;
    let heartbeatTimer: number | null = null;
    let lastActivityTouchAt = 0;
    let lastPongAt = 0;
    let retryDelay = 1000;
    let reconnectAttempts = 0;
    type AgentTerminalSession = Awaited<ReturnType<typeof startAgentTerminal>>;
    let session: AgentTerminalSession | null = null;
    let pagehideCleanupStarted = false;
    let pageExitAccessToken = "";
    const authStateSubscription = supabase.auth.onAuthStateChange((_event, authSession) => {
      // Keep the last usable JWT through SIGNED_OUT so pagehide can still request
      // cleanup during a logout/navigation transition.
      if (authSession?.access_token) pageExitAccessToken = authSession.access_token;
    }).data.subscription;
    void supabase.auth.getSession().then(({ data }) => {
      pageExitAccessToken = data.session?.access_token ?? pageExitAccessToken;
    }).catch((error) => console.warn("[Agent Studio] Could not prepare terminal page-exit authorization:", error));
    const requestPageExitCleanup = (activeSession: AgentTerminalSession) => {
      if (activeSession.provider !== "instabox" || !pageExitAccessToken) return false;
      const machineId = activeSession.sandboxName.startsWith("instabox:")
        ? activeSession.sandboxName.slice("instabox:".length)
        : "";
      if (!machineId) return false;
      void fetch("/api/agent/terminal/disconnect", {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: { Authorization: "Bearer " + pageExitAccessToken, "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, machineId }),
      }).then((response) => {
        if (!response.ok) throw new Error("Terminal cleanup returned HTTP " + response.status);
      }).catch((error) => console.warn("[Agent Studio] Keepalive terminal cleanup request failed:", error));
      return true;
    };
    const onPageHide = () => {
      if (!session || pagehideCleanupStarted) return;
      pagehideCleanupStarted = requestPageExitCleanup(session);
    };
    window.addEventListener("pagehide", onPageHide);
    let connectedBefore = false;
    let connecting = false;
    let refreshingSession = false;
    let recreatingSession = false;
    let pendingInput = "";
    let resizeSequence = 0;
    let handleInstaBoxRefreshError: ((error: unknown, failedSession: AgentTerminalSession) => Promise<void>) | null = null;
    const markTerminalActivity = () => {
      const now = Date.now();
      const activeSession = session;
      if (now - lastActivityTouchAt < 60 * 1000 || !activeSession) return;
      lastActivityTouchAt = now;
      void touchAgentTerminalServer({ data: { projectId, sandboxName: activeSession.sandboxName } })
        .catch((error) => {
          if (!disposed) console.warn("[Agent Studio] Could not record active Agent terminal usage:", error);
        });
    };
    window.addEventListener("expersteam-terminal-activity", markTerminalActivity);
    // Keep every PTY output frame on xterm's byte-stream path. Never decode
    // each WebSocket frame independently: UTF-8 and terminal control sequences
    // may be split across frames and must be parsed incrementally by xterm.
    const queueTerminalOutput = (chunk: Uint8Array) => {
      if (chunk.byteLength === 0 || disposed) return;
      const byteLength = chunk.byteLength;
      terminal.write(chunk, () => {
        // Acknowledge only after xterm has parsed the bytes, applying backpressure
        // to the remote PTY instead of allowing unbounded browser write queues.
        if (socket?.readyState === WebSocket.OPEN) {
          try { socket.send("\0" + JSON.stringify({ type: "ack", bytes: byteLength })); } catch { /* reconnect handles a dropped ACK */ }
        }
      });
    };
    const fitTerminal = () => {
      const host = chatTerminalHost.current;
      if (disposed || !host || host.clientWidth <= 0 || host.clientHeight <= 0) return;
      try {
        fit.fit();
        const size = { cols: terminal.cols, rows: terminal.rows };
        if (size.cols > 0 && size.rows > 0 && socket?.readyState === WebSocket.OPEN) {
          socket.send("\0" + JSON.stringify({ type: "resize", ...size, sequence: ++resizeSequence }));
        }
      } catch (error) {
        console.debug("[Agent Studio] Terminal fit deferred until its panel is visible.", error);
      }
    };
    chatTerminalRef.current = terminal;
    terminal.reset();
    terminal.clear();
    terminal.writeln("\x1b[90mPreparing Expert Agent session…\x1b[0m");

    const scheduleTerminalReconnect = () => {
      const activeSession = session;
      if (disposed || recreatingSession || !activeSession) return;
      if (reconnectAttempts >= 20) {
        setTerminalError(true);
        terminal.writeln("\r\n\x1b[31mTerminal could not reconnect after several attempts. Reopen the project or check your workspace connection.\x1b[0m");
        return;
      }
      if (retryTimer !== null || refreshingSession) return;
      const delay = retryDelay;
      reconnectAttempts += 1;
      retryDelay = Math.min(15000, retryDelay * 1.7);
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (disposed || session !== activeSession || refreshingSession) return;
        refreshingSession = true;
        void refreshAgentTerminal({ data: { projectId, sandboxName: activeSession.sandboxName } })
          .then((refreshed) => {
            if (!disposed && session === activeSession) {
              activeSession.url = refreshed.url;
              if ("token" in refreshed && typeof refreshed.token === "string") activeSession.token = refreshed.token;
              connectSocket();
            }
          })
          .catch((error) => {
            if (disposed || session !== activeSession) return;
            console.warn("[Agent Studio] " + activeSession.provider + " reconnect attempt failed:", error);
            void handleInstaBoxRefreshError?.(error, activeSession);
          })
          .finally(() => { refreshingSession = false; });
      }, delay);
    };

    const connectSocket = () => {
      const activeSession = session;
      if (disposed || !activeSession || connecting || socket?.readyState === WebSocket.OPEN || socket?.readyState === WebSocket.CONNECTING) return;
      connecting = true;
      try {
        setAgentLaunchProgress((current) => connectedBefore ? current : Math.max(current, 88));
        setAgentLaunchStage(connectedBefore ? "RECONNECTING" : "4/5 · CONNECT");
        const nextSocket = new WebSocket(activeSession.url, activeSession.token);
        socket = nextSocket;
        nextSocket.binaryType = "arraybuffer";
        nextSocket.onopen = () => {
          connecting = false;
          if (disposed || session !== activeSession) { nextSocket.close(); return; }
          retryDelay = 1000;
          reconnectAttempts = 0;
          startSocketHeartbeat();
          setTerminalConnected(true);
          setTerminalError(false);
          setAgentLaunchProgress(100);
          setAgentLaunchStage("5/5 · READY");
          if (!connectedBefore) terminal.writeln("\r\n\x1b[90mConnected · " + (activeSession.cli === "opencode" ? "Expert Agent" : "Aider") + " · project workspace" + "\x1b[0m");
          connectedBefore = true;
          if (pendingInput) {
            try { nextSocket.send(pendingInput); pendingInput = ""; }
            catch { forceSocketReconnect(); return; }
          }
          // Keep the current panel layout; only fit the PTY without animation.
          fitTerminal();
        };
        nextSocket.onmessage = (event) => {
          if (disposed || session !== activeSession || socket !== nextSocket) return;
          if (typeof event.data === "string") {
            if (event.data.startsWith("\0")) {
              try {
                const control = JSON.parse(event.data.slice(1)) as { type?: string };
                if (control.type === "pong") lastPongAt = Date.now();
                else if (control.type === "resize-ack") {
                  const applied = control as { cols?: number; rows?: number };
                  if (applied.cols !== terminal.cols || applied.rows !== terminal.rows) fitTerminal();
                }
              } catch { /* Ignore malformed terminal control frames. */ }
              return;
            }
            // Control frames are text; terminal output is normalized to UTF-8
            // bytes before entering xterm's incremental parser.
            queueTerminalOutput(new TextEncoder().encode(event.data));
            window.dispatchEvent(new Event("expersteam-terminal-activity"));
          } else if (event.data instanceof ArrayBuffer) {
            queueTerminalOutput(new Uint8Array(event.data));
            window.dispatchEvent(new Event("expersteam-terminal-activity"));
          } else if (event.data instanceof Blob) {
            // binaryType is arraybuffer; retain a safe fallback for browser implementations
            // that still deliver Blob frames, without decoding each frame independently.
            void event.data.arrayBuffer().then((value) => {
              if (!disposed) {
                queueTerminalOutput(new Uint8Array(value));
                window.dispatchEvent(new Event("expersteam-terminal-activity"));
              }
            });
          }
        };
        nextSocket.onerror = () => {
          if (disposed || session !== activeSession || socket !== nextSocket) return;
          setTerminalConnected(false);
          // Ensure a failed WebSocket handshake reaches onclose and schedules recovery.
          try { nextSocket.close(); } catch { /* The browser may already have closed it. */ }
        };
        nextSocket.onclose = () => {
          const wasCurrentSocket = socket === nextSocket;
          connecting = false;
          if (wasCurrentSocket) socket = null;
          if (wasCurrentSocket) lastPongAt = 0;
          if (!wasCurrentSocket) return;
          setTerminalConnected(false);
          setTerminalError(false);
          if (disposed || session !== activeSession) return;
          scheduleTerminalReconnect();
        };
      } catch (error) {
        connecting = false;
        if (!disposed) setTerminalConnected(false);
      }
    };

    const forceSocketReconnect = () => {
      if (disposed || !socket) return;
      const staleSocket = socket;
      socket = null;
      connecting = false;
      lastPongAt = 0;
      try { staleSocket.close(4000, "Terminal heartbeat expired"); } catch { /* The stale socket may already be closing. */ }
      scheduleTerminalReconnect();
    };
    const writeAgentTerminalInput = (value: string) => {
      if (disposed || !value) return;
      if (socket?.readyState === WebSocket.OPEN) {
        try { socket.send(value); }
        catch {
          pendingInput = (pendingInput + getReconnectSafeTerminalInput(value)).slice(-262144);
          forceSocketReconnect();
        }
      } else {
        pendingInput = (pendingInput + getReconnectSafeTerminalInput(value)).slice(-262144);
        if (socket?.readyState === WebSocket.OPEN) forceSocketReconnect();
        else if (!connecting && retryTimer === null) scheduleTerminalReconnect();
      }
    };
    chatTerminalInputRef.current = writeAgentTerminalInput;


    const startSocketHeartbeat = () => {
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      lastPongAt = Date.now();
      heartbeatTimer = window.setInterval(() => {
        const activeSocket = socket;
        if (disposed || activeSocket?.readyState !== WebSocket.OPEN) return;
        try {
          activeSocket.send("\0" + JSON.stringify({ type: "ping", nonce: Date.now() }));
        } catch {
          forceSocketReconnect();
        }
      }, 20000);
    };

    handleInstaBoxRefreshError = async (error, failedSession) => {
      if (disposed || session !== failedSession) return;
      const message = error instanceof Error ? error.message : String(error);
      const missingSession = /instabox terminal session is unavailable|Daytona terminal workspace could not be found|saved Daytona workspace could not be found|connected Daytona terminal workspace could not be found|machine.{0,80}(not found|does not exist)|\b404\b/i.test(message);
      if (missingSession) {
        if (recreatingSession) return;
        recreatingSession = true;
        if (retryTimer !== null) window.clearTimeout(retryTimer);
        retryTimer = null;
        const staleSocket = socket;
        socket = null;
        connecting = false;
        pendingInput = "";
        try { staleSocket?.close(); } catch { /* missing workspace may already have closed it */ }
        terminal.writeln("\r\n\x1b[33mThe project workspace is unavailable. Reconnecting…\x1b[0m");
        let replacement: AgentTerminalSession | null = null;
        try {
          replacement = await startAgentTerminal({
            data: { projectId, username: profile?.username || "ExpertsTeam", cli: failedSession.cli, provider: failedSession.provider === "daytona" ? "daytona" : failedSession.provider === "codespaces" ? "codespaces" : "instabox" },
          });
          if (disposed) return;
          session = replacement;
          setSelectedAgentProvider(replacement.provider === "daytona" ? "daytona" : replacement.provider === "codespaces" ? "codespaces" : "instabox");
          setAgentSandboxName(replacement.sandboxName);
          reconnectAttempts = 0;
          retryDelay = 1000;
          connectedBefore = false;
          setTerminalConnected(false);
          setTerminalError(false);
        } catch (restartError) {
          if (!disposed) {
            setTerminalConnected(false);
            setTerminalError(true);
            terminal.writeln("\r\n\x1b[31mCould not restore the project terminal: " + (restartError instanceof Error ? restartError.message : String(restartError)) + "\x1b[0m");
          }
        } finally {
          recreatingSession = false;
        }
        if (!disposed && replacement) connectSocket();
        return;
      }

      if (/region.{0,80}(not available|unavailable)|no default region|default region.{0,40}(missing|not set)|depleted credits|organization is suspended|insufficient credits|quota exceeded|401|unauthorized|invalid.*api.?key/i.test(message)) {
        setTerminalConnected(false);
        setTerminalError(true);
        terminal.writeln("\r\n\x1b[31mThis terminal session cannot be restored because workspace authorization is unavailable: " + message + "\x1b[0m");
        return;
      }
      scheduleTerminalReconnect();
    };

    terminal.onData((rawValue) => {
      const value = normalizeTerminalInput(rawValue);
      if (socket?.readyState === WebSocket.OPEN) {
        try { socket.send(value); }
        catch {
          pendingInput = (pendingInput + getReconnectSafeTerminalInput(value)).slice(-262144);
          forceSocketReconnect();
        }
      } else {
        pendingInput = (pendingInput + getReconnectSafeTerminalInput(value)).slice(-262144);
        if (socket?.readyState === WebSocket.OPEN) forceSocketReconnect();
        else if (!connecting && retryTimer === null) scheduleTerminalReconnect();
      }
      window.dispatchEvent(new Event("expersteam-terminal-activity"));
    });
    terminal.onResize(({ cols, rows }) => {
      if (socket?.readyState === WebSocket.OPEN) socket.send("\0" + JSON.stringify({ type: "resize", cols, rows, sequence: ++resizeSequence }));
    });

    const onVisible = () => {
      if (document.visibilityState !== "visible" || disposed) return;
      window.requestAnimationFrame(fitTerminal);
      const activeSession = session;
      // A healthy socket stays put: visibility changes must not refresh the
      // provider session or create another connection.
      if (activeSession
        && socket?.readyState !== WebSocket.OPEN
        && socket?.readyState !== WebSocket.CONNECTING
        && !connecting
        && retryTimer === null
        && !refreshingSession) {
        scheduleTerminalReconnect();
      }

    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);

    void (async () => {
      // Flush the exact editor snapshot before the server creates a terminal.
      // Autosave is debounced, so launching immediately after project hydration
      // can otherwise race the first save and make the server see an empty tree.
      setAgentLaunchProgress(12);
      setAgentLaunchStage("1/5 · PREP");
      const editorFiles = latestFilesRef.current;
      // Prefer the live editor buffer, but recover from the already-hydrated
      // query snapshot if React has not yet reflected that tree in the ref.
      const startupFiles = Object.keys(editorFiles).length
        ? editorFiles
        : projectQuery.data?.files ?? {};
      if (!Object.keys(startupFiles).length) {
        throw new Error("This project has no source files yet. Create or generate project files before launching the coding agent.");
      }
      setAgentLaunchProgress(25);
      setAgentLaunchStage("2/5 · SAVE");
      await saveProjectFiles(projectId, workspaceOwnerId, startupFiles);
      persistedFilesRef.current = startupFiles;
      setSaveStatus("saved");
      setAgentLaunchProgress(38);
      setAgentLaunchStage("3/5 · MACHINE");
      const startedSession = await startAgentTerminal({
        data: { projectId, username: profile?.username || "ExpertsTeam", provider: selectedAgentProvider },
      });
      if (disposed) {
        // The user may leave while InstaBox is still provisioning. Delete the
        // sandbox as soon as the server returns its session identity.
        if (!requestPageExitCleanup(startedSession)) {
          void stopAgentTerminalServer({ data: { projectId, sandboxName: startedSession.sandboxName } })
            .catch((error) => console.warn("[Agent Studio] Late terminal startup cleanup failed:", error));
        }
        return;
      }
      session = startedSession;
      setSelectedAgentProvider(startedSession.provider === "daytona" ? "daytona" : startedSession.provider === "codespaces" ? "codespaces" : "instabox");
      setAgentLaunchProgress(82);
      setAgentLaunchStage("4/5 · CONNECT");
      setAgentSandboxName(startedSession.sandboxName);
      connectSocket();
    })().catch((error) => {
      connecting = false;
      setTerminalConnected(false);
      setTerminalError(true);
      setAgentLaunchStage("FAILED");
      if (!disposed) terminal.writeln("\r\n\x1b[31m" + (error instanceof Error ? error.message : "Could not launch Expert Agent.") + "\x1b[0m");
    });

    let fitFrame = 0;
    const observer = new ResizeObserver(() => {
      if (fitFrame || disposed) return;
      fitFrame = window.requestAnimationFrame(() => {
        fitFrame = 0;
        const host = chatTerminalHost.current;
        if (!disposed && host && host.clientWidth > 0 && host.clientHeight > 0) {
          fitTerminal();
        }
      });
    });
    observer.observe(chatTerminalHost.current);
    void document.fonts?.ready.then(() => { if (!disposed) fitTerminal(); });
    return () => {
      disposed = true;
      if (chatTerminalInputRef.current === writeAgentTerminalInput) chatTerminalInputRef.current = null;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
      window.removeEventListener("pagehide", onPageHide);
      authStateSubscription.unsubscribe();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      window.removeEventListener("expersteam-terminal-activity", markTerminalActivity);
      observer.disconnect();
      if (fitFrame) window.cancelAnimationFrame(fitFrame);
      socket?.close();
      if (session?.sandboxName && !pagehideCleanupStarted) {
        void stopAgentTerminalServer({ data: { projectId, sandboxName: session.sandboxName } })
          .catch((error) => console.warn("[Agent Studio] Temporary InstaBox machine cleanup failed:", error));
      }
      clipboardOscSubscription.dispose();
      terminalSessionRef.current = null;
      chatTerminalRef.current = null;
      setTerminalConnected(false);
      terminal.dispose();
    };
  }, [projectId, profile?.username, filesReady, projectLoaded, agentLaunchRequested, selectedAgentProvider, stopAgentTerminalServer, touchAgentTerminalServer, workspaceOwnerId, isCreator]);

  // Keep the browser shell alive while switching between Preview, Code and Terminal.
  useEffect(() => () => {
    browserTerminalDisposeRef.current?.();
    browserTerminalDisposeRef.current = null;
    browserTerminalStartedRef.current = false;
  }, [projectId]);

  useEffect(() => {
    // Start once on first entry. The host stays mounted while hidden so the
    // shell and its command process survive tab changes.
    if (tab !== "terminal" || !browserTerminalHost.current || browserTerminalStartedRef.current) return;
    // Dispose a renderer whose shell exited or whose startup failed before retrying.
    browserTerminalDisposeRef.current?.();
    browserTerminalStartedRef.current = true;
    const terminal = new Terminal({ cursorBlink: true, convertEol: true, fontSize: 12, lineHeight: 1.12, fontFamily: "\"JetBrains Mono\", \"SFMono-Regular\", Consolas, monospace", theme: { background: "#0B0F17", foreground: "#E2E8F0", cursor: "#60A5FA", cursorAccent: "#0B0F17", selectionBackground: "#3B82F666", black: "#111827", red: "#F87171", green: "#10B981", yellow: "#F59E0B", blue: "#3B82F6", magenta: "#60A5FA", cyan: "#38BDF8", white: "#E2E8F0", brightBlack: "#64748B", brightRed: "#FCA5A5", brightGreen: "#6EE7B7", brightYellow: "#FCD34D", brightBlue: "#93C5FD", brightMagenta: "#BFDBFE", brightCyan: "#7DD3FC", brightWhite: "#F8FAFC" } });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(browserTerminalHost.current);
    fit.fit();
    let disposed = false;
    let destroySession: (() => void) | null = null;
    // Write terminal output immediately so local PTY echo is not gated on a
    // future animation frame. xterm handles asynchronous parsing internally.
    // Forward PTY frames directly to xterm. xterm already serializes its
    // asynchronous parser queue; an extra timer adds visible latency and can
    // leave interactive CLI redraws waiting behind a later input frame.
    const queueTerminalOutput = (chunk: string) => {
      if (!chunk || disposed) return;
      terminal.write(chunk);
    };
    browserTerminalRef.current = terminal;
    terminal.writeln("\x1b[90mStarting project terminal…\x1b[0m");
    void (async () => {
      // Keep the terminal tab visible while the selected project is synchronized.
      const runtime = await getBrowserRuntime();
      await syncBrowserProject(projectId, withVisualInspector({ ...latestFilesRef.current, ...latestBinaryAssetsRef.current }));
      if (disposed) return;
      const session = await openIndependentBrowserTerminal(
        queueTerminalOutput,
        { cols: terminal.cols, rows: terminal.rows },
        runtime.workdir,
      );
      if (disposed) { session.destroy(); return; }
      terminalSessionRef.current = session;
      destroySession = session.destroy;
      terminal.onData(session.write);
      terminal.onResize(session.resize);
      terminal.writeln("\r\n\x1b[90mProject terminal connected.\x1b[0m");
      void session.exit.then((code) => {
        if (disposed) return;
        terminal.writeln("\r\n\x1b[90mProject shell exited (code " + code + "). Switch away and reopen Terminal to start a fresh shell.\x1b[0m");
        browserTerminalStartedRef.current = false;
        terminalSessionRef.current = null;
      });
    })().catch((error) => {
      if (!disposed) {
        terminal.writeln("\r\n\x1b[31m" + (error instanceof Error ? error.message : "Could not start terminal.") + "\x1b[0m");
        browserTerminalStartedRef.current = false;
      }
    });
    let fitFrame = 0;
    const observer = new ResizeObserver(() => {
      if (fitFrame || disposed) return;
      fitFrame = window.requestAnimationFrame(() => {
        fitFrame = 0;
        const host = browserTerminalHost.current;
        if (!disposed && host && host.clientWidth > 0 && host.clientHeight > 0) {
          try { fit.fit(); } catch (error) { console.debug("[Agent Studio] Browser terminal resize skipped.", error); }
        }
      });
    });
    observer.observe(browserTerminalHost.current);
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      if (fitFrame) window.cancelAnimationFrame(fitFrame);
      destroySession?.();
      destroySession = null;
      terminalSessionRef.current = null;
      browserTerminalRef.current = null;
      terminal.dispose();
      browserTerminalStartedRef.current = false;
      browserTerminalDisposeRef.current = null;
    };
    browserTerminalDisposeRef.current = dispose;
  }, [projectId, filesReady, tab]);

  if (authLoading) return <main className="grid h-screen place-items-center bg-[#0B0F17] text-sm text-[#94A3B8]">Restoring your session…</main>;
  if (!user) return <main className="grid h-screen place-items-center bg-[#0B0F17] text-[#CBD5E1]"><a href="/auth" className="underline">Sign in to open this project</a></main>;
  if (projectQuery.isLoading) return <main className="grid h-screen place-items-center bg-[#0B0F17] text-sm text-[#94A3B8]">Opening your Studio workspace…</main>;
  if (projectQuery.isError || !projectQuery.data) return <main className="grid h-screen place-items-center bg-[#0B0F17] px-6 text-center text-sm text-rose-300">{(projectQuery.error as Error)?.message ?? "Project unavailable"}</main>;

  return (
    <main className="devstudio-workspace relative isolate flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-[#0B0F17] text-[#E2E8F0]" style={{ backgroundImage: "linear-gradient(180deg, rgba(3,7,15,.70), rgba(3,7,15,.88)), var(--et-site-background-image, url('/experts-team-background.svg?v=20261205-1'))", backgroundSize: "cover", backgroundPosition: "center", backgroundRepeat: "no-repeat" }}>
      {showPlansModal && <div className="fixed inset-0 z-[170] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="studio-plans-title" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowPlansModal(false); }}><section className="w-full max-w-3xl overflow-hidden rounded-2xl border border-[#26364D] bg-[#0B1220] shadow-2xl"><header className="flex items-center justify-between border-b border-white/10 px-5 py-4"><div><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#60A5FA]">DevStudio</p><h2 id="studio-plans-title" className="mt-1 text-lg font-semibold text-white">Choose your plan</h2><p className="mt-1 text-xs text-[#94A3B8]">Your balance: {profile?.ai_credits ?? 0} credits</p></div><button type="button" onClick={() => setShowPlansModal(false)} aria-label="Close plans" className="rounded-lg border border-white/10 p-2 text-[#94A3B8] hover:bg-white/5 hover:text-white"><X size={17}/></button></header><div className="grid gap-3 p-4 sm:grid-cols-3"><div className="flex flex-col rounded-xl border border-white/10 bg-[#101827] p-4"><p className="text-xs font-semibold text-[#94A3B8]">FREE</p><p className="mt-3 text-3xl font-bold text-white">$0</p><p className="mt-1 text-[11px] text-[#94A3B8]">Forever · 100 credits</p><p className="mt-3 flex-1 text-xs leading-5 text-[#94A3B8]">Start building at no cost.</p><a href="/devstudio/pricing" className="mt-4 rounded-lg border border-white/15 px-3 py-2 text-center text-xs font-semibold text-white hover:bg-white/5">Plan details</a></div><div className="flex flex-col rounded-xl border border-[#3B82F6]/50 bg-[#122039] p-4"><p className="text-xs font-semibold text-[#93C5FD]">STARTER</p><p className="mt-3 text-3xl font-bold text-white">500 RWF</p><p className="mt-1 text-[11px] text-[#94A3B8]">25,000 credits · 30 days</p><p className="mt-3 flex-1 text-xs leading-5 text-[#94A3B8]">More room for bigger builds.</p><StudioPlanCheckoutButton planCode="starter" className="mt-4 w-full">Choose Starter</StudioPlanCheckoutButton></div><div className="flex flex-col rounded-xl border border-white/10 bg-[#101827] p-4"><p className="text-xs font-semibold text-[#C4B5FD]">PRO</p><p className="mt-3 text-3xl font-bold text-white">1,000 RWF</p><p className="mt-1 text-[11px] text-[#94A3B8]">100,000 credits · 30 days</p><p className="mt-3 flex-1 text-xs leading-5 text-[#94A3B8]">Best for frequent building.</p><StudioPlanCheckoutButton planCode="pro" className="mt-4 w-full">Choose Pro</StudioPlanCheckoutButton></div></div><p className="px-5 pb-4 text-[10px] leading-4 text-[#64748B]">Plans do not auto-renew. Checkout confirms payment before credits are added.</p></section></div>}
      {showConnectionsCenter && <div className="fixed inset-0 z-[150] bg-black/60 backdrop-blur-[2px]" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowConnectionsCenter(false); }}>
        <aside role="dialog" aria-modal="true" aria-labelledby="devstudio-connections-title" className="absolute inset-y-0 right-0 flex w-full max-w-[min(520px,94vw)] flex-col overflow-hidden border-l border-[#26364D] bg-[#0B0F17] shadow-2xl">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#1E293B] px-5 py-4"><div><p className="text-[10px] font-semibold uppercase tracking-[.18em] text-[#60A5FA]">DevStudio workspace</p><h2 id="devstudio-connections-title" className="mt-1 text-lg font-semibold text-white">Connections</h2><p className="mt-1 text-xs text-[#94A3B8]">Connect the services this project uses.</p></div><button type="button" aria-label="Close connections" onClick={() => setShowConnectionsCenter(false)} className="rounded-lg border border-[#26364D] p-2 text-[#CBD5E1] hover:bg-white/5"><X size={16}/></button></div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4"><PluginCenterPanel projectId={projectId}/></div>
        </aside>
      </div>}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-[#1E293B] bg-[#111827] px-2 lg:hidden">
        <button type="button" onClick={() => setMobilePane("chat")} className={`flex-1 rounded-md px-3 py-2 text-[11px] font-medium ${mobilePane === "chat" ? "bg-[#1E293B] text-[#93C5FD]" : "text-[#94A3B8]"}`}>CLI Workspace</button>
        <button type="button" onClick={() => setMobilePane("workbench")} className={`flex-1 rounded-md px-3 py-2 text-[11px] font-medium ${mobilePane === "workbench" ? "bg-[#1E293B] text-[#93C5FD]" : "text-[#94A3B8]"}`}>Preview · Code · Terminal</button>
      </div>
      <div className="flex min-h-[68px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] bg-[#111827] px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <strong className="max-w-[260px] truncate text-[13px] font-semibold text-[#F1F5F9]" title={projectQuery.data.project.name}>{projectQuery.data.project.name}</strong>
          <span className={`rounded-lg border px-3 py-2 text-[11px] font-medium ${!filesReady ? "border-[#26364D] bg-[#0B0F17] text-[#94A3B8]" : saveStatus === "error" ? "border-rose-500/30 bg-rose-500/10 text-rose-300" : saveStatus === "saving" ? "border-[#26364D] bg-[#0B0F17] text-[#CBD5E1]" : "border-[#10B981]/30 bg-[#10B981]/10 text-[#6EE7B7]"}`}>{!filesReady ? "Loading files…" : saveStatus === "error" ? "Save failed" : saveStatus === "saving" ? "Saving…" : "✓ All changes saved"}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setShowPlansModal(true)} aria-label={`View plans · ${profile?.ai_credits ?? 0} credits available`} className="inline-flex h-11 items-center rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-3.5 text-[12px] font-semibold text-[#F59E0B] transition hover:bg-[#F59E0B]/15">⚡ {profile?.ai_credits ?? 0} Credits</button>
          <button type="button" onClick={()=>setShowConnectionsCenter(true)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#26364D] bg-[#0B0F17] px-3.5 text-[12px] font-medium text-[#CBD5E1] transition hover:border-[#3B82F6]/50 hover:text-white"><PlugZap size={15}/> Connections</button>
          <button type="button" onClick={()=>setWorkspaceModal("db")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#26364D] bg-[#0B0F17] px-3.5 text-[12px] font-medium text-[#CBD5E1] transition hover:border-[#3B82F6]/50 hover:text-white"><Database size={15}/> DB &amp; Auth</button>
          <button type="button" onClick={()=>setWorkspaceModal("github")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#26364D] bg-[#0B0F17] px-3.5 text-[12px] font-medium text-[#CBD5E1] transition hover:border-[#3B82F6]/50 hover:text-white"><Github size={15}/> GitHub</button>
          <button type="button" onClick={()=>setWorkspaceModal("deploy")} className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#2563EB] px-4 text-[12px] font-semibold text-white shadow-lg shadow-blue-950/25 transition hover:bg-[#3B82F6]"><Upload size={15}/> Deploy</button>
          <Button type="button" onClick={() => void openPreview()} disabled={busy || previewBooting} className="h-11 gap-2 rounded-xl bg-[#10B981] px-4 text-[12px] font-semibold text-[#052E24] hover:bg-[#34D399]"><Play size={15}/> Run preview</Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <WorkspaceControls projectId={projectId} userId={workspaceOwnerId} files={files} onRestore={async (next) => { await saveProjectFiles(projectId, workspaceOwnerId, next); persistedFilesRef.current = next; setFiles(next); setActivePath(preferredProjectPath(next)); if (runtimeActiveRef.current) await syncBrowserProject(projectId, withVisualInspector({ ...next, ...binaryAssets })); setSaveStatus("saved"); }} onSave={async () => { if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current); saveTimerRef.current = null; if (!projectFilesEqual(persistedFilesRef.current, files)) { setSaveStatus("saving"); await saveProjectFiles(projectId, workspaceOwnerId, files); persistedFilesRef.current = files; } setSaveStatus("saved"); }} onReload={async () => {
          const [next, assets] = await Promise.all([loadProjectFiles(projectId), loadProjectBinaryAssets(projectId, workspaceOwnerId)]);
          setFiles(next);
          persistedFilesRef.current = next;
          setBinaryAssets(assets);
          setActivePath(preferredProjectPath(next));
          const isNodeProject = ["node", "node.js", "nodejs"].includes(String(projectQuery.data?.project.framework ?? "").toLowerCase());
          if (!isNodeProject) {
            await syncBrowserProject(projectId, withVisualInspector({ ...next, ...assets }));
            runtimeActiveRef.current = true;
            setRuntimeReady(true);
          } else {
            if (runtimeActiveRef.current) await syncBrowserProject(projectId, withVisualInspector({ ...next, ...assets }));
            if (projectQuery.data?.project.published) {
              const deployment = await deployNodeProject({ data: { projectId } });
              setPreviewUrl(deployment.deploymentUrl);
              setPublishedUrl(new URL("/apps/" + deployment.slug, window.location.origin).toString());
            }
          }
          setSaveStatus("saved");
        }} onPublish={() => void publishProject()} publishing={publishing} publishedUrl={publishedUrl} onFocusChat={() => { setMobilePane("chat"); chatTerminalHost.current?.scrollIntoView({ block: "nearest" }); }} modal={workspaceModal} onModalChange={setWorkspaceModal}/>
        <aside ref={chatTerminalPanel} style={{ width: chatPanelWidth }} className={`${mobilePane === "chat" ? "flex" : "hidden"} min-w-0 max-w-[34vw] shrink-0 flex-col border-r border-[#1E293B] bg-[#0B0F17] max-lg:!w-full max-lg:!max-w-full lg:min-w-[300px] lg:flex`}>
          <>
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#1E293B] px-3">
            <span className="text-[13px] font-semibold tracking-tight text-[#F1F5F9]"><TerminalSquare size={14} className="mr-2 inline text-[#60A5FA]"/> CLI Workspace</span>
            <div className="flex items-center gap-2">
              {agentLaunchRequested && <button type="button" onClick={() => void stopAgentRuntime()} className="rounded-md border border-rose-500/30 px-2 py-1 text-[10px] font-semibold text-rose-300 transition hover:bg-rose-500/10">{selectedAgentProvider === "daytona" ? "Disconnect & delete" : "Disconnect"}</button>}
              <span className={`rounded-full border px-2 py-1 text-[9px] ${terminalConnected ? "border-[#10B981]/25 bg-[#10B981]/10 text-[#6EE7B7]" : terminalError ? "border-rose-500/25 bg-rose-500/10 text-rose-300" : "border-[#1E293B] bg-[#0B0F17] text-[#94A3B8]"}`}>{terminalConnected ? "Connected" : terminalError ? "Unavailable" : agentLaunchRequested ? "Starting" : "Not launched"}</span>
            </div>
          </div>
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/[0.06] px-3 text-[10px] text-[#94A3B8]">
            <span>{selectedAgentProvider === "codespaces" ? "GitHub Codespaces · persistent private runtime" : selectedAgentProvider === "daytona" ? "Shared Daytona workspace · temporary session" : "InstaBox machine · disposable session"}</span>
            {agentSandboxName && <button type="button" onClick={() => void syncTerminalFiles()} disabled={busy} className="rounded border border-white/10 px-2 py-1 text-[10px] text-[#CBD5E1] hover:border-blue-400/40 disabled:opacity-50">Sync files</button>}
          </div>
          {!agentLaunchRequested ? <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <div className="mx-auto flex max-w-xl flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3"><div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#60A5FA]"><TerminalSquare size={20}/></div><div><p className="text-sm font-semibold text-[#E2E8F0]">Choose a runtime</p><p className="mt-1 text-[11px] text-[#94A3B8]">Launch your coding agent.</p></div></div>
                <a href="/devstudio/connections" className="shrink-0 text-[10px] font-medium text-[#93C5FD] underline underline-offset-2">Setup guides</a>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[#26364D] bg-[#111827] p-3">
                  <div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold text-[#E2E8F0]">InstaBox</p><span className={instaboxConnected ? "rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] text-emerald-300" : "rounded-full bg-white/5 px-2 py-0.5 text-[9px] text-[#94A3B8]"}>{instaboxConnected ? "Connected" : "Not connected"}</span></div>
                  <p className="mt-1 min-h-[36px] text-[10px] leading-4 text-[#94A3B8]">Disposable CLI workspace.</p>
                  {instaboxConnected ? <button type="button" disabled={!filesReady} onClick={() => launchAgentWithProvider("instabox")} className="mt-3 w-full rounded-lg bg-[#3B82F6] px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-50">{filesReady ? "Launch" : "Loading project…"}</button> : <button type="button" onClick={() => void connectInstaBox()} className="mt-3 w-full rounded-lg border border-[#334155] px-3 py-2 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#3B82F6]/50">Connect InstaBox</button>}
                </div>
                <div className="rounded-xl border border-[#26364D] bg-[#111827] p-3">
                  <div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold text-[#E2E8F0]">Daytona · shared temporary runtime</p><span className={daytonaConnected ? "rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] text-emerald-300" : "rounded-full bg-white/5 px-2 py-0.5 text-[9px] text-[#94A3B8]"}>{daytonaConnected ? (providerConnectionsQuery.data?.daytona?.managed ? "Shared and ready" : "Connected") : "Temporarily unavailable"}</span></div>
                  <p className="mt-1 min-h-[36px] text-[10px] leading-4 text-[#94A3B8]">Shared API · isolated sandbox · auto-delete.</p>
                  {daytonaConnected ? <div className="mt-3 flex gap-2"><button type="button" disabled={!filesReady} onClick={() => launchAgentWithProvider("daytona")} className="w-full rounded-lg bg-[#3B82F6] px-2 py-2 text-[10px] font-semibold text-white disabled:opacity-50">{filesReady ? "Launch" : "Loading project…"}</button></div> : <p className="mt-3 rounded-lg border border-amber-400/20 bg-amber-400/5 px-3 py-2 text-[10px] leading-4 text-amber-200">{providerConnectionsQuery.data?.daytonaError || "Shared Daytona is not configured on the server yet. Ask the site administrator to configure the server API key."}</p>}
                </div>
              </div>
              <section className="rounded-xl border border-[#26364D] bg-[#0F1724] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs font-semibold text-[#E2E8F0]">Database · Upstash Redis</p><p className="mt-1 text-[10px] text-[#94A3B8]">Optional storage · not a terminal runtime.</p></div><a href="/devstudio/connections" className="text-[10px] font-medium text-[#93C5FD] underline underline-offset-2">Setup guide</a></div>
                  <div className="mt-2 flex items-center justify-between gap-2"><span className={upstashConnected ? "rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] text-emerald-300" : "rounded-full bg-white/5 px-2 py-0.5 text-[9px] text-[#94A3B8]"}>{upstashConnected ? "Connected" : "Optional storage"}</span><a href="https://console.upstash.com/redis" target="_blank" rel="noreferrer" className="text-[10px] font-medium text-[#93C5FD] underline underline-offset-2">Open Upstash</a></div>
                  {upstashConnected ? <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><span className="truncate text-[10px] text-[#94A3B8]">{providerConnectionsQuery.data?.upstash?.endpoint_host}</span><div className="flex gap-1"><button type="button" onClick={() => void attachUpstashToCurrentProject()} className="rounded-lg bg-[#3B82F6] px-2 py-2 text-[10px] font-semibold text-white">Add to project</button><button type="button" onClick={() => void detachUpstashFromCurrentProject()} className="rounded-lg border border-white/10 px-2 py-2 text-[10px] text-[#94A3B8]">Remove from project</button><button type="button" onClick={() => void disconnectProviderConnection("upstash")} className="rounded-lg border border-white/10 px-2 py-2 text-[10px] text-[#94A3B8]">Disconnect</button></div></div> : <div className="mt-3 space-y-2"><input type="url" value={upstashRestUrl} onChange={(event) => setUpstashRestUrl(event.target.value)} placeholder="Paste Upstash REST API URL" aria-label="Upstash REST API URL" className="h-9 w-full rounded-md border border-[#334155] bg-[#0B0F17] px-2 text-[10px] text-white outline-none focus:border-[#3B82F6]"/><input type="password" autoComplete="new-password" value={upstashRestToken} onChange={(event) => setUpstashRestToken(event.target.value)} placeholder="Upstash REST token" aria-label="Upstash REST token" className="h-9 w-full rounded-md border border-[#334155] bg-[#0B0F17] px-2 text-[10px] text-white outline-none focus:border-[#3B82F6]"/><button type="button" disabled={!upstashRestUrl.trim() || !upstashRestToken.trim() || savingConnection === "upstash"} onClick={() => void saveUpstashConnection()} className="w-full rounded-lg border border-[#334155] px-3 py-2 text-[11px] font-semibold text-[#CBD5E1] disabled:opacity-50">{savingConnection === "upstash" ? "Testing Redis…" : "Connect"}</button></div>}
              </section>
                <div className="hidden">
                  <div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold text-[#E2E8F0]">GitHub Codespaces</p><span className={githubConnection ? "rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] text-emerald-300" : "rounded-full bg-white/5 px-2 py-0.5 text-[9px] text-[#94A3B8]"}>{githubConnection ? "GitHub connected" : "Connect GitHub"}</span></div>
                  <p className="mt-1 min-h-[36px] text-[10px] leading-4 text-[#94A3B8]">Uses your GitHub Codespaces allowance and billing as the execution host. Your Expert Agent fork runs headlessly; its API port stays private, while the terminal bridge is origin-locked and token-authenticated. The CLI opens in this existing DevStudio terminal, not a VS Code web editor or separate chat GUI. Project changes sync through the linked GitHub branch.</p>
                  {codespaceInfoQuery.data?.codespace && !githubConnection ? <div className="mt-3 space-y-2"><p className="text-[10px] leading-4 text-amber-200">GitHub is disconnected. Reconnect to manage this Codespace and use the headless Expert Agent runtime.</p><button type="button" onClick={() => void connectGitHub()} className="w-full rounded-lg border border-[#334155] px-3 py-2 text-[11px] font-semibold text-[#CBD5E1]">Reconnect GitHub</button></div> : !githubConnection ? <button type="button" onClick={() => void connectGitHub()} className="mt-3 w-full rounded-lg border border-[#334155] px-3 py-2 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#3B82F6]/50">Connect GitHub</button> : !codespaceInfoQuery.data?.repository ? <div className="mt-3 space-y-2"><button type="button" onClick={() => setWorkspaceModal("github")} className="w-full rounded-lg border border-[#334155] px-3 py-2 text-[11px] font-semibold text-[#CBD5E1]">Link project repository</button><button type="button" onClick={() => void connectGitHub()} className="w-full text-[10px] text-[#94A3B8] underline">Reauthorize GitHub with Codespaces access</button></div> : <div className="mt-3 space-y-2"><div className="flex items-center justify-between gap-2"><span className="truncate text-[10px] text-[#94A3B8]">{codespaceInfoQuery.data.codespace?.repo_full_name || codespaceInfoQuery.data.repository.fullName} · {codespaceInfoQuery.data.codespace?.branch_name || codespaceInfoQuery.data.repository.branch}</span><button type="button" onClick={() => setWorkspaceModal("github")} className="shrink-0 text-[10px] text-[#94A3B8] underline">Change</button></div>{codespaceInfoQuery.data.codespace ? <><div className="flex items-center justify-between gap-2"><span className="text-[10px] text-[#94A3B8]">State: {codespaceInfoQuery.data.codespace.state}</span><span className="text-[9px] text-[#64748B]">{codespaceInfoQuery.data.codespace.machine_type || "Default machine"}</span></div><div className="flex gap-2">{codespaceInfoQuery.data.codespace.runtime_version >= 3 && codespaceInfoQuery.data.codespace.runtime_bootstrap_ready && codespaceInfoQuery.data.codespace.state === "Available" ? <><button type="button" onClick={() => launchAgentWithProvider("codespaces")} className="flex-1 rounded-lg bg-[#3B82F6] px-2 py-2 text-center text-[10px] font-semibold text-white">Open CLI terminal</button><button type="button" disabled={Boolean(codespaceBusy)} onClick={() => void resumeGitHubCodespace()} className="rounded-lg border border-white/10 px-2 py-2 text-[10px] text-[#CBD5E1] disabled:opacity-50">{codespaceBusy === "create" ? "Resuming…" : "Resume"}</button></> : codespaceInfoQuery.data.codespace.runtime_version >= 2 ? <button type="button" disabled={Boolean(codespaceBusy)} onClick={() => void resumeGitHubCodespace()} className="flex-1 rounded-lg border border-white/10 px-2 py-2 text-center text-[10px] font-semibold text-[#CBD5E1] disabled:opacity-50">{codespaceBusy === "create" ? "Starting runtime…" : codespaceInfoQuery.data.codespace.runtime_version === 2 && codespaceInfoQuery.data.codespace.state === "Available" ? "Restart to finish setup" : "Resume headless runtime"}</button> : <button type="button" disabled={Boolean(codespaceBusy)} onClick={() => void launchGitHubCodespace()} className="flex-1 rounded-lg bg-[#3B82F6] px-2 py-2 text-center text-[10px] font-semibold text-white disabled:opacity-50">{codespaceBusy === "sync" ? "Preparing upgrade…" : codespaceBusy === "create" ? "Upgrading…" : "Upgrade to headless Expert Agent"}</button>}<button type="button" disabled={Boolean(codespaceBusy)} onClick={() => void stopGitHubCodespaceSession()} className="rounded-lg border border-white/10 px-2 py-2 text-[10px] text-[#CBD5E1] disabled:opacity-50">{codespaceBusy === "stop" ? "Stopping…" : "Stop"}</button></div>{codespaceInfoQuery.data.codespace.runtime_version < 2 && <p className="text-[9px] leading-4 text-amber-200">This Codespace uses the older runtime. Upgrade creates the headless Expert Agent server and terminal bridge on a new branch, preserving the previous workspace for recovery.</p>}{!confirmDeleteCodespace ? <button type="button" disabled={Boolean(codespaceBusy)} onClick={() => setConfirmDeleteCodespace(true)} className="w-full text-[10px] text-[#94A3B8] underline disabled:opacity-50">Delete Codespace</button> : <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-2"><p className="text-[10px] leading-4 text-[#CBD5E1]">Delete this cloud workspace? Uncommitted changes will be lost. Its GitHub branch will remain.</p><div className="mt-2 flex gap-2"><button type="button" onClick={() => setConfirmDeleteCodespace(false)} className="flex-1 rounded-md border border-white/10 px-2 py-1.5 text-[10px] text-[#94A3B8]">Cancel</button><button type="button" disabled={Boolean(codespaceBusy)} onClick={() => void deleteGitHubCodespaceSession()} className="flex-1 rounded-md bg-red-500/80 px-2 py-1.5 text-[10px] font-semibold text-white disabled:opacity-50">{codespaceBusy === "delete" ? "Deleting…" : "Confirm delete"}</button></div></div>}</> : <button type="button" disabled={Boolean(codespaceBusy)} onClick={() => void launchGitHubCodespace()} className="w-full rounded-lg bg-[#3B82F6] px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-50">{codespaceBusy === "sync" ? "Preparing project…" : codespaceBusy === "create" ? "Starting Expert Agent…"  : "Start Expert Agent in DevStudio"}</button>}<button type="button" onClick={() => void connectGitHub()} className="w-full text-[10px] text-[#94A3B8] underline">Refresh GitHub permissions</button></div>}
                </div>
              </div>
              
              <p className="text-center text-[10px] leading-4 text-[#64748B]">Provider keys are verified on the server and stored encrypted. They are never written to browser storage or project files. Project source remains saved in DevStudio.</p>
            </div>
          </div> : <div ref={chatTerminalHost} className="expert-terminal-host relative min-h-0 flex-1 overflow-hidden p-0 [&_.xterm]:p-2">{!terminalConnected && !terminalError && <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#080D16]/95 p-6 backdrop-blur-sm"><div className="w-full max-w-sm rounded-2xl border border-[#26364D] bg-[linear-gradient(145deg,#121C2B_0%,#0D1420_58%,#0B111B_100%)] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.48)]"><div className="flex items-center gap-2"><span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#60A5FA] opacity-40 motion-reduce:animate-none"/><span className="relative inline-flex h-2 w-2 rounded-full bg-[#60A5FA]"/></span><span className="text-[9px] font-semibold uppercase tracking-[0.2em] text-[#7FADEB]">EXPERT AGENT · STARTING</span></div><div className="mt-6 flex items-center gap-5"><div className="relative h-[76px] w-[76px] shrink-0" role="progressbar" aria-label="Expert Agent launch progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={agentLaunchProgress}><div className="absolute inset-[-4px] rounded-full border border-[#3B82F6]/20 border-t-[#60A5FA] animate-spin motion-reduce:animate-none"/><div className="absolute inset-0 rounded-full p-[5px]" style={{background: "conic-gradient(#60A5FA " + agentLaunchProgress + "%, #243247 0)"}}><div className="flex h-full w-full items-center justify-center rounded-full border border-[#33465F] bg-[#0D1522]"><span className="text-base font-semibold tabular-nums tracking-tight text-[#EAF3FF]">{agentLaunchProgress}<span className="text-[9px] text-[#8FA6C4]">%</span></span></div></div><span className="absolute right-[1px] top-[8px] h-1.5 w-1.5 rounded-full bg-[#93C5FD] shadow-[0_0_10px_#60A5FA]"/></div><div className="min-w-0 flex-1"><p className="text-sm font-semibold tracking-tight text-[#F1F5F9]">Preparing Expert Agent</p><p className="mt-1 text-[11px] leading-5 text-[#91A2B8]">Connecting your project terminal…</p></div></div><div className="mt-6 border-t border-white/[0.07] pt-4"><div className="flex items-center justify-between gap-3"><span className="min-w-0 truncate text-[10px] font-semibold uppercase tracking-[0.12em] text-[#B8C8DC]">{agentLaunchStage}</span><span className="shrink-0 font-mono text-[10px] tabular-nums text-[#71839B]">{Math.floor(terminalStartupSeconds / 60)}:{String(terminalStartupSeconds % 60).padStart(2, "0")} elapsed</span></div><div className="mt-3 flex items-center gap-1.5" aria-hidden="true"><span className="h-1 flex-1 rounded-full bg-[#60A5FA]"/><span className={agentLaunchProgress >= 25 ? "h-1 flex-1 rounded-full bg-[#60A5FA]" : "h-1 flex-1 rounded-full bg-[#26364D]"}/><span className={agentLaunchProgress >= 50 ? "h-1 flex-1 rounded-full bg-[#60A5FA]" : "h-1 flex-1 rounded-full bg-[#26364D]"}/><span className={agentLaunchProgress >= 75 ? "h-1 flex-1 rounded-full bg-[#60A5FA]" : "h-1 flex-1 rounded-full bg-[#26364D]"}/><span className={agentLaunchProgress >= 100 ? "h-1 flex-1 rounded-full bg-[#60A5FA]" : "h-1 flex-1 rounded-full bg-[#26364D]"}/></div><p className="mt-3 text-[10px] leading-4 text-[#71839B]">Each phase is confirmed by the runtime. The session opens when the terminal handshake completes.</p></div></div></div>}</div>}
          </>
        </aside>
        <div role="separator" aria-orientation="vertical" aria-label="Resize CLI and workbench panels" className="hidden w-1 shrink-0 cursor-col-resize bg-[#1E293B]/50 transition-colors hover:bg-[#3B82F6] lg:block" onPointerDown={(event) => { const panel = chatTerminalPanel.current; const liveWidth = panel?.getBoundingClientRect().width ?? chatPanelWidth; if (panel) { panel.style.width = liveWidth + "px"; setChatPanelWidth(liveWidth); } setIsResizingPanels(true); chatResizeStart.current = { x: event.clientX, width: liveWidth }; event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={(event) => { if (!chatResizeStart.current) return; const maxWidth = Math.max(300, Math.floor(window.innerWidth * 0.34)); setChatPanelWidth(Math.max(300, Math.min(maxWidth, chatResizeStart.current.width + event.clientX - chatResizeStart.current.x))); }} onPointerUp={() => { chatResizeStart.current = null; manualChatWidthRef.current = true; try { window.localStorage.setItem("experts-studio-chat-width-manual:" + projectId, String(chatPanelWidth)); } catch { /* storage may be unavailable */ } setIsResizingPanels(false); }} onPointerCancel={() => { chatResizeStart.current = null; setIsResizingPanels(false); }} />
        <section className={`${mobilePane === "workbench" ? "flex" : "hidden"} min-h-0 min-w-0 flex-1 flex-col bg-[#0B0F17] lg:flex`}>
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-[#1E293B] bg-[#111827] px-3">
            <div className="flex h-full items-stretch gap-1">
              {([{id:"preview",label:"Preview",icon:Eye},{id:"code",label:"Code",icon:Code2},{id:"terminal",label:"Terminal",icon:TerminalSquare}] as const).map((item) => { const Icon=item.icon; return <button key={item.id} type="button" onClick={() => void openWorkbenchTab(item.id)} className={`inline-flex items-center gap-2 border-b-2 px-3 text-[11px] transition ${tab===item.id?"border-[#3B82F6] text-[#93C5FD]":"border-transparent text-[#94A3B8] hover:text-[#E2E8F0]"}`}><Icon size={13}/>{item.label}</button>; })}
            </div>
            <div className="flex items-center gap-2">
              {tab === "terminal" && <span className="hidden text-[10px] text-[#94A3B8] sm:inline">Project terminal · separate from Expert Agent</span>}
              {tab === "code" && <span className="hidden text-[10px] text-[#94A3B8] sm:inline">{paths.length} project files</span>}
            </div>
          </div>
          <div className={`${tab === "preview" ? "flex" : "hidden"} ${isResizingPanels ? "pointer-events-none" : ""} min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden`}><BoltPreviewPanel
            previewUrl={previewUrl}
            previewHtml={previewHtml}
            previewPorts={previewPorts}
            selectedPreviewPort={selectedPreviewPort}
            runtimeOutput={runtimeOutput}
            previewDiagnostics={previewDiagnostics}
            onClearPreviewDiagnostics={() => { clearBrowserPreviewDiagnostics(projectId); setPreviewDiagnostics([]); }}
            canSendToAgent={terminalConnected}
            onSendToAgent={sendPreviewDiagnosticToAgent}
            busy={busy}
            booting={previewBooting}
            canRun={filesReady}
            visualEdit={previewVisualEdit}
            onToggleVisualEdit={setPreviewVisualEdit}
            onElementSelected={(details) => { toast.info("Element selected in preview: " + details.slice(0, 180) + ". Ask Expert Agent to make the change."); }}
            onStart={() => void openPreview()}
            onSelectPort={(port) => {
              const selected = previewPorts.find((item) => item.port === port);
              if (selected) {
                setSelectedPreviewPort(port);
                setPreviewUrl(selected.url);
              }
            }}
          /></div>
          {tab === "code" && <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1">
              <aside style={{ width: explorerPanelWidth }} className="flex min-w-[160px] max-w-[400px] shrink-0 flex-col border-r border-[#1E293B] bg-[#111827] max-sm:w-[150px]">
                <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/[0.06] px-3"><span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#94A3B8]">Files</span><span className="text-[10px] text-[#94A3B8]">{paths.length}</span></div>
                <div className="min-h-0 flex-1 overflow-y-auto p-2"><div className="flex items-center justify-between px-1 pb-2"><span className="text-[10px] text-[#64748B]">Project files</span><button type="button" title="New file" aria-label="New file" onClick={() => setShowNewFile((value) => !value)} className="grid h-7 w-7 place-items-center rounded text-[#94A3B8] hover:bg-white/[0.07] hover:text-white"><FilePlus2 size={14}/></button></div>{showNewFile && <form className="mb-2 flex gap-1" onSubmit={(event) => { event.preventDefault(); createEditorFile(); }}><input autoFocus value={newFileName} onChange={(event) => setNewFileName(event.target.value)} placeholder="src/components/New.tsx" className="h-8 min-w-0 flex-1 rounded border border-[#1E293B] bg-[#0B0F17] px-2 text-[10px] text-white outline-none focus:border-[#3B82F6]"/><button type="submit" disabled={!newFileName.trim()} className="grid h-8 w-8 shrink-0 place-items-center rounded bg-[#3B82F6] text-white disabled:opacity-40"><FilePlus2 size={13}/></button></form>}<BoltFileTree paths={paths} selectedPath={activePath} onSelect={openEditorFile}/></div>
              </aside>
              <div role="separator" aria-orientation="vertical" aria-label="Resize file explorer and editor" className="w-1 shrink-0 cursor-col-resize bg-[#1E293B]/50 transition-colors hover:bg-[#3B82F6]" onPointerDown={(event) => { setIsResizingPanels(true); explorerResizeStart.current = { x: event.clientX, width: explorerPanelWidth }; event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={(event) => { if (!explorerResizeStart.current) return; setExplorerPanelWidth(Math.max(160, Math.min(400, explorerResizeStart.current.width + event.clientX - explorerResizeStart.current.x))); }} onPointerUp={() => { explorerResizeStart.current = null; setIsResizingPanels(false); }} onPointerCancel={() => { explorerResizeStart.current = null; setIsResizingPanels(false); }} />
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#111827] px-3"><span className="flex min-w-0 items-center gap-2 truncate text-[11px] text-[#CBD5E1]">{activePath ? <><FileCode2 size={13} className="shrink-0 text-[#60A5FA]"/><span className="truncate">{activePath}</span></> : "Select a file"}</span><div className="flex items-center gap-3">{saveStatus !== "saved" && <span className={`flex items-center gap-1.5 text-[10px] ${saveStatus === "error" ? "text-rose-300" : "text-[#CBD5E1]"}`}><Save size={11}/>{saveStatus === "saving" ? "Saving…" : saveStatus === "loading" ? "Loading…" : "Save failed"}</span>}{activePath && <button type="button" title="Delete current file" aria-label="Delete current file" onClick={deleteEditorFile} className="rounded p-1 text-[#94A3B8] hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-30"><Trash2 size={13}/></button>}</div></div>
                <div className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-white/[0.07] bg-[#111827]">{openPaths.map((path) => <div key={path} className={`group flex shrink-0 items-center border-r border-white/[0.06] ${activePath === path ? "border-t-2 border-t-[#3B82F6] bg-[#0B0F17]" : "border-t-2 border-t-transparent"}`}><button type="button" onClick={() => setActivePath(path)} className={`max-w-48 truncate px-3 text-[10px] ${activePath === path ? "text-[#E2E8F0]" : "text-[#94A3B8] hover:text-white"}`}>{path.split("/").pop()}</button><button type="button" aria-label={"Close " + path} onClick={() => closeEditorTab(path)} className="mr-1 rounded p-1 text-[#64748B] opacity-0 hover:bg-white/10 hover:text-white group-hover:opacity-100 focus:opacity-100"><X size={11}/></button></div>)}</div>
                {activePath ? <div className="min-h-0 flex-1 overflow-hidden"><MonacoEditor value={activeContent} filePath={activePath} editable onChange={(value) => setFiles((current) => ({ ...current, [activePath]: value }))} className="h-full min-h-0" fallback={<CodeMirror value={activeContent} height="100%" theme={oneDark} extensions={[editorLanguage(activePath), expertsEditorTheme]} onChange={(value) => setFiles((current) => ({ ...current, [activePath]: value }))} basicSetup={{ lineNumbers:true, foldGutter:true, highlightActiveLine:true, highlightActiveLineGutter:true, bracketMatching:true, closeBrackets:true, autocompletion:true, indentOnInput:true }} />}/></div> : <div className="grid flex-1 place-items-center text-[11px] text-[#94A3B8]">Select a file from the explorer or create a new file.</div>}
              </div>
            </div>
          </div>}
          <div className={`${tab === "terminal" ? "flex" : "hidden"} min-h-0 flex-1 flex-col bg-[#0B0F17]`}>
            <div ref={browserTerminalHost} className="expert-terminal-host min-h-0 flex-1 overflow-hidden p-0 [&_.xterm]:p-2" aria-label="Project terminal" />
          </div>
        </section>
      </div>
    </main>
  );
}