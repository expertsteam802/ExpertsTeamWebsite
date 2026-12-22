/* eslint-disable no-control-regex */
import { WebContainer, configureAPIKey, type FileSystemTree, type WebContainerProcess } from "@webcontainer/api";
import { normalizeWebContainerPreviewMessage, type BrowserPreviewDiagnostic } from "./preview-diagnostics";

export type BrowserPreviewPort = { port: number; url: string; ready: boolean };

interface RuntimeState {
  bootPromise: Promise<WebContainer> | null;
  activeProjectId: string | null;
  activePaths: Set<string>;
  lastSyncedFiles: Map<string, string | Uint8Array>;
  devProcess: WebContainerProcess | null;
  installProcess: WebContainerProcess | null;
  shellProcess: WebContainerProcess | null;
  syncQueue: Promise<void>;
  publishLocked: boolean;
  pendingSync: { projectId: string; files: BrowserProjectFiles } | null;
  apiKeyConfigured: boolean;
  previewPortUnsubscribe: (() => void) | null;
  installedDependencySignature: string | null;
  releaseBrowserLock: (() => void) | null;
  runtimeErrorUnsubscribe: (() => void) | null;
  previewMessageUnsubscribe: (() => void) | null;
  previewDiagnostics: BrowserPreviewDiagnostic[];
  previewDiagnosticListeners: Set<(diagnostic: BrowserPreviewDiagnostic) => void>;
  previewStartPromise: Promise<{ url: string; runtime: WebContainer; ports: BrowserPreviewPort[] }> | null;
  cancelPreviewStart: ((error: Error) => void) | null;
  previewProjectId: string | null;
  previewGeneration: number;
  previewResult: { url: string; runtime: WebContainer; ports: BrowserPreviewPort[] } | null;
}

const createRuntimeState = (): RuntimeState => ({
  bootPromise: null,
  activeProjectId: null,
  activePaths: new Set<string>(),
  lastSyncedFiles: new Map<string, string | Uint8Array>(),
  devProcess: null,
  installProcess: null,
  shellProcess: null,
  syncQueue: Promise.resolve(),
  publishLocked: false,
  pendingSync: null,
  apiKeyConfigured: false,
  previewPortUnsubscribe: null,
  installedDependencySignature: null,
  releaseBrowserLock: null,
  runtimeErrorUnsubscribe: null,
  previewMessageUnsubscribe: null,
  previewDiagnostics: [],
  previewDiagnosticListeners: new Set(),
  previewStartPromise: null,
  cancelPreviewStart: null,
  previewProjectId: null,
  previewGeneration: 0,
  previewResult: null,
});

type RuntimeWindow = Window & {
  __expertsTeamWebContainerRuntime?: RuntimeState;
  __expertsTeamWebContainerInstance?: WebContainer | undefined;
  __expertsTeamWebContainerBootPromise?: Promise<WebContainer> | undefined;
  __expertsTeamWebContainerPagehideBound?: boolean;
};

const runtimeWindow = typeof window === "undefined" ? null : (window as RuntimeWindow);
const runtimeState: RuntimeState =
  runtimeWindow?.__expertsTeamWebContainerRuntime ??
  import.meta.hot?.data.expertsTeamRuntime ??
  createRuntimeState();

// Older hot-reloaded tabs may retain a runtime object created before preview
// generations were introduced. Normalize it before any preview lifecycle call.
if (!Number.isSafeInteger(runtimeState.previewGeneration)) runtimeState.previewGeneration = 0;
if (!Array.isArray(runtimeState.previewDiagnostics)) runtimeState.previewDiagnostics = [];
if (!(runtimeState.previewDiagnosticListeners instanceof Set)) runtimeState.previewDiagnosticListeners = new Set();
if (typeof runtimeState.previewMessageUnsubscribe !== "function") runtimeState.previewMessageUnsubscribe = null;

if (runtimeWindow) runtimeWindow.__expertsTeamWebContainerRuntime = runtimeState;
if (import.meta.hot) import.meta.hot.data.expertsTeamRuntime = runtimeState;

// Explicitly tear down the browser runtime before a real page unload. The
// WebContainer worker/service-worker can otherwise outlive the JavaScript
// reference during a hard refresh and make the next boot report "already booted".
if (runtimeWindow && !runtimeWindow.__expertsTeamWebContainerPagehideBound) {
  runtimeWindow.__expertsTeamWebContainerPagehideBound = true;
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) resetBrowserRuntime();
  });
}

const STALE_RUNTIME_RELOAD_KEY = "expertsteam:webcontainer:stale-runtime-reload";

function isLostRuntimeReference(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /unable to create more instances|only one webcontainer|already.*booted/i.test(message);
}

/**
 * WebContainers are singleton-per-page. If a hot reload or interrupted
 * navigation loses the JS instance reference while the worker remains alive,
 * boot() cannot attach to that orphan. Perform one guarded full-page reload
 * automatically; this resets the page/worker boundary without touching saved
 * project files. The guard prevents an infinite reload loop if the browser
 * itself cannot reset the worker.
 */
function recoverLostRuntimeReference(error: unknown): Promise<never> | null {
  if (!isLostRuntimeReference(error) || !runtimeWindow) return null;
  try {
    if (window.sessionStorage.getItem(STALE_RUNTIME_RELOAD_KEY) === "1") return null;
    window.sessionStorage.setItem(STALE_RUNTIME_RELOAD_KEY, "1");
    console.warn("[Agent Studio] Recovering an orphaned WebContainer by reloading this tab once.");
    window.location.reload();
    return new Promise<never>(() => {});
  } catch (storageError) {
    console.warn("[Agent Studio] Could not start automatic WebContainer recovery:", storageError);
    return null;
  }
}

function explainBootFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (isLostRuntimeReference(error)) {
    return new Error(
      "The browser runtime could not recover after its automatic reset. Close any other ExpertsTeam tab currently running Preview, then press Run again. Your saved project files are safe.",
    );
  }
  if (/service.?worker|storage|cookie|partition|securityerror|not allowed/i.test(message)) {
    return new Error("This browser blocked a Service Worker or isolated-storage request required by WebContainers. The runtime cannot override browser privacy protections. Your project files remain safely saved in Supabase; try again in a supported browser profile.");
  }
  return error instanceof Error ? error : new Error(message);
}

export function getBrowserPreviewDiagnostics(projectId: string): BrowserPreviewDiagnostic[] {
  return runtimeState.previewDiagnostics.filter((diagnostic) => diagnostic.projectId === projectId);
}

export function subscribeBrowserPreviewDiagnostics(
  listener: (diagnostic: BrowserPreviewDiagnostic) => void,
): () => void {
  runtimeState.previewDiagnosticListeners.add(listener);
  return () => runtimeState.previewDiagnosticListeners.delete(listener);
}

export function clearBrowserPreviewDiagnostics(projectId: string): void {
  runtimeState.previewDiagnostics = runtimeState.previewDiagnostics.filter((diagnostic) => diagnostic.projectId !== projectId);
}

export function resetBrowserRuntime() {
  runtimeState.cancelPreviewStart?.(new Error("The browser runtime was reset. Start Preview again."));
  runtimeState.cancelPreviewStart = null;
  const instance = runtimeWindow?.__expertsTeamWebContainerInstance;
  runtimeState.runtimeErrorUnsubscribe?.();
  runtimeState.runtimeErrorUnsubscribe = null;
  runtimeState.previewMessageUnsubscribe?.();
  runtimeState.previewMessageUnsubscribe = null;
  runtimeState.previewDiagnostics = [];
  runtimeState.previewPortUnsubscribe?.();
  runtimeState.previewPortUnsubscribe = null;
  runtimeState.devProcess?.kill();
  runtimeState.installProcess?.kill();
  runtimeState.shellProcess?.kill();
  runtimeState.devProcess = null;
  runtimeState.installProcess = null;
  runtimeState.shellProcess = null;
  const runtimeWithShell = runtimeState as RuntimeState & { independentShell?: { process?: WebContainerProcess; closed?: boolean } | null };
  runtimeWithShell.independentShell?.process?.kill();
  if (runtimeWithShell.independentShell) runtimeWithShell.independentShell.closed = true;
  runtimeWithShell.independentShell = null;
  if (instance) {
    try { instance.teardown(); } catch (error) {
      console.warn("[Agent Studio] WebContainer teardown reported an error:", error);
    }
  }
  if (runtimeWindow) {
    runtimeWindow.__expertsTeamWebContainerInstance = undefined;
    runtimeWindow.__expertsTeamWebContainerBootPromise = undefined;
  }
  runtimeState.bootPromise = null;
  runtimeState.activeProjectId = null;
  runtimeState.activePaths.clear();
  runtimeState.lastSyncedFiles.clear();
  runtimeState.syncQueue = Promise.resolve();
  runtimeState.publishLocked = false;
  runtimeState.pendingSync = null;
  runtimeState.installedDependencySignature = null;
  runtimeState.previewStartPromise = null;
  runtimeState.previewProjectId = null;
  runtimeState.previewGeneration += 1;
  runtimeState.previewResult = null;
  runtimeState.releaseBrowserLock?.();
  runtimeState.releaseBrowserLock = null;
}

export function getBrowserRuntime() {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("The browser runtime can only start in a browser tab."));
  }
  if (!window.isSecureContext) {
    return Promise.reject(new Error("Browser preview requires a secure HTTPS connection."));
  }
  if (!("serviceWorker" in navigator)) {
    return Promise.reject(new Error("This browser does not support Service Workers required by WebContainers."));
  }
  if (!("SharedArrayBuffer" in window) || !window.crossOriginIsolated) {
    return Promise.reject(new Error("Agent Studio's required preview-isolation headers are not active on this response. Preview startup was stopped safely; your project files are unchanged."));
  }
  if (runtimeWindow?.__expertsTeamWebContainerInstance) {
    return Promise.resolve(runtimeWindow.__expertsTeamWebContainerInstance);
  }
  const sharedBootPromise = runtimeWindow?.__expertsTeamWebContainerBootPromise ?? runtimeState.bootPromise;
  if (sharedBootPromise) return sharedBootPromise;

  if (!runtimeState.apiKeyConfigured) {
    const apiKey = import.meta.env.VITE_WEBCONTAINER_API_KEY;
    if (apiKey) configureAPIKey(apiKey);
    runtimeState.apiKeyConfigured = true;
  }

  // Store the boot lock directly on window as well as the HMR state. This
  // prevents duplicate boots if Vite loads this module through separate chunks
  // or replaces the module while the asynchronous boot is still in flight.
  const bootOptions = {
    workdirName: "experts-project",
    coep: "credentialless" as const,
    forwardPreviewErrors: true,
  };

  // WebContainer instances are exclusive across tabs for the same origin.
  // Hold a Web Lock for the lifetime of this tab's runtime so another
  // ExpertsTeam tab fails with a clear message instead of attempting a second boot.
  const bootWithBrowserLock = (): Promise<WebContainer> => {
    if (!navigator.locks?.request) return WebContainer.boot(bootOptions);

    return new Promise<WebContainer>((resolve, reject) => {
      let settled = false;
      let releaseLock!: () => void;
      const lockLifetime = new Promise<void>((resolve) => { releaseLock = resolve; });

      navigator.locks
        .request("expertsteam-webcontainer-runtime", { mode: "exclusive", ifAvailable: true }, async (lock) => {
          if (!lock) {
            settled = true;
            reject(new Error(
              "A WebContainer is already active in another ExpertsTeam tab. Return to that tab or close it before starting a preview here. Your saved project files are safe.",
            ));
            return;
          }

          try {
            const instance = await WebContainer.boot(bootOptions);
            runtimeState.releaseBrowserLock = releaseLock;
            settled = true;
            resolve(instance);
            // Keep the exclusive lock until this browser tab is closed.
            await lockLifetime;
          } catch (error) {
            // Release the exclusive Web Lock when boot fails. Without this,
            // the lock callback remains pending forever and later retries in
            // this tab can be rejected as if another runtime were active.
            releaseLock();
            settled = true;
            reject(error);
          }
        })
        .catch((error) => {
          if (!settled) reject(error);
        });
    });
  };

  const bootPromise = bootWithBrowserLock().then((instance) => {
    if (runtimeWindow) runtimeWindow.__expertsTeamWebContainerInstance = instance;
    try { window.sessionStorage.removeItem(STALE_RUNTIME_RELOAD_KEY); } catch { /* storage may be restricted */ }
    runtimeState.runtimeErrorUnsubscribe?.();
    runtimeState.runtimeErrorUnsubscribe = instance.on("error", ({ message }) => {
      if (/unreachable|worker.*(?:closed|terminated)|runtime.*(?:crash|unreachable)|webassembly.*(?:memory|unreachable)/i.test(message)) {
        console.error("[Agent Studio] WebContainer runtime became unusable; resetting it:", message);
        resetBrowserRuntime();
      }
    });
    runtimeState.previewMessageUnsubscribe?.();
    runtimeState.previewMessageUnsubscribe = instance.on("preview-message", (message) => {
      const diagnostic = normalizeWebContainerPreviewMessage(message, runtimeState.activeProjectId ?? "");
      if (!diagnostic) return;
      const previous = runtimeState.previewDiagnostics[runtimeState.previewDiagnostics.length - 1];
      if (previous
        && previous.projectId === diagnostic.projectId
        && previous.kind === diagnostic.kind
        && previous.pathname === diagnostic.pathname
        && previous.message === diagnostic.message
        && diagnostic.timestamp - previous.timestamp < 1500) return;
      runtimeState.previewDiagnostics = [...runtimeState.previewDiagnostics, diagnostic].slice(-40);
      for (const listener of runtimeState.previewDiagnosticListeners) {
        try { listener(diagnostic); } catch (error) {
          console.warn("[Agent Studio] Preview diagnostic listener failed:", error);
        }
      }
    });
    return instance;
  }).catch((error) => {
    const recovery = recoverLostRuntimeReference(error);
    if (recovery) return recovery;
    if (runtimeWindow?.__expertsTeamWebContainerBootPromise === bootPromise) {
      runtimeWindow.__expertsTeamWebContainerBootPromise = undefined;
    }
    if (runtimeState.bootPromise === bootPromise) runtimeState.bootPromise = null;
    throw explainBootFailure(error);
  });

  runtimeState.bootPromise = bootPromise;
  if (runtimeWindow) runtimeWindow.__expertsTeamWebContainerBootPromise = bootPromise;
  return bootPromise;
}

function normalizePath(path: string) {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  if (!parts.length || parts.some((part) => part === "." || part === "..")) {
    throw new Error("The project contains an invalid file path: " + path);
  }
  return parts.join("/");
}

type BrowserProjectFiles = Record<string, string | Uint8Array>;

function toFileTree(files: BrowserProjectFiles): FileSystemTree {
  const tree: FileSystemTree = {};
  for (const [rawPath, contents] of Object.entries(files)) {
    const parts = normalizePath(rawPath).split("/");
    let cursor = tree;
    for (const part of parts.slice(0, -1)) {
      const existing = cursor[part];
      if (!existing) cursor[part] = { directory: {} };
      const node = cursor[part];
      if (!node) throw new Error("Could not create a project directory: " + part);
      if (!("directory" in node)) throw new Error("A project file conflicts with a directory: " + rawPath);
      cursor = node.directory;
    }
    const fileName = parts.at(-1);
    if (!fileName) throw new Error("The project contains an invalid file path: " + rawPath);
    cursor[fileName] = { file: { contents } };
  }
  return tree;
}

async function clearRuntimeFiles() {
  const runtime = await getBrowserRuntime();
  await runtime.fs.mkdir(runtime.workdir, { recursive: true });
  const entries = await runtime.fs.readdir(runtime.workdir);
  await Promise.all(entries.map(async (entry) => {
    const name = typeof entry === "string" ? entry : String(entry);
    await runtime.fs.rm(runtime.workdir + "/" + name, { recursive: true, force: true });
  }));
}

async function runInBatches<T>(
  items: T[],
  batchSize: number,
  task: (item: T) => Promise<unknown>,
): Promise<void> {
  for (let offset = 0; offset < items.length; offset += batchSize) {
    await Promise.all(items.slice(offset, offset + batchSize).map(task));
  }
}

export async function beginBrowserProjectPublish() {
  // Drain every earlier sync before freezing the filesystem. While this lease
  // is held, later editor/asset/terminal sync requests are coalesced and replayed
  // only after the production build and release walker have finished.
  await runtimeState.syncQueue.catch(() => undefined);
  runtimeState.publishLocked = true;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    runtimeState.publishLocked = false;
    const pending = runtimeState.pendingSync;
    runtimeState.pendingSync = null;
    if (pending) {
      void syncBrowserProject(pending.projectId, pending.files).catch((error) => {
        console.warn("[Agent Studio] Deferred runtime sync failed after publishing:", error);
      });
    }
  };
}

export async function syncBrowserProject(
  projectId: string,
  files: BrowserProjectFiles,
  options: { allowDuringPublish?: boolean } = {},
) {
  if (runtimeState.publishLocked && !options.allowDuringPublish) {
    runtimeState.pendingSync = { projectId, files };
    return;
  }
  runtimeState.syncQueue = runtimeState.syncQueue.catch(() => undefined).then(async () => {
    const runtime = await getBrowserRuntime();
    const entries = Object.entries(files).map(([rawPath, contents]) => ({
      path: normalizePath(rawPath),
      contents,
    }));
    const makeParentDirectories = async (paths: string[]) => {
      const parents = [...new Set(paths.map((path) => path.split("/").slice(0, -1).join("/")).filter(Boolean))];
      await runInBatches(parents, 12, (parent) =>
        runtime.fs.mkdir(runtime.workdir + "/" + parent, { recursive: true }),
      );
    };

    if (runtimeState.activeProjectId !== projectId) {
      runtimeState.previewDiagnostics = [];
      runtimeState.previewPortUnsubscribe?.();
      runtimeState.previewPortUnsubscribe = null;
      runtimeState.devProcess?.kill();
      runtimeState.shellProcess?.kill();
      runtimeState.devProcess = null;
      runtimeState.shellProcess = null;
      await clearRuntimeFiles();
      // Create directories and write distinct files concurrently. Serial FS
      // round-trips made large workspaces take much longer to open.
      await makeParentDirectories(entries.map((entry) => entry.path));
      await runInBatches(entries, 12, ({ path, contents }) =>
        runtime.fs.writeFile(runtime.workdir + "/" + path, contents),
      );
      runtimeState.activeProjectId = projectId;
      runtimeState.installedDependencySignature = null;
      runtimeState.activePaths = new Set(entries.map((entry) => entry.path));
      runtimeState.lastSyncedFiles = new Map(entries.map(({ path, contents }) => [path, contents]));
      return;
    }

    const nextPaths = new Set(entries.map((entry) => entry.path));
    const removed = [...runtimeState.activePaths].filter((previousPath) => !nextPaths.has(previousPath));
    if (removed.length) {
      await runInBatches(removed, 12, (previousPath) =>
        runtime.fs.rm(runtime.workdir + "/" + previousPath, { recursive: true, force: true }),
      );
      for (const previousPath of removed) runtimeState.lastSyncedFiles.delete(previousPath);
    }

    // The runtime's own sync cache is authoritative for files written by this
    // module. Avoid reading every existing file back (especially large binary
    // assets) just to decide whether it needs rewriting.
    const changed = entries.filter(({ path, contents }) => {
      const previous = runtimeState.lastSyncedFiles.get(path);
      return typeof contents === "string"
        ? previous !== contents
        : !(previous instanceof Uint8Array
          && previous.byteLength === contents.byteLength
          && previous.every((byte, index) => byte === contents[index]));
    });
    if (changed.length) {
      await makeParentDirectories(changed.map((entry) => entry.path));
      await runInBatches(changed, 12, ({ path, contents }) =>
        runtime.fs.writeFile(runtime.workdir + "/" + path, contents),
      );
      for (const { path, contents } of changed) runtimeState.lastSyncedFiles.set(path, contents);
    }
    runtimeState.activePaths = nextPaths;
  });
  return runtimeState.syncQueue;
}

export function isGeneratedVitePreviewManifest(content: string | undefined): boolean {
  if (!content) return false;
  try {
    const value = JSON.parse(content) as Record<string, unknown>;
    const scripts = value.scripts as Record<string, unknown> | undefined;
    const devDependencies = value.devDependencies as Record<string, unknown> | undefined;
    const dependencies = value.dependencies as Record<string, unknown> | undefined;
    return value.private === true
      && value.type === "module"
      && scripts?.dev === "vite --host 0.0.0.0"
      && Object.keys(scripts).length === 1
      && devDependencies?.vite === "^6.4.6"
      && Object.keys(devDependencies).length === 1
      && (!dependencies || Object.keys(dependencies).length === 0)
      && Object.keys(value).every((key) => ["private", "type", "scripts", "devDependencies"].includes(key));
  } catch {
    return false;
  }
}

function dependencySignature(
  packageManager: string,
  files: BrowserProjectFiles,
) {
  // Hash only dependency manifests/lockfiles. Source edits should not trigger a
  // full install, and the hash avoids retaining a second copy of large lockfiles.
  let hash = 2166136261;
  const inputs = ["package.json", "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"];
  for (const path of inputs) {
    const value = files[path];
    const text = typeof value === "string" ? value : "";
    const input = path + "\\0" + text + "\\0";
    for (let index = 0; index < input.length; index += 1) {
      hash ^= input.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
  }
  return packageManager + ":" + (hash >>> 0).toString(16);
}

async function hasInstalledDependencies(runtime: WebContainer) {
  try {
    const entries = await runtime.fs.readdir(runtime.workdir + "/node_modules");
    return entries.length > 0;
  } catch {
    return false;
  }
}

async function runCommand(
  runtime: WebContainer,
  command: string,
  args: string[],
  onOutput?: (chunk: string) => void,
) {
  // Keep package-manager output readable in every terminal renderer. Progress
  // bars and ANSI cursor-control sequences otherwise appear as stray symbols
  // in plain-text logs and can look corrupted in embedded terminals.
  const process = await runtime.spawn(command, args, {
    cwd: runtime.workdir,
    env: {
      CI: "true",
      TERM: "dumb",
      NO_COLOR: "1",
      FORCE_COLOR: "0",
      npm_config_progress: "false",
      npm_config_color: "false",
      npm_config_fund: "false",
      npm_config_audit: "false",
    },
  });
  runtimeState.installProcess = process;
  const reader = process.output.getReader();
  const outputTask = (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) onOutput?.(value);
      }
    } catch {
      // Process termination closes the output stream.
    }
  })();
  try {
    const exitCode = await process.exit;
    await outputTask;
    if (exitCode !== 0) throw new Error(command + " exited with code " + exitCode + ".");
  } finally {
    if (runtimeState.installProcess === process) runtimeState.installProcess = null;
  }
}

async function startBrowserPreviewOnce(
  projectId: string,
  files: BrowserProjectFiles,
  generation: number,
  environment: Record<string, string> = {},
  onOutput?: (chunk: string) => void,
  onPreviewUrl?: (url: string | null) => void,
  onPreviewPorts?: (ports: BrowserPreviewPort[]) => void,
) {
  const runtimeFiles = { ...files };
  let useVite6RuntimeFallback = false;
  // Vite 8 uses Rolldown. Its WASI fallback can exhaust WebContainer's
  // WebAssembly memory and fail before the preview server starts. Use the
  // WebContainer-compatible Vite 6/esbuild toolchain inside the isolated
  // runtime only; never rewrite the user's saved project manifest.
  if (typeof runtimeFiles["package.json"] === "string") {
    try {
      const manifest = JSON.parse(runtimeFiles["package.json"]) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const allDependencies = { ...(manifest.dependencies ?? {}), ...(manifest.devDependencies ?? {}) };
      const isTanStackStart = Boolean(allDependencies["@tanstack/react-start"] || allDependencies["@tanstack/start"]);
      const viteSection = manifest.devDependencies?.vite ? "devDependencies"
        : manifest.dependencies?.vite ? "dependencies" : null;
      const viteVersion = viteSection ? manifest[viteSection]?.vite ?? "" : "";
      if (!isTanStackStart && viteSection && /^(?:\^|~|>=)?\s*8(?:\.|$)/.test(viteVersion)) {
        manifest[viteSection]!.vite = "^6.4.6";
        runtimeFiles["package.json"] = JSON.stringify(manifest, null, 2) + "\n";
        useVite6RuntimeFallback = true;
        onOutput?.("\r\nVite 8/Rolldown detected. Using Vite 6 in the WebContainer runtime to avoid WASI memory exhaustion; your saved project files are unchanged.\r\n");
      }
    } catch {
      // The normal manifest validation below will show the actionable error.
    }
  }
  // Older preview code persisted a synthetic Vite manifest into otherwise
  // static HTML projects. Remove that exact generated manifest before syncing
  // or classifying the project; never remove a real user-authored manifest.
  if (runtimeFiles["index.html"] && isGeneratedVitePreviewManifest(
    typeof runtimeFiles["package.json"] === "string" ? runtimeFiles["package.json"] : undefined,
  )) {
    delete runtimeFiles["package.json"];
  }
  await syncBrowserProject(projectId, runtimeFiles);
  const runtime = await getBrowserRuntime();
  runtimeState.previewPortUnsubscribe?.();
  runtimeState.previewPortUnsubscribe = null;
  runtimeState.devProcess?.kill();
  runtimeState.devProcess = null;

  let packageJson: { packageManager?: string; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } = {};
  const packageContent = runtimeFiles["package.json"];
  if (packageContent && typeof packageContent !== "string") throw new Error("package.json must be a text file.");
  if (packageContent) {
    try { packageJson = JSON.parse(packageContent); }
    catch { throw new Error("package.json contains invalid JSON. Fix it before starting the preview."); }
  }

  // Static HTML/CSS/JS projects need no npm manifest or dependency install.
  const hasStaticEntry = Boolean(runtimeFiles["index.html"] || runtimeFiles["public/index.html"]);
  const allProjectDependencies = { ...(packageJson.dependencies ?? {}), ...(packageJson.devDependencies ?? {}) };
  const isTanStackStart = Boolean(allProjectDependencies["@tanstack/react-start"] || allProjectDependencies["@tanstack/start"]);
  const hasRunScript = Boolean(packageJson.scripts?.dev || packageJson.scripts?.start);
  const hasDependencies = Boolean(
    Object.keys(packageJson.dependencies ?? {}).length ||
    Object.keys(packageJson.devDependencies ?? {}).length
  );
  const useStaticServer = hasStaticEntry && !hasRunScript && !hasDependencies;
  let commandToRun = "npm";
  let args: string[] = [];

  if (useStaticServer) {
    const staticServer = [
      "const http = require('node:http');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const root = process.cwd();",
      "const types = { '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.ico':'image/x-icon' };",
      "http.createServer((req,res) => {",
      "  let pathname; try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400); return res.end('Bad request'); }",
      "  let target = path.resolve(root, '.' + pathname);",
      "  if (target !== root && !target.startsWith(root + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }",
      "  try { if (fs.statSync(target).isDirectory()) target = path.join(target, 'index.html'); } catch {}",
      "  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) target = path.join(root, 'index.html');",
      "  if (!fs.existsSync(target)) { res.writeHead(404); return res.end('Not found'); }",
      "  res.setHeader('Content-Type', types[path.extname(target).toLowerCase()] || 'application/octet-stream');",
      "  fs.createReadStream(target).pipe(res);",
      "}).listen(4173, '0.0.0.0', () => console.log('Static project ready on port 4173'));",
    ].join("\n");
    commandToRun = "node";
    args = ["-e", staticServer];
    onOutput?.("\r\nPlain HTML project detected. Skipping npm installation; starting the built-in static server…\r\n");
  } else {
    if (!packageContent) throw new Error("This project has no package.json or plain HTML entry point (index.html).");
    if (!hasRunScript) throw new Error(isTanStackStart
      ? "TanStack Start was detected, but package.json has no dev or start script. Configure its Start/Vite runtime; DevStudio will not fall back to index.html."
      : "This project has dependencies but no dev or start script in package.json.");

    // Use one explicit project root for filesystem checks, npm, and the dev server.
    await runtime.fs.mkdir(runtime.workdir, { recursive: true });
    const manifestPath = runtime.workdir.replace(/\/$/, "") + "/package.json";
    const runtimeManifest = await runtime.fs.readFile(manifestPath, "utf-8").catch(() => "");
    if (!runtimeManifest) {
      const entries = await runtime.fs.readdir(runtime.workdir).catch(() => []);
      throw new Error(
        "Project root mismatch: npm's working directory is " + runtime.workdir +
        " but package.json is not present there. Root entries: " +
        entries.map((entry) => typeof entry === "string" ? entry : String(entry)).join(", ")
      );
    }
    try { packageJson = JSON.parse(runtimeManifest); }
    catch { throw new Error("The package.json in the browser runtime is not valid JSON."); }

    const packageManager = packageJson.packageManager?.split("@")[0]
      || (runtimeFiles["pnpm-lock.yaml"] ? "pnpm" : runtimeFiles["yarn.lock"] ? "yarn" : "npm");
    const packageManagerCommand = packageManager === "pnpm" || packageManager === "yarn" ? packageManager : "npm";
    commandToRun = packageManagerCommand;
    const installSignature = dependencySignature(packageManagerCommand, runtimeFiles);
    const dependenciesPresent = await hasInstalledDependencies(runtime);
    if (!dependenciesPresent || runtimeState.installedDependencySignature !== installSignature) {
      const hasNpmLock = Boolean(runtimeFiles["package-lock.json"] || runtimeFiles["npm-shrinkwrap.json"]);
      const hasPnpmLock = Boolean(runtimeFiles["pnpm-lock.yaml"]);
      const hasYarnLock = Boolean(runtimeFiles["yarn.lock"]);
      const packageManagerVersion = packageJson.packageManager?.split("@")[1] ?? "";
      const yarnMajor = Number.parseInt(packageManagerVersion.split(".")[0] ?? "", 10);
      const isYarnBerry = Boolean(files[".yarnrc.yml"]) || (Number.isFinite(yarnMajor) && yarnMajor >= 2);
      // Install from runtime.workdir (runCommand sets cwd explicitly).
      // Never force a nested lockfile directory: pnpm can otherwise resolve
      // /project/pnpm-lock.yaml relative to /project and look one level too deep.
      // Reconcile lockfiles in the ephemeral preview copy so changed overrides
      // or package-manager settings do not block the user's preview.
      const installArgs = packageManagerCommand === "pnpm"
        ? ["install", "--no-frozen-lockfile"]
        : useVite6RuntimeFallback
          ? packageManagerCommand === "yarn"
            ? ["install", ...(isYarnBerry ? ["--no-immutable"] : [])]
            : ["install", "--no-audit", "--no-fund", "--no-progress", "--no-color"]
          : packageManagerCommand === "yarn"
            ? ["install", ...(hasYarnLock ? [isYarnBerry ? "--immutable" : "--frozen-lockfile"] : [])]
            : hasNpmLock
              ? ["ci", "--no-audit", "--no-fund", "--no-progress", "--no-color"]
              : ["install", "--no-audit", "--no-fund", "--no-progress", "--no-color"];
      onOutput?.("\r\nInstalling project dependencies with " + packageManagerCommand + "…\r\n");
      onOutput?.("Project directory: " + runtime.workdir + "\r\n");
      onOutput?.("Verified package.json in the exact npm working directory. Starting dependency installation…\r\n");
      await runCommand(runtime, packageManagerCommand, installArgs, onOutput);
      runtimeState.installedDependencySignature = installSignature;
    } else {
      onOutput?.("\r\nDependencies are already installed and lockfiles are unchanged; skipping installation.\r\n");
    }

    const startScript = packageJson.scripts?.dev ? "dev" : "start";
    const isNext = Boolean(packageJson.dependencies?.next || packageJson.devDependencies?.next);
    const devCommand = packageJson.scripts?.dev ?? "";
    const usesHostFlag = /vite|astro|svelte|nuxt|vue-cli-service|webpack-dev-server/i.test(devCommand);
    const runArgs = startScript === "dev" && isNext
      ? ["run", startScript, "--", "--hostname", "0.0.0.0"]
      : startScript === "dev" && usesHostFlag
        ? ["run", startScript, "--", "--host", "0.0.0.0"]
        : ["run", startScript];
    args = packageManagerCommand === "yarn"
      ? [startScript, ...(runArgs.length > 2 ? runArgs.slice(2) : [])]
      : runArgs;
  }

  let readyTimer = 0;
  let activePreviewPort: number | null = null;
  let process: WebContainerProcess | null = null;
  let serverReady = false;
  let readySettled = false;
  const readyController: { fail: (error: Error) => void } = { fail: () => {} };
  const availablePorts = new Map<number, BrowserPreviewPort>();
  const publishPorts = () => onPreviewPorts?.(
    [...availablePorts.values()].sort((left, right) => left.port - right.port),
  );
  const ready = new Promise<string>((resolve, reject) => {
    let unsubscribeReady = () => {};
    let unsubscribeError = () => {};
    const cleanupReadyListeners = () => {
      window.clearTimeout(readyTimer);
      unsubscribeReady();
      unsubscribeError();
    };
    readyController.fail = (error) => {
      if (readySettled) return;
      readySettled = true;
      cleanupReadyListeners();
      runtimeState.previewPortUnsubscribe?.();
      runtimeState.previewPortUnsubscribe = null;
      if (runtimeState.cancelPreviewStart === readyController.fail) runtimeState.cancelPreviewStart = null;
      process?.kill();
      if (runtimeState.devProcess === process) runtimeState.devProcess = null;
      reject(error);
    };
    unsubscribeReady = runtime.on("server-ready", (port, url) => {
      if (readySettled) return;
      readySettled = true;
      serverReady = true;
      activePreviewPort = port;
      const known = availablePorts.get(port);
      availablePorts.set(port, { port, url, ready: true });
      publishPorts();
      onPreviewUrl?.(url);
      cleanupReadyListeners();
      if (runtimeState.cancelPreviewStart === readyController.fail) runtimeState.cancelPreviewStart = null;
      resolve(known?.url ?? url);
    });
    unsubscribeError = runtime.on("error", ({ message }) => {
      readyController.fail(new Error(message));
    });
    // Match Bolt's preview store: retain every open port and remove it only
    // when WebContainer reports close. Apps can expose multiple preview ports.
    runtimeState.previewPortUnsubscribe?.();
    runtimeState.previewPortUnsubscribe = runtime.on("port", (port, type, url) => {
      if (type === "close") {
        availablePorts.delete(port);
        publishPorts();
        if (activePreviewPort === port) {
          const fallback = [...availablePorts.values()].find((item) => item.ready);
          activePreviewPort = fallback?.port ?? null;
          onPreviewUrl?.(fallback?.url ?? null);
        }
        return;
      }
      availablePorts.set(port, { port, url, ready: type === "open" });
      if (activePreviewPort === null && type === "open") {
        activePreviewPort = port;
        onPreviewUrl?.(url);
      } else if (activePreviewPort === port) {
        onPreviewUrl?.(url);
      }
      publishPorts();
    });
    runtimeState.cancelPreviewStart = readyController.fail;
    readyTimer = window.setTimeout(() => {
      readyController.fail(new Error("The development server did not become ready within 120 seconds. Check the terminal output for build errors."));
    }, 120000);
  });
  if (runtimeState.previewGeneration !== generation || runtimeState.previewProjectId !== projectId) {
    throw new Error("Preview startup was cancelled because the active project changed.");
  }
  let devProcess: WebContainerProcess;
  try {
    devProcess = await runtime.spawn(commandToRun, args, { cwd: runtime.workdir, env: environment });
    process = devProcess;
    if (runtimeState.previewGeneration !== generation || runtimeState.previewProjectId !== projectId) {
      devProcess.kill();
      throw new Error("Preview startup was cancelled because the active project changed.");
    }
    runtimeState.devProcess = devProcess;
  } catch (error) {
    readyController.fail(error instanceof Error ? error : new Error(String(error)));
    await ready.catch(() => undefined);
    throw error;
  }
  void devProcess.exit.then((code) => {
    if (runtimeState.devProcess === devProcess) {
      runtimeState.devProcess = null;
      if (runtimeState.previewGeneration === generation && runtimeState.previewProjectId === projectId) {
        runtimeState.previewResult = null;
        runtimeState.previewStartPromise = null;
        runtimeState.previewProjectId = null;
        runtimeState.previewPortUnsubscribe?.();
        runtimeState.previewPortUnsubscribe = null;
        onPreviewUrl?.(null);
        onPreviewPorts?.([]);
        if (code === 0) onOutput?.("\\r\\nPreview server stopped. Start Preview again to relaunch it.\\r\\n");
      }
    }
    if (!serverReady) readyController.fail(new Error("The development server exited with code " + code + " before opening a preview. Check its output above."));
  });
  const reader = devProcess.output.getReader();
  void (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) onOutput?.(value);
      }
    } catch {
      // Server stopped.
    }
  })();
  const url = await ready;
  return { url, runtime, ports: [...availablePorts.values()].sort((left, right) => left.port - right.port) };
}

export async function startBrowserPreview(
  projectId: string, files: BrowserProjectFiles, environment: Record<string, string> = {},
  onOutput?: (chunk: string) => void, onPreviewUrl?: (url: string | null) => void,
  onPreviewPorts?: (ports: BrowserPreviewPort[]) => void,
) {
  if (runtimeState.previewProjectId === projectId) {
    if (runtimeState.previewResult && runtimeState.devProcess) {
      onPreviewUrl?.(runtimeState.previewResult.url);
      onPreviewPorts?.(runtimeState.previewResult.ports);
      onOutput?.("Project runtime is already running; reusing the existing installation and dev server.\\r\\n");
      return runtimeState.previewResult;
    }
    if (runtimeState.previewStartPromise) {
      onOutput?.("Project runtime is still starting in the background; waiting for the existing installation.\\r\\n");
      const result = await runtimeState.previewStartPromise;
      onPreviewUrl?.(result.url); onPreviewPorts?.(result.ports);
      return result;
    }
  }
  if (runtimeState.previewProjectId && runtimeState.previewProjectId !== projectId) stopBrowserPreview();
  const generation = runtimeState.previewGeneration + 1;
  runtimeState.previewGeneration = generation;
  runtimeState.previewProjectId = projectId;
  const startPromise = startBrowserPreviewOnce(projectId, files, generation, environment, onOutput, onPreviewUrl, onPreviewPorts);
  runtimeState.previewStartPromise = startPromise;
  try {
    const result = await startPromise;
    if (runtimeState.previewGeneration !== generation || runtimeState.previewProjectId !== projectId || !runtimeState.devProcess) {
      throw new Error("The preview server stopped before the preview could be attached. Start Preview again.");
    }
    runtimeState.previewResult = result;
    return result;
  } catch (error) {
    if (runtimeState.previewStartPromise === startPromise) {
      runtimeState.previewStartPromise = null; runtimeState.previewProjectId = null; runtimeState.previewResult = null;
    }
    throw error;
  }
}

const ignoredRuntimeDirectories = new Set([
  "node_modules", ".git", ".local", ".daytona", ".config", ".kilo", ".kilocode", ".opencode", "sessions", "dist", "build", "out", ".next", ".vercel",
  "coverage", ".turbo", ".cache", ".output", "vendor", ".yarn", ".pnpm-store",
  ".venv", "venv", "__pycache__", "target", ".svelte-kit", ".angular", ".astro",
  ".vite", ".parcel-cache",
]);
const ignoredRuntimeFiles = /^(?:\.env(?:$|\.(?!.*(?:example|sample|template)$).*)|\.npmrc|\.netrc|\.pypirc|id_rsa|id_ed25519|credentials?(?:\..*)?|secrets?(?:\..*)?)$/i;
const binaryRuntimeExtension = /\.(?:png|jpe?g|gif|webp|ico|pdf|zip|gz|tar|woff2?|ttf|otf|mp4|mp3|wav|mov|avi|exe|dll|so|dylib|class|jar|wasm|lockb)$/i;

export async function watchBrowserProject(onFileChange: (path: string, contents: string | null) => void) {
  const runtime = await getBrowserRuntime();
  const rootPath = runtime.workdir;
  const directoryWatchers = new Map<string, { close: () => void }>();
  type BrowserFsWatchCallback = (event: string, filename: string | Uint8Array | null) => void;
  const watchFs = runtime.fs.watch as unknown as (
    path: string,
    optionsOrListener: { recursive?: boolean } | BrowserFsWatchCallback,
    listener?: BrowserFsWatchCallback,
  ) => { close: () => void };
  const closeWatcher = (watcher: unknown) => {
    const close = (watcher as { close?: unknown } | null)?.close;
    if (typeof close === "function") close.call(watcher);
  };
  let closed = false;

  let handleChange: (watchPath: string, event: string, filename: unknown) => void = () => {};

  async function refreshDirectoryWatchers(): Promise<void> {
    if (closed) return;
    let entries: Awaited<ReturnType<typeof runtime.fs.readdir>>;
    try {
      entries = await runtime.fs.readdir(rootPath, { withFileTypes: true });
    } catch {
      return;
    }
    const currentDirectories = new Set<string>();
    for (const entry of entries) {
      const rawName = typeof entry.name === "string"
        ? entry.name
        : new TextDecoder().decode(entry.name);
      if (!entry.isDirectory() || ignoredRuntimeDirectories.has(rawName)) continue;
      currentDirectories.add(rawName);
      if (directoryWatchers.has(rawName)) continue;
      const watcher = watchFs(rootPath + "/" + rawName, { recursive: true }, (event, filename) => {
        handleChange(rawName, event, filename);
      }) as unknown as { close: () => void };
      directoryWatchers.set(rawName, watcher);
    }
    for (const [name, watcher] of directoryWatchers) {
      if (currentDirectories.has(name)) continue;
      closeWatcher(watcher);
      directoryWatchers.delete(name);
    }
  }

  handleChange = (watchPath: string, event: string, filename: unknown) => {
    if (closed || filename == null) return;
    const rawPath = String(filename).replace(/\\/g, "/").replace(/^\/+/, "");
    const relativePath = watchPath
      ? watchPath.replace(/^\/+/, "") + "/" + rawPath
      : rawPath;
    let path: string;
    try {
      path = normalizePath(relativePath);
    } catch {
      return;
    }

    // Avoid recursively watching node_modules/build output. This is important
    // on low-memory machines because dependency trees can contain thousands
    // of directories and files.
    const segments = path.split("/");
    const fileName = segments[segments.length - 1] ?? "";
    if (segments.some((part) => ignoredRuntimeDirectories.has(part)) || ignoredRuntimeFiles.test(fileName) || binaryRuntimeExtension.test(fileName)) {
      return;
    }

    if (watchPath === "" && event === "rename") {
      const changedDirectoryPath = rootPath + "/" + path;
      void runtime.fs.readdir(changedDirectoryPath, { withFileTypes: true }).then(() => {
        if (closed || directoryWatchers.has(path)) return;
        const watcher = watchFs(changedDirectoryPath, { recursive: true }, (nestedEvent, nestedFilename) => {
          handleChange(path, nestedEvent, nestedFilename);
        }) as unknown as { close: () => void };
        directoryWatchers.set(path, watcher);
      }).catch(() => {
        const watcher = directoryWatchers.get(path);
        if (watcher) {
          closeWatcher(watcher);
          directoryWatchers.delete(path);
        }
      });
    }

    const readFile = runtime.fs.readFile as unknown as (filePath: string, encoding: "utf-8") => Promise<string | Uint8Array>;
    void readFile(rootPath + "/" + path, "utf-8").then((contents) => {
      const textContents = typeof contents === "string" ? contents : new TextDecoder().decode(contents);
      if (runtimeState.lastSyncedFiles.get(path) === textContents) return;
      runtimeState.lastSyncedFiles.set(path, textContents);
      onFileChange(path, textContents);
    }).catch(() => {
      if (!runtimeState.lastSyncedFiles.has(path)) return;
      runtimeState.lastSyncedFiles.delete(path);
      onFileChange(path, null);
    });
  };

  // Watch root-level files without recursively subscribing to dependency
  // folders, then attach recursive watchers only to real project directories.
  const rootWatcher = watchFs(rootPath, (event, filename) => {
    handleChange("", event, filename);
  }) as unknown as { close: () => void };
  await refreshDirectoryWatchers();

  return () => {
    closed = true;
    closeWatcher(rootWatcher);
    for (const watcher of directoryWatchers.values()) closeWatcher(watcher);
    directoryWatchers.clear();
  };
}
export async function openBrowserTerminal(
  onOutput: (chunk: string) => void,
  dimensions: { cols: number; rows: number },
) {
  const runtime = await getBrowserRuntime();
  runtimeState.shellProcess?.kill();
  const process = await runtime.spawn("/bin/jsh", ["--osc"], {
    terminal: {
      cols: dimensions.cols || 80,
      rows: dimensions.rows || 15,
    },
  });
  runtimeState.shellProcess = process;

  const writer = process.input.getWriter();
  const reader = process.output.getReader();
  let interactive = false;
  let handshakeBuffer = "";
  let resolveInteractive!: () => void;
  let rejectInteractive!: (error: Error) => void;
  const interactiveReady = new Promise<void>((resolve, reject) => {
    resolveInteractive = resolve;
    rejectInteractive = reject;
  });

  void (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;

        // OSC sequences may be split across WebContainer output chunks.
        // Keep a short tail until Bolt's JSH interactive marker is complete.
        if (!interactive) {
          handshakeBuffer = (handshakeBuffer + value).slice(-128);
          if (/\x1b\]654;interactive\x07/.test(handshakeBuffer)) {
            interactive = true;
            resolveInteractive();
            handshakeBuffer = "";
          }
        }
        onOutput(value);
      }
    } catch {
      // Shell closed.
    }
  })();
  void process.exit.then((code) => {
    if (!interactive) rejectInteractive(new Error("The browser shell exited before becoming interactive (code " + code + ")."));
  });

  let handshakeTimer: number | undefined;
  try {
    await Promise.race([
      interactiveReady,
      new Promise<never>((_, reject) => {
        handshakeTimer = window.setTimeout(
          () => reject(new Error("The browser shell did not enter interactive mode.")),
          15000,
        );
      }),
    ]);
  } catch (error) {
    process.kill();
    if (runtimeState.shellProcess === process) runtimeState.shellProcess = null;
    try { writer.releaseLock(); } catch { /* already released */ }
    throw error;
  } finally {
    if (handshakeTimer !== undefined) window.clearTimeout(handshakeTimer);
  }

  return {
    write: (value: string) => {
      if (interactive) void writer.write(value);
    },
    resize: (next: { cols: number; rows: number }) => { if (runtimeState.shellProcess === process) process.resize(next); },
    close: () => {
      process.kill();
      if (runtimeState.shellProcess === process) runtimeState.shellProcess = null;
      try { writer.releaseLock(); } catch { /* already released */ }
    },
  };
}

export async function openIndependentBrowserTerminal(
  onOutput: (chunk: string) => void,
  dimensions: { cols: number; rows: number },
  cwd?: string,
) {
  const runtime = await getBrowserRuntime();
  type PersistentShell = {
    process: WebContainerProcess;
    writer: WritableStreamDefaultWriter<string>;
    subscribers: Map<number, (chunk: string) => void>;
    nextSubscriberId: number;
    interactive: boolean;
    interactiveReady: Promise<void>;
    resolveInteractive: () => void;
    rejectInteractive: (error: Error) => void;
    handshakeBuffer: string;
    closed: boolean;
  };
  // Keep the browser CLI process in the module-level runtime store. React
  // panel remounts and route reattachments detach the renderer, not the shell.
  const runtimeWithShell = runtimeState as RuntimeState & { independentShell?: PersistentShell | null };
  let shell = runtimeWithShell.independentShell ?? null;
  if (!shell || shell.closed) {
    const process = await runtime.spawn("/bin/jsh", ["--osc"], {
      ...(cwd ? { cwd } : {}),
      terminal: { cols: dimensions.cols || 80, rows: dimensions.rows || 15 },
    });
    const writer = process.input.getWriter();
    let resolveInteractive!: () => void;
    let rejectInteractive!: (error: Error) => void;
    const interactiveReady = new Promise<void>((resolve, reject) => { resolveInteractive = resolve; rejectInteractive = reject; });
    shell = {
      process,
      writer,
      subscribers: new Map(),
      nextSubscriberId: 1,
      interactive: false,
      interactiveReady,
      resolveInteractive,
      rejectInteractive,
      handshakeBuffer: "",
      closed: false,
    };
    runtimeWithShell.independentShell = shell;
    const activeShell = shell;
    void (async () => {
      const reader = process.output.getReader();
      try {
        while (!activeShell.closed) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value) continue;
          if (!activeShell.interactive) {
            activeShell.handshakeBuffer = (activeShell.handshakeBuffer + value).slice(-128);
            if (/\x1b\]654;interactive\x07/.test(activeShell.handshakeBuffer)) {
              activeShell.interactive = true;
              activeShell.resolveInteractive();
              activeShell.handshakeBuffer = "";
            }
          }
          for (const subscriber of activeShell.subscribers.values()) subscriber(value);
        }
      } catch {
        // The browser shell exited or its output stream was closed.
      } finally {
        if (!activeShell.interactive) activeShell.rejectInteractive(new Error("The browser shell exited before becoming interactive."));
        activeShell.closed = true;
        if (runtimeWithShell.independentShell === activeShell) runtimeWithShell.independentShell = null;
        try { activeShell.writer.releaseLock(); } catch { /* already released */ }
      }
    })();
    void process.exit.then((code) => {
      if (!activeShell.interactive) activeShell.rejectInteractive(new Error("The browser shell exited before becoming interactive (code " + code + ")."));
      activeShell.closed = true;
      if (runtimeWithShell.independentShell === activeShell) runtimeWithShell.independentShell = null;
      try { activeShell.writer.releaseLock(); } catch { /* already released */ }
    });
  } else {
    shell.process.resize({ cols: dimensions.cols || 80, rows: dimensions.rows || 15 });
  }

  const activeShell = shell;
  let handshakeTimer: number | undefined;
  try {
    await Promise.race([
      activeShell.interactiveReady,
      new Promise<never>((_, reject) => {
        handshakeTimer = window.setTimeout(() => reject(new Error("The browser shell did not become interactive. Check the WebContainer security headers and browser support.")), 15000);
      }),
    ]);
  } catch (error) {
    if (!activeShell.interactive) {
      activeShell.closed = true;
      activeShell.process.kill();
      if (runtimeWithShell.independentShell === activeShell) runtimeWithShell.independentShell = null;
    }
    throw error;
  } finally {
    if (handshakeTimer !== undefined) window.clearTimeout(handshakeTimer);
  }

  const subscriberId = activeShell.nextSubscriberId++;
  activeShell.subscribers.set(subscriberId, onOutput);
  return {
    write: (value: string) => {
      if (activeShell.interactive && !activeShell.closed) void activeShell.writer.write(value);
    },
    resize: (next: { cols: number; rows: number }) => {
      if (!activeShell.closed) activeShell.process.resize(next);
    },
    isAlive: () => !activeShell.closed,
    // Detach this terminal renderer only. The shell and CLI remain alive for
    // a later renderer to reattach to the same in-memory WebContainer process.
    close: () => { activeShell.subscribers.delete(subscriberId); },
  };
}

export function stopBrowserPreview() {
  runtimeState.previewGeneration += 1;
  runtimeState.cancelPreviewStart?.(new Error("Preview startup was stopped."));
  runtimeState.cancelPreviewStart = null;
  runtimeState.installProcess?.kill();
  runtimeState.installProcess = null;
  runtimeState.previewPortUnsubscribe?.();
  runtimeState.previewPortUnsubscribe = null;
  runtimeState.devProcess?.kill();
  runtimeState.devProcess = null;
  runtimeState.previewStartPromise = null;
  runtimeState.previewProjectId = null;
  runtimeState.previewResult = null;
}
