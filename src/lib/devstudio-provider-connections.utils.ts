export function parseUpstashRestUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Enter the HTTPS REST URL from your Upstash Redis database.");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    !url.hostname.toLowerCase().endsWith(".upstash.io") ||
    (url.pathname !== "/" && url.pathname !== "")
  ) {
    throw new Error("Use the HTTPS REST URL shown in Upstash Console. Custom domains and URL parameters are not supported.");
  }
  return url.origin;
}
