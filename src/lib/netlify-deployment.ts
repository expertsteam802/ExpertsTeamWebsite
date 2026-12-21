export type NetlifySiteUrlFields = {
  ssl_url?: string | null;
  url?: string | null;
};

export type NetlifyDeployUrlFields = {
  ssl_url?: string | null;
  deploy_url?: string | null;
};

function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Prefer the stable Netlify site domain; keep the per-deploy URL separate. */
export function resolveNetlifySiteUrl(
  site: NetlifySiteUrlFields,
  deploy: NetlifyDeployUrlFields,
): string {
  return [
    site.ssl_url,
    site.url,
    deploy.ssl_url,
    deploy.deploy_url,
  ].map(safeHttpsUrl).find((value): value is string => Boolean(value)) ?? "";
}

export function getNetlifyDeployFailureMessage(deploy: {
  state?: string | null;
  error_message?: string | null;
}): string | null {
  const state = (deploy.state ?? "").toLowerCase();
  if (!["error", "failed", "canceled", "cancelled"].includes(state)) return null;
  if (state === "canceled" || state === "cancelled") return "Netlify deployment was canceled.";
  const detail = typeof deploy.error_message === "string" ? deploy.error_message.trim().slice(0, 600) : "";
  return detail ? "Netlify deployment failed: " + detail : "Netlify deployment failed. Open the deploy logs in Netlify for details.";
}
