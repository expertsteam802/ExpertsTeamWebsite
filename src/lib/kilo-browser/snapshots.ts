import type { WebContainer } from "@webcontainer/api";
import { containsCredentialMaterial, isSafeLocalProjectPath } from "../browser-project-storage";
import { kiloBrowserStorage } from "./storage";
import type { KiloBrowserSnapshot } from "./types";

const MAX_SNAPSHOTS = 12;
const MAX_FILES = 1_000;
const MAX_FILE_CHARS = 300_000;
const MAX_TOTAL_CHARS = 2_000_000;
const IGNORED_DIRECTORIES = new Set([".git", "node_modules", ".next", "dist", "build", ".turbo", ".vercel"]);

async function collectProjectFiles(runtime: WebContainer, directory = ".", prefix = "", depth = 0): Promise<string[]> {
  if (depth > 20) return [];
  let entries: string[];
  try {
    entries = await runtime.fs.readdir(directory);
  } catch {
    return [];
  }

  const files: string[] = [];
  for (const name of entries) {
    if (!name || IGNORED_DIRECTORIES.has(name)) continue;
    const relative = prefix ? prefix + "/" + name : name;
    if (!isSafeLocalProjectPath(relative)) continue;
    const child = directory === "." ? name : directory + "/" + name;
    let isDirectory = false;
    try {
      await runtime.fs.readdir(child);
      isDirectory = true;
    } catch {
      // A regular file cannot be listed as a directory.
    }
    if (isDirectory) files.push(...await collectProjectFiles(runtime, child, relative, depth + 1));
    else files.push(relative);
    if (files.length >= MAX_FILES) break;
  }
  return files;
}

export async function listKiloBrowserSnapshots(projectId: string): Promise<KiloBrowserSnapshot[]> {
  const records = await kiloBrowserStorage.list<KiloBrowserSnapshot>("snapshots", projectId);
  return records
    .map((record) => record.value)
    .filter((snapshot) => snapshot && typeof snapshot.id === "string" && snapshot.id.length > 0)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function createKiloBrowserSnapshot(
  projectId: string,
  runtime: WebContainer,
  label: string,
): Promise<KiloBrowserSnapshot> {
  const paths = await collectProjectFiles(runtime);
  const files: Record<string, string> = {};
  let totalChars = 0;

  for (const path of paths) {
    if (!isSafeLocalProjectPath(path)) continue;
    try {
      const content = await runtime.fs.readFile(path, "utf-8");
      if (typeof content !== "string" || content.includes(String.fromCharCode(0)) || content.length > MAX_FILE_CHARS || containsCredentialMaterial(content)) continue;
      if (totalChars + content.length > MAX_TOTAL_CHARS) break;
      files[path] = content;
      totalChars += content.length;
    } catch {
      // Skip files that disappear or cannot be read as UTF-8 text.
    }
  }

  const snapshot: KiloBrowserSnapshot = {
    id: crypto.randomUUID(),
    projectId,
    label: label.trim().slice(0, 120) || "Workspace checkpoint",
    createdAt: Date.now(),
    fileCount: Object.keys(files).length,
    totalChars,
    files,
  };
  await kiloBrowserStorage.put("snapshots", projectId, snapshot.id, snapshot);

  const existing = await listKiloBrowserSnapshots(projectId);
  for (const old of existing.slice(MAX_SNAPSHOTS)) {
    await kiloBrowserStorage.delete("snapshots", projectId, old.id);
  }
  return snapshot;
}

export async function restoreKiloBrowserSnapshot(
  projectId: string,
  runtime: WebContainer,
  snapshotId: string,
): Promise<KiloBrowserSnapshot> {
  const snapshot = await kiloBrowserStorage.get<KiloBrowserSnapshot>("snapshots", projectId, snapshotId);
  if (!snapshot) throw new Error("That browser workspace checkpoint no longer exists.");

  const wanted = new Set(Object.keys(snapshot.files));
  const current = await collectProjectFiles(runtime);
  for (const path of current) {
    if (wanted.has(path) || !isSafeLocalProjectPath(path)) continue;
    try {
      const content = await runtime.fs.readFile(path, "utf-8");
      if (typeof content !== "string" || content.includes(String.fromCharCode(0)) || containsCredentialMaterial(content)) continue;
      await runtime.fs.rm(path);
    } catch {
      // Preserve binary, secret-bearing, or unreadable files.
    }
  }

  for (const [path, content] of Object.entries(snapshot.files)) {
    if (!isSafeLocalProjectPath(path) || content.includes(String.fromCharCode(0)) || containsCredentialMaterial(content)) continue;
    const parent = path.split("/").slice(0, -1).join("/");
    if (parent) await runtime.fs.mkdir(parent, { recursive: true });
    await runtime.fs.writeFile(path, content);
  }
  return snapshot;
}

export async function deleteKiloBrowserSnapshot(projectId: string, snapshotId: string): Promise<void> {
  await kiloBrowserStorage.delete("snapshots", projectId, snapshotId);
}
