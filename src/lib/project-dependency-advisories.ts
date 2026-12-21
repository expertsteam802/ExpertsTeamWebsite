export type LockedNpmPackage = { name: string; version: string };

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
    if (typeof metadata.version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(metadata.version)) continue;
    const name = packageNameFromLockPath(path, metadata);
    if (!name || name.length > 214) continue;
    unique.set(name + "@" + metadata.version, { name, version: metadata.version });
  }
  return [...unique.values()].sort((left, right) => left.name.localeCompare(right.name) || left.version.localeCompare(right.version));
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
