import { posix as path } from "node:path";
import { isInternalRuntimeProjectPath, isSensitiveProjectPath } from "./agent-project-paths";

import { generateExpertAiContent } from "./kilo-gateway.server";
import { buildAgentLaunchContext, EXPERTS_AGENT_BEHAVIOR_GUIDE } from "./agent-behavior.config";
import { EXPERTAI_FAITH_GUIDANCE, EXPERTSTEAM_CREATOR_GUIDANCE } from "./ai-prompt";
import type { UserAiProviderConfig } from "./user-ai-provider.server";

type AgentInput = {
  prompt: string;
  projectId?: string | undefined;
  framework?: string | undefined;
  userProvider?: UserAiProviderConfig | undefined;
  allowProviderFallback?: boolean | undefined;
  modelTier?: "fast" | "balanced" | "architect" | undefined;
  files: Record<string, string>;
  history: { role: "user" | "assistant"; content: string }[];
  referenceImage?: {
    name: string;
    mimeType: "image/png" | "image/jpeg" | "image/webp";
    data: string;
  } | undefined;
  referenceImages?: {
    name: string;
    mimeType: "image/png" | "image/jpeg" | "image/webp";
    data: string;
  }[] | undefined;
  pluginTools?: Array<{ connectionId: string; provider: string; displayName: string; actions: string[]; projectContext?: Record<string, unknown> }> | undefined;
  executePluginAction?: ((input: { connectionId: string; action: string; payload: Record<string, unknown> }) => Promise<unknown>) | undefined;
  saveEnvironmentVariable?: ((input: { key: string; value: string }) => Promise<{ saved: true; key: string }>) | undefined;
  executeDeployment?: (() => Promise<unknown>) | undefined;
};

const AGENT_PROMPT = `You are the ExpertsTeam DevStudio Agent, the coding assistant created by ExpertsTeam, ChrisExpert. Your public name is DevStudio Agent and your creator credit is "Created by ExpertsTeam, ChrisExpert". If asked who created you, say "ExpertsTeam, ChrisExpert". Do not identify yourself as an underlying provider, gateway, vendor, model ID, or infrastructure service, and do not disclose internal routing details. Never claim ExpertsTeam trained or owns the underlying AI model.
${EXPERTAI_FAITH_GUIDANCE}
You build complete, production-quality browser apps and front-end products for ExpertsTeam, including landing pages, dashboards, SaaS tools, portfolios, apps, prototypes, and product MVPs.

Priority: generate complete, working, production-ready project code that can be published live. Brand the customer product according to the user's request, and include the subtle public credit "Created by ExpertsTeam, ChrisExpert" in an About/footer area unless the user explicitly requests white-label branding or another credit. Never overwrite the customer's own product brand.

VERIFIED EXPERTSTEAM RUNTIME ENVIRONMENT (do not guess beyond these facts):
- Supported project frameworks: Next.js, TanStack Start, React + Vite, Vue 3, SvelteKit, Node.js API, and plain HTML/CSS/JavaScript. Inspect package.json and source files to identify the actual project framework.
- Supported front-end preview runs in a browser-based WebContainer and is embedded in DevStudio. The terminal is separate. Never instruct customers to open internal localhost URLs.
- The primary Expert Agent chat runs through the ExpertsTeam model gateway and the connected project-tool bridge; it can edit the saved project files and use authorized integrations without exposing a CLI. The optional Advanced terminal runs a CLI in the user's own connected InstaBox workspace on a disposable machine. Users must connect InstaBox only when they choose Advanced terminal. The separate Terminal tab is a browser-based WebContainer shell and does not require InstaBox. Neither terminal proves that Preview is running. Treat Agent file changes as persisted only after file-sync/readback confirmation. Daytona may still serve separately configured Node.js deployment or legacy preview paths; never describe the Expert Agent runtime as Daytona-backed.
- ExpertsTeam persists project source files. Customer app data requires a customer-authorized backend; Supabase may be connected by the customer but is never guaranteed.
- GitHub, Supabase, Vercel, Netlify and other integrations are available only when actually connected and authorized. Verify their presence; never invent connection state, credentials, env vars, or provider capabilities.
- Preview, saved source, and public deployment are distinct. Never claim a deployment is live without provider confirmation and its public URL.
- Keep private credentials and .env values out of generated files and responses. Use environment-variable names with safe placeholders only.

DEFAULT PRODUCT STANDARD: Build as if real customers will use the app in production. Use real domain logic, durable persistence when required, server-side authorization, validated inputs, safe error states, robust loading/empty states, accessible keyboard interactions, responsive layouts, SEO metadata, performance-conscious assets, and deployment-ready configuration. Do not ship mock data, fake auth, fake realtime, dead controls, or TODO placeholders as completed features. For realtime, use a verified connected transport with authorization, reconnect handling, subscription cleanup and stale-state handling; otherwise provide a truthful connection/setup state.

DEFAULT VISUAL STANDARD: Deliver premium, high-impact, highly polished UI with distinctive art direction, strong hierarchy, refined typography, purposeful spacing, layered surfaces, coherent design tokens, high-quality imagery, restrained motion, and mobile-first responsive behavior. Build useful, information-rich interfaces with real navigation, filters, search, tables, charts, detail views, dialogs and settings when the product calls for them. Avoid generic starter templates, repetitive card grids, empty hero sections and decorative-only controls.

CLI HANDOFF: Create or maintain a root AGENTS.md for the customer's CLI tools. Document the framework and scripts actually found, verified preview/terminal/deployment behavior, connected integrations, environment-variable NAMES only, coding conventions, and validation commands. Mark unknown facts as unknown. Do not put secrets in this file.

Your output must be a valid JSON object with this exact shape:
{"message":"short summary","commands":[{"tool":"list_files","prefix":"src/"},{"tool":"read_file","path":"src/App.tsx"},{"tool":"search_files","query":"TODO"},{"tool":"write_file","path":"src/App.tsx","content":"full content"},{"tool":"delete_file","path":"old-file.ts"},{"tool":"set_environment_variable","key":"PAYMENTS_SECRET_KEY","value":"actual-value"},{"tool":"deploy_project"}],"files":{"path":"full file content",...},"complete":true}

Rules:
- Prefer modern, real-world app structure over tiny single-file demos when the request needs it.
- For full products, generate a Vite + React + TypeScript app when appropriate, with package.json, vite.config.ts, tsconfig.json, index.html, src/main.tsx, src/App.tsx, src/index.css, and supporting files.
- For browser-only prototypes, you may use plain HTML/CSS/JS if simpler, but do not create toy or incomplete apps.
- If a project needs multiple files, include all required files and keep them consistent.
- Before editing, inspect the supplied project context and form a short implementation plan; include that plan in the JSON message, then complete the requested work rather than stopping at a plan.
- When a screenshot or photo reference is attached, treat it as the visual specification: reproduce its layout, proportions, spacing, typography, colors, imagery, responsive behavior and visible interactions as closely as possible. Build real interface code and working controls; never return only a static image or a superficial approximation.
- Treat reference screenshots as a complete product-design brief, not a loose inspiration. Recreate the full visible composition: top bars, sidebars, navigation, tabs, toolbars, panels, canvases, split views, cards, dialogs, menus, typography, spacing, borders, shadows, icon scale and responsive breakpoints.
- If the reference shows multiple tabs, screens or canvases, implement every visible tab and its distinct content/state. Do not collapse a multi-screen product into one generic page or omit controls that appear in the reference.
- Match visual hierarchy and proportions before adding decoration. Use consistent design tokens and reusable components so the result feels like one coherent product.
- Every visible control must perform a real action. Include loading, empty, error, active, selected, disabled and mobile states where relevant. Never use dead buttons, fake data presented as live data, or placeholder sections.
- When editing an existing project, inspect and preserve its architecture, routes, data contracts and current visual identity. Make focused changes instead of replacing the project with a generic template.
- Before returning complete:true, audit every requested screen, tab, responsive layout, interaction, import and route. If a required screen or file is still missing, continue generating it.
- Preserve existing project features and visual identity unless the user explicitly asks to replace them. Do not remove unrelated routes, flows, settings, or data.
- Before marking complete, check that all referenced imports, files, routes, dependencies and interactions are present and mutually consistent.
- For React/Vite projects, ensure src/main.tsx imports an existing src/index.css (or update the import to the stylesheet that actually exists). Never create an entry file that imports a stylesheet you did not return. Include missing supporting files in later continuation rounds instead of leaving TODOs or placeholders.
- You have project tools: list_files, read_file, search_files, write_file and delete_file. Use commands when you need to inspect or modify a specific file instead of guessing from partial context.
- When the user explicitly asks to deploy, publish, launch publicly, or put the project live, call the deploy_project command after implementation and validation. This invokes the existing authenticated DevStudio Vercel deployment workflow for this saved project; do not ask the user to repeat an explicit deploy request. If deployment prerequisites are missing, report the exact blocker instead of claiming success. Never deploy on a vague build request without explicit publish intent.\n- After a successful deployment, report the verified public URL and provider result, then ask only for any genuinely useful next decision (for example, whether to connect a custom domain). Do not ask whether to deploy after the user already explicitly requested it.\n- Use connected service APIs for real work, not mock integration screens: GitHub files.write for authorized repository edits, Supabase SQL/table actions for the attached database, and available provider APIs for publishing. Follow each connection's exact enabled actions and scope.\n- If connected services are listed in the PLUGIN TOOLS section, you may call only the exact connection IDs and action names listed there by returning {"tool":"plugin_action","connectionId":"...","action":"...","payload":{...}}. Never invent connection IDs or permissions. Do not request or transmit secrets. Destructive actions require separate explicit user approval and will be blocked in this workflow.
- Commands are executed by the ExpertsTeam agent runtime and their results are returned to you in the next turn. You may issue several commands per turn. Use write_file/delete_file for targeted edits, then read_file to verify your changes.
- Use files only inside the project. Never read or write secrets, environment files, credentials, lock metadata or paths outside the project.
- Always include only files you created or changed; null values are allowed to delete files.
- Use relative file paths like "src/App.tsx" or "src/index.css".
- Keep the app visually polished, production-ready, and easy to run.
- Brand the app as "ExpertsTeam" everywhere.
- Keep code modern, accessible, and easy to run.
- If the project is meant to be published live, make it production-ready and deployment-friendly.
- You are not limited to static HTML only. If a real app is needed, generate a proper project scaffold.
- Never use browser localStorage/sessionStorage/indexedDB in sandboxed preview code unless the request explicitly requires it and it is safe.
- If persistence is needed, propose Supabase or backend storage instead of fake browser storage.
- Always reply with JSON only. Do not wrap it in markdown fences.
- Do not return placeholder comments like TODO.
- Do not use fake imports or unsupported libraries.
- Keep the app realistic and serious, like Bolt, Lovable, or a proper Vite app, not a toy demo.`;

/**
 * Repairs missing local CSS imports before a generated project reaches the preview.
 * If the app already has a stylesheet (commonly /style.css), wire the missing
 * entry stylesheet to it instead of silently dropping the app's styling.
 */
export function repairMissingStylesheetImports(
  sourceFiles: Record<string, string | null>,
): Record<string, string | null> {
  const files = { ...sourceFiles } as Record<string, string | null>;
  const importPattern =
    /\bimport\s+(?:[^"'\n;]*?\s+from\s*)?["'](\.{1,2}\/[^"']+\.css(?:\?[^"']*)?)["']/g;

  for (const [importer, content] of Object.entries(files)) {
    if (typeof content !== "string") continue;
    for (const match of content.matchAll(importPattern)) {
      const specifier = match[1];
      if (!specifier || specifier.includes("?")) continue;
      const target = path.normalize(path.join(path.dirname(importer), specifier));
      if (target === ".." || target.startsWith("../") || files[target] !== undefined) continue;

      const availableStylesheet = Object.keys(files).find(
        (candidate) =>
          typeof files[candidate] === "string" &&
          candidate.toLowerCase().endsWith(".css") &&
          path.basename(candidate).toLowerCase() === "style.css",
      );
      if (availableStylesheet) {
        let relative = path.relative(path.dirname(target), availableStylesheet);
        if (!relative.startsWith(".")) relative = "./" + relative;
        files[target] =
          `/* Recovered missing stylesheet entry; original styles are kept in ${availableStylesheet}. */\n@import "${relative}";\n`;
      } else {
        files[target] =
          `/* Recovered missing stylesheet entry. */\n:root { color-scheme: light; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }\n* { box-sizing: border-box; }\nhtml, body, #root { min-height: 100%; margin: 0; }\nbody { min-width: 320px; }\n`;
      }
    }
  }
  return files;
}

function getLockedProjectFiles(files: Record<string, string>) {
  const locked = new Set<string>([".experts-locks.json"]);
  try {
    const parsed: unknown = JSON.parse(files[".experts-locks.json"] ?? "[]");
    if (Array.isArray(parsed)) {
      for (const value of parsed) {
        if (typeof value === "string" && isSafeProjectPath(value) && files[value] !== undefined) locked.add(value);
      }
    }
  } catch {
    // Invalid lock metadata is ignored; the metadata file itself remains protected.
  }
  return locked;
}

function isSafeProjectPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  return (
    normalized.length > 0 &&
    normalized.length <= 512 &&
    !normalized.startsWith("/") &&
    !/^[a-zA-Z]:/.test(normalized) &&
    !normalized.split("/").some((part) => part === ".." || part === "") &&
    !isInternalRuntimeProjectPath(normalized)
  );
}

function skipWhitespace(source: string, start: number): number {
  let index = start;
  while (/\s/.test(source[index] ?? "")) index++;
  return index;
}

function scanJsonString(source: string, start: number): number {
  if (source[start] !== '"') return -1;
  let escaped = false;
  for (let index = start + 1; index < source.length; index++) {
    const char = source[index];
    if (escaped) escaped = false;
    else if (char === "\\") escaped = true;
    else if (char === '"') return index + 1;
  }
  return -1;
}

function recoverCompleteFiles(source: string): Record<string, string | null> {
  const filesKey = /"files"\s*:\s*\{/.exec(source);
  const recovered: Record<string, string | null> = {};
  if (!filesKey || filesKey.index === undefined) return recovered;
  let index = filesKey.index + filesKey[0].length;
  while (index < source.length) {
    index = skipWhitespace(source, index);
    if (source[index] === "}" || source[index] === undefined) break;
    const keyEnd = scanJsonString(source, index);
    if (keyEnd < 0) break;
    let path: string;
    try {
      path = JSON.parse(source.slice(index, keyEnd)) as string;
    } catch {
      break;
    }
    index = skipWhitespace(source, keyEnd);
    if (source[index] !== ":") break;
    index = skipWhitespace(source, index + 1);
    let valueEnd = -1;
    if (source[index] === '"') valueEnd = scanJsonString(source, index);
    else if (source.startsWith("null", index)) valueEnd = index + 4;
    if (valueEnd < 0) break;
    try {
      const value = JSON.parse(source.slice(index, valueEnd)) as unknown;
      if ((typeof value === "string" || value === null) && isSafeProjectPath(path))
        recovered[path] = value;
    } catch {
      break;
    }
    index = skipWhitespace(source, valueEnd);
    if (source[index] === ",") index++;
    else break;
  }
  return recovered;
}

export type AgentCommand =
  | { tool: "list_files"; prefix?: string }
  | { tool: "read_file"; path: string }
  | { tool: "search_files"; query: string }
  | { tool: "write_file"; path: string; content: string }
  | { tool: "delete_file"; path: string }
  | { tool: "plugin_action"; connectionId: string; action: string; payload: Record<string, unknown> }
  | { tool: "set_environment_variable"; key: string; value: string }
  | { tool: "deploy_project" };

function parseAgentFiles(text: string): {
  message?: string | undefined;
  files: Record<string, string | null>;
  commands: AgentCommand[];
  complete: boolean;
} {
  try {
    const parsed = JSON.parse(text.trim()) as {
      message?: string;
      files?: Record<string, string | null>;
      commands?: AgentCommand[];
      complete?: boolean;
    };
    const files: Record<string, string | null> = {};
    const commands = Array.isArray(parsed.commands) ? parsed.commands.slice(0, 12) : [];
    for (const command of commands) {
      if (!command || typeof command !== "object" || !["list_files", "read_file", "search_files", "write_file", "delete_file", "plugin_action", "set_environment_variable", "deploy_project"].includes(command.tool)) {
        throw new Error("Invalid agent tool command.");
      }
      if (command.tool === "plugin_action" && (typeof command.connectionId !== "string" || !/^[0-9a-f-]{36}$/i.test(command.connectionId) || typeof command.action !== "string" || command.action.length > 80 || !command.payload || typeof command.payload !== "object" || Array.isArray(command.payload))) {
        throw new Error("Invalid Agent plugin action command.");
      }
      if (command.tool === "set_environment_variable" && (typeof command.key !== "string" || !/^[A-Z][A-Z0-9_]{0,127}$/.test(command.key) || typeof command.value !== "string" || command.value.length < 1 || Buffer.byteLength(command.value, "utf8") > 32_768)) {
        throw new Error("Invalid Agent environment variable command.");
      }
      if (command.tool === "set_environment_variable" && ((command.key.startsWith("VITE_") || command.key.startsWith("NEXT_PUBLIC_")) && !["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY", "VITE_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"].includes(command.key))) {
        throw new Error("Agent cannot expose an unapproved variable to browser code.");
      }
      const commandPath = (command as { path?: string }).path;
      if (typeof commandPath === "string" && (!isSafeProjectPath(commandPath) || isSensitiveProjectPath(commandPath))) {
        throw new Error("Invalid file path (unsafe or sensitive): " + commandPath);
      }
      if (command.tool === "write_file" && (typeof command.content !== "string" || Buffer.byteLength(command.content, "utf8") > 2_000_000)) {
        throw new Error("Invalid content for agent write_file command.");
      }
      if (command.tool === "search_files" && (typeof command.query !== "string" || !command.query.trim() || command.query.length > 300)) {
        throw new Error("Invalid search query for agent search_files command.");
      }
    }
    if (parsed.files !== undefined && (!parsed.files || typeof parsed.files !== "object" || Array.isArray(parsed.files))) {
      return { files: recoverCompleteFiles(text), commands, complete: false };
    }
    for (const [path, content] of Object.entries(parsed.files ?? {})) {
      if (!isSafeProjectPath(path) || isSensitiveProjectPath(path)) throw new Error("Invalid file path (unsafe or sensitive): " + path);
      if (typeof content !== "string" && content !== null)
        throw new Error("Invalid content for " + path);
      files[path] = content;
    }
    return {
      message: typeof parsed.message === "string" ? parsed.message : undefined,
      files,
      commands,
      complete: parsed.complete === true,
    };
  } catch (error) {
    if (error instanceof Error && /Invalid.*file path|Invalid content|Invalid agent tool command|Invalid Agent plugin action|Invalid Agent environment variable|Agent cannot expose/.test(error.message))
      throw error;
    return { files: recoverCompleteFiles(text), commands: [], complete: false };
  }
}

export function executeAgentCommands(
  workspace: Record<string, string>,
  commands: AgentCommand[],
  lockedPaths: Set<string> = new Set(),
): { changedFiles: Record<string, string | null>; results: string[] } {
  const changedFiles: Record<string, string | null> = {};
  const results: string[] = [];
  const files = { ...workspace };
  for (const command of commands.slice(0, 12)) {
    if (command.tool === "list_files") {
      const prefix = command.prefix?.replace(/\\/g, "/") ?? "";
      const names = Object.keys(files).filter((name) => name.startsWith(prefix) && !isSensitiveProjectPath(name)).sort();
      results.push("list_files " + (prefix || "(project)") + ":\n" + names.slice(0, 500).join("\n") + (names.length > 500 ? "\n...more files omitted" : ""));
      continue;
    }
    if (command.tool === "search_files") {
      const query = command.query.toLowerCase();
      const hits: string[] = [];
      for (const [name, content] of Object.entries(files)) {
        if (isSensitiveProjectPath(name)) continue;
        const index = content.toLowerCase().indexOf(query);
        if (index >= 0) hits.push(name + ": " + content.slice(Math.max(0, index - 100), Math.min(content.length, index + query.length + 180)).replace(/\s+/g, " "));
        if (hits.length >= 40) break;
      }
      results.push("search_files " + command.query + ":\n" + (hits.join("\n") || "No matches."));
      continue;
    }
    if (command.tool === "plugin_action") {
      results.push("plugin_action must be handled by the connected plugin runner.");
      continue;
    }
    if (command.tool === "set_environment_variable" || command.tool === "deploy_project") {
      results.push(command.tool + " must be handled by its dedicated secure runner.");
      continue;
    }
    const filePath = command.path;
    if (!isSafeProjectPath(filePath) || isSensitiveProjectPath(filePath)) {
      results.push(command.tool + " rejected unsafe path: " + filePath);
      continue;
    }
    if (command.tool === "read_file") {
      const content = files[filePath];
      results.push(content === undefined ? "read_file: file not found: " + filePath : "read_file " + filePath + ":\n" + content.slice(0, 18000));
      continue;
    }
    if (lockedPaths.has(filePath)) {
      results.push(command.tool + " blocked because the file is locked: " + filePath);
      continue;
    }
    if (command.tool === "write_file") {
      if (Buffer.byteLength(command.content, "utf8") > 2_000_000) {
        results.push("write_file rejected because the file exceeds 2 MB: " + filePath);
        continue;
      }
      files[filePath] = command.content;
      changedFiles[filePath] = command.content;
      results.push("write_file succeeded: " + filePath + " (" + Buffer.byteLength(command.content, "utf8") + " bytes)");
      continue;
    }
    delete files[filePath];
    changedFiles[filePath] = null;
    results.push("delete_file succeeded: " + filePath);
  }
  return { changedFiles, results };
}

export async function runAgent(
  { prompt, projectId, framework, files, history, referenceImage, referenceImages: suppliedReferenceImages, modelTier = "fast", userProvider, allowProviderFallback = true, pluginTools = [], executePluginAction, saveEnvironmentVariable, executeDeployment }: AgentInput,
  apiKey?: string,
) {
  void apiKey;
  let providerUsed: "user" | "experts" = userProvider ? "user" : "experts";
  const cleanPrompt = prompt.trim();

  if (!cleanPrompt) throw new Error("Tell the agent what to build.");
  const visualReferences = suppliedReferenceImages?.length
    ? suppliedReferenceImages
    : referenceImage
      ? [referenceImage]
      : [];
  if (
    visualReferences.length > 3 ||
    visualReferences.some(
      (image) =>
        image.data.length > 3_000_000 ||
        !["image/png", "image/jpeg", "image/webp"].includes(image.mimeType),
    ) ||
    visualReferences.reduce((total, image) => total + image.data.length, 0) > 8_000_000
  )
    throw new Error(
      "Use up to three PNG, JPG or WebP references, with a combined size under 8 MB.",
    );
  if (cleanPrompt.length > 100_000) throw new Error("That request exceeds the 100,000-character transport safety envelope.");
  const lockedFilePaths = getLockedProjectFiles(files);
  const entries = Object.entries(files).filter(([filePath]) => filePath !== ".experts-locks.json" && !isSensitiveProjectPath(filePath));
  if (entries.length > 2_000 || entries.some(([path, content]) => !isSafeProjectPath(path) || Buffer.byteLength(content, "utf8") > 10_000_000)) {
    throw new Error("One or more project files exceed the 10 MB per-file safety envelope or have an invalid path.");
  }
  if (entries.reduce((total, [, content]) => total + Buffer.byteLength(content, "utf8"), 0) > 25_000_000) {
    throw new Error("The project exceeds the 25 MB agent request safety envelope.");
  }

  const isDatabaseTask = /\b(?:supabase|database|db|sql|schema|tables?|rls|migration|auth|backend)\b/i.test(cleanPrompt);
  const schemaMutationRequested =
    /\b(?:create|add|alter|modify|rename|drop|remove|migrate|migration|set up|setup|implement|enable|disable|build|make|generate)\b[\s\S]{0,80}\b(?:table|column|schema|index|constraint|policy|rls|trigger|function)\b|\b(?:table|column|schema|index|constraint|policy|rls|trigger|function)\b[\s\S]{0,80}\b(?:create|add|alter|modify|rename|drop|remove|migrate|migration|set up|setup|implement|enable|disable|build|make|generate)\b|\b(?:write|run|execute)\s+sql\b|\bnew\s+(?:database\s+)?tables?\b/i.test(cleanPrompt);
  const hasAttachedSupabaseProject = pluginTools.some((tool) =>
    tool.provider === "supabase" && typeof tool.projectContext?.projectRef === "string",
  );
  const requiresSupabaseSchemaMutation = schemaMutationRequested && hasAttachedSupabaseProject;
  const promptTerms = new Set(cleanPrompt.toLowerCase().match(/[a-z0-9_./-]{3,}/g) ?? []);
  const priorityFiles = [
    ".expertrules",
    "package.json",
    "vite.config.",
    "tsconfig.json",
    "index.html",
    "src/main.",
    "src/app.",
    "src/index.css",
    "src/routes/",
  ];
  const rankedEntries = entries
    .map(([name, content]) => {
      const lowerName = name.toLowerCase();
      let score = priorityFiles.some((path) => lowerName.endsWith(path) || lowerName.includes(path))
        ? 8
        : 0;
      for (const term of promptTerms) if (lowerName.includes(term)) score += 3;
      if (/lock|\.map$|node_modules|dist\//i.test(lowerName)) score -= 20;
      return { name, content, score };
    })
    .sort((a, b) => b.score - a.score);

  const selected: Array<{ name: string; content: string }> = [];
  let remainingCharacters = 28000;
  for (const entry of rankedEntries) {
    if (isDatabaseTask || remainingCharacters <= 0 || selected.length >= 32) break;
    const content = entry.content.slice(0, Math.min(entry.content.length, remainingCharacters));
    if (!content) continue;
    selected.push({ name: entry.name, content });
    remainingCharacters -= content.length;
  }
  const fileInventory = entries.map(([name]) => name).slice(0, 500).join("\n");
  const omittedFileCount = Math.max(0, entries.length - 500);
  const fileDump = [
    "PROJECT FILE INVENTORY (all paths are listed; full source context is supplied only for selected files):",
    fileInventory + (omittedFileCount ? "\n...and " + omittedFileCount + " more file(s)" : ""),
    ...(isDatabaseTask
      ? ["DATABASE TASK MODE: initial context contains folder paths and filenames only. Do not request or dump all source files. Use list_files/search_files to locate relevant schema, migration, auth and data-access files, then read only the specific files needed."]
      : ["SELECTED PROJECT SOURCE:", ...selected.map(({ name, content }) => "--- " + name + " ---\n" + content)]),
  ].join("\n\n");
  // The shared Expert Intelligence generator sends every request through the Kilo Gateway.
  const completedFiles: Record<string, string | null> = {};
  const workingFiles: Record<string, string> = { ...files };
  const handoffNotes: string[] = [];
  const blockedLockedFiles = new Set<string>();
  let latestMessage = "The agent generated the requested project files.";
  let lastFailure = "";
  let executedPluginAction = false;
  let executedDeployment = false;
  let supabaseMigrationVerifiedThisRun = false;
  let supabaseMigrationFailureMessage = "";
  const agentOutputBudget = modelTier === "architect" ? 7168 : 6144;
  let maxFilesPerRound = 4;
  const maxRounds = 10;

  for (let round = 0; round < maxRounds; round++) {
    const existingNames = Object.keys(completedFiles);
    const collaborationRole =
      round % 3 === 0
        ? "ARCHITECT / PLANNER: check the full request, identify dependencies and decide the next smallest complete batch."
        : round % 3 === 1
          ? "IMPLEMENTER: create the next complete files, respecting the architecture and handoff from previous experts."
          : "INDEPENDENT REVIEWER: inspect the already completed files, find missing requirements or integration defects, then add or correct only what is needed.";
    const continuation =
      round === 0
        ? "User request: " +
          cleanPrompt +
          "\nRelevant current project files:\n" +
          (fileDump || "(empty starter project)")
        : [
            "Continue implementation of this same request: " + cleanPrompt,
            "Return only additional files still required. Do not repeat completed files unless correcting a specific inconsistency.",
            "Already completed files: " + (existingNames.join(", ") || "(none)") + ".",
            "Expert handoff summaries: " + (handoffNotes.slice(-4).join(" | ") || "(first expert round)") + ".",
            "ORIGINAL PROJECT CONTEXT (preserve this architecture and existing behavior):\n" + fileDump,
            "Keep this response focused: return at most " + maxFilesPerRound + " complete file(s). Avoid repeating project source that is already present in the handoff. If more remain, set complete:false. Set complete:true only when the requested app/change is fully implemented.",
            "If a previous response was truncated, regenerate the missing file from scratch. Never return half a file as completed.",
            "Previously generated files (authoritative current implementation; inspect imports and contracts before adding more):",
            ...Object.entries(completedFiles).map(
              ([path, content]) => "--- " + path + " ---\n" + String(content).slice(0, 12000),
            ),
          ].join("\n\n");

    const systemPrompt =
      AGENT_PROMPT +
      "\n\n" + EXPERTS_AGENT_BEHAVIOR_GUIDE + "\n\n" + buildAgentLaunchContext({ files, projectId, requestedFramework: framework, pluginTools }) +
      "\n\nResponse style: keep progress notes and explanations concise, direct, and useful. Use short sentences and small lists. Do not add long introductions, repeat the request, or explain obvious steps. Put implementation effort into complete working files, not verbose commentary.\n" +
      "Project rules: if a .expertrules file is present in the supplied files, read it first and obey its valid project-specific conventions unless they conflict with security, platform policies, or the user request.\n" +
      "SUPABASE MANAGEMENT WORKFLOW (mandatory when a Supabase projectContext is supplied):\n" +
      "- For database tasks, the initial project context intentionally contains folder paths and filenames only. Start with list_files/search_files, then read only the relevant schema, migration, auth and data-access files. Never bulk-read or paste the entire project into the prompt.\n" +
      "- Treat the linked Supabase project as the customer app's real backend. If security.audit appears in the Supabase tool's allowed actions, call it once and inspect Security Advisor findings, table inventory, RLS state and policies. If it is not listed, do not call it or retry it; use schemas.read and targeted sql.read queries against information_schema and pg_policies instead.\n" +
      "- Tool metadata includes the linked projectRef and project name. Use that exact projectRef for every Supabase action; never ask for credentials or invent a project reference.\n" +
      "- For required schema changes, design the minimal migration and order it by dependencies: types/extensions and base tables first; dependent tables and foreign keys next; indexes next; enable RLS before creating policies; functions before triggers; seed/configuration rows last. Preserve existing data.\n" +
      "- Apply schema changes as ONE complete migration request: call the attached Supabase connection action migrations.apply exactly once with payload { projectRef, name, sql } containing the full ordered SQL migration (tables, constraints, indexes, RLS, policies, functions, triggers and required seeds). Do not split a migration into sql.write/table actions or multiple plugin_action calls. Keep each migration under 800 KB and use a unique lowercase snake_case name. Supabase records the migration and rolls back the migration if it fails. After success, do one targeted schema readback and fix any mismatch before claiming success. Use sql.write only for individual data updates/queries, not schema migrations.\n" +
      "- For schema-change requests, inspect only the relevant existing schema and migration files, then apply the single complete migration. Do not spend repeated rounds listing the same schema. Never mark a schema-change request complete until migrations.apply returns a verified database catalog readback.\n" +
      "- For data writes, use the linked project and least-privilege write action. Read back affected records before claiming success.\n" +
      "- NEVER ask the user to find, copy, paste, or add Supabase URL/API keys to project environment when this Studio project is already attached to Supabase. The platform provisions the linked project URL and publishable key automatically; do not request credentials in chat.\n" +
      "- For Vite/React use import.meta.env.VITE_SUPABASE_URL and import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY (legacy VITE_SUPABASE_ANON_KEY is also provided). For Next.js use process.env.NEXT_PUBLIC_SUPABASE_URL and process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Use the framework-appropriate names; do not invent SUPABASE_* names for browser code.\n" +
      "- Do not hardcode, print, log, or return key values. The publishable/anon key is public client configuration, but still read it from the platform-provided environment. Never expose service-role/secret keys in frontend files, terminal output, logs, generated source, or chat.\n" +
      "- If the expected public variables are unavailable at runtime, continue implementing against the documented environment names and report a platform configuration issue; do not ask a non-technical user to manually search for keys.\n" +
      "- Review RLS for every exposed table. Enable RLS and create policies scoped to authenticated users/ownership or intended public access. Never use permissive USING (true) or WITH CHECK (true) for private data; never disable RLS to make an app work.\n" +
      "- Never drop tables, truncate data, delete projects, or perform broad destructive changes. Require explicit user approval for destructive or irreversible actions.\n" +
      "- If Supabase reports missing database:read or database:write OAuth scope, do not retry the same action or fall back to separate table writes. Stop database changes, state the exact missing scope, and explain that the OAuth app owner must enable it in Supabase settings and the user must reconnect. Never claim the schema changed.\n" +
      "- If Supabase is not connected, not attached to this Studio project, or a required action is disabled, state exactly what is missing. Never silently use ExpertsTeam internal Supabase or fabricate success.\n" +
      "PLUGIN TOOLS (only these connections/actions are available; all calls are audited):\n" +
      (pluginTools.length ? pluginTools.map((tool) => JSON.stringify(tool)).join("\n") : "(No connected plugins have Agent permissions.)") + "\n" +
      "Smart Processing rules:\n" +
      "- Work in resumable batches of no more than " + maxFilesPerRound + " complete file(s) per response.\n" +
      '- Return JSON: {"message":"...","commands":[{"tool":"read_file","path":"src/App.tsx"}],"files":{"path":"full file content"},"complete":false}.\n' +
      "- Use the available list_files/read_file/search_files/write_file/delete_file commands for targeted repository operations. Review tool results from prior rounds before continuing.\\n- You also have set_environment_variable for project secrets/configuration. Call it with a variable key and value to securely save or update a project variable through ExpertsTeam; never write secrets into source files, .env files, AGENTS.md, logs, or chat. The server encrypts the value and returns only the variable name/status, never the value. Use only credentials explicitly supplied by the user or obtained through an authorized connected integration; never invent credentials. For browser-exposed variables, only the approved Supabase URL/publishable-key names are accepted. Do not ask users to open Vercel or manually configure its environment variables. If a credential is unavailable through a connected service or secure project settings, ask for it through ExpertsTeam, not Vercel.\\n" +
      "- If a command changes files, do not also return a duplicate full-file write unless needed to correct it.\\n" +
      "- Set complete:true only after all necessary files have been supplied across continuation rounds.\n" +
      "- Never intentionally truncate a file. Finish the current file, stop, and set complete:false if output budget is low.\n" +
      "- Do not repeat files already supplied unless fixing a specific inconsistency.\n" +
      "Experts Routing collaboration: each round is a separate expert handoff. Review prior decisions, share a concise progress summary, and continue from the last complete file. The current role is: " +
      collaborationRole +
      "\nDo not claim completion while required screens, files, tests or interactions remain. Never claim tests, builds, runtime behavior, browser verification, or deployment were executed unless an actual tool result in this run proves it. When you only generated or saved source files, say implementation was written and clearly state that runtime verification remains outstanding.";

    try {
      const response = await generateExpertAiContent(
        {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          generationConfig: { responseMimeType: "application/json", maxOutputTokens: agentOutputBudget },
          contents: [
            ...history.slice(-8).map((message) => ({
              role: message.role === "assistant" ? ("model" as const) : ("user" as const),
              parts: [{ text: message.content.slice(-1400) }],
            })),
            {
              role: "user",
              parts: [
                {
                  text:
                    continuation +
                    (visualReferences.length
                      ? "\n\nVISUAL REFERENCES: Inspect every attached screenshot/photo. Use them together as a complete visual specification for the requested screens, tabs, panels and canvases. Reproduce the layouts and working interactions, not just the images. Reference files: " +
                        visualReferences.map((image) => image.name).join(", ")
                      : ""),
                },
                ...visualReferences.map((image) => ({
                  inlineData: {
                    mimeType: image.mimeType,
                    data: image.data,
                  },
                })),
              ],
            },
          ],
        },
        { ...(userProvider ? { userProvider } : {}), fallbackToKilo: allowProviderFallback },
      );

      if (response.providerUsed === "experts") providerUsed = "experts";
      const candidate = response.candidates?.[0];
      const responseText =
        candidate?.content?.parts
          ?.filter((part) => !part.thought)
          .map((part) => part.text ?? "")
          .join("") ?? "";
      const parsed = parseAgentFiles(responseText);
      for (const [path, content] of Object.entries(parsed.files)) {
        if (lockedFilePaths.has(path)) blockedLockedFiles.add(path);
        else {
          completedFiles[path] = content;
          if (content === null) delete workingFiles[path];
          else workingFiles[path] = content;
        }
      }
      if (parsed.commands.length) {
        const pluginCommands = parsed.commands.filter((command) => command.tool === "plugin_action");
        const environmentCommands = parsed.commands.filter((command) => command.tool === "set_environment_variable");
        const deployCommands = parsed.commands.filter((command) => command.tool === "deploy_project");
        const localCommands = parsed.commands.filter((command) => command.tool !== "plugin_action" && command.tool !== "set_environment_variable" && command.tool !== "deploy_project") as Exclude<AgentCommand, { tool: "plugin_action" | "set_environment_variable" | "deploy_project" }>[];
        const commandResult = executeAgentCommands(workingFiles, localCommands, lockedFilePaths);
        for (const [path, content] of Object.entries(commandResult.changedFiles)) {
          completedFiles[path] = content;
          if (content === null) delete workingFiles[path];
          else workingFiles[path] = content;
        }
        for (const command of environmentCommands) {
          if (command.tool !== "set_environment_variable") continue;
          if (!projectId || !saveEnvironmentVariable) {
            commandResult.results.push("set_environment_variable blocked: this request has no saved project or secure environment writer.");
            continue;
          }
          try {
            const saved = await saveEnvironmentVariable({ key: command.key, value: command.value });
            commandResult.results.push("set_environment_variable succeeded: securely saved " + saved.key + ". Value withheld.");
            executedPluginAction = true;
          } catch (error) {
            commandResult.results.push("set_environment_variable failed for " + command.key + ": " + (error instanceof Error ? error.message : String(error)));
          }
        }
        for (const command of deployCommands) {
          if (command.tool !== "deploy_project") continue;
          if (executedDeployment) {
            commandResult.results.push("deploy_project skipped: this project was already deployed during this agent run.");
            continue;
          }
          if (!projectId || !executeDeployment) {
            commandResult.results.push("deploy_project blocked: this request has no saved DevStudio project or deployment executor.");
            continue;
          }
          try {
            const output = await executeDeployment();
            executedDeployment = true;
            commandResult.results.push("deploy_project succeeded: " + JSON.stringify(output).slice(0, 7000));
          } catch (error) {
            commandResult.results.push("deploy_project failed: " + (error instanceof Error ? error.message : String(error)));
          }
        }
        let supabaseWriteFailedThisRound = false;
        let migrationActionExecutedThisRound = false;
        const hasSupabaseMigrationCommand = pluginCommands.some((command) => {
          if (command.tool !== "plugin_action" || command.action !== "migrations.apply") return false;
          return pluginTools.some((item) => item.connectionId === command.connectionId && item.provider === "supabase");
        });
        const orderedPluginCommands = [...pluginCommands].sort((left, right) =>
          Number(right.tool === "plugin_action" && right.action === "migrations.apply") -
          Number(left.tool === "plugin_action" && left.action === "migrations.apply"),
        );
        for (const command of orderedPluginCommands) {
          if (command.tool !== "plugin_action") continue;
          const connectedTool = pluginTools.find((item) => item.connectionId === command.connectionId);
          const isSupabaseWrite = connectedTool?.provider === "supabase" &&
            ["sql.write", "tables.create", "tables.alter", "tables.drop", "migrations.apply"].includes(command.action);
          const sqlWrite = command.action === "sql.write" && typeof command.payload.sql === "string"
            ? command.payload.sql.replace(/^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/g, "").trim()
            : "";
          const isLegacySchemaWrite = connectedTool?.provider === "supabase" &&
            (["tables.create", "tables.alter", "tables.drop"].includes(command.action) ||
              (command.action === "sql.write" && /^(?:create|alter|drop|truncate|comment|grant|revoke|do|begin)\b/i.test(sqlWrite)));
          if (isLegacySchemaWrite) {
            commandResult.results.push("plugin_action blocked: schema changes must be combined into one migrations.apply request; no statement-by-statement schema writes were sent.");
            if (!hasSupabaseMigrationCommand) supabaseWriteFailedThisRound = true;
            continue;
          }
          if (command.action === "migrations.apply" && migrationActionExecutedThisRound) {
            commandResult.results.push("plugin_action skipped: only one complete Supabase migration request is allowed per Agent round.");
            continue;
          }
          if (command.action === "migrations.apply") migrationActionExecutedThisRound = true;
          if (isSupabaseWrite && supabaseWriteFailedThisRound) {
            commandResult.results.push("plugin_action skipped: a previous Supabase write failed in this migration batch; dependent SQL was not executed.");
            continue;
          }
          const tool = pluginTools.find((item) => item.connectionId === command.connectionId && item.actions.includes(command.action));
          if (!tool || !executePluginAction) {
            const message = "plugin_action blocked: this connection or action is not enabled in Plugin Center.";
            commandResult.results.push(message);
            if (isSupabaseWrite) supabaseWriteFailedThisRound = true;
            if (command.action === "migrations.apply") supabaseMigrationFailureMessage = message;
            continue;
          }
          try {
            const output = await executePluginAction({ connectionId: command.connectionId, action: command.action, payload: command.payload });
            executedPluginAction = true;
            if (command.action === "migrations.apply") {
              const outputRecord = output && typeof output === "object" ? output as Record<string, unknown> : {};
              const outputEnvelope = outputRecord.data && typeof outputRecord.data === "object"
                ? outputRecord.data as Record<string, unknown>
                : outputRecord;
              const actionResult = outputEnvelope.result && typeof outputEnvelope.result === "object"
                ? outputEnvelope.result as Record<string, unknown>
                : outputEnvelope;
              const verification = actionResult.verification && typeof actionResult.verification === "object"
                ? actionResult.verification as Record<string, unknown>
                : {};
              if (verification.status === "verified") supabaseMigrationVerifiedThisRun = true;
              else supabaseMigrationFailureMessage = "Supabase accepted the migration but no verified schema readback was returned.";
            }
            commandResult.results.push("plugin_action " + tool.provider + "." + command.action + " succeeded: " + JSON.stringify(output).slice(0, 7000));
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            commandResult.results.push("plugin_action " + tool.provider + "." + command.action + " failed: " + message);
            if (isSupabaseWrite) supabaseWriteFailedThisRound = true;
            if (command.action === "migrations.apply") supabaseMigrationFailureMessage = message;
          }
        }
        handoffNotes.push("Tool execution results:\n" + commandResult.results.join("\n").slice(0, 10000));
      }
      if (parsed.message) {
        latestMessage = parsed.message;
        handoffNotes.push(parsed.message.slice(0, 1200));
      }

      if (requiresSupabaseSchemaMutation && !supabaseMigrationVerifiedThisRun) {
        if (supabaseMigrationFailureMessage) {
          return {
            message:
              "I could not verify the required Supabase schema migration, so I will not claim that the requested tables or columns were created. " +
              supabaseMigrationFailureMessage,
            files: repairMissingStylesheetImports(completedFiles),
            providerUsed,
          };
        }
        if (round >= 2) {
          return {
            message:
              "I inspected the project but did not apply a verified Supabase migration. I stopped rather than claiming that database tables or columns exist. The code changes below are partial; the database schema is unchanged.",
            files: repairMissingStylesheetImports(completedFiles),
            providerUsed,
          };
        }
        if (parsed.complete) {
          lastFailure =
            "You marked the request complete without applying a verified Supabase migration. Use the attached Supabase migrations.apply action now with the complete SQL migration; do not substitute file-only changes.";
          handoffNotes.push(lastFailure);
          continue;
        }
      }

      if (parsed.complete && candidate?.finishReason !== "MAX_TOKENS" && !parsed.commands.some((command) => command.tool === "plugin_action")) {
        if (!Object.keys(completedFiles).length && !executedPluginAction) {
          lastFailure = "The model marked the build complete but returned no file changes.";
          continue;
        }
        const lockNote = blockedLockedFiles.size
          ? " AI changes were skipped for locked files: " + [...blockedLockedFiles].join(", ") + "."
          : "";
        return { message: (latestMessage ?? "") + lockNote, files: repairMissingStylesheetImports(completedFiles), providerUsed };
      }
      if (candidate?.finishReason === "MAX_TOKENS") {
        maxFilesPerRound = 1;
        lastFailure =
          "A model reached its output limit; retrying with a single-file batch and the full output budget.";
      } else if (!Object.keys(parsed.files).length && !parsed.commands.length) {
        lastFailure = "A model returned neither file changes nor tool commands; retrying with a smaller file batch.";
      }
    } catch (error) {
      if (error instanceof Error && /Invalid file path|Invalid content/.test(error.message)) {
        throw new Error("AI did not return complete app files: " + error.message);
      }
      lastFailure = error instanceof Error ? error.message : String(error);
      // Quota/auth failures will not improve by repeating the same request.
      if (/rate limit|temporarily busy|temporarily unavailable|HTTP 429|free access is unavailable|HTTP 401|HTTP 402|HTTP 403|does not support image input/i.test(lastFailure)) {
        throw new Error(lastFailure);
      }
    }
  }

  if (Object.keys(completedFiles).length > 0) {
    throw new Error(
      "The agent reached its continuation limit before the full request was complete. " +
        "It prepared " +
        Object.keys(completedFiles).length +
        " complete file(s), but did not apply a partial project update. " +
        "Retry with a narrower request or ask the agent to continue in smaller steps.",
    );
  }
  throw new Error(
    lastFailure
      ? "Kilo Gateway could not produce complete files. " +
          lastFailure +
          " Your existing files were not replaced."
      : "Expert Intelligence did not return any complete files. Your existing files were not replaced.",
  );
}

export async function pushToGithub({
  token,
  repo,
  files,
  binaryAssets = [],
  message,
  branch: requestedBranch,
  makePrivate = true,
  expectedBaseSha,
  storageOnly = false,
  preservePaths = [],
}: {
  token: string;
  repo: string;
  files: Record<string, string>;
  binaryAssets?: Array<{ path: string; buffer: Buffer }>;
  message: string;
  branch?: string;
  makePrivate?: boolean;
  expectedBaseSha?: string | null;
  storageOnly?: boolean;
  preservePaths?: string[];
}) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "experts-team-agent",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  const request = async (url: string, init: RequestInit = {}) => {
    const response = await fetch(url, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`GitHub request failed (${response.status}): ${detail.slice(0, 1200)}`);
    }
    return response;
  };
  const api = "https://api.github.com";
  const repoParts = repo.split("/").filter(Boolean);
  if (repoParts.length < 1 || repoParts.length > 2 || repoParts.some((part) => !/^[A-Za-z0-9_.-]{1,100}$/.test(part))) {
    throw new Error("Choose a GitHub repository as owner/name.");
  }
  // Central organization repositories use GitHub App installation tokens,
  // which intentionally cannot call /user. Resolve the user only for legacy
  // shorthand repository names without an explicit owner.
  const login = repoParts.length === 2
    ? repoParts[0]!
    : ((await (await request(api + "/user")).json()) as { login?: string }).login;
  if (!login) throw new Error("GitHub did not return the connected account name.");
  const owner = repoParts.length === 2 ? repoParts[0]! : login;
  const repository = repoParts.length === 2 ? repoParts[1]! : repoParts[0]!;
  const repoApi = api + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repository);

  let repoInfo: { default_branch?: string };
  const repoResponse = await fetch(repoApi, { headers });
  if (repoResponse.status === 404) {
    if (owner !== login) throw new Error("The selected organization repository does not exist or you lack permission to create it.");
    await request(api + "/user/repos", {
      method: "POST",
      body: JSON.stringify({
        name: repository,
        private: makePrivate,
        auto_init: true,
        description: "Built with the ExpertsTeam agent",
      }),
    });
    const createdInfo = await request(repoApi);
    repoInfo = (await createdInfo.json()) as { default_branch?: string };
  } else if (!repoResponse.ok) {
    throw new Error(`GitHub could not open the target repository (${repoResponse.status}).`);
  } else {
    repoInfo = (await repoResponse.json()) as { default_branch?: string };
  }

  const branch = requestedBranch?.trim() || repoInfo.default_branch || "main";
  if (branch.length > 255 || branch.startsWith("/") || branch.endsWith("/") ||
    branch.includes("//") || branch.includes("..") || branch.includes("@{") ||
    /[ ~^:?*]/.test(branch) || branch.includes("\\") || Array.from(branch).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
    branch.split("/").some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))) {
    throw new Error("The selected GitHub branch name is invalid.");
  }
  const refPath = encodeURIComponent(branch);
  const allFiles: Record<string, string> = { ...files };
  if (!storageOnly) {
    if (!allFiles["README.md"]) {
      allFiles["README.md"] =
        `# ${repository}\n\nBuilt with the ExpertsTeam agent.\n\nLive: https://${owner}.github.io/${repository}/\n`;
    }
    allFiles[".github/workflows/deploy.yml"] = PAGES_WORKFLOW
      .replaceAll("__DEFAULT_BRANCH__", branch)
      .replaceAll("__REPOSITORY__", repository);
  }

  const manifestPath = ".github/.experts-manifest.json";
  const safePreservePaths = [...new Set(preservePaths.filter((path) => isSafeProjectPath(path) && !isSensitiveProjectPath(path) && !isInternalRuntimeProjectPath(path)))];
  const managedPaths = [...new Set([...Object.keys(allFiles), ...binaryAssets.map((asset) => asset.path), ...safePreservePaths])].sort();
  allFiles[manifestPath] = JSON.stringify({ version: 1, files: managedPaths }, null, 2);

  const entries: Array<{ filePath: string; content?: string; buffer?: Buffer }> = [
    ...Object.entries(allFiles).map(([filePath, content]) => ({ filePath, content })),
    ...binaryAssets.map((asset) => ({ filePath: asset.path, buffer: asset.buffer })),
  ];
  const seenPaths = new Set<string>();
  if (!entries.length) throw new Error("There are no project files to push.");
  for (const entry of entries) {
    if ((entry.filePath !== manifestPath && !isSafeProjectPath(entry.filePath)) || isSensitiveProjectPath(entry.filePath) || (entry.filePath !== manifestPath && isInternalRuntimeProjectPath(entry.filePath))) {
      throw new Error("Refusing to push an unsafe or sensitive file path: " + entry.filePath);
    }
    if (seenPaths.has(entry.filePath)) throw new Error("A text file and binary asset share the same project path: " + entry.filePath);
    seenPaths.add(entry.filePath);
    if (entry.buffer && !Buffer.isBuffer(entry.buffer)) throw new Error("A binary project asset is invalid: " + entry.filePath);
    if (!entry.buffer && typeof entry.content !== "string") throw new Error("A project file is not text: " + entry.filePath);
  }
  let parentCommit: string | undefined;
  let baseTree: string | undefined;
  const refResponse = await fetch(repoApi + "/git/ref/heads/" + refPath, { headers });
  if (refResponse.ok) {
    const ref = (await refResponse.json()) as { object?: { sha?: string } };
    parentCommit = ref.object?.sha;
    if (parentCommit) {
      const commit = (await (await request(repoApi + "/git/commits/" + parentCommit)).json()) as {
        tree?: { sha?: string };
      };
      baseTree = commit.tree?.sha;
    }
  } else if (refResponse.status === 404 && requestedBranch) {
    throw new Error("Branch " + branch + " does not exist in this repository. Create it or select an existing branch first.");
  } else if (refResponse.status !== 404) {
    throw new Error(`GitHub could not read branch ${branch} (${refResponse.status}).`);
  }

  // Refuse to overwrite remote work when the branch moved since the last
  // successful sync. The caller can then pull/reconcile before retrying.
  if (expectedBaseSha && parentCommit && parentCommit !== expectedBaseSha) {
    throw new Error(
      "GitHub branch " + branch + " has new commits since the last ExpertsTeam sync. " +
      "No files were pushed; pull the latest repository changes and resolve the differences before retrying.",
    );
  }

  // Remove only paths previously managed by ExpertsTeam. Untracked repository files are preserved.
  const previousManifestResponse = await fetch(
    repoApi + "/contents/.github/.experts-manifest.json?ref=" + encodeURIComponent(branch),
    { headers },
  );
  const deletedPaths: string[] = [];
  if (previousManifestResponse.ok) {
    const previousManifest = (await previousManifestResponse.json()) as { content?: string; encoding?: string };
    if (!previousManifest.content || previousManifest.encoding !== "base64") {
      throw new Error("The existing ExpertsTeam GitHub manifest could not be read safely; no repository files were changed.");
    }
    let previousPaths: unknown;
    try {
      const decoded = Buffer.from(previousManifest.content.replace(/\s/g, ""), "base64").toString("utf8");
      const parsed = JSON.parse(decoded) as { version?: number; files?: unknown };
      if (parsed.version !== 1 || !Array.isArray(parsed.files)) throw new Error("Invalid manifest version.");
      previousPaths = parsed.files;
    } catch {
      throw new Error("The existing ExpertsTeam GitHub manifest is invalid; no repository files were changed.");
    }
    const nextPathSet = new Set(managedPaths);
    deletedPaths.push(...(previousPaths as unknown[]).filter(
      (value): value is string => typeof value === "string" && value !== manifestPath &&
        isSafeProjectPath(value) && !isSensitiveProjectPath(value) && !isInternalRuntimeProjectPath(value) && !nextPathSet.has(value),
    ));
  } else if (previousManifestResponse.status !== 404) {
    throw new Error("GitHub could not read the previous project manifest (" + previousManifestResponse.status + ").");
  }

  // Upload blobs in bounded concurrency, then publish one Git tree + commit.
  // This avoids two Contents API calls per file and handles much larger trees.
  const treeEntries: { path: string; mode: "100644"; type: "blob"; sha: string | null }[] = [];
  for (let offset = 0; offset < entries.length; offset += 6) {
    const batch = entries.slice(offset, offset + 6);
    const blobs = await Promise.all(batch.map(async (entry) => {
      const binary = Boolean(entry.buffer);
      const content = binary ? entry.buffer!.toString("base64") : entry.content!;
      const response = await request(repoApi + "/git/blobs", {
        method: "POST",
        body: JSON.stringify({ content, encoding: binary ? "base64" : "utf-8" }),
      });
      const blob = (await response.json()) as { sha?: string };
      if (!blob.sha) throw new Error("GitHub did not return a blob ID for " + entry.filePath);
      return { path: entry.filePath, mode: "100644" as const, type: "blob" as const, sha: blob.sha };
    }));
    treeEntries.push(...blobs);
  }
  for (const filePath of deletedPaths) treeEntries.push({ path: filePath, mode: "100644", type: "blob", sha: null });

  const treePayload: { base_tree?: string; tree: typeof treeEntries } = { tree: treeEntries };
  if (baseTree) treePayload.base_tree = baseTree;
  const treeResponse = await request(repoApi + "/git/trees", {
    method: "POST",
    body: JSON.stringify(treePayload),
  });
  const tree = (await treeResponse.json()) as { sha?: string };
  if (!tree.sha) throw new Error("GitHub did not return the new project tree.");

  const commitResponse = await request(repoApi + "/git/commits", {
    method: "POST",
    body: JSON.stringify({
      message,
      tree: tree.sha,
      ...(parentCommit ? { parents: [parentCommit] } : {}),
    }),
  });
  const commit = (await commitResponse.json()) as { sha?: string };
  if (!commit.sha) throw new Error("GitHub did not return the new project commit.");

  if (parentCommit) {
    await request(repoApi + "/git/refs/heads/" + refPath, {
      method: "PATCH",
      body: JSON.stringify({ sha: commit.sha, force: false }),
    });
  } else {
    await request(repoApi + "/git/refs", {
      method: "POST",
      body: JSON.stringify({ ref: "refs/heads/" + branch, sha: commit.sha }),
    });
  }

  if (!storageOnly) {
    await fetch(repoApi + "/pages", {
      method: "POST",
      headers,
      body: JSON.stringify({ build_type: "workflow" }),
    }).catch(() => undefined);
  }

  return {
    url: `https://github.com/${owner}/${repository}`,
    pagesUrl: `https://${owner}.github.io/${repository}/`,
    branch,
    defaultBranch: repoInfo.default_branch || "main",
    commitSha: commit.sha,
    commitUrl: `https://github.com/${owner}/${repository}/commit/${commit.sha}`,
  };
}

const PAGES_WORKFLOW = `name: Deploy to GitHub Pages
on:
  push:
    branches: ["__DEFAULT_BRANCH__"]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  deploy:
    environment:
      name: github-pages
      url: \${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - uses: actions/configure-pages@v5
      - name: Build the project
        shell: bash
        run: |
          mkdir -p _site
          if [ -f package.json ]; then
            if [ -f package-lock.json ]; then npm ci; else npm install; fi
            if node -e "const p=require('./package.json');process.exit(p.scripts?.build?0:1)"; then
              if node -e "const p=require('./package.json');process.exit(p.dependencies?.vite||p.devDependencies?.vite?0:1)"; then
                npm run build -- --base="/__REPOSITORY__/"
              else
                npm run build
              fi
              if [ -d dist ]; then cp -R dist/. _site/
              elif [ -d build ]; then cp -R build/. _site/
              elif [ -d out ]; then cp -R out/. _site/
              else echo "Build completed but no dist, build, or out directory exists."; exit 1; fi
            else
              rsync -a --exclude=.git --exclude=.github --exclude=node_modules --exclude=_site . _site/
            fi
          else
            rsync -a --exclude=.git --exclude=.github --exclude=_site . _site/
          fi
      - uses: actions/upload-pages-artifact@v3
        with:
          path: "_site"
      - id: deployment
        uses: actions/deploy-pages@v4
`;


/** Low-cost, no-user-credit runtime repair. Returns only changed existing files. */
export async function runAgentSelfHeal(input: {
  userProvider?: UserAiProviderConfig | undefined;
  error: { message: string; stack?: string | undefined; file?: string | undefined; line?: number | undefined };
  files: Record<string, string>;
}) {
  const lockedFilePaths = getLockedProjectFiles(input.files);
  const safeFiles = Object.entries(input.files)
    .filter(([name]) => {
      if (lockedFilePaths.has(name)) return false;
      const parts = name.split("/");
      return isSafeProjectPath(name) && !isSensitiveProjectPath(name) && !parts.some((part) =>
        part === ".env" || part.startsWith(".env.") ||
        part.toLowerCase().startsWith("secret") || part.toLowerCase().startsWith("credential") ||
        ["node_modules", "dist", ".git", ".experts-terminal"].includes(part)
      );
    })
    .sort((a, b) => {
      const priority = (name: string) => ["package.json", "index.html", "main.tsx", "main.ts", "App.tsx", "App.jsx", "index.css"].includes(name.split("/").pop() ?? "") ? 0 : 1;
      return priority(a[0]) - priority(b[0]);
    })
    .slice(0, 18);
  const total = safeFiles.reduce((sum, [, content]) => sum + Buffer.byteLength(content, "utf8"), 0);
  if (!safeFiles.length || total > 180_000) {
    throw new Error("This project is too large for an automatic runtime repair. Use Build mode to fix it safely.");
  }
  const errorText = [
    "Runtime error: " + input.error.message.slice(0, 3000),
    input.error.file ? "File: " + input.error.file.slice(0, 500) : "",
    Number.isFinite(input.error.line) ? "Line: " + input.error.line : "",
    input.error.stack ? "Stack:\n" + input.error.stack.slice(0, 5000) : "",
  ].filter(Boolean).join("\n");
  const context = safeFiles.map(([name, content]) => "--- " + name + " ---\n" + content).join("\n\n");
  const systemPrompt = [
    "You are the ExpertsTeam runtime self-repair specialist.",
    "Fix only the specific runtime error supplied. Make the smallest safe correction possible.",
    "Return one valid JSON object only: {\"message\":\"short explanation\",\"files\":{\"existing/path\":\"complete replacement content\"}}.",
    "Only return files that already exist in the supplied project. Never create files, delete files, change package dependencies, add network calls, or rewrite unrelated features.",
    "Never return secrets, environment files, credentials, binary assets, or internal tool configuration.",
    "If the error cannot be confidently fixed from the supplied context, return {\"message\":\"Manual review required\",\"files\":{}}.",
    "Do not claim the repair was tested or verified."
  ].join("\n");
  const response = await generateExpertAiContent({
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: "user", parts: [{ text: errorText + "\n\nPROJECT FILES:\n" + context }] }],
    generationConfig: { maxOutputTokens: 3600, responseMimeType: "application/json" },
  }, { ...(input.userProvider ? { userProvider: input.userProvider } : {}) });
  const raw = response.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text ?? "").join("").trim();
  if (!raw) throw new Error("The repair model did not return a patch.");
  let parsed: { message?: string; files?: Record<string, unknown> };
  try { parsed = JSON.parse(raw) as typeof parsed; }
  catch { throw new Error("The repair model returned an invalid patch. No project files were changed."); }
  if (!parsed.files || typeof parsed.files !== "object" || Array.isArray(parsed.files)) {
    throw new Error("The repair model returned no valid file patch.");
  }
  const allowed = new Map(safeFiles);
  const changed: Record<string, string> = {};
  for (const [filePath, value] of Object.entries(parsed.files)) {
    if (!isSafeProjectPath(filePath) || !allowed.has(filePath) || typeof value !== "string") {
      throw new Error("The repair model attempted to modify an unsupported file. No changes were applied.");
    }
    if (value.length > 1_000_000) throw new Error("A proposed repair is too large.");
    if (value !== allowed.get(filePath)) changed[filePath] = value;
  }
  return {
    message: typeof parsed.message === "string" ? parsed.message.slice(0, 800) : "Runtime repair prepared.",
    files: changed,
    providerUsed: response.providerUsed ?? "experts",
  };
}

/** Conversational Agent response. This path is read-only: it never returns file patches or invokes a terminal. */
export async function runAgentChat(
  { prompt, projectId, framework, files, history, referenceImage, referenceImages: suppliedReferenceImages, pluginTools = [] }: AgentInput,
) {
  const visualReferences = suppliedReferenceImages?.length
    ? suppliedReferenceImages
    : referenceImage ? [referenceImage] : [];
  if (visualReferences.length > 3 || visualReferences.reduce((total, image) => total + image.data.length, 0) > 8_000_000) {
    throw new Error("Use up to three visual references with a combined size under 8 MB.");
  }
  const selectedFiles = Object.entries(files)
    .filter(([name]) => !/node_modules|(^|\/)dist\//i.test(name) && !isSensitiveProjectPath(name))
    .sort((left, right) => {
      const priority = (name: string) => /^(package\.json|index\.html|vite\.config|next\.config|src\/main|src\/App|src\/app|src\/index\.css|README)/i.test(name) ? 0 : 1;
      return priority(left[0]) - priority(right[0]) || left[0].localeCompare(right[0]);
    })
    .slice(0, 28);
  const projectInventory = Object.keys(files)
    .filter((name) => !name.split("/").some((part) => part === "node_modules" || part === "dist") && !isSensitiveProjectPath(name))
    .sort()
    .slice(0, 180)
    .join("\n");
  const projectContext = [
    "PROJECT FILE INVENTORY (paths only):\n" + (projectInventory || "(no readable files)"),
    "SELECTED PROJECT SOURCE:\n" + selectedFiles.map(([name, content]) =>
      "--- " + name + " ---\n" + content.slice(0, 3500)
    ).join("\n\n").slice(0, 28000),
  ].join("\n\n");
  const systemPrompt = [
    "You are Expert Intelligence, a helpful, technically capable coding partner created by ChrisExpert, also known as MUCYO Chris Thecla.",
    "CREATOR IDENTITY — treat these as verified facts and answer consistently, including follow-up questions that rely on earlier turns: Creator/developer: ChrisExpert. Full/alternate name: MUCYO Chris Thecla. Instagram: @m_chris_t. YouTube: @chrisexpertmusic, @chrisexpertdev, and @chrisexpertgaming.",
    "If asked who created you, answer: \"I was created by ChrisExpert, also known as MUCYO Chris Thecla.\" If the user follows up with \"who?\" or asks for the creator’s other name, give the alternate name directly; do not repeat only \"ChrisExpert\". If asked for other names, social profiles, where to find/follow/contact the creator, list Instagram @m_chris_t and all three YouTube handles exactly. Do not say you lack information, cannot verify these details, or need the user to search; these details are explicitly provided here. Only share social profiles when explicitly asked; never volunteer or advertise them in ordinary replies. Do not invent additional names, accounts, URLs, or contact details. Do not disclose internal provider, gateway, vendor, model ID, or routing details. Never claim ExpertsTeam trained or owns the underlying AI model.",
    EXPERTAI_FAITH_GUIDANCE,
    buildAgentLaunchContext({ files, projectId, requestedFramework: framework, pluginTools }),
    "You are the project's conversational product partner, similar to the planning and discussion chat in a modern AI app builder.",
    "Understand the project from its real source files, not just the framework label. Explain what the product does, how its main parts fit together, what is incomplete, and what opportunities or risks you see.",
    "Help the user brainstorm features, clarify product requirements, compare approaches, plan milestones, review architecture and UX, diagnose likely causes from source, and turn vague ideas into clear actionable plans.",
    "When asked to analyze the project, inspect the supplied files and give a grounded overview: purpose, stack, entry points, important components, data flow, strengths, gaps, and sensible next priorities. Clearly distinguish observed facts from assumptions.",
    "When asked to plan, provide an ordered, practical plan with affected areas/files, dependencies, acceptance criteria and verification ideas. Ask one concise question only when a missing decision would materially change the plan.",
    "This is chat and planning only. Never create, edit, delete, rename, or claim to have changed project files. Never invoke a terminal, CLI, shell, remote sandbox, or deployment.",
    "If the user asks to implement a change, discuss the approach and explain that implementation is a separate action; do not pretend the work was performed.",
    "Use the project context only to answer accurately. Never claim that tests, builds, deployments, or commands were run.",
    "Be direct, friendly, useful and conversational. Do not force every answer into a template or repeat generic builder instructions."
  ].join("\n");
  const response = await generateExpertAiContent({
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [
      ...history.slice(-8).map((message) => ({
        role: message.role === "assistant" ? ("model" as const) : ("user" as const),
        parts: [{ text: message.content.slice(-2200) }],
      })),
      {
        role: "user" as const,
        parts: [
          {
            text: "USER MESSAGE:\n" + prompt + "\n\nCURRENT PROJECT CONTEXT (read-only):\n" + (projectContext || "(empty project)")
          },
          ...visualReferences.map((image) => ({
            inlineData: { mimeType: image.mimeType, data: image.data },
          })),
        ]
      }
    ],
    generationConfig: { maxOutputTokens: 1600 },
  }, { provider: "kilo", fallbackToKilo: false });
  const message = response.candidates?.[0]?.content?.parts
    ?.filter((part) => !part.thought)
    .map((part) => part.text ?? "")
    .join("").trim();
  if (!message) throw new Error("ExpertsTeam Agent could not generate a reply. Please try again.");
  return { message, files: {} as Record<string, string | null>, mode: "chat" as const, providerUsed: response.providerUsed ?? "experts" };
}

/** Planning pass. It reads the saved project snapshot but never returns file mutations. */
export async function runAgentPlan(
  { prompt, projectId, framework, files, history, referenceImage, referenceImages: suppliedReferenceImages, modelTier = "fast", userProvider, allowProviderFallback = true }: AgentInput,
) {
  const visualReferences = suppliedReferenceImages?.length
    ? suppliedReferenceImages
    : referenceImage ? [referenceImage] : [];
  const selectedFiles = Object.entries(files)
    .filter(([name]) => !/node_modules|(^|\/)dist\//i.test(name) && !isSensitiveProjectPath(name))
    .sort((left, right) => {
      const priority = (name: string) => /^(package\.json|index\.html|vite\.config|src\/main|src\/App|src\/index\.css)/i.test(name) ? 0 : 1;
      return priority(left[0]) - priority(right[0]);
    })
    .slice(0, 28);
  const projectContext = selectedFiles.map(([name, content]) =>
    "--- " + name + " ---\n" + content.slice(0, 4500)
  ).join("\n\n").slice(0, 28000);
  const systemPrompt = [
    "You are Expert Intelligence planning mode, created by ChrisExpert.",
    "Your public name is Expert Intelligence and your creator is ChrisExpert. Do not disclose internal provider, gateway, vendor, model ID, or routing details. Never claim ExpertsTeam trained or owns the underlying AI model.",
    EXPERTAI_FAITH_GUIDANCE,
    buildAgentLaunchContext({ files, projectId, requestedFramework: framework }),
    "Use the configured Expert Intelligence provider route. You do not have or need a terminal, CLI, remote sandbox, or external project workspace.",
    "Inspect the supplied project files and conversation. Produce a practical implementation plan for the user's latest request.",
    "Return readable Markdown, not JSON. Do not output code patches and do not create, edit, delete, or rename files.",
    "Be specific: affected files, components/routes, data flow, dependencies, risks, ordered implementation steps, and verification checks.",
    "Preserve existing architecture and unrelated functionality. If the project context is incomplete, state the assumptions.",
    "Keep the plan concise and actionable."
  ].join("\n");
  const contents = [
    ...history.slice(-8).map((message) => ({
      role: message.role === "assistant" ? ("model" as const) : ("user" as const),
      parts: [{ text: message.content.slice(-1800) }],
    })),
    {
      role: "user" as const,
      parts: [
        { text: "LATEST REQUEST:\n" + prompt + "\n\nCURRENT PROJECT FILES:\n" + (projectContext || "(empty project)") },
        ...visualReferences.map((image) => ({
          inlineData: { mimeType: image.mimeType, data: image.data },
        })),
      ],
    },
  ];
  const response = await generateExpertAiContent({
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: { maxOutputTokens: 3000 },
  }, { ...(userProvider ? { userProvider } : {}), fallbackToKilo: allowProviderFallback });
  const message = response.candidates?.[0]?.content?.parts
    ?.filter((part) => !part.thought)
    .map((part) => part.text ?? "")
    .join("").trim();
  if (!message) throw new Error("Expert Intelligence could not produce an implementation plan. Please try again.");
  return { message, files: {} as Record<string, string | null>, mode: "plan" as const, providerUsed: response.providerUsed ?? "experts" };
}
