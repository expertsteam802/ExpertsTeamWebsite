export type BrowserPreviewDiagnostic = {
  id: string;
  projectId: string;
  kind: "console-error" | "uncaught-exception" | "unhandled-rejection";
  message: string;
  stack: string;
  pathname: string;
  port: number | null;
  timestamp: number;
};

function redactSensitiveText(value: string): string {
  return value
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[REDACTED]")
    .replace(/\b(Basic\s+)[A-Za-z0-9+/=]{12,}/gi, "$1[REDACTED]")
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]")
    .replace(/\bAIza[0-9A-Za-z_-]{30,}\b/g, "[REDACTED_GOOGLE_KEY]")
    .replace(/\b(?:sk_live_|rk_live_|gh[pousr]_|github_pat_|xox[baprs]-|sk-(?:proj|admin|svcacct)-)[A-Za-z0-9_./-]{12,}/g, "[REDACTED_TOKEN]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_JWT]")
    .replace(/((?:api[_-]?key|client[_-]?secret|access[_-]?(?:token|key)|refresh[_-]?token|auth[_-]?token|token|password|passwd|secret[_-]?(?:access[_-]?)?key|private[_-]?key|database[_-]?url|connection[_-]?string|signing[_-]?key|webhook[_-]?secret|service[_-]?role[_-]?key)\s*["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi, "$1[REDACTED]")
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s:]+:[^/@\s]+@/gi, "$1[REDACTED]@")
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]");
}

function safeText(value: unknown, maxLength: number): string {
  if (typeof value === "string") return redactSensitiveText(value).replace(/\s+/g, " ").trim().slice(0, maxLength);
  if (value === null || value === undefined) return "";
  try {
    const serialized = JSON.stringify(value);
    return redactSensitiveText(serialized ?? String(value)).replace(/\s+/g, " ").trim().slice(0, maxLength);
  } catch {
    return redactSensitiveText(String(value)).replace(/\s+/g, " ").trim().slice(0, maxLength);
  }
}


export function normalizeWebContainerPreviewMessage(
  payload: unknown,
  projectId: string,
  timestamp = Date.now(),
): BrowserPreviewDiagnostic | null {
  if (!projectId || !payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const message = payload as Record<string, unknown>;
  const kind = message.type === "PREVIEW_CONSOLE_ERROR" ? "console-error"
    : message.type === "PREVIEW_UNCAUGHT_EXCEPTION" ? "uncaught-exception"
      : message.type === "PREVIEW_UNHANDLED_REJECTION" ? "unhandled-rejection"
        : null;
  if (!kind) return null;

  const args = Array.isArray(message.args) ? message.args : [];
  const text = safeText(message.message, 1800) || args.map((value) => safeText(value, 1800)).filter(Boolean).join(" · ");
  const pathname = [
    safeText(message.pathname, 300),
    safeText(message.search, 300),
    safeText(message.hash, 200),
  ].filter(Boolean).join("") || "/";
  const port = typeof message.port === "number" && Number.isInteger(message.port) ? message.port : null;
  const stack = safeText(message.stack, 7000);
  const title = kind === "console-error" ? "Console error"
    : kind === "unhandled-rejection" ? "Unhandled promise rejection" : "Uncaught exception";
  const detail = text || title;
  return {
    id: [timestamp, kind, port ?? "na", pathname, detail.slice(0, 80)].join(":"),
    projectId,
    kind,
    message: detail.slice(0, 1800),
    stack,
    pathname,
    port,
    timestamp,
  };
}
