import { DEVSTUDIO_KILO_SERVER_PORT } from "@/lib/github-codespaces-config";

const KILO_API_PATH = /^\/(?:global\/|session(?:\/|$)|provider(?:\/|$)|config(?:\/|$)|agent(?:\/|$)|command(?:\/|$)|file(?:\/|$)|find(?:\/|$)|formatter(?:\/|$)|mcp(?:\/|$)|permission(?:\/|$)|question(?:\/|$)|project(?:\/|$)|pty(?:\/|$)|skill(?:\/|$)|worktree(?:\/|$)|experimental\/)/;

export function buildCodespaceKiloTarget(
  codespaceName: string,
  repositoryFullName: string,
  requestPath: string,
): URL | null {
  if (!/^[a-z0-9-]{3,128}$/i.test(codespaceName)) return null;
  const repositoryName = repositoryFullName.split("/").at(-1) ?? "";
  if (!/^[a-z0-9._-]{1,100}$/i.test(repositoryName)) return null;
  if (!requestPath.startsWith("/") || requestPath.startsWith("//") || requestPath.includes("\\") || /(^|\/)\.\.(?:\/|$)/.test(requestPath)) return null;

  let parsed: URL;
  try {
    parsed = new URL(requestPath, "https://kilo.invalid");
  } catch {
    return null;
  }
  if (parsed.origin !== "https://kilo.invalid" || !KILO_API_PATH.test(parsed.pathname)) return null;

  const target = new URL(parsed.pathname + parsed.search, `https://${codespaceName.toLowerCase()}-${DEVSTUDIO_KILO_SERVER_PORT}.app.github.dev`);
  target.searchParams.set("directory", "/workspaces/" + repositoryName);
  return target;
}
