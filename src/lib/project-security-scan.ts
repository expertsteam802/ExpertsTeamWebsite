export type ProjectSecuritySeverity = "critical" | "high" | "medium" | "low";

export type ProjectSecurityFinding = {
  id: string;
  severity: ProjectSecuritySeverity;
  category: "secrets" | "unsafe-code" | "configuration" | "dependencies";
  file: string;
  line: number;
  title: string;
  detail: string;
  recommendation: string;
};

export type ProjectSecurityReport = {
  scannedFiles: number;
  scannedBytes: number;
  findings: ProjectSecurityFinding[];
  counts: Record<ProjectSecuritySeverity, number>;
  blocked: boolean;
  generatedAt: string;
};

const PLACEHOLDER_SECRET = /^(?:your[-_ ]|replace[-_ ]|example|changeme|change[-_ ]me|<|\$\{|process\.env\.|import\.meta\.env\.|\*{3,})/i;
const SECRET_ASSIGNMENT = /(?:api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|auth[_-]?token|private[_-]?key|secret[_-]?key|service[_-]?role[_-]?key|database[_-]?url|connection[_-]?string)\s*[:=]\s*["'`]([^"'\`\s]{16,})["'`]/i;
const KNOWN_SECRET = /(?:\bsk_live_[A-Za-z0-9]{16,}\b|\brk_live_[A-Za-z0-9]{16,}\b|\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b|\bxox[baprs]-[A-Za-z0-9-]{20,}\b|\bAKIA[A-Z0-9]{16}\b)/;

function isCredentialConfigPath(path: string): boolean {
  const base = path.split("/").pop()?.toLowerCase() ?? "";
  return [".npmrc", ".netrc", ".pypirc", ".yarnrc", ".yarnrc.yml", ".pnpmrc"].includes(base);
}

function isEnvironmentSecretPath(path: string): boolean {
  const base = path.split("/").pop()?.toLowerCase() ?? "";
  return /^\.env(?:\.|$)/.test(base) && !/^\.env\.(?:example|sample|template|dist)$/.test(base);
}

function isLikelyText(path: string, value: string): boolean {
  if (value.includes("\0")) return false;
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return /^(?:[cm]?[jt]sx?|json|ya?ml|toml|ini|conf|config|env|html?|css|scss|md|mdx|sql|sh|bash|py|go|rs|java|kt|swift|php|rb|vue|svelte|xml|graphql|prisma)$/.test(extension)
    || /^(?:Dockerfile|Makefile|\.env(?:\.|$)|\.npmrc|\.yarnrc)/i.test(path.split("/").pop() ?? "");
}

function finding(
  severity: ProjectSecuritySeverity,
  category: ProjectSecurityFinding["category"],
  file: string,
  line: number,
  title: string,
  detail: string,
  recommendation: string,
): ProjectSecurityFinding {
  return {
    id: [severity, category, file, line, title].join(":"),
    severity,
    category,
    file,
    line,
    title,
    detail,
    recommendation,
  };
}

/**
 * Fast, offline source review for the publish workflow. This is a guardrail,
 * not a substitute for dependency advisories, secret-provider scanning,
 * runtime testing, or a human security review.
 */
export function scanProjectSecurity(files: Record<string, string>): ProjectSecurityReport {
  const findings: ProjectSecurityFinding[] = [];
  let scannedFiles = 0;
  let scannedBytes = 0;

  for (const [rawPath, content] of Object.entries(files)) {
    const path = rawPath.replace(/\\/g, "/").replace(/^\.\//, "");
    if (!path || path.split("/").some((part) => part === "..") || typeof content !== "string") continue;

    if (isEnvironmentSecretPath(path)) {
      findings.push(finding(
        "critical", "secrets", path, 1, "Environment file included in project source",
        "This file may contain private credentials and should not be included in a public release or synchronized to an untrusted runtime.",
        "Move values into DevStudio's encrypted project environment settings and remove the secret file from the project before publishing.",
      ));
      continue;
    }

    if (isCredentialConfigPath(path) && /(?:_auth(?:token)?|password|token)\s*[=:]/i.test(content)) {
      findings.push(finding("critical", "secrets", path, 1, "Package-manager credentials included in source",
        "A package-manager configuration file contains an authentication value and must not be published or synchronized to an untrusted runtime.",
        "Revoke and rotate the credential if exposed. Keep registry credentials in short-lived server-side install settings and remove the credential file."));
      continue;
    }
    if (/-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/.test(content)) {
      findings.push(finding("critical", "secrets", path, 1, "Private key included in project source",
        "A PEM/OpenSSH private-key marker was found. The key value is never included in this report.",
        "Revoke or rotate the key, remove it from source history where possible, and store it in a dedicated secret manager."));
      continue;
    }
    if (!isLikelyText(path, content) || content.length > 5_000_000) continue;
    scannedFiles += 1;
    scannedBytes += new TextEncoder().encode(content).byteLength;

    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]!;
      if (line.length > 20_000) continue;
      const assignment = line.match(SECRET_ASSIGNMENT);
      const known = line.match(KNOWN_SECRET)?.[0];
      const candidate = assignment?.[1] ?? known;
      if (candidate && !PLACEHOLDER_SECRET.test(candidate)) {
        findings.push(finding(
          "critical", "secrets", path, index + 1, "Possible hard-coded credential",
          "A credential-like value appears directly in source code. This scan does not send the value anywhere.",
          "Revoke and rotate the credential if it is real. Store it in encrypted project environment settings and read it only on the server.",
        ));
      }

      if (/\beval\s*\(/.test(line) || /new\s+Function\s*\(/.test(line)) {
        findings.push(finding(
          "high", "unsafe-code", path, index + 1, "Dynamic code execution",
          "eval() or the Function constructor can execute attacker-controlled strings and complicate content-security controls.",
          "Replace dynamic execution with explicit parsing, allowlisted operations, or a safe expression parser.",
        ));
      }
      if (/\bdangerouslySetInnerHTML\b|\.innerHTML\s*=/.test(line)) {
        findings.push(finding(
          "medium", "unsafe-code", path, index + 1, "HTML injection sink",
          "This line writes HTML directly into the document. Safety depends on whether the value is trusted and sanitized.",
          "Prefer textContent or framework escaping. If rich HTML is required, sanitize it with a maintained allowlist sanitizer.",
        ));
      }
      if (/(?:access-control-allow-origin)["']?\s*[:,]\s*["']\*["']/i.test(line)
        || /(?:Access-Control-Allow-Origin)["']?\s*,\s*["']\*["']/i.test(line)) {
        findings.push(finding(
          "medium", "configuration", path, index + 1, "Wildcard CORS policy",
          "A wildcard origin allows any website to make cross-origin requests to this endpoint. It is unsafe when credentials or private data are involved.",
          "Use an explicit origin allowlist for authenticated or data-bearing endpoints. Keep wildcard CORS only for intentionally public, credential-free assets.",
        ));
      }
    }

    if (/(?:^|\/)(?:package\.json|package-lock\.json|bun\.lock|pnpm-lock\.yaml|yarn\.lock)$/.test(path)) {
      if (/:\s*["'](?:\*|latest|https?:\/\/|git\+)/i.test(content)) {
        findings.push(finding(
          "medium", "dependencies", path, 1, "Unpinned dependency source",
          "A dependency may use a wildcard, latest tag, or remote Git URL instead of a reproducible registry version.",
          "Pin the dependency to a reviewed version and commit the lockfile. Run the package manager's audit command before release.",
        ));
      }
    }
  }

  const counts: ProjectSecurityReport["counts"] = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const item of findings) counts[item.severity] += 1;
  return {
    scannedFiles,
    scannedBytes,
    findings,
    counts,
    blocked: counts.critical > 0,
    generatedAt: new Date().toISOString(),
  };
}

export function assertProjectSecurityPublishable(files: Record<string, string>): ProjectSecurityReport {
  const report = scanProjectSecurity(files);
  if (report.blocked) {
    throw new Error(
      "Security checks blocked deployment: " + report.counts.critical +
      " critical issue(s). Remove environment files or hard-coded credentials from project source, then retry.",
    );
  }
  return report;
}
