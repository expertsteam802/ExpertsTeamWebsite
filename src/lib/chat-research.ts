export type ChatResearchResult = {
  title: string;
  url: string;
  publishedDate?: string;
  author?: string;
  highlights: string[];
  pageContent?: string;
};

export type ChatResearchEvidence = {
  searchedAt: string;
  query: string;
  searchTool:
    | "Kilo websearch"
    | "DuckDuckGo public web search"
    | "Tavily"
    | "Brave Search"
    | "SearXNG"
    | "Wikipedia";
  results: ChatResearchResult[];
};

function cleanText(value: string, maxLength: number): string {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .split("")
    .map((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127 ? " " : character;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function isSafeResearchUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    const blockedSuffixes = [".localhost", ".local", ".internal", ".test", ".invalid", ".example"];
    const isIpv4Literal = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      Boolean(hostname.includes(".")) &&
      !hostname.startsWith("[") &&
      !isIpv4Literal &&
      !blockedSuffixes.some((suffix) => hostname.endsWith(suffix)) &&
      hostname !== "localhost" &&
      (url.port === "" || url.port === "80" || url.port === "443") &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function normalizeKiloSearchPayload(
  payload: unknown,
  query: string,
  searchedAt = new Date().toISOString(),
): ChatResearchEvidence {
  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray((payload as { results?: unknown }).results)
  ) {
    throw new Error("Kilo web search returned an unexpected response.");
  }

  const rawResults = (payload as { results: unknown[] }).results;
  const results: ChatResearchResult[] = [];
  const seen = new Set<string>();
  for (const raw of rawResults) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    if (!isSafeResearchUrl(item.url)) continue;
    const url = item.url;
    if (seen.has(url)) continue;
    seen.add(url);
    const highlights = Array.isArray(item.highlights)
      ? item.highlights
          .filter((value): value is string => typeof value === "string")
          .map((value) => cleanText(value, 1800))
          .filter(Boolean)
          .slice(0, 5)
      : [];
    results.push({
      title: cleanText(typeof item.title === "string" ? item.title : url, 400) || url,
      url,
      ...(typeof item.publishedDate === "string" && item.publishedDate.trim()
        ? { publishedDate: cleanText(item.publishedDate, 80) }
        : {}),
      ...(typeof item.author === "string" && item.author.trim()
        ? { author: cleanText(item.author, 120) }
        : {}),
      highlights,
    });
    if (results.length >= 10) break;
  }
  if (!results.length) throw new Error("Kilo web search returned no usable results.");
  return { searchedAt, query, searchTool: "Kilo websearch", results };
}

function decodeNumericEntity(value: string, radix: number): string {
  const codePoint = Number.parseInt(value, radix);
  if (
    !Number.isInteger(codePoint) ||
    codePoint < 0 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  )
    return " ";
  return String.fromCodePoint(codePoint);
}

function decodeSearchHtml(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&ndash;/gi, "–")
    .replace(/&mdash;/gi, "—")
    .replace(/&hellip;/gi, "…")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, code: string) => decodeNumericEntity(code, 10))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => decodeNumericEntity(code, 16));
}

export function parseDuckDuckGoSearchHtml(
  body: string,
  query: string,
  searchedAt = new Date().toISOString(),
): ChatResearchEvidence {
  const results: ChatResearchResult[] = [];
  const seen = new Set<string>();
  const anchorPattern =
    /<a\b[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorPattern.exec(body)) && results.length < 10) {
    let resultUrl = decodeSearchHtml(match[1] ?? "");
    const redirectValue = resultUrl.match(/[?&]uddg=([^&]+)/)?.[1];
    if (redirectValue) {
      try {
        resultUrl = decodeURIComponent(redirectValue);
      } catch {
        /* keep encoded result */
      }
    }
    if (!isSafeResearchUrl(resultUrl) || seen.has(resultUrl)) continue;
    seen.add(resultUrl);
    const nearby = body.slice(anchorPattern.lastIndex, anchorPattern.lastIndex + 2400);
    const snippet =
      nearby.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/i)?.[1] ?? "";
    results.push({
      title: cleanText(decodeSearchHtml(match[2] ?? ""), 400) || resultUrl,
      url: resultUrl,
      highlights: snippet ? [cleanText(decodeSearchHtml(snippet), 1800)] : [],
    });
  }
  if (!results.length) throw new Error("Public web search returned no usable results.");
  return { searchedAt, query, searchTool: "DuckDuckGo public web search", results };
}

export function extractReadablePageText(html: string, maxLength = 8000): string {
  const title = decodeSearchHtml(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  const description = decodeSearchHtml(
    html.match(/<meta\b[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] ??
      html.match(/<meta\b[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i)?.[1] ??
      "",
  );
  const main = html.match(/<(?:main|article)\b[^>]*>([\s\S]*?)<\/(?:main|article)>/i)?.[1] ?? html;
  const text = decodeSearchHtml(
    main
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(
        /<(script|style|noscript|svg|nav|header|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi,
        " ",
      )
      .replace(/<(br|hr)\b[^>]*>/gi, "\n")
      .replace(/<\/(p|div|section|article|main|h[1-6]|li|tr|blockquote)>/gi, "\n")
      .replace(/<[^>]*>/g, " ")
      .replace(/[\t\f\v ]+/g, " ")
      .replace(/\n\s+/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  );
  return [title, description, text].filter(Boolean).join("\n\n").slice(0, maxLength);
}

export function serializeChatResearchEvidence(evidence: ChatResearchEvidence): string {
  return JSON.stringify(evidence, null, 2);
}
