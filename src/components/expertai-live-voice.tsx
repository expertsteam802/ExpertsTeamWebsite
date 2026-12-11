import { useEffect, useRef, useState } from "react";
import { AudioWaveform, Loader2, Mic, MicOff, PhoneOff, Volume2, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

type LiveHistoryItem = { role: string; content: string };
type TranscriptLine = { id: string; role: "user" | "assistant"; content: string };
type LiveStatus = "idle" | "connecting" | "listening" | "thinking" | "speaking" | "paused" | "error";

export function ExpertAiLiveVoice({
  history,
  onClose,
  onSaveMessage,
}: {
  history: LiveHistoryItem[];
  onClose: () => void;
  onSaveMessage?: (role: "user" | "ai", content: string) => void | Promise<void>;
}) {
  const [status, setStatus] = useState<LiveStatus>("idle");
  const [error, setError] = useState("");
  const [muted, setMuted] = useState(false);
  const [usageSeconds, setUsageSeconds] = useState(0);
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [inputDraft, setInputDraft] = useState("");
  const [outputDraft, setOutputDraft] = useState("");
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const microphoneRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const inputTranscriptRef = useRef("");
  const outputTranscriptRef = useRef("");
  const lastUserPromptRef = useRef("");
  const pendingDelegationsRef = useRef<string[]>([]);
  const pendingDelegationTimerRef = useRef<number | null>(null);
  const standbyTimerRef = useRef<number | null>(null);
  const outputTranscriptTimerRef = useRef<number | null>(null);
  const linesRef = useRef<TranscriptLine[]>([]);
  const closedRef = useRef(false);
  const accessTokenRef = useRef("");
  const delegationAbortRef = useRef<AbortController | null>(null);

  function addTranscript(role: "user" | "assistant", content: string) {
    const clean = content.trim();
    if (!clean) return;
    const line = { id: crypto.randomUUID(), role, content: clean };
    linesRef.current = [...linesRef.current, line];
    setLines(linesRef.current);
    if (role === "user") setInputDraft("");
    else setOutputDraft("");
    if (onSaveMessage) {
      void Promise.resolve(onSaveMessage(role === "user" ? "user" : "ai", clean)).catch(() => {
        toast.error("A voice transcript could not be saved to your chat history.");
      });
    }
  }

  function flushInputTranscript() {
    const text = inputTranscriptRef.current;
    inputTranscriptRef.current = "";
    if (text.trim()) lastUserPromptRef.current = text.trim();
    addTranscript("user", text);
  }

  function flushOutputTranscript() {
    const text = outputTranscriptRef.current;
    outputTranscriptRef.current = "";
    addTranscript("assistant", text);
  }

  function cleanupMedia(sendClose = true) {
    closedRef.current = true;
    try {
      if (sendClose && channelRef.current?.readyState === "open") {
        channelRef.current.send(JSON.stringify({ type: "session.close" }));
      }
    } catch {
      // The session may already have closed.
    }
    delegationAbortRef.current?.abort();
    delegationAbortRef.current = null;
    if (pendingDelegationTimerRef.current !== null) {
      window.clearTimeout(pendingDelegationTimerRef.current);
      pendingDelegationTimerRef.current = null;
    }
    if (standbyTimerRef.current !== null) {
      window.clearTimeout(standbyTimerRef.current);
      standbyTimerRef.current = null;
    }
    if (outputTranscriptTimerRef.current !== null) {
      window.clearTimeout(outputTranscriptTimerRef.current);
      outputTranscriptTimerRef.current = null;
    }
    channelRef.current?.close();
    channelRef.current = null;
    peerRef.current?.close();
    peerRef.current = null;
    microphoneRef.current?.getTracks().forEach((track) => track.stop());
    microphoneRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.srcObject = null;
    }
  }

  async function endConversation(closePanel = true) {
    flushInputTranscript();
    flushOutputTranscript();
    const channel = channelRef.current;
    if (channel?.readyState === "open") {
      await new Promise<void>((resolve) => {
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          window.clearTimeout(timeout);
          channel.removeEventListener("message", onMessage);
          resolve();
        };
        const onMessage = (message: MessageEvent) => {
          try {
            const event = JSON.parse(String(message.data)) as { type?: string };
            if (event.type === "session.closed") finish();
          } catch {
            // Ignore unrelated Live events.
          }
        };
        const timeout = window.setTimeout(finish, 5000);
        channel.addEventListener("message", onMessage);
        try {
          channel.send(JSON.stringify({ type: "session.close" }));
        } catch {
          finish();
        }
      });
    }
    cleanupMedia(false);
    setStatus("idle");
    if (closePanel) onClose();
  }

  useEffect(() => () => {
    closedRef.current = true;
    delegationAbortRef.current?.abort();
    if (pendingDelegationTimerRef.current !== null) window.clearTimeout(pendingDelegationTimerRef.current);
    if (standbyTimerRef.current !== null) window.clearTimeout(standbyTimerRef.current);
    if (outputTranscriptTimerRef.current !== null) window.clearTimeout(outputTranscriptTimerRef.current);
    channelRef.current?.close();
    peerRef.current?.close();
    microphoneRef.current?.getTracks().forEach((track) => track.stop());
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.srcObject = null;
    }
  }, []);

  function dispatchPendingDelegations() {
    const prompt = lastUserPromptRef.current;
    if (!prompt || pendingDelegationsRef.current.length === 0) return;
    lastUserPromptRef.current = "";
    const pending = pendingDelegationsRef.current.splice(0);
    for (const delegationId of pending) void delegateToExpertAi(delegationId, prompt);
  }

  async function delegateToExpertAi(delegationId: string, promptOverride?: string) {
    const latestUserMessage = [...linesRef.current].reverse().find((line) => line.role === "user");
    const userPrompt = promptOverride?.trim() || latestUserMessage?.content || "";
    if (!userPrompt || !accessTokenRef.current) {
      channelRef.current?.send(JSON.stringify({
        type: "session.commentary.append",
        delegation_id: delegationId,
        content: "I could not recover the latest spoken request. Please say it once more.",
      }));
      return;
    }

    delegationAbortRef.current?.abort();
    const controller = new AbortController();
    delegationAbortRef.current = controller;
    setStatus("thinking");
    try {
      const transcriptLines = linesRef.current;
      const hasCurrentUserAtEnd = transcriptLines.at(-1)?.role === "user" && transcriptLines.at(-1)?.content === userPrompt;
      const historySource = hasCurrentUserAtEnd ? transcriptLines.slice(0, -1) : transcriptLines;
      const priorHistory = historySource
        .slice(-20)
        .map((line) => ({
          role: line.role === "user" ? "user" : "assistant",
          content: line.content.slice(0, 3000),
        }));
      const response = await fetch("/api/ai/stream", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + accessTokenRef.current,
        },
        body: JSON.stringify({
          prompt: userPrompt.slice(0, 6000),
          history: priorHistory,
          attachments: [],
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error || "The ExpertAI reasoning service is temporarily unavailable.");
      }
      if (!response.body) throw new Error("The ExpertAI response stream was unavailable.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let reply = "";
      const consume = (rawEvent: string) => {
        const payload = rawEvent
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .filter(Boolean)
          .join("\n");
        if (!payload || payload === "[DONE]") return;
        const chunk = JSON.parse(payload) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
          error?: string;
        };
        if (chunk.error) throw new Error(chunk.error);
        reply += chunk.candidates?.[0]?.content?.parts
          ?.filter((part) => !part.thought)
          .map((part) => part.text ?? "")
          .join("") ?? "";
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() ?? "";
        for (const rawEvent of events) consume(rawEvent);
      }
      buffer += decoder.decode();
      if (buffer.trim()) consume(buffer);
      if (controller.signal.aborted) return;
      const cleanReply = reply.trim().slice(0, 1800);
      if (!cleanReply) throw new Error("ExpertAI returned an empty response.");
      if (channelRef.current?.readyState === "open") {
        channelRef.current.send(JSON.stringify({
          type: "session.commentary.append",
          delegation_id: delegationId,
          content: cleanReply,
        }));
      }
    } catch (cause) {
      if (controller.signal.aborted) return;
      const message = cause instanceof Error ? cause.message : "The ExpertAI backend could not complete that request.";
      if (channelRef.current?.readyState === "open") {
        channelRef.current.send(JSON.stringify({
          type: "session.commentary.append",
          delegation_id: delegationId,
          content: "I could not complete that request through the ExpertAI backend: " + message + " Please try again in a moment.",
        }));
      } else {
        setError(message);
        setStatus("error");
      }
    } finally {
      if (delegationAbortRef.current === controller) delegationAbortRef.current = null;
    }
  }

  async function startConversation() {
    if (status === "connecting" || peerRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
      setError("Live voice requires a modern browser with microphone and WebRTC support.");
      setStatus("error");
      return;
    }
    setError("");
    setStatus("connecting");
    closedRef.current = false;
    try {
      const session = await supabase.auth.getSession();
      const accessToken = session.data.session?.access_token;
      if (!accessToken) throw new Error("Sign in to use live ExpertAI voice.");
      accessTokenRef.current = accessToken;

      let iceServers: RTCIceServer[] = [
        { urls: "stun:stun.cloudflare.com:3478" },
        { urls: "stun:stun.l.google.com:19302" },
      ];
      try {
        const turn = await supabase.functions.invoke("turn-credentials");
        const data = turn.data as { iceServers?: RTCIceServer[] } | null;
        if (!turn.error && Array.isArray(data?.iceServers) && data.iceServers.length) {
          iceServers = data.iceServers;
        }
      } catch {
        // Public STUN fallback keeps local and many direct connections working.
      }

      const microphone = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      microphoneRef.current = microphone;
      const peer = new RTCPeerConnection({ iceServers });
      peerRef.current = peer;
      for (const track of microphone.getAudioTracks()) peer.addTrack(track, microphone);

      peer.ontrack = (event) => {
        if (audioRef.current) {
          audioRef.current.srcObject = event.streams[0] ?? new MediaStream([event.track]);
          void audioRef.current.play().catch(() => {
            cleanupMedia();
            setError("Your browser blocked audio playback. Allow sound for this site, then restart voice chat.");
            setStatus("error");
          });
        }
      };
      peer.onconnectionstatechange = () => {
        if (peer.connectionState === "connected") setStatus("listening");
        if (peer.connectionState === "failed") {
          cleanupMedia();
          setError("The live audio connection failed. Check your network and try again.");
          setStatus("error");
        }
        if (peer.connectionState === "disconnected" && !closedRef.current) {
          setStatus("connecting");
        }
      };

      const channel = peer.createDataChannel("oai-events");
      channelRef.current = channel;
      channel.onopen = () => setStatus("listening");
      channel.onmessage = (message) => {
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(String(message.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = String(event.type ?? "");
        if (type === "session.started" || type === "session.resumed") {
          if (standbyTimerRef.current !== null) {
            window.clearTimeout(standbyTimerRef.current);
            standbyTimerRef.current = null;
          }
          setStatus("listening");
          return;
        }
        if (type === "session.paused") {
          setStatus("paused");
          if (standbyTimerRef.current !== null) window.clearTimeout(standbyTimerRef.current);
          standbyTimerRef.current = window.setTimeout(() => {
            standbyTimerRef.current = null;
            toast.message("Live voice closed after 5 minutes in standby to limit usage.");
            void endConversation(true);
          }, 5 * 60 * 1000);
          return;
        }
        if (type === "session.usage.updated" || type === "session.closed") {
          const usage = event.usage as { seconds?: number } | undefined;
          const session = event.session as { usage?: { seconds?: number } } | undefined;
          const seconds = usage?.seconds ?? session?.usage?.seconds;
          if (typeof seconds === "number") setUsageSeconds(Math.max(0, Math.round(seconds)));
          if (type === "session.closed" && !closedRef.current) {
            flushInputTranscript();
            flushOutputTranscript();
            cleanupMedia(false);
            setError("The live voice session ended. Start a new conversation when you are ready.");
            setStatus("error");
          }
          return;
        }
        if (type === "session.delegation.created") {
          const delegation = event.delegation as { id?: string; target?: string } | undefined;
          if (delegation?.target === "client" && delegation.id) {
            if (inputTranscriptRef.current.trim()) flushInputTranscript();
            if (lastUserPromptRef.current) {
              const prompt = lastUserPromptRef.current;
              lastUserPromptRef.current = "";
              void delegateToExpertAi(delegation.id, prompt);
            } else {
              pendingDelegationsRef.current.push(delegation.id);
              if (pendingDelegationTimerRef.current !== null) window.clearTimeout(pendingDelegationTimerRef.current);
              pendingDelegationTimerRef.current = window.setTimeout(() => {
                pendingDelegationTimerRef.current = null;
                if (inputTranscriptRef.current.trim()) flushInputTranscript();
                dispatchPendingDelegations();
              }, 1200);
            }
          }
          return;
        }
        if (type === "session.input_transcript.delta") {
          if (standbyTimerRef.current !== null) {
            window.clearTimeout(standbyTimerRef.current);
            standbyTimerRef.current = null;
          }
          if (!inputTranscriptRef.current) {
            lastUserPromptRef.current = "";
            if (outputTranscriptTimerRef.current !== null) {
              window.clearTimeout(outputTranscriptTimerRef.current);
              outputTranscriptTimerRef.current = null;
            }
            if (outputTranscriptRef.current.trim()) flushOutputTranscript();
          }
          const delta = typeof event.delta === "string" ? event.delta : "";
          inputTranscriptRef.current += delta;
          setInputDraft(inputTranscriptRef.current);
          setStatus("listening");
          return;
        }
        if (type === "session.output_transcript.delta") {
          if (inputTranscriptRef.current.trim()) flushInputTranscript();
          dispatchPendingDelegations();
          const delta = typeof event.delta === "string" ? event.delta : "";
          outputTranscriptRef.current += delta;
          setOutputDraft(outputTranscriptRef.current);
          setStatus("speaking");
          if (outputTranscriptTimerRef.current !== null) window.clearTimeout(outputTranscriptTimerRef.current);
          outputTranscriptTimerRef.current = window.setTimeout(() => {
            outputTranscriptTimerRef.current = null;
            flushOutputTranscript();
            setStatus("listening");
          }, 1600);
          return;
        }
        if (type === "session.input_transcript.done" || type === "session.input_transcript.completed") {
          if (typeof event.transcript === "string") inputTranscriptRef.current = event.transcript;
          flushInputTranscript();
          setStatus("thinking");
          dispatchPendingDelegations();
          return;
        }
        if (type === "session.output_transcript.done" || type === "session.output_transcript.completed") {
          if (outputTranscriptTimerRef.current !== null) {
            window.clearTimeout(outputTranscriptTimerRef.current);
            outputTranscriptTimerRef.current = null;
          }
          if (typeof event.transcript === "string") outputTranscriptRef.current = event.transcript;
          flushOutputTranscript();
          lastUserPromptRef.current = "";
          setStatus("listening");
          return;
        }
        if (type.includes("output_audio") && type.includes("started")) {
          setStatus("speaking");
          return;
        }
        if (type === "error") {
          const nested = event.error as { message?: string } | undefined;
          cleanupMedia();
          setError(nested?.message || "The live voice session returned an error.");
          setStatus("error");
        }
      };

      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      if (peer.iceGatheringState !== "complete") {
        await new Promise<void>((resolve) => {
          const timeout = window.setTimeout(resolve, 10_000);
          const check = () => {
            if (peer.iceGatheringState === "complete") {
              window.clearTimeout(timeout);
              peer.removeEventListener("icegatheringstatechange", check);
              resolve();
            }
          };
          peer.addEventListener("icegatheringstatechange", check);
          check();
        });
      }

      const response = await fetch("/api/ai/live/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + accessToken,
        },
        body: JSON.stringify({
          sdp: peer.localDescription?.sdp,
          history: history.slice(-20).map((item) => ({
            role: item.role === "user" ? "user" : "assistant",
            content: item.content.slice(0, 3000),
          })),
        }),
      });
      const payload = await response.json().catch(() => ({})) as {
        sdp?: string;
        error?: string;
        sessionId?: string;
      };
      if (!response.ok || !payload.sdp) {
        throw new Error(payload.error || "Could not start the live voice session.");
      }
      await peer.setRemoteDescription({ type: "answer", sdp: payload.sdp });
      setStatus("listening");
    } catch (cause) {
      cleanupMedia();
      const message = cause instanceof Error ? cause.message : "Could not start live voice.";
      setError(message);
      setStatus("error");
    }
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    microphoneRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !next;
    });
  }

  const statusLabel: Record<LiveStatus, string> = {
    idle: "Ready when you are",
    connecting: "Connecting securely…",
    listening: "Listening",
    thinking: "Thinking",
    speaking: "Speaking",
    paused: "Standby — speak to resume",
    error: "Connection needs attention",
  };

  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/80 p-3 backdrop-blur-xl sm:p-6" role="dialog" aria-modal="true" aria-label="ExpertAI live voice">
      <div className="relative flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#0b0f17] text-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-2xl border border-blue-400/25 bg-blue-400/10 text-blue-200">
              <AudioWaveform className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold">ExpertAI Live</p>
              <p className="text-[11px] text-slate-400">Natural, real-time conversation · AI-generated voice</p>
            </div>
          </div>
          <button type="button" onClick={() => endConversation(true)} className="grid h-9 w-9 place-items-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white" aria-label="Close live voice">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-5 py-8">
          <div className="relative mb-5 grid h-36 w-36 place-items-center">
            <div className={`absolute inset-0 rounded-full border border-blue-400/20 ${status === "speaking" ? "animate-ping" : "animate-pulse"}`} />
            <div className={`absolute inset-3 rounded-full border border-cyan-300/20 ${status === "listening" ? "animate-pulse" : ""}`} />
            <div className="grid h-24 w-24 place-items-center rounded-full border border-blue-300/25 bg-gradient-to-br from-blue-500/30 to-cyan-400/10 shadow-[0_0_70px_rgba(59,130,246,0.18)]">
              {status === "connecting" ? <Loader2 className="h-9 w-9 animate-spin text-blue-200" /> : status === "speaking" ? <Volume2 className="h-9 w-9 text-cyan-200" /> : <AudioWaveform className="h-9 w-9 text-blue-200" />}
            </div>
          </div>
          <p className="text-base font-semibold">{statusLabel[status]}</p>
          <p className="mt-1 max-w-sm text-center text-xs leading-relaxed text-slate-400">
            Speak naturally. You can interrupt ExpertAI while it is responding.
          </p>
          {usageSeconds > 0 && (
            <p className="mt-2 text-[10px] tabular-nums text-slate-500">
              Live session: {Math.floor(usageSeconds / 60)}m {usageSeconds % 60}s
            </p>
          )}
          <p className="mt-1 text-center text-[10px] text-slate-500">
            After 30 seconds of silence, voice enters lower-cost standby and closes after 5 idle minutes.
          </p>

          {error && (
            <div role="alert" className="mt-5 w-full rounded-xl border border-rose-400/25 bg-rose-400/10 p-3 text-sm text-rose-200">
              {error}
            </div>
          )}

          <div className="mt-7 w-full space-y-3">
            {lines.map((line) => (
              <div key={line.id} className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${line.role === "user" ? "ml-8 bg-blue-500/15 text-blue-50" : "mr-8 border border-white/10 bg-white/[0.04] text-slate-100"}`}>
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{line.role === "user" ? "You" : "ExpertAI"}</p>
                {line.content}
              </div>
            ))}
            {inputDraft && (
              <div className="ml-8 rounded-2xl bg-blue-500/10 px-4 py-3 text-sm leading-relaxed text-blue-50">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-blue-200">You · live caption</p>
                {inputDraft}
              </div>
            )}
            {outputDraft && (
              <div className="mr-8 rounded-2xl border border-cyan-400/20 bg-cyan-400/5 px-4 py-3 text-sm leading-relaxed text-slate-100">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-200">ExpertAI · live caption</p>
                {outputDraft}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-center gap-3 border-t border-white/10 px-5 py-5">
          {status === "idle" || status === "error" ? (
            <button type="button" onClick={() => void startConversation()} className="inline-flex items-center gap-2 rounded-full bg-blue-500 px-6 py-3 text-sm font-semibold text-white transition hover:bg-blue-400">
              <Mic className="h-4 w-4" /> Start conversation
            </button>
          ) : (
            <>
              <button type="button" onClick={toggleMute} disabled={status === "connecting"} className={`grid h-12 w-12 place-items-center rounded-full border transition ${muted ? "border-amber-400/40 bg-amber-400/15 text-amber-200" : "border-white/15 bg-white/10 text-white hover:bg-white/15"}`} aria-label={muted ? "Unmute microphone" : "Mute microphone"} title={muted ? "Unmute microphone" : "Mute microphone"}>
                {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>
              <button type="button" onClick={() => endConversation(true)} className="grid h-12 w-12 place-items-center rounded-full bg-rose-500 text-white transition hover:bg-rose-400" aria-label="End voice conversation" title="End conversation">
                <PhoneOff className="h-5 w-5" />
              </button>
            </>
          )}
        </div>
        <audio ref={audioRef} autoPlay playsInline className="hidden" />
      </div>
    </div>
  );
}
