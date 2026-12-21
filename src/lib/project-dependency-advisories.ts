import { parse as parseYaml } from "yaml";

export type LockedNpmPackage = { name: string; version: string };
export type SupportedLockfileType = "npm" | "pnpm" | "yarn" | "bun";

export type ProjectDependencyLockfile = {
  lockfileType: SupportedLockfileType;
  packages: LockedNpmPackage[];
};

export type DependencyAdvisory = {
  id: string;
  packageName: string;
  installedVersion: string;
  severity: "critical" | "high" | "medium" | "low" | "unknown";
  summary: string;
  fixedVersions: string[];
};

type OsvVulnerability = {
  id?: string;
  summary?: string;
  details?: string;
  aliases?: string[];
  severity?: Array<{ type?: string; score?: string }>;
  database_specific?: { severity?: string };
  ecosystem_specific?: { severity?: string };
  affected?: Array<{
    ranges?: Array<{ events?: Array<{ fixed?: string }> }>;
  }>;
};

const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

function addPackage(
  unique: Map<string, LockedNpmPackage>,
  name: unknown,
  version: unknown,
): void {
  if (typeof name !== "string" || typeof version !== "string") return;
  const normalizedName = name.trim();
  const normalizedVersion = version.trim();
  if (!normalizedName || normalizedName.length > 214 || !SEMVER.test(normalizedVersion)) return;
  unique.set(normalizedName + "@" + normalizedVersion, {
    name: normalizedName,
    version: normalizedVersion,
  });
}

function packageNameFromLockPath(path: string, metadata: Record<string, unknown>): string | null {
  if (typeof metadata.name === "string" && metadata.name.trim()) return metadata.name.trim();
  const marker = path.lastIndexOf("node_modules/");
  if (marker < 0) return null;
  const tail = path.slice(marker + "node_modules/".length);
  if (tail.startsWith("@")) {
    const parts = tail.split("/");
    return parts.length >= 2 ? parts.slice(0, 2).join("/") : null;
  }
  return tail.split("/")[0] || null;
}

export function parseNpmLockfile(content: string): LockedNpmPackage[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("package-lock.json is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("package-lock.json has an unsupported structure.");
  }
  const packages = (parsed as { packages?: unknown }).packages;
  if (!packages || typeof packages !== "object" || Array.isArray(packages)) {
    throw new Error("This package-lock.json version is not supported. Regenerate it with npm install.");
  }

  const unique = new Map<string, LockedNpmPackage>();
  for (const [path, raw] of Object.entries(packages)) {
    if (!path || !path.includes("node_modules/") || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const metadata = raw as Record<string, unknown>;
    addPackage(unique, packageNameFromLockPath(path, metadata), metadata.version);
  }
  return sortPackages(unique);
}

function parsePnpmPackageKey(rawKey: string): { name: string; version: string } | null {
  const withoutPeerSuffix = rawKey.replace(/\([^)]*\)$/g, "");
  const key = withoutPeerSuffix.replace(/^\//, "");
  const parts = key.split("/");
  if (parts.length >= 3 && parts[0]?.startsWith("@")) {
    return { name: parts[0] + "/" + parts[1], version: parts[2] ?? "" };
  }
  if (parts.length >= 2 && !parts[0]?.startsWith("@") && !parts[0]?.includes("@")) {
    return { name: parts[0] ?? "", version: parts[1] ?? "" };
  }
  const separator = key.lastIndexOf("@");
  if (separator <= 0) return null;
  const name = key.slice(0, separator);
  const rawVersion = key.slice(separator + 1);
  const version = rawVersion.replace(/_.+$/, "");
  return { name, version };
}

export function parsePnpmLockfile(content: string): LockedNpmPackage[] {
  let parsed: unknown;
  try {
    parsed = parseYaml(content);
  } catch {
    throw new Error("pnpm-lock.yaml is not valid YAML.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("pnpm-lock.yaml has an unsupported structure.");
  }
  const root = parsed as Record<string, unknown>;
  const packageSection = root.packages;
  if (!packageSection || typeof packageSection !== "object" || Array.isArray(packageSection)) {
    throw new Error("pnpm-lock.yaml does not contain a supported packages section.");
  }
  const unique = new Map<string, LockedNpmPackage>();
  for (const [key, metadata] of Object.entries(packageSection)) {
    const parsedKey = parsePnpmPackageKey(key);
    if (!parsedKey) continue;
    const version = parsedKey.version.replace(/^npm:/, "");
    addPackage(unique, parsedKey.name, version);
  }
  return sortPackages(unique);
}

function packageNameFromYarnSelector(selector: string): string | null {
  const value = selector.trim().replace(/^["']|["']$/g, "");
  const npmMarker = value.indexOf("@npm:");
  if (npmMarker > 0) return value.slice(0, npmMarker);
  const separator = value.lastIndexOf("@");
  if (separator <= 0) return null;
  return value.slice(0, separator);
}

function parseYarnBerryLockfile(content: string): LockedNpmPackage[] {
  const parsed = parseYaml(content) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  const unique = new Map<string, LockedNpmPackage>();
  for (const [selectorGroup, raw] of Object.entries(parsed as Record<string, unknown>)) {
    if (selectorGroup === "__metadata" || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const metadata = raw as Record<string, unknown>;
    const version = metadata.version;
    const selectors = selectorGroup.split(/,\s*/);
    const name = selectors.map(packageNameFromYarnSelector).find(Boolean);
    addPackage(unique, name, version);
  }
  return sortPackages(unique);
}

function parseYarnClassicLockfile(content: string): LockedNpmPackage[] {
  const unique = new Map<string, LockedNpmPackage>();
  let selectors: string[] = [];
  let version = "";
  const flush = () => {
    const name = selectors.map(packageNameFromYarnSelector).find(Boolean);
    addPackage(unique, name, version);
    selectors = [];
    version = "";
  };
  for (const line of content.split(/\r?\n/)) {
    if (line && !/^\s/.test(line) && line.endsWith(":")) {
      if (selectors.length) flush();
      selectors = line.slice(0, -1).split(/,\s*/);
      continue;
    }
    const versionMatch = line.match(/^\s+version\s+["']?([^"'\s]+)["']?\s*$/);
    if (versionMatch?.[1]) version = versionMatch[1];
  }
  if (selectors.length) flush();
  return sortPackages(unique);
}

export function parseYarnLockfile(content: string): LockedNpmPackage[] {
  try {
    const berry = parseYarnBerryLockfile(content);
    if (berry.length) return berry;
  } catch {
    // Yarn Classic lockfiles are not YAML; parse their stanza format below.
  }
  const classic = parseYarnClassicLockfile(content);
  if (!classic.length) throw new Error("yarn.lock has no supported exact package versions.");
  return classic;
}

function parseResolvedPackageDescriptor(value: string): { name: string; version: string } | null {
  const descriptor = value.replace(/^npm:/, "").replace(/^\//, "");
  const separator = descriptor.lastIndexOf("@");
  if (separator <= 0) return null;
  return { name: descriptor.slice(0, separator), version: descriptor.slice(separator + 1) };
}

export function parseBunLockfile(content: string): LockedNpmPackage[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("bun.lock is not valid JSON. Binary bun.lockb files are not supported.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("bun.lock has an unsupported structure.");
  }
  const packages = (parsed as { packages?: unknown }).packages;
  if (!packages || typeof packages !== "object" || Array.isArray(packages)) {
    throw new Error("bun.lock does not contain a supported packages section.");
  }
  const unique = new Map<string, LockedNpmPackage>();
  for (const [packageName, raw] of Object.entries(packages)) {
    if (!Array.isArray(raw) || typeof raw[0] !== "string") continue;
    const descriptor = parseResolvedPackageDescriptor(raw[0]);
    addPackage(unique, descriptor?.name ?? packageName, descriptor?.version);
  }
  return sortPackages(unique);
}

function sortPackages(unique: Map<string, LockedNpmPackage>): LockedNpmPackage[] {
  return [...unique.values()].sort((left, right) =>
    left.name.localeCompare(right.name) || left.version.localeCompare(right.version),
  );
}

export function parseProjectDependencyLockfile(files: Record<string, string>): ProjectDependencyLockfile | null {
  let packageManager = "";
  try {
    const manifest = JSON.parse(files["package.json"] ?? "{}") as { packageManager?: unknown };
    packageManager = typeof manifest.packageManager === "string" ? manifest.packageManager.toLowerCase() : "";
  } catch {
    // A malformed package.json will be reported by the build; use the available lockfile.
  }

  const choices: Array<{ type: SupportedLockfileType; path: string; parse: (content: string) => LockedNpmPackage[] }> = [
    { type: "npm", path: "package-lock.json", parse: parseNpmLockfile },
    { type: "pnpm", path: "pnpm-lock.yaml", parse: parsePnpmLockfile },
    { type: "yarn", path: "yarn.lock", parse: parseYarnLockfile },
    { type: "bun", path: "bun.lock", parse: parseBunLockfile },
  ];
  const preferred = packageManager.startsWith("pnpm") ? "pnpm"
    : packageManager.startsWith("yarn") ? "yarn"
      : packageManager.startsWith("bun") ? "bun"
        : packageManager.startsWith("npm") ? "npm" : null;
  const ordered = preferred
    ? [...choices.filter((item) => item.type === preferred), ...choices.filter((item) => item.type !== preferred)]
    : choices;
  for (const choice of ordered) {
    const content = files[choice.path];
    if (typeof content !== "string") continue;
    return { lockfileType: choice.type, packages: choice.parse(content) };
  }
  return null;
}

function normalizeSeverity(value: unknown): DependencyAdvisory["severity"] {
  const severity = typeof value === "string" ? value.toLowerCase() : "";
  if (severity.includes("critical")) return "critical";
  if (severity.includes("high")) return "high";
  if (severity.includes("moderate") || severity.includes("medium")) return "medium";
  if (severity.includes("low")) return "low";
  return "unknown";
}

export function mapOsvAdvisories(
  packages: LockedNpmPackage[],
  payload: unknown,
): DependencyAdvisory[] {
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as { results?: unknown }).results)) {
    throw new Error("OSV returned an invalid advisory response.");
  }
  const results = (payload as { results: Array<{ vulns?: OsvVulnerability[] }> }).results;
  const findings: DependencyAdvisory[] = [];
  for (let index = 0; index < packages.length; index += 1) {
    const item = packages[index];
    if (!item) continue;
    const vulnerabilities = Array.isArray(results[index]?.vulns) ? results[index]!.vulns! : [];
    for (const vulnerability of vulnerabilities) {
      const fixedVersions = [...new Set((vulnerability.affected ?? []).flatMap((affected) =>
        (affected.ranges ?? []).flatMap((range) =>
          (range.events ?? []).flatMap((event) => event.fixed ? [event.fixed] : []),
        ),
      ))].slice(0, 10);
      const rawSeverity = vulnerability.database_specific?.severity
        ?? vulnerability.ecosystem_specific?.severity
        ?? vulnerability.severity?.find((entry) => entry.type?.toUpperCase().includes("CVSS"))?.score;
      findings.push({
        id: vulnerability.id || vulnerability.aliases?.[0] || "OSV-UNKNOWN",
        packageName: item.name,
        installedVersion: item.version,
        severity: normalizeSeverity(rawSeverity),
        summary: (vulnerability.summary || vulnerability.details || "Known vulnerability in this package.").replace(/\s+/g, " ").slice(0, 280),
        fixedVersions,
      });
    }
  }
  const order: Record<DependencyAdvisory["severity"], number> = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 };
  return findings.sort((left, right) => order[left.severity] - order[right.severity] || left.packageName.localeCompare(right.packageName));
}
