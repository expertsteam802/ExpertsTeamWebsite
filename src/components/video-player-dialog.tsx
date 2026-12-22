import { APP_URL } from "@/lib/app-url";
import { useEffect, useRef, useState } from "react";

import { BannerUnlockAd } from "@/components/ads/banner-unlock-ad";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { parseYouTubeId, youTubeEmbed } from "@/lib/youtube";

type YouTubePlayer = {
  destroy: () => void;
  getIframe: () => HTMLIFrameElement;
};
type YouTubeApi = {
  Player: new (
    element: HTMLElement,
    options: {
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YouTubePlayer }) => void;
        onStateChange?: (event: { data: number }) => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YouTubePlayer;
  PlayerState: { PLAYING: number; BUFFERING: number; PAUSED: number; ENDED: number };
};
declare global {
  interface Window {
    YT?: YouTubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let youtubeApiPromise: Promise<YouTubeApi> | null = null;

function loadYouTubeApi(): Promise<YouTubeApi> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (youtubeApiPromise) return youtubeApiPromise;

  youtubeApiPromise = new Promise<YouTubeApi>((resolve, reject) => {
    const scriptUrl = "https://www.youtube.com/iframe_api";
    let settled = false;
    const previousCallback = window.onYouTubeIframeAPIReady;
    const finish = (error?: Error) => {
      if (settled) return;
      if (!error && window.YT?.Player) {
        settled = true;
        window.clearInterval(pollId);
        window.clearTimeout(timeoutId);
        resolve(window.YT);
      } else if (error) {
        settled = true;
        window.clearInterval(pollId);
        window.clearTimeout(timeoutId);
        if (window.onYouTubeIframeAPIReady === handleReady) window.onYouTubeIframeAPIReady = previousCallback ?? (() => undefined);
        reject(error);
      }
    };
    const check = () => { if (window.YT?.Player) finish(); };
    const handleReady = () => {
      try { previousCallback?.(); } finally { check(); }
    };
    const pollId = window.setInterval(check, 100);
    const timeoutId = window.setTimeout(() => finish(new Error("YouTube player controls did not load.")), 10000);
    window.onYouTubeIframeAPIReady = handleReady;
    let script = document.querySelector<HTMLScriptElement>(`script[src="${scriptUrl}"]`);
    if (!script) {
      script = document.createElement("script");
      script.src = scriptUrl;
      script.async = true;
      script.onerror = () => finish(new Error("YouTube player controls are unavailable."));
      document.head.appendChild(script);
    } else {
      script.addEventListener("error", () => finish(new Error("YouTube player controls are unavailable.")), { once: true });
    }
    check();
  }).catch((error: unknown) => {
    youtubeApiPromise = null;
    throw error;
  });
  return youtubeApiPromise;
}

function playerErrorMessage(code: number) {
  if (code === 2) return "This video has an invalid ID or URL.";
  if (code === 5) return "YouTube could not play this video in the embedded player.";
  if (code === 100) return "This video was removed, deleted or made private.";
  if (code === 101 || code === 150) return "The video owner does not allow playback on other websites.";
  if (code === 153) return "YouTube did not receive the required referrer information. Open the video on YouTube instead.";
  return `YouTube player error (${code}). Try opening the video on YouTube.`;
}

type Props = {
  videoId: string | null;
  recordId?: string;
  title: string;
  alignment?: "left" | "center" | "right";
  onClose: () => void;
};

export function VideoPlayerDialog({ videoId, recordId, title, alignment = "center", onClose }: Props) {
  const playableVideoId = videoId ? parseYouTubeId(videoId) : null;
  const embedUrl = playableVideoId
    ? youTubeEmbed(playableVideoId) + "&enablejsapi=1&playsinline=1&origin=" + encodeURIComponent(typeof window !== "undefined" ? window.location.origin : APP_URL)
    : "";
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const countedRef = useRef(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(playableVideoId));

  useEffect(() => {
    setPlaybackError(null);
    setLoading(Boolean(playableVideoId));
    countedRef.current = false;
  }, [playableVideoId]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !embedUrl) return;
    // Set credentialless before navigation so YouTube can load inside COEP isolation.
    iframe.setAttribute("credentialless", "");
    iframe.src = embedUrl;
  }, [embedUrl]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!playableVideoId || !iframe) return;
    let cancelled = false;
    void loadYouTubeApi().then((YT) => {
      if (cancelled || !iframeRef.current) return;
      playerRef.current = new YT.Player(iframe, {
        events: {
          onReady: (event) => {
            if (cancelled) return;
            setLoading(false);
            const frame = event.target.getIframe();
            frame.title = title;
            frame.referrerPolicy = "strict-origin-when-cross-origin";
            frame.allow = "accelerometer; autoplay; encrypted-media; picture-in-picture; fullscreen";
            frame.allowFullscreen = true;
          },
          onStateChange: (event) => {
            if (event.data === YT.PlayerState.BUFFERING) setLoading(true);
            if (event.data === YT.PlayerState.PAUSED || event.data === YT.PlayerState.ENDED) setLoading(false);
            if (event.data === YT.PlayerState.PLAYING) {
              setLoading(false);
              if (!countedRef.current) {
                countedRef.current = true;
                if (recordId) {
                  void supabase.rpc("record_video_view", { p_video_id: recordId }).then(({ error }) => {
                    if (error) console.error("[Video analytics] Could not record view:", error.message);
                  });
                }
              }
            }
          },
          onError: (event) => {
            setLoading(false);
            setPlaybackError(playerErrorMessage(event.data));
          },
        },
      });
    }).catch((error: unknown) => {
      // The privacy-enhanced iframe still plays even if the optional API
      // script is blocked; only in-player analytics/control events are lost.
      console.info("[Video player] Optional YouTube controls API unavailable:", error);
    });

    return () => {
      cancelled = true;
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [playableVideoId, title]);

  if (!videoId) return null;
  if (!playableVideoId) {
    return <section className="mb-8 rounded-2xl border border-border bg-card p-6 text-center">
      <p className="text-sm text-destructive">This video link is invalid. Ask the publisher to update it with a valid YouTube URL.</p>
    </section>;
  }

  const alignmentClass = alignment === "left" ? "mr-auto" : alignment === "right" ? "ml-auto" : "mx-auto";
  return (
    <section id="video-watch-panel" className="mb-8 w-full scroll-mt-24 rounded-2xl border border-border/70 bg-card p-3 shadow-xl sm:p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Now watching</p>
          <h2 className="mt-1 line-clamp-2 text-lg font-semibold sm:text-xl">{title}</h2>
        </div>
        <Button variant="outline" size="sm" onClick={onClose} className="shrink-0">Close player</Button>
      </div>
      <div className={`expertsteam-video-player relative ${alignmentClass} aspect-video max-h-[75vh] w-full max-w-[1200px] overflow-hidden rounded-xl bg-black`}>
        <iframe
          ref={iframeRef}
          title={title}
          className="absolute inset-0 h-full w-full border-0"
          loading="eager"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => setLoading(false)}
        />
        {loading && !playbackError && (
          <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center bg-background/80 text-sm text-muted-foreground">Loading video…</div>
        )}
        {playbackError && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center">
            <p className="max-w-xl text-sm text-destructive">{playbackError}</p>
            <Button asChild>
              <a href={`https://www.youtube.com/watch?v=${encodeURIComponent(playableVideoId)}`} target="_blank" rel="noreferrer">Open on YouTube</a>
            </Button>
          </div>
        )}
      </div>
      <BannerUnlockAd compact />
      <p className="mt-3 text-xs text-muted-foreground">A view is counted only after YouTube confirms that playback has started.</p>
    </section>
  );
}
