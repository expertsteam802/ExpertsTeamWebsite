import { getBrowserRuntime } from "../browser-webcontainer";
import { containsCredentialMaterial, isSafeLocalProjectPath } from "../browser-project-storage";
import { createKiloBrowserSnapshot } from "./snapshots";
import type { KiloBrowserPermission, KiloBrowserToolCall, KiloBrowserToolResult } from "./types";
import type { KiloProviderTool } from "./provider";

const MAX_READ_CHARS = 100_000;
const MAX_SEARCH_RESULTS = 120;
const IGNORED = new Set(["node_modules", ".git", ".next", "dist", "build", ".vercel", ".turbo"]);

export function normalizeKiloBrowserPath(path: string, workspaceRoot?: string): string {
  let candidate = path.replace(/\\/g, "/").replace(/^\.\//, "");
  const root = workspaceRoot?.replaceAll(String.fromCharCode(92), "/").replace(/^\/+/, "").replace(/\/$/, "");
  if (root && (candidate === root || candidate === "/" + root)) return "";
  if (root && candidate.startsWith("/" + root + "/")) candidate = candidate.slice(root.length + 2);
  else if (root && candidate.startsWith(root + "/")) candidate = candidate.slice(root.length + 1);
  else if (candidate.startsWith("/")) throw new Error("The requested absolute path is outside the project workspace.");
  const clean = candidate;
  if (clean.startsWith("/") || clean.split("/").some((part) => part === ".." || part === ".")) {
    throw new Error("The requested path is outside the project workspace.");
  }
  if (clean.split("/").some((part) => IGNORED.has(part))) throw new Error("Access to generated or dependency directories is blocked.");
  if (clean && !isSafeLocalProjectPath(clean)) throw new Error("The agent cannot read or write credential files or environment secrets.");
  return clean;
}

export function matchesKiloBrowserGlob(pattern: string, path: string): boolean {
  const input = pattern.split(String.fromCharCode(92)).join("/");
  let source = "^";
  for (let index = 0; index < input.length; index++) {
    const char = input[index] ?? "";
    if (char === "*" && input[index + 1] === "*") {
      index++;
      if (input[index + 1] === "/") { index++; source += "(?:.*/)?"; }
      else source += ".*";
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else if ("|\\{}()[]^$+.".includes(char)) source += String.fromCharCode(92) + char;
    else source += char;
  }
  return new RegExp(source + "$").test(path);
}
async function listFiles(root: string, prefix = ""): Promise<string[]> {
  const runtime = await getBrowserRuntime();
  const directory = prefix ? root + "/" + prefix : root;
  let entries: string[];
  try { entries = await runtime.fs.readdir(directory); } catch { return []; }
  const results: string[] = [];
  for (const name of entries) {
    if (!name || IGNORED.has(name)) continue;
    const relative = prefix ? prefix + "/" + name : name;
    let isDirectory = false;
    try { await runtime.fs.readdir(root + "/" + relative); isDirectory = true; } catch { /* Files cannot be listed as directories. */ }
    if (isDirectory) results.push(...await listFiles(root, relative));
    else if (isSafeLocalProjectPath(relative)) results.push(relative);
    if (results.length >= 5000) break;
  }
  return results;
}

type KiloPatchChunk = { oldLines: string[]; newLines: string[]; context?: string; eof?: boolean };
type KiloPatchHunk =
  | { type: "add"; path: string; content: string }
  | { type: "delete"; path: string }
  | { type: "update"; path: string; movePath?: string; chunks: KiloPatchChunk[] };

export function parseKiloBrowserPatch(patchText: string): KiloPatchHunk[] {
  const lines = patchText.trim().replace(/\r\n/g, "\n").split("\n");
  const begin = lines.findIndex((line) => line.trim() === "*** Begin Patch");
  const end = lines.findIndex((line) => line.trim() === "*** End Patch");
  if (begin < 0 || end <= begin) throw new Error("Invalid patch format: missing Begin/End markers.");
  const hunks: KiloPatchHunk[] = [];
  let i = begin + 1;
  while (i < end) {
    const header = lines[i] ?? "";
    if (header.startsWith("*** Add File:")) {
      const path = header.slice("*** Add File:".length).trim();
      if (!path) throw new Error("Add File patch is missing its path.");
      i++;
      const content: string[] = [];
      while (i < end) {
        const line = lines[i] ?? ""; if (line.startsWith("***")) break; if (line.startsWith("+")) content.push(line.slice(1));
        else throw new Error("Add File patch lines must start with '+'.");
        i++;
      }
      hunks.push({ type: "add", path, content: content.join("\n") + (content.length ? "\n" : "") });
      continue;
    }
    if (header.startsWith("*** Delete File:")) {
      const path = header.slice("*** Delete File:".length).trim();
      if (!path) throw new Error("Delete File patch is missing its path.");
      hunks.push({ type: "delete", path });
      i++;
      continue;
    }
    if (header.startsWith("*** Update File:")) {
      const path = header.slice("*** Update File:".length).trim();
      if (!path) throw new Error("Update File patch is missing its path.");
      i++;
      let movePath: string | undefined;
      const moveHeader = lines[i] ?? ""; if (moveHeader.startsWith("*** Move to:")) {
        movePath = moveHeader.slice("*** Move to:".length).trim();
        i++;
      }
      const chunks: KiloPatchChunk[] = [];
      while (i < end) {
        const headerLine = lines[i] ?? ""; if (headerLine.startsWith("***")) break; if (!headerLine.startsWith("@@")) { i++; continue; }
        const context = headerLine.slice(2).trim();
        i++;
        const oldLines: string[] = [];
        const newLines: string[] = [];
        let eof = false;
        while (i < end) {
          const line = lines[i] ?? "";
          if (line === "*** End of File") { eof = true; i++; break; }
          if (line.startsWith("@@") || line.startsWith("***")) break;
          if (line.startsWith(" ")) { oldLines.push(line.slice(1)); newLines.push(line.slice(1)); }
          else if (line.startsWith("-")) oldLines.push(line.slice(1));
          else if (line.startsWith("+")) newLines.push(line.slice(1));
          else throw new Error("Invalid update hunk line. Prefix context with space, removals with '-', additions with '+'.");
          i++;
        }
        chunks.push({ oldLines, newLines, ...(context ? { context } : {}), ...(eof ? { eof } : {}) });
      }
      if (!chunks.length) throw new Error(`Update patch for ${path} contains no hunks.`);
      hunks.push({ type: "update", path, ...(movePath ? { movePath } : {}), chunks });
      continue;
    }
    i++;
  }
  if (!hunks.length) throw new Error("Patch contains no file changes.");
  return hunks;
}

export function applyKiloPatchChunks(original: string, chunks: KiloPatchChunk[], path: string): string {
  const lines = original.replace(/\r\n/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  const replacements: Array<[number, number, string[]]> = [];
  let cursor = 0;
  const find = (pattern: string[], start: number, eof = false) => {
    const matches = (at: number) => pattern.every((line, index) => (lines[at + index] ?? "").trimEnd() === line.trimEnd());
    if (!pattern.length) return -1;
    if (eof) { const fromEnd = lines.length - pattern.length; if (fromEnd >= start && matches(fromEnd)) return fromEnd; }
    for (let at = start; at <= lines.length - pattern.length; at++) if (matches(at)) return at;
    return -1;
  };
  for (const chunk of chunks) {
    if (chunk.context) {
      const contextAt = find([chunk.context], cursor);
      if (contextAt < 0) throw new Error(`Patch context '${chunk.context}' was not found in ${path}.`);
      cursor = contextAt + 1;
    }
    if (!chunk.oldLines.length) {
      replacements.push([lines.length, 0, chunk.newLines]);
      continue;
    }
    let oldLines = chunk.oldLines;
    let newLines = chunk.newLines;
    let at = find(oldLines, cursor, chunk.eof);
    if (at < 0 && oldLines.at(-1) === "") {
      oldLines = oldLines.slice(0, -1);
      if (newLines.at(-1) === "") newLines = newLines.slice(0, -1);
      at = find(oldLines, cursor, chunk.eof);
    }
    if (at < 0) throw new Error(`Patch could not find the expected lines in ${path}:\\n${chunk.oldLines.join("\n")}`);
    replacements.push([at, oldLines.length, newLines]);
    cursor = at + oldLines.length;
  }
  replacements.sort((a, b) => b[0] - a[0]);
  for (const [at, removeCount, insert] of replacements) lines.splice(at, removeCount, ...insert);
  return lines.join("\n") + (lines.length ? "\n" : "");
}

function isPublicWebHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (host.includes(":")) return false;
  const parts = host.split(".");
  if (parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part))) {
    const [a, b] = parts.map(Number);
    if (a === undefined || b === undefined) return false;
    if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19))) return false;
  }
  return true;
}

export async function loadKiloBrowserProjectInstructions(): Promise<string> {
  const runtime = await getBrowserRuntime();
  const root = ".";
  const files = await listFiles(root);
  const instructionFiles = files.filter((path) => {
    const name = path.split("/").pop()?.toLowerCase() ?? "";
    return name === "agents.md" || name === "claude.md" || name === ".cursorrules"
      || (path.startsWith(".kilocode/rules/") && name.endsWith(".md"))
      || (path.startsWith(".agents/rules/") && name.endsWith(".md"))
      || (path.startsWith(".claude/rules/") && name.endsWith(".md"));
  }).slice(0, 24);
  const sections: string[] = [];
  let total = 0;
  for (const path of instructionFiles) {
    try {
      const content = String(await runtime.fs.readFile(`${root}/${path}`, "utf-8"));
      if (containsCredentialMaterial(content)) continue;
      const section = "### " + path + String.fromCharCode(10) + content.slice(0, 12_000);
      if (total + section.length > 48_000) break;
      sections.push(section);
      total += section.length;
    } catch { /* Ignore unreadable optional instruction files. */ }
  }
  return sections.join(String.fromCharCode(10) + String.fromCharCode(10));
}

export const KILO_BROWSER_TOOLS: KiloProviderTool[] = [
  { type: "function", function: { name: "read", description: "Read a project file or directory. Never access credentials or environment secrets.", parameters: { type: "object", properties: { filePath: { type: "string" }, offset: { type: "number" }, limit: { type: "number" } }, required: ["filePath"], additionalProperties: false } } },
  { type: "function", function: { name: "write", description: "Write a complete project file. Requires user approval.", parameters: { type: "object", properties: { filePath: { type: "string" }, content: { type: "string" } }, required: ["filePath", "content"], additionalProperties: false } } },
  { type: "function", function: { name: "edit", description: "Replace exact text in a project file. Requires user approval.", parameters: { type: "object", properties: { filePath: { type: "string" }, oldString: { type: "string" }, newString: { type: "string" }, replaceAll: { type: "boolean" } }, required: ["filePath", "oldString", "newString"], additionalProperties: false } } },
  { type: "function", function: { name: "glob", description: "Find project files by glob pattern.", parameters: { type: "object", properties: { pattern: { type: "string" }, path: { type: "string" } }, required: ["pattern"], additionalProperties: false } } },
  { type: "function", function: { name: "grep", description: "Search project file contents using a regular expression.", parameters: { type: "object", properties: { pattern: { type: "string" }, path: { type: "string" }, include: { type: "string" } }, required: ["pattern"], additionalProperties: false } } },
  { type: "function", function: { name: "bash", description: "Run a bash command in the browser WebContainer project. Use workdir for a project-relative working directory. Requires user approval.", parameters: { type: "object", properties: { command: { type: "string" }, timeout: { type: "number" }, workdir: { type: "string" }, description: { type: "string" } }, required: ["command"], additionalProperties: false } } },
  { type: "function", function: { name: "delete_file", description: "Delete a project file. Requires user approval.", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false } } },
  { type: "function", function: { name: "apply_patch", description: "Apply a Kilo patch containing Add File, Update File and Delete File sections. Requires approval.", parameters: { type: "object", properties: { patchText: { type: "string" } }, required: ["patchText"], additionalProperties: false } } },
  { type: "function", function: { name: "websearch", description: "Search the web using Kilo's Exa-backed search service. Requires a Kilo API token.", parameters: { type: "object", properties: { query: { type: "string" }, numResults: { type: "number" }, type: { type: "string", enum: ["auto", "fast", "deep"] } }, required: ["query"], additionalProperties: false } } },
  { type: "function", function: { name: "webfetch", description: "Fetch a public HTTP or HTTPS webpage from the browser and extract readable text. Some sites block browser CORS requests.", parameters: { type: "object", properties: { url: { type: "string" }, format: { type: "string", enum: ["text", "markdown", "html"] }, timeout: { type: "number" } }, required: ["url"], additionalProperties: false } } },
  { type: "function", function: { name: "skill", description: "Load a project skill by its directory name. Discover skills with glob patterns matching **/SKILL.md first.", parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false } } },
  { type: "function", function: { name: "question", description: "Ask the user one or more clarifying questions with selectable options. Use this when an important product decision is ambiguous.", parameters: { type: "object", properties: { questions: { type: "array", items: { type: "object", properties: { question: { type: "string" }, header: { type: "string" }, options: { type: "array", items: { type: "object", properties: { label: { type: "string" }, description: { type: "string" } }, required: ["label", "description"], additionalProperties: false } }, multiple: { type: "boolean" }, custom: { type: "boolean" }, default: { type: "string" } }, required: ["question", "header", "options"], additionalProperties: false } } }, required: ["questions"], additionalProperties: false } } },
  { type: "function", function: { name: "task", description: "Delegate a focused coding or research task to a specialist subagent. The subagent shares this project workspace and requests approval for writes and commands.", parameters: { type: "object", properties: { description: { type: "string" }, prompt: { type: "string" }, subagent_type: { type: "string" }, task_id: { type: "string" }, command: { type: "string" } }, required: ["description", "prompt", "subagent_type"], additionalProperties: false } } },
  { type: "function", function: { name: "todowrite", description: "Update the current task checklist.", parameters: { type: "object", properties: { todos: { type: "array", items: { type: "object", properties: { text: { type: "string" }, status: { type: "string", enum: ["pending", "in_progress", "completed"] } }, required: ["text", "status"], additionalProperties: false } } }, required: ["todos"], additionalProperties: false } } },
  { type: "function", function: { name: "list_files", description: "List project files. Use a path prefix to narrow the listing.", parameters: { type: "object", properties: { path: { type: "string", description: "Optional directory path relative to the project root." } }, additionalProperties: false } } },
  { type: "function", function: { name: "read_file", description: "Read a text file from the project. Never read secrets, environment files, credentials or dependency directories.", parameters: { type: "object", properties: { path: { type: "string" }, offset: { type: "number" }, limit: { type: "number" } }, required: ["path"], additionalProperties: false } } },
  { type: "function", function: { name: "write_file", description: "Create or replace a project text file. This modifies the user's workspace and requires approval.", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"], additionalProperties: false } } },
  { type: "function", function: { name: "edit_file", description: "Replace an exact text occurrence in a project file. This modifies the user's workspace and requires approval.", parameters: { type: "object", properties: { path: { type: "string" }, old_text: { type: "string" }, new_text: { type: "string" }, replace_all: { type: "boolean" } }, required: ["path", "old_text", "new_text"], additionalProperties: false } } },
  { type: "function", function: { name: "search_files", description: "Search project text files for a literal or regular expression pattern.", parameters: { type: "object", properties: { query: { type: "string" }, path: { type: "string" }, include: { type: "string" } }, required: ["query"], additionalProperties: false } } },
  { type: "function", function: { name: "run_command", description: "Run a project command in the browser's WebContainer. Use package scripts for install, test, build and dev. This executes code and requires approval.", parameters: { type: "object", properties: { command: { type: "string", description: "Command and arguments to run in the project shell." }, timeout_ms: { type: "number" } }, required: ["command"], additionalProperties: false } } },
  { type: "function", function: { name: "update_todos", description: "Update the task checklist for the current agent session.", parameters: { type: "object", properties: { todos: { type: "array", items: { type: "object", properties: { text: { type: "string" }, status: { type: "string", enum: ["pending", "in_progress", "completed"] } }, required: ["text", "status"], additionalProperties: false } } }, required: ["todos"], additionalProperties: false } } },
];

async function browserPathExists(runtime: Awaited<ReturnType<typeof getBrowserRuntime>>, path: string): Promise<boolean> {
  try { await runtime.fs.readdir(path); return true; } catch {
    try { await runtime.fs.readFile(path); return true; } catch { return false; }
  }
}

export async function executeKiloBrowserTool(
  call: KiloBrowserToolCall,
  options: {
    projectId: string;
    workspaceId?: string;
    onPermission?: (permission: KiloBrowserPermission) => Promise<boolean>;
    onOutput?: (chunk: string) => void;
    signal?: AbortSignal;
    onTodos?: (todos: Array<{ text: string; status: "pending" | "in_progress" | "completed" }>) => void;
    kiloApiKey?: string;
  },
): Promise<KiloBrowserToolResult> {
  const runtime = await getBrowserRuntime();
  const root = ".";
  const workspaceRoot = runtime.workdir;
  const snapshotProjectId = options.workspaceId ?? options.projectId;
  const checkpoint = (label: string) => createKiloBrowserSnapshot(snapshotProjectId, runtime, label);
  const args = call.arguments;
  const stringArg = (key: string) => typeof args[key] === "string" ? args[key] as string : "";
  const requirePermission = async (risk: KiloBrowserPermission["risk"], description: string) => {
    const permission = { tool: call.name, description, input: args, risk };
    if (!options.onPermission) throw new Error("This action is blocked because the approval interface is unavailable.");
    if (!(await options.onPermission(permission))) throw new Error("The user declined this action.");
  };

  try {
    let output = "";
    switch (call.name) {
      case "list_files":
      case "glob": {
        const rawPrefix = stringArg("path");
        const prefix = rawPrefix ? normalizeKiloBrowserPath(rawPrefix, workspaceRoot) : "";
        const files = await listFiles(root, prefix);
        const pattern = stringArg("pattern") || "**/*";
        output = files.filter((file) => matchesKiloBrowserGlob(pattern, file)).slice(0, 5000).join("\n") || "No project files found.";
        break;
      }
      case "read_file":
      case "read": {
        const path = normalizeKiloBrowserPath(stringArg("path") || stringArg("filePath"), workspaceRoot);
        try {
          const entries = await runtime.fs.readdir(`${root}/${path}`);
          output = entries.map((entry) => typeof entry === "string" ? entry : new TextDecoder().decode(entry)).join("\n") || "Directory is empty.";
          break;
        } catch {
          // A file path is expected when directory enumeration is unavailable.
        }
        const file = await runtime.fs.readFile(`${root}/${path}`, "utf-8");
        const lines = String(file).split("\n");
        const offset = Math.max(0, Number(args.offset ?? 0));
        const limit = Math.min(2000, Math.max(1, Number(args.limit ?? 2000)));
        output = lines.slice(offset, offset + limit).join("\n").slice(0, MAX_READ_CHARS);
        break;
      }
      case "write_file":
      case "write": {
        const path = normalizeKiloBrowserPath(stringArg("path") || stringArg("filePath"), workspaceRoot);
        if (!path) throw new Error("A file path inside the project is required.");
        await requirePermission("write", `Create or replace ${path}`);
        await checkpoint("Before writing " + path);
        const content = stringArg("content");
        if (content.length > 2_000_000) throw new Error("File exceeds the 2 MB per-write safety limit.");
        const target = `${root}/${path}`;
        const parent = target.slice(0, target.lastIndexOf("/"));
        await runtime.fs.mkdir(parent, { recursive: true });
        await runtime.fs.writeFile(target, content);
        output = `Wrote ${path} (${content.length} characters).`;
        break;
      }
      case "edit_file":
      case "edit": {
        const path = normalizeKiloBrowserPath(stringArg("path") || stringArg("filePath"), workspaceRoot);
        if (!path) throw new Error("A file path inside the project is required.");
        await requirePermission("write", `Edit ${path}`);
        await checkpoint("Before editing " + path);
        const target = `${root}/${path}`;
        const current = String(await runtime.fs.readFile(target, "utf-8"));
        const oldText = stringArg("old_text") || stringArg("oldString");
        const newText = stringArg("new_text") || stringArg("newString");
        if (!oldText || !current.includes(oldText)) throw new Error("The exact old_text was not found. Read the file again and provide an exact match.");
        const replaceAll = args.replace_all === true || args.replaceAll === true;
        const updated = replaceAll ? current.split(oldText).join(newText) : current.replace(oldText, newText);
        await runtime.fs.writeFile(target, updated);
        output = `Updated ${path}.`;
        break;
      }
      case "search_files":
      case "grep": {
        const query = stringArg("query") || stringArg("pattern");
        if (!query) throw new Error("A search query is required.");
        const prefix = stringArg("path");
        if (prefix) normalizeKiloBrowserPath(prefix, workspaceRoot);
        const files = await listFiles(root, prefix);
        const include = stringArg("include");
        const matcher = (() => { try { return new RegExp(query, "i"); } catch { return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); } })();
        const matches: string[] = [];
        for (const path of files) {
          if (include && !matchesKiloBrowserGlob(include, path.split("/").pop() ?? path)) continue;
          if (options.signal?.aborted) throw new Error("Search cancelled.");
          let text: string;
          try { text = String(await runtime.fs.readFile(`${root}/${path}`, "utf-8")); } catch { continue; }
          const lines = text.split("\n");
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i] ?? ""; if (matcher.test(line)) matches.push(`${path}:${i + 1}: ${line.slice(0, 400)}`);
            matcher.lastIndex = 0;
            if (matches.length >= MAX_SEARCH_RESULTS) break;
          }
          if (matches.length >= MAX_SEARCH_RESULTS) break;
        }
        output = matches.join("\n") || "No matches found.";
        break;
      }
      case "apply_patch": {
        const patchText = stringArg("patchText");
        const hunks = parseKiloBrowserPatch(patchText);
        const planned: Array<{ type: KiloPatchHunk["type"]; path: string; target: string; content?: string }> = [];
        for (const hunk of hunks) {
          const path = normalizeKiloBrowserPath(hunk.path, workspaceRoot);
          if (!path) throw new Error("Patch paths must point to files inside the project.");
          if (hunk.type === "add") {
            if (await browserPathExists(runtime, root + "/" + path)) throw new Error("Cannot add " + path + ": the file already exists.");
            planned.push({ type: "add", path, target: path, content: hunk.content });
          } else if (hunk.type === "delete") {
            if (!(await browserPathExists(runtime, root + "/" + path))) throw new Error("Cannot delete " + path + ": the file does not exist.");
            planned.push({ type: "delete", path, target: path });
          } else {
            const current = String(await runtime.fs.readFile(`${root}/${path}`, "utf-8"));
            const content = applyKiloPatchChunks(current, hunk.chunks, path);
            const target = hunk.movePath ? normalizeKiloBrowserPath(hunk.movePath, workspaceRoot) : path;
            if (!target) throw new Error("Patch move target must point to a file inside the project.");
            if (target !== path && await browserPathExists(runtime, root + "/" + target)) throw new Error("Cannot move " + path + ": target " + target + " already exists.");
            planned.push({ type: "update", path, target, content });
          }
        }
        await requirePermission("write", `Apply ${planned.length} file change(s): ${planned.map((item) => item.path).join(", ").slice(0, 400)}`);
        await checkpoint("Before applying a patch");
        for (const item of planned) {
          const targetPath = `${root}/${item.target}`;
          if (item.type === "delete") { await runtime.fs.rm(`${root}/${item.path}`); continue; }
          const parent = targetPath.slice(0, targetPath.lastIndexOf("/"));
          await runtime.fs.mkdir(parent, { recursive: true });
          await runtime.fs.writeFile(targetPath, item.content ?? "");
          if (item.target !== item.path) await runtime.fs.rm(`${root}/${item.path}`);
        }
        output = `Applied patch to ${planned.length} file(s): ${planned.map((item) => item.path).join(", ")}`;
        break;
      }
      case "skill": {
        const name = stringArg("name").trim();
        if (!name) throw new Error("A skill name is required.");
        const files = await listFiles(root);
        const matches = files.filter((file) => file.split("/").pop()?.toLowerCase() === "skill.md" && file.split("/").slice(-2, -1)[0]?.toLowerCase() === name.toLowerCase());
        if (!matches.length) throw new Error(`Skill '${name}' was not found. Discover project skills with glob pattern **/SKILL.md.`);
        const path = matches[0]; if (!path) throw new Error("The selected project skill could not be found.");
        await requirePermission("read", `Load project skill: ${name}`);
        const content = String(await runtime.fs.readFile(`${root}/${path}`, "utf-8")).slice(0, 80_000);
        const directory = path.slice(0, path.lastIndexOf("/"));
        const related = files.filter((file) => file.startsWith(directory + "/") && file !== path).slice(0, 40);
        output = "<skill_content name=\"" + name + "\">\n# Skill: " + name + "\n\n" + content + "\n\nBase directory: " + directory + "\nRelated files:\n" + related.join("\n") + "\n</skill_content>";
        break;
      }
      case "websearch": {
        const query = stringArg("query").trim();
        if (!query) throw new Error("A web search query is required.");
        if (!options.kiloApiKey) throw new Error("Kilo web search requires a Kilo API token. Connect Kilo Gateway with a personal access token to enable search.");
        await requirePermission("read", `Search the web for: ${query.slice(0, 160)}`);
        const response = await fetch("https://api.kilo.ai/api/exa/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${options.kiloApiKey}` },
          body: JSON.stringify({ query, type: ["auto", "fast", "deep"].includes(stringArg("type")) ? stringArg("type") : "auto", numResults: Math.min(10, Math.max(1, Number.isFinite(Number(args.numResults ?? 8)) ? Number(args.numResults ?? 8) : 8)), contents: { highlights: true } }),
          ...(options.signal ? { signal: options.signal } : {}),
          credentials: "omit",
          referrerPolicy: "no-referrer",
        });
        if (!response.ok) throw new Error(`Kilo web search failed (${response.status}).`);
        const data = await response.json() as { results?: Array<{ title?: string; url?: string; publishedDate?: string; highlights?: string[] }> };
        output = (data.results ?? []).map((item, index) => {
          const title = item.title ?? item.url ?? "Result";
          const date = item.publishedDate ? ` (${item.publishedDate})` : "";
          const highlights = item.highlights?.length ? "\n" + item.highlights.join("\n") : "";
          return `[${index + 1}] ${title}\n${item.url ?? ""}${date}${highlights}`;
        }).join("\n\n") || "No search results found.";
        break;
      }
      case "webfetch": {
        const value = stringArg("url").trim();
        let url: URL;
        try { url = new URL(value); } catch { throw new Error("Enter a valid public webpage URL."); }
        if (!["http:", "https:"].includes(url.protocol) || !isPublicWebHost(url.hostname)) {
          throw new Error("Only public HTTP or HTTPS webpages can be fetched.");
        }
        if (options.signal?.aborted) throw new DOMException("The webpage request was cancelled.", "AbortError");
        const controller = new AbortController();
        const abort = () => controller.abort();
        options.signal?.addEventListener("abort", abort, { once: true });
        const requestedTimeout = Number(args.timeout ?? 30) * 1000;
        const timeout = Math.min(120_000, Math.max(1000, Number.isFinite(requestedTimeout) ? requestedTimeout : 30_000));
        const timer = setTimeout(abort, timeout);
        try {
          const response = await fetch(url.toString(), { signal: controller.signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" });
          if (!response.ok) throw new Error(`Web fetch failed (${response.status}).`);
          if (!response.body) throw new Error("The webpage returned no readable response body.");
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let body = "";
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              body += decoder.decode(value, { stream: true });
              if (body.length > 1_000_000) { await reader.cancel(); throw new Error("Webpage content exceeded the 1 MB browser-fetch limit."); }
            }
            body += decoder.decode();
          } finally { reader.releaseLock(); }
          const type = response.headers.get("content-type") ?? "";
          if (type.includes("html") && args.format !== "html") {
            const document = new DOMParser().parseFromString(body, "text/html");
            document.querySelectorAll("script,style,noscript,svg,nav,footer,header,form").forEach((node) => node.remove());
            body = (document.body?.innerText ?? document.body?.textContent ?? "").replace(/\n{3,}/g, "\n\n");
          }
          output = body.slice(0, 100_000);
        } catch (error) {
          if (error instanceof TypeError) throw new Error("This website blocks browser CORS access. The browser runtime cannot bypass that site restriction.");
          throw error;
        } finally {
          clearTimeout(timer);
          options.signal?.removeEventListener("abort", abort);
        }
        break;
      }
      case "delete_file": {
        const path = normalizeKiloBrowserPath(stringArg("path"), workspaceRoot);
        if (!path) throw new Error("A file path inside the project is required.");
        await requirePermission("write", `Delete ${path}`);
        await checkpoint("Before deleting " + path);
        await runtime.fs.rm(`${root}/${path}`);
        output = `Deleted ${path}.`;
        break;
      }
      case "run_command":
      case "shell":
      case "bash": {
        const command = stringArg("command").trim();
        if (!command) throw new Error("A command is required.");
        await requirePermission("execute", `Run project command: ${command.slice(0, 200)}`);
        await checkpoint("Before command: " + command.slice(0, 80));
        const requestedTimeout = Number(args.timeout ?? args.timeout_ms ?? 120_000);
        const timeout = Math.min(300_000, Math.max(1000, Number.isFinite(requestedTimeout) ? requestedTimeout : 120_000));
        const workdir = stringArg("workdir");
        const cwd = workdir ? `${root}/${normalizeKiloBrowserPath(workdir, workspaceRoot)}` : root;
        if (options.signal?.aborted) throw new DOMException("The command was cancelled.", "AbortError");
        const process = await runtime.spawn("/bin/jsh", ["-c", command], { cwd, env: { CI: "1", FORCE_COLOR: "0" } });
        let outputText = "";
        let timer: ReturnType<typeof setTimeout> | undefined;
        const abortProcess = () => process.kill();
        options.signal?.addEventListener("abort", abortProcess, { once: true });
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(() => { process.kill(); reject(new Error(`Command timed out after ${timeout}ms.`)); }, timeout);
        });
        const outputPromise = (async () => {
          const reader = process.output.getReader();
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (value) {
                outputText += value;
                if (outputText.length > 60_000) outputText = outputText.slice(-60_000);
                options.onOutput?.(value);
              }
            }
          } finally { reader.releaseLock(); }
          return process.exit;
        })();
        let exitCode: number;
        try { exitCode = await Promise.race([outputPromise, timeoutPromise]); }
        finally {
          if (timer) clearTimeout(timer);
          options.signal?.removeEventListener("abort", abortProcess);
        }
        output = `Exit code: ${exitCode}\n${outputText.slice(-30_000)}`;
        if (exitCode !== 0) throw new Error(output);
        break;
      }
      case "update_todos":
      case "todowrite": {
        const todos = Array.isArray(args.todos) ? args.todos as Array<{ text: string; status: "pending" | "in_progress" | "completed" }> : [];
        options.onTodos?.(todos);
        output = JSON.stringify(todos);
        break;
      }
      default:
        throw new Error(`Unknown Kilo browser tool: ${call.name}`);
    }
    return { toolCallId: call.id, name: call.name, output };
  } catch (error) {
    return { toolCallId: call.id, name: call.name, output: error instanceof Error ? error.message : String(error), isError: true };
  }
}
