/** Extract a YouTube video id from any shared link format. */
export function parseYouTubeId(input: string): string | null {
  const value = input.trim();
  if (!value) return null;

  // Accept a bare ID or every common YouTube URL form, including mobile,
  // Shorts, live streams, privacy-enhanced embeds and music.youtube.com.
  if (/^[\\w-]{11}$/.test(value)) return value;
  const candidate = value.startsWith("//") ? "https:" + value : value;
  try {
    const url = new URL(candidate.includes("://") ? candidate : "https://" + candidate);
    const host = url.hostname.toLowerCase().replace(/^www\\./, "");
    const isYouTubeHost = host === "youtube.com" || host === "m.youtube.com" ||
      host === "music.youtube.com" || host === "youtube-nocookie.com" ||
      host === "youtu.be";
    if (!isYouTubeHost) return null;
    if (host === "youtu.be") {
      const id = url.pathname.split("/").filter(Boolean)[0];
      return id && /^[\\w-]{11}$/.test(id) ? id : null;
    }
    const queryId = url.searchParams.get("v");
    if (queryId && /^[\\w-]{11}$/.test(queryId)) return queryId;
    const match = url.pathname.match(/^\\/(?:embed|v|shorts|live)\\/([\\w-]{11})(?:[/?#]|$)/i);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function youTubeThumb(id: string) {
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}

export function youTubeEmbed(id: string) {
  return `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1`;
}
