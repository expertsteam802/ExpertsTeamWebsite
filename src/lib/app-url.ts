/** Canonical public origin shared by browser metadata and server-generated links. */
declare const __APP_URL__: string;

function normalizeAppUrl(value: string): string {
  const parsed = new URL(value);
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost") {
    throw new Error("APP_URL must use HTTPS outside localhost.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/") {
    throw new Error("APP_URL must be an origin only, without credentials, path, query or hash.");
  }
  return parsed.origin;
}

export const APP_URL = normalizeAppUrl(
  typeof __APP_URL__ === "string" && __APP_URL__.trim()
    ? __APP_URL__.trim()
    : "https://expertsteam.us.ci",
);

export function appUrl(path = "/"): string {
  return new URL(path.replace(/^\/+/, ""), APP_URL + "/").toString();
}
