import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  ArrowLeft,
  Check,
  ImagePlus,
  MessageCircle,
  MoreVertical,
  Paperclip,
  Phone,
  Smile,
  Code2,
  UserRound,
  Mic,
  PhoneOff,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { PageShell } from "@/components/layout/page-shell";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { useOnlineIds } from "@/lib/online-presence";
import { confirmDialog } from "@/components/studio/studio-dialogs";

export const Route = createFileRoute("/messages")({
  head: () => ({
    meta: [
      { name: "robots", content: "noindex, nofollow" },
      { title: "Messages — ExpertsTeam" },
      {
        name: "description",
        content: "Private, real-time conversations with the ExpertsTeam community.",
      },
    ],
  }),
  component: MessagesPage,
});

type Person = {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio?: string | null;
  created_at?: string | null;
};
type Member = {
  user_id: string;
  last_read_at: string;
  profiles: Person | null;
};
type Conversation = {
  id: string;
  pair_key: string;
  last_message_at: string;
  direct_conversation_members: Member[];
  /** Set when this member closed the chat and someone wrote again later. */
  hidden_at?: string | null;
};
type DirectMessage = {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  media_path: string | null;
  media_url: string | null;
  created_at: string;
};
type DirectMessagePreview = {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  media_path: string | null;
  created_at: string;
};

function personName(person?: Person | null) {
  return person?.display_name?.trim() || person?.username?.trim() || "Community member";
}
function attachmentLabel(path: string | null) {
  if (path && /\.(webm|ogg|m4a|mp3|wav)$/i.test(path)) return "Voice message";
  if (path && /\.(png|jpe?g|webp|gif|avif)$/i.test(path)) return "Photo";
  return "File";
}
function initials(value: string) {
  return value.trim().slice(0, 1).toUpperCase() || "E";
}
function shortTime(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const now = new Date();
  const dateKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kigali", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kigali", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return dateKey === todayKey
    ? new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Kigali", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date)
    : new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Kigali", month: "short", day: "numeric" }).format(date);
}

function MessagesPage() {
  const { user, profile } = useAuth();
  const userId = user?.id ?? null;
  const requestedRecipient = typeof window !== "undefined"
    ? new URLSearchParams(window.location.search).get("to")
    : null;
  const requestedRecipientRef = useRef<string | null>(null);
  const queryClient = useQueryClient();
  const [activeId, setActiveId] = useState<string | null>(() => typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("conversation"));
  const [search, setSearch] = useState("");
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [menuConversationId, setMenuConversationId] = useState<string | null>(null);
  const [composerMenuOpen, setComposerMenuOpen] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [attachment, setAttachment] = useState<File | null>(null);
  const [attachmentPreview, setAttachmentPreview] = useState("");
  const [recording, setRecording] = useState(false);
  const [callState, setCallState] = useState<"idle" | "incoming" | "calling" | "connected">("idle");
  const [callMode, setCallMode] = useState<"voice" | "video">("video");
  const [incomingCall, setIncomingCall] = useState<{
    from_user_id: string;
    payload: RTCSessionDescriptionInit;
  } | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const callCursorRef = useRef<Record<string, string>>({});
  const processedCallSignalsRef = useRef(new Set<string>());
  const processingCallSignalsRef = useRef(new Set<string>());
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const [typing, setTyping] = useState(false);
  const everyoneOnline = useOnlineIds();
  const onlineIds = useMemo(() => everyoneOnline.filter((id) => id !== userId), [everyoneOnline, userId]);
  const draftsRef = useRef(new Map<string, string>());
  const [mobileChatOpen, setMobileChatOpen] = useState(() => typeof window !== "undefined" && Boolean(new URLSearchParams(window.location.search).get("conversation")));
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callTimeoutRef = useRef<number | null>(null);
  const turnWarningShownRef = useRef(false);

  const { data: conversations = [], isLoading } = useQuery({
    queryKey: ["direct-conversations", user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("direct_conversations")
        .select(
          "id,pair_key,last_message_at,direct_conversation_members(user_id,last_read_at,profiles:profiles!direct_conversation_members_user_id_fkey(id,username,display_name,avatar_url,bio,created_at))",
        )
        .order("last_message_at", { ascending: false });
      if (error) throw error;
      const { data: hiddenRows, error: hiddenError } = await supabase
        .from("direct_conversation_hidden")
        .select("conversation_id,hidden_at")
        .eq("user_id", user!.id);
      if (hiddenError) throw hiddenError;
      const hiddenAt = new Map((hiddenRows ?? []).map((row) => [row.conversation_id, row.hidden_at]));
      // A closed chat comes back when a newer message arrives, so nothing the
      // other person writes is lost. Messages from before closing stay hidden.
      return ((data ?? []) as Conversation[])
        .map((conversation) => ({ ...conversation, hidden_at: hiddenAt.get(conversation.id) ?? null }))
        .filter((conversation) => !conversation.hidden_at || new Date(conversation.last_message_at) > new Date(conversation.hidden_at));
    },
  });

  const activeConversation =
    conversations.find((item) => item.id === activeId) ?? conversations[0] ?? null;
  const otherMember = activeConversation?.direct_conversation_members?.find(
    (item) => item.user_id !== user?.id,
  );
  // A member whose profile cannot be read still has a conversation to show.
  const recipient = useMemo<Person | null>(
    () => otherMember?.profiles ?? (otherMember ? { id: otherMember.user_id, username: null, display_name: null, avatar_url: null } : null),
    [otherMember],
  );
  const activeConversationId = activeConversation?.id ?? null;
  const activeHiddenAt = activeConversation?.hidden_at ?? null;

  // Pin the chat on screen. Without this, a new message in another chat moves
  // that chat to the top and swaps the page under someone who is typing.
  useEffect(() => {
    if (activeConversationId && activeId !== activeConversationId) setActiveId(activeConversationId);
  }, [activeConversationId, activeId]);

  function openConversation(id: string) {
    setMobileChatOpen(true);
    if (id === activeConversationId) return;
    if (callState !== "idle") {
      toast.info("End the current call before opening another chat.");
      return;
    }
    if (recording) {
      toast.info("Stop the voice recording before opening another chat.");
      return;
    }
    // Each chat keeps its own unsent text.
    if (activeConversationId) draftsRef.current.set(activeConversationId, draft);
    setDraft(draftsRef.current.get(id) ?? "");
    setAttachment(null);
    setAttachmentPreview("");
    setActiveId(id);
  }

  const { data: profileDetails } = useQuery({
    queryKey: ["dm-profile-details", user?.id, recipient?.id],
    enabled: Boolean(profileOpen && user?.id && recipient?.id),
    queryFn: async () => {
      const ids = [user!.id, recipient!.id];
      const [messagesResult, rolesResult] = await Promise.all([
        supabase.from("workspace_messages").select("group_id,user_id").in("user_id", ids).limit(500),
        supabase.from("workspace_roles").select("user_id,role").in("user_id", ids),
      ]);
      if (messagesResult.error || rolesResult.error) return { spaces: [] as string[], roles: [] as string[] };
      const membersByGroup = new Map<string, Set<string>>();
      for (const row of messagesResult.data ?? []) {
        const members = membersByGroup.get(row.group_id) ?? new Set<string>();
        members.add(row.user_id);
        membersByGroup.set(row.group_id, members);
      }
      const mutualGroupIds = [...membersByGroup.entries()].filter(([, members]) => ids.every((id) => members.has(id))).map(([id]) => id);
      const spacesResult = mutualGroupIds.length ? await supabase.from("workspace_groups").select("id,name").in("id", mutualGroupIds) : { data: [], error: null };
      const rolesByUser = new Map<string, Set<string>>();
      for (const row of rolesResult.data ?? []) {
        const roles = rolesByUser.get(row.user_id) ?? new Set<string>();
        roles.add(row.role);
        rolesByUser.set(row.user_id, roles);
      }
      const myRoles = rolesByUser.get(user!.id) ?? new Set<string>();
      const sharedRoles = [...(rolesByUser.get(recipient!.id) ?? new Set<string>())].filter((role) => myRoles.has(role));
      return { spaces: spacesResult.error ? [] : (spacesResult.data ?? []).map((space) => space.name), roles: sharedRoles };
    },
  });

  // Keep the selected chat addressable by global notification handlers and
  // exclude it from the unread badge while it is the conversation on screen.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (activeConversationId) url.searchParams.set("conversation", activeConversationId);
    else url.searchParams.delete("conversation");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    window.dispatchEvent(new Event("expertsteam-inbox-changed"));
  }, [activeConversationId]);

  async function sendCallSignal(
    signal_type: "offer" | "answer" | "ice" | "hangup" | "reject",
    payload: object = {},
  ) {
    if (!user || !activeConversation || !recipient) throw new Error("Choose a conversation first.");
    const { error } = await supabase.from("direct_call_signals").insert({
      conversation_id: activeConversation.id,
      from_user_id: user.id,
      to_user_id: recipient.id,
      signal_type,
      payload: JSON.parse(JSON.stringify(payload) ?? "{}"),
    });
    if (error) throw error;
  }

  async function flushPendingIce(pc: RTCPeerConnection) {
    const queued = pendingIceRef.current;
    pendingIceRef.current = [];
    for (const candidate of queued) {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    }
  }

  async function createPeerConnection() {
    let iceServers: RTCIceServer[] = [
      { urls: "stun:stun.cloudflare.com:3478" },
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
    ];
    try {
      const { data, error } = await supabase.functions.invoke("turn-credentials");
      if (!error && Array.isArray(data?.iceServers) && data.iceServers.length) {
        iceServers = data.iceServers as RTCIceServer[];
        if (data.turnEnabled !== true && !turnWarningShownRef.current) {
          turnWarningShownRef.current = true;
          toast.info("Direct video calling is enabled. A TURN relay is still needed for some restrictive networks.");
        }
      } else if (!turnWarningShownRef.current) {
        turnWarningShownRef.current = true;
        toast.info("Video calls are using direct connectivity. Some restrictive networks may need a TURN relay.");
      }
    } catch {
      if (!turnWarningShownRef.current) {
        turnWarningShownRef.current = true;
        toast.info("Video calls are using direct connectivity because relay credentials are unavailable.");
      }
    }
    const pc = new RTCPeerConnection({ iceServers });
    peerConnectionRef.current = pc;
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        void sendCallSignal("ice", { candidate: event.candidate.toJSON() }).catch((error: Error) =>
          toast.error(error.message),
        );
      }
    };
    pc.ontrack = (event) => setRemoteStream(event.streams[0] ?? new MediaStream([event.track]));
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") setCallState("connected");
      if (pc.connectionState === "failed") {
        toast.error("The call could not connect. Your network may require a TURN relay.");
        if (peerConnectionRef.current === pc) void endCall(false);
      }
      if (pc.connectionState === "closed" && peerConnectionRef.current === pc) void endCall(false);
    };
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
        setCallState("connected");
      } else if (pc.iceConnectionState === "failed" && peerConnectionRef.current === pc) {
        toast.error("The call could not establish a network path. Try another network; restrictive networks need a TURN relay.");
        void endCall(false);
      }
    };
    return pc;
  }

  async function startVideoCall() {
    if (!user || !activeConversation || !recipient || callState !== "idle") return;
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
      toast.error("Video calling is not supported by this browser.");
      return;
    }
    try {
      setCallMode("video");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: { width: { ideal: 1280, max: 1920 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } } });
      localStreamRef.current = stream;
      setLocalStream(stream);
      const pc = await createPeerConnection();
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendCallSignal("offer", pc.localDescription?.toJSON() ?? offer);
      setCallState("calling");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start the video call.");
      await endCall(false);
    }
  }

  async function startVoiceCall() {
    if (!user || !activeConversation || !recipient || callState !== "idle") return;
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
      toast.error("Voice calling is not supported by this browser.");
      return;
    }
    try {
      setCallMode("voice");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      localStreamRef.current = stream;
      setLocalStream(stream);
      const pc = await createPeerConnection();
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendCallSignal("offer", { ...(pc.localDescription?.toJSON() ?? offer), call_mode: "voice" });
      setCallState("calling");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start the voice call.");
      await endCall(false);
    }
  }
  async function acceptVideoCall() {
    if (!incomingCall || !user) return;
    try {
      const incomingMode = (incomingCall.payload as RTCSessionDescriptionInit & { call_mode?: "voice" | "video" }).call_mode ?? "video";
      setCallMode(incomingMode);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: incomingMode === "video" ? { width: { ideal: 1280, max: 1920 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } } : false });
      localStreamRef.current = stream;
      setLocalStream(stream);
      const pc = await createPeerConnection();
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      await pc.setRemoteDescription(new RTCSessionDescription(incomingCall.payload));
      await flushPendingIce(pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await sendCallSignal("answer", pc.localDescription?.toJSON() ?? answer);
      setIncomingCall(null);
      setCallState("calling");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not accept the video call.");
      await endCall(false);
    }
  }

  async function endCall(notify = true) {
    if (notify && user && activeConversation && recipient && callState !== "idle") {
      await sendCallSignal("hangup").catch(() => undefined);
    }
    const pc = peerConnectionRef.current;
    peerConnectionRef.current = null;
    pc?.close();
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setIncomingCall(null);
    setCallState("idle");
    setMuted(false);
    setCameraOff(false);
    pendingIceRef.current = [];
  }

  async function startVoiceRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast.error("Voice recording is not supported by this browser.");
      return;
    }
    if (attachment) {
      toast.error("Send or remove the current attachment before recording a voice note.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const options = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? { mimeType: "audio/webm;codecs=opus" }
        : undefined;
      const recorder = new MediaRecorder(stream, options);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (blob.size > 8 * 1024 * 1024) {
          toast.error("Voice notes must be 8 MB or smaller. Record a shorter message.");
          stream.getTracks().forEach((track) => track.stop());
          recordingStreamRef.current = null;
          recorderRef.current = null;
          setRecording(false);
          return;
        }
        const extension = blob.type.includes("ogg")
          ? "ogg"
          : blob.type.includes("mp4")
            ? "m4a"
            : "webm";
        const file = new File([blob], "voice-message-" + Date.now() + "." + extension, {
          type: blob.type || "audio/webm",
        });
        if (attachmentPreview) URL.revokeObjectURL(attachmentPreview);
        setAttachment(file);
        setAttachmentPreview(URL.createObjectURL(blob));
        stream.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
      };
      recordingStreamRef.current = stream;
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Allow microphone access to record a voice note.",
      );
    }
  }

  function stopVoiceRecording() {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = localStream;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteStream;
    // The video elements appear only once the call state changes.
  }, [localStream, remoteStream, callState, callMode]);

  useEffect(() => {
    return () => {
      if (recorderRef.current?.state === "recording") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      peerConnectionRef.current?.getSenders().forEach((sender) => sender.track?.stop());
      peerConnectionRef.current?.close();
      peerConnectionRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (callTimeoutRef.current !== null) {
      window.clearTimeout(callTimeoutRef.current);
      callTimeoutRef.current = null;
    }
    if (callState !== "calling") return;
    callTimeoutRef.current = window.setTimeout(() => {
      // Keep the call alive: slow networks and TURN negotiation can take longer
      // than a fixed ringing window. The user decides when to end the call.
      toast.info("Your call is still trying to connect. It will not be ended automatically; keep waiting or end it when you choose.");
    }, 45_000);
    return () => {
      if (callTimeoutRef.current !== null) {
        window.clearTimeout(callTimeoutRef.current);
        callTimeoutRef.current = null;
      }
    };
  }, [callState, activeConversationId]);

  useEffect(() => {
    if (!userId || !activeConversationId) return;
    let cancelled = false;
    let pollInFlight = false;
    let fallbackTimer: number | null = null;
    let cursor =
      callCursorRef.current[activeConversationId] ?? new Date(Date.now() - 120_000).toISOString();

    const processSignal = async (signal: {
      id: string;
      conversation_id: string;
      from_user_id: string;
      to_user_id: string;
      signal_type: string;
      payload: unknown;
      created_at: string;
    }) => {
      if (
        cancelled ||
        signal.conversation_id !== activeConversationId ||
        signal.to_user_id !== userId ||
        processedCallSignalsRef.current.has(signal.id) ||
        processingCallSignalsRef.current.has(signal.id)
      ) return;

      processingCallSignalsRef.current.add(signal.id);
      cursor = signal.created_at > cursor ? signal.created_at : cursor;
      callCursorRef.current[activeConversationId] = cursor;

      try {
        if (signal.from_user_id !== userId) {
          const payload = signal.payload as Record<string, unknown>;
          try {
            if (signal.signal_type === "offer" && callState === "idle") {
              setIncomingCall({
                from_user_id: signal.from_user_id,
                payload: payload as unknown as RTCSessionDescriptionInit,
              });
              setCallMode((payload as { call_mode?: "voice" | "video" }).call_mode ?? "video");
              setCallState("incoming");
            } else if (signal.signal_type === "answer" && peerConnectionRef.current) {
              await peerConnectionRef.current.setRemoteDescription(
                new RTCSessionDescription(payload as unknown as RTCSessionDescriptionInit),
              );
              await flushPendingIce(peerConnectionRef.current);
            } else if (signal.signal_type === "ice") {
              const candidate = payload.candidate as RTCIceCandidateInit | undefined;
              if (candidate) {
                if (peerConnectionRef.current?.remoteDescription) {
                  await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(candidate));
                } else {
                  pendingIceRef.current.push(candidate);
                }
              }
            } else if (signal.signal_type === "hangup" || signal.signal_type === "reject") {
              await endCall(false);
              if (signal.signal_type === "reject") toast("The call was declined.");
            }
          } catch (error) {
            toast.error(
              error instanceof Error ? error.message : "A call signal could not be processed.",
            );
          }
        }
        await supabase.from("direct_call_signals").delete().eq("id", signal.id);
        processedCallSignalsRef.current.add(signal.id);
        if (processedCallSignalsRef.current.size > 500) {
          const oldest = processedCallSignalsRef.current.values().next().value;
          if (oldest) processedCallSignalsRef.current.delete(oldest);
        }
      } finally {
        processingCallSignalsRef.current.delete(signal.id);
      }
    };

    const pollSignals = async () => {
      if (cancelled || pollInFlight) return;
      pollInFlight = true;
      try {
        const { data, error } = await supabase
          .from("direct_call_signals")
          .select("id,conversation_id,from_user_id,to_user_id,signal_type,payload,created_at")
          .eq("conversation_id", activeConversationId)
          .eq("to_user_id", userId)
          .gt("created_at", cursor)
          .order("created_at", { ascending: true })
          .limit(50);
        if (error || cancelled) return;
        for (const signal of data ?? []) {
          await processSignal(signal);
        }
      } finally {
        pollInFlight = false;
      }
    };

    const startFallbackPolling = () => {
      if (cancelled || fallbackTimer !== null) return;
      fallbackTimer = window.setInterval(() => void pollSignals(), 1200);
    };
    const stopFallbackPolling = () => {
      if (fallbackTimer === null) return;
      window.clearInterval(fallbackTimer);
      fallbackTimer = null;
    };

    const channel = supabase
      .channel("call-signals-" + activeConversationId + "-" + userId)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "direct_call_signals",
          filter: "conversation_id=eq." + activeConversationId,
        },
        (payload) => {
          const signal = payload.new as {
            id: string;
            conversation_id: string;
            from_user_id: string;
            to_user_id: string;
            signal_type: string;
            payload: unknown;
            created_at: string;
          };
          if (signal.conversation_id === activeConversationId) void processSignal(signal);
        },
      )
      .subscribe((status) => {
        if (cancelled) return;
        if (status === "SUBSCRIBED") {
          stopFallbackPolling();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          startFallbackPolling();
        }
      });

    // Catch signals that arrived before the realtime channel joined. Poll only
    // while realtime is unavailable; healthy sessions use one initial query.
    startFallbackPolling();
    void pollSignals();

    return () => {
      cancelled = true;
      stopFallbackPolling();
      void supabase.removeChannel(channel);
    };
  }, [activeConversationId, userId, callState]);

  const { data: messages = [], isLoading: messagesLoading } = useQuery({
    queryKey: ["direct-messages", activeConversation?.id, activeHiddenAt],
    enabled: Boolean(activeConversation?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("direct_messages")
        .select("id,conversation_id,sender_id,body,media_path,created_at")
        .eq("conversation_id", activeConversation!.id)
        .gt("created_at", activeHiddenAt ?? "1970-01-01T00:00:00Z")
        .order("created_at", { ascending: false })
        .limit(300);
      if (error) throw error;
      const newestFirst = (data ?? []) as Omit<DirectMessage, "media_url">[];
      const withSignedMedia = await Promise.all(
        newestFirst.map(async (message) => {
          if (!message.media_path) return { ...message, media_url: null };
          const { data: signed, error: signedError } = await supabase.storage
            .from("direct-messages")
            .createSignedUrl(message.media_path, 60 * 60);
          return { ...message, media_url: signedError ? null : (signed?.signedUrl ?? null) };
        }),
      );
      return withSignedMedia.reverse() as DirectMessage[];
    },
  });

  const { data: people = [], isFetching: peopleLoading } = useQuery({
    queryKey: ["message-people", search],
    enabled: Boolean(user && peopleOpen && search.trim().length >= 2),
    queryFn: async () => {
      const term = search
        .trim()
        .replace(/[%,()]/g, " ")
        .slice(0, 50);
      const { data, error } = await supabase
        .from("profiles")
        .select("id,username,display_name,avatar_url,bio,created_at")
        .neq("id", user!.id)
        .or("username.ilike.%" + term + "%,display_name.ilike.%" + term + "%")
        .limit(10);
      if (error) throw error;
      return (data ?? []) as Person[];
    },
  });

  useEffect(() => {
    if (!userId) return;
    const inboxChannel = supabase
      .channel("direct-inbox-" + userId)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "direct_messages" },
        (payload) => {
          const row = { ...payload.old, ...payload.new } as { conversation_id?: string };
          void queryClient.invalidateQueries({ queryKey: ["direct-conversations", userId] });
          void queryClient.invalidateQueries({ queryKey: ["direct-message-previews", userId] });
          if (row.conversation_id) {
            void queryClient.invalidateQueries({
              queryKey: ["direct-messages", row.conversation_id],
            });
          }
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(inboxChannel);
    };
  }, [userId, queryClient]);

  const conversationIds = conversations.map((conversation) => conversation.id);
  const { data: previews = [] } = useQuery({
    queryKey: ["direct-message-previews", user?.id, conversationIds.join(",")],
    enabled: conversationIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("direct_messages")
        .select("id,conversation_id,sender_id,body,media_path,created_at")
        .in("conversation_id", conversationIds)
        .order("created_at", { ascending: false })
        .limit(Math.min(500, conversationIds.length * 20));
      if (error) throw error;
      return (data ?? []) as DirectMessagePreview[];
    },
  });
  const previewByConversation = useMemo(() => {
    const map = new Map<string, DirectMessagePreview>();
    for (const message of previews)
      if (!map.has(message.conversation_id)) map.set(message.conversation_id, message);
    return map;
  }, [previews]);

  useEffect(() => {
    if (!activeConversation?.id || !userId) return;
    const channel = supabase.channel("direct-chat-" + activeConversation.id, {
      config: { broadcast: { self: false } },
    });
    channel
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "direct_messages",
          filter: "conversation_id=eq." + activeConversation.id,
        },
        () => {
          void queryClient.invalidateQueries({
            queryKey: ["direct-messages", activeConversation.id],
          });
          void queryClient.invalidateQueries({ queryKey: ["direct-conversations", userId] });
        },
      )
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        if (payload?.user_id !== userId) setTyping(Boolean(payload?.typing));
      })
      .subscribe();
    channelRef.current = channel;
    return () => {
      channelRef.current = null;
      setTyping(false);
      void supabase.removeChannel(channel);
    };
  }, [activeConversation?.id, userId, queryClient]);

  useEffect(() => {
    if (!activeConversationId || !userId || (!mobileChatOpen && window.matchMedia("(max-width: 767px)").matches)) return;
    const markRead = () => {
      if (document.visibilityState !== "visible") return;
      void supabase
        .from("direct_conversation_members")
        .update({ last_read_at: new Date().toISOString() })
        .eq("conversation_id", activeConversationId)
        .eq("user_id", userId)
        // A Supabase request is sent only once something waits for it.
        .then(({ error }) => {
          if (error) return;
          queryClient.setQueryData<Conversation[]>(["direct-conversations", userId], (current) =>
            current?.map((conversation) => conversation.id !== activeConversationId ? conversation : {
              ...conversation,
              direct_conversation_members: (conversation.direct_conversation_members ?? []).map((member) =>
                member.user_id === userId ? { ...member, last_read_at: new Date().toISOString() } : member),
            }));
          window.dispatchEvent(new Event("expertsteam-inbox-changed"));
        });
    };
    markRead();
    const heartbeat = window.setInterval(markRead, 20_000);
    document.addEventListener("visibilitychange", markRead);
    return () => {
      window.clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", markRead);
    };
  }, [activeConversationId, userId, messages.length, mobileChatOpen, queryClient]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, typing]);

  useEffect(() => {
    return () => {
      if (attachmentPreview) URL.revokeObjectURL(attachmentPreview);
      if (typingTimer.current) clearTimeout(typingTimer.current);
    };
  }, [attachmentPreview]);

  const sendMessage = useMutation({
    mutationFn: async () => {
      if (!user || !activeConversation) throw new Error("Choose a conversation first.");
      let media_path: string | null = null;
      if (attachment) {
        const path =
          activeConversation.id +
          "/" +
          user.id +
          "/" +
          crypto.randomUUID() +
          "-" +
          attachment.name.replace(/[^a-zA-Z0-9._-]/g, "-").slice(-70);
        const { error: uploadError } = await supabase.storage
          .from("direct-messages")
          .upload(path, attachment, {
            cacheControl: "3600",
            upsert: false,
            contentType: attachment.type.split(";")[0] || "application/octet-stream",
          });
        if (uploadError) throw uploadError;
        media_path = path;
      }
      const body = draft.trim();
      if (!body && !media_path)
        throw new Error("Write a message, share a photo or record a voice note.");
      const { error } = await supabase.from("direct_messages").insert({
        conversation_id: activeConversation.id,
        sender_id: user.id,
        body,
        media_path,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setDraft("");
      setAttachment(null);
      setAttachmentPreview("");
      void queryClient.invalidateQueries({ queryKey: ["direct-messages", activeConversation?.id] });
      void queryClient.invalidateQueries({ queryKey: ["direct-conversations", user?.id] });
      void queryClient.invalidateQueries({ queryKey: ["direct-message-previews", user?.id] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const unsendMessage = useMutation({
    mutationFn: async (message: DirectMessage) => {
      if (!user || message.sender_id !== user.id)
        throw new Error("You can only unsend your own messages.");
      const { error } = await supabase
        .from("direct_messages")
        .delete()
        .eq("id", message.id)
        .eq("sender_id", user.id);
      if (error) throw error;
      if (message.media_path) {
        await supabase.storage.from("direct-messages").remove([message.media_path]);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["direct-messages", activeConversation?.id] });
      void queryClient.invalidateQueries({ queryKey: ["direct-conversations", user?.id] });
      void queryClient.invalidateQueries({ queryKey: ["direct-message-previews", user?.id] });
      toast.success("Message unsent");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const deleteConversation = useMutation({
    mutationFn: async (conversationId: string) => {
      if (!user) throw new Error("Sign in to delete a conversation.");
      const { error } = await supabase.from("direct_conversation_hidden").upsert({
        conversation_id: conversationId,
        user_id: user.id,
        hidden_at: new Date().toISOString(),
      }, { onConflict: "user_id,conversation_id" });
      if (error) throw error;
    },
    onSuccess: (_result, conversationId) => {
      // Remove the hidden chat from the inbox cache immediately; don't briefly
      // render it again while the hidden-conversation query is refetching.
      queryClient.setQueryData<Conversation[]>(["direct-conversations", user?.id],
        (current) => current?.filter((conversation) => conversation.id !== conversationId));
      setActiveId(null);
      setMobileChatOpen(false);
      window.dispatchEvent(new Event("expertsteam-inbox-changed"));
      void queryClient.invalidateQueries({ queryKey: ["direct-conversations", user?.id] });
      void queryClient.invalidateQueries({ queryKey: ["direct-message-previews", user?.id] });
      toast.success("Chat removed from your inbox");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const startConversation = useCallback(async (person: Person) => {
    if (!user) return;
    const pairKey = [user.id, person.id].sort().join(":");
    try {
      const { data: matches, error } = await supabase
        .from("direct_conversations")
        .select("id,pair_key,created_at,last_message_at")
        .like("pair_key", pairKey + "%")
        .order("created_at", { ascending: false })
        .limit(25);
      if (error) throw error;
      const { data: hiddenRows, error: hiddenError } = await supabase
        .from("direct_conversation_hidden")
        .select("conversation_id,hidden_at")
        .eq("user_id", user.id);
      if (hiddenError) throw hiddenError;
      const hiddenAt = new Map((hiddenRows ?? []).map((row) => [row.conversation_id, row.hidden_at]));
      let conversationId = (matches ?? []).find((item) => {
        const closed = hiddenAt.get(item.id);
        return !closed || new Date(item.last_message_at) > new Date(closed);
      })?.id ?? null;
      if (!conversationId) {
        const created = await supabase
          .from("direct_conversations")
          .insert({ pair_key: pairKey + ":" + crypto.randomUUID(), created_by: user.id })
          .select("id")
          .single();
        if (created.error) throw created.error;
        conversationId = created.data.id;
        const { error: memberError } = await supabase.from("direct_conversation_members").insert([
          { conversation_id: conversationId, user_id: user.id },
          { conversation_id: conversationId, user_id: person.id },
        ]);
        if (memberError) throw memberError;
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["direct-hidden-conversations", user.id] }),
        queryClient.invalidateQueries({ queryKey: ["direct-conversations", user.id] }),
      ]);
      setActiveId(conversationId);
      setMobileChatOpen(true);
      setPeopleOpen(false);
      setSearch("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start this conversation.");
    }
  }, [user, queryClient]);

  useEffect(() => {
    if (!user || !requestedRecipient || requestedRecipientRef.current === requestedRecipient) return;
    requestedRecipientRef.current = requestedRecipient;
    void (async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id,username,display_name,avatar_url,bio,created_at")
        .eq("username", requestedRecipient)
        .maybeSingle();
      if (error || !data) {
        toast.error("That ExpertsTeam contact could not be found.");
        return;
      }
      await startConversation(data as Person);
    })();
  }, [user, requestedRecipient, startConversation]);

  function updateDraft(value: string) {
    setDraft(value);
    if (!activeConversation || !user) return;
    void channelRef.current?.send({
      type: "broadcast",
      event: "typing",
      payload: { user_id: user.id, typing: Boolean(value.trim()) },
    });
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      void channelRef.current?.send({
        type: "broadcast",
        event: "typing",
        payload: { user_id: user.id, typing: false },
      });
    }, 1800);
  }

  function chooseAttachment(file?: File) {
    if (!file) return;
    const allowed = file.type.startsWith("image/") || file.type.startsWith("audio/") || /\.(txt|md|json|js|jsx|ts|tsx|css|html|sql|py|java|c|cpp|sh|yml|yaml|xml|csv)$/i.test(file.name);
    if (!allowed || file.size > 8 * 1024 * 1024) {
      toast.error("Choose an image, audio, or code/text file up to 8 MB.");
      return;
    }
    if (attachmentPreview) URL.revokeObjectURL(attachmentPreview);
    setAttachment(file);
    setAttachmentPreview(URL.createObjectURL(file));
  }

  const visibleConversations = conversations.filter((conversation) => {
    if (peopleOpen) return true;
    const person = conversation.direct_conversation_members?.find(
      (member) => member.user_id !== user?.id,
    )?.profiles;
    return (
      personName(person).toLowerCase().includes(search.toLowerCase()) ||
      (person?.username ?? "").toLowerCase().includes(search.toLowerCase())
    );
  });

  if (!user) {
    return (
      <PageShell hideFooter>
        <div className="mx-auto max-w-lg px-4 py-24 text-center">
          <MessageCircle className="mx-auto h-12 w-12 text-primary" />
          <h1 className="mt-4 text-2xl font-bold">Your messages</h1>
          <p className="mt-2 text-muted-foreground">
            Sign in to start private conversations with the ExpertsTeam community.
          </p>
          <a
            href={`/auth?next=${encodeURIComponent(typeof window === "undefined" ? "/messages" : window.location.pathname + window.location.search)}`}
            className="mt-5 inline-flex rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground"
          >
            Sign in
          </a>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell hideFooter>
      <section className="et-messages-shell flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border/70 bg-background/90 px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="text-sm font-bold tracking-tight">Messages</h1>
            <span className="hidden h-4 w-px bg-border sm:block" />
            <p className="inline-flex items-center gap-2 text-[11px] text-muted-foreground"><span className="h-2 w-2 rounded-full bg-emerald-500" /><span className="font-semibold tabular-nums text-foreground">{onlineIds.length}</span>{onlineIds.length === 1 ? "member" : "members"} active now</p>
          </div>
          <Button size="sm" onClick={() => { setPeopleOpen((open) => !open); setSearch(""); }} className="h-8 rounded-lg px-3 text-xs"><MessageCircle className="mr-2 h-3.5 w-3.5" /> New message</Button>
        </div>
        <section className={"et-messages-workspace relative grid min-h-0 flex-1 overflow-hidden " + (profileOpen ? "md:grid-cols-[280px_minmax(0,1fr)_270px]" : "md:grid-cols-[280px_minmax(0,1fr)]")}>
          <aside
            className={`absolute inset-0 z-10 flex min-h-0 min-w-0 flex-col overflow-hidden border-r border-border/70 bg-background transition-[transform,opacity] duration-200 ease-out md:relative md:inset-auto md:z-auto md:translate-x-0 md:opacity-100 ${mobileChatOpen ? "-translate-x-full opacity-0 pointer-events-none md:pointer-events-auto" : "translate-x-0 opacity-100"}`}
          >
            <div className="border-b border-border/70 p-4">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Avatar className="h-9 w-9 ring-2 ring-primary/20">
                    <AvatarImage src={profile?.avatar_url ?? undefined} />
                    <AvatarFallback>
                      {initials(profile?.display_name || profile?.username || "E")}
                    </AvatarFallback>
                  </Avatar>
                  <div>
                    <p className="text-sm font-semibold">
                      {profile?.display_name?.trim() || profile?.username?.trim() || "Your inbox"}
                    </p>
                    <p className="text-xs text-muted-foreground">Your inbox</p>
                  </div>
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="New message"
                  onClick={() => {
                    setPeopleOpen((open) => !open);
                    setSearch("");
                  }}
                >
                  <Sparkles className="h-4 w-4" />
                </Button>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  aria-label={peopleOpen ? "Find people" : "Search messages"}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={peopleOpen ? "Find people by name…" : "Search messages"}
                  className="h-10 rounded-xl pl-9"
                />
              </div>
              {peopleOpen && (
                <div className="mt-3 space-y-1">
                  <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Start a conversation
                  </p>
                  {peopleLoading && (
                    <p className="p-3 text-xs text-muted-foreground">Searching people…</p>
                  )}
                  {!peopleLoading && search.trim().length >= 2 && people.length === 0 && (
                    <p className="p-3 text-xs text-muted-foreground">No matching members found.</p>
                  )}
                  {people.map((person) => (
                    <button
                      key={person.id}
                      onClick={() => void startConversation(person)}
                      className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-secondary"
                    >
                      <Avatar className="h-10 w-10">
                        <AvatarImage src={person.avatar_url ?? undefined} />
                        <AvatarFallback>{initials(personName(person))}</AvatarFallback>
                      </Avatar>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">
                          {personName(person)}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          @{person.username || "member"}
                        </span>
                      </span>
                      <MessageCircle className="h-4 w-4 text-primary" />
                    </button>
                  ))}
                  {search.trim().length < 2 && (
                    <p className="p-2 text-xs text-muted-foreground">
                      Type at least two characters to find a member.
                    </p>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between px-4 pb-2 pt-4">
              <span className="text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
                Recent chats
              </span>
              <span className="text-xs text-muted-foreground">{conversations.length}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
              {isLoading && (
                <div className="space-y-3 p-3">
                  <div className="h-12 animate-pulse rounded-xl bg-secondary" />
                  <div className="h-12 animate-pulse rounded-xl bg-secondary" />
                </div>
              )}
              {!isLoading && visibleConversations.length === 0 && (
                <div className="px-5 py-10 text-center">
                  <MessageCircle className="mx-auto h-8 w-8 text-muted-foreground/50" />
                  <p className="mt-3 text-sm font-semibold">{conversations.length ? "No matching chats" : "No conversations yet"}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {conversations.length ? "Try another name, or start a new message." : "Start a chat with someone in the community."}
                  </p>
                </div>
              )}
              {visibleConversations.map((conversation) => {
                const member = conversation.direct_conversation_members?.find(
                  (item) => item.user_id !== user.id,
                );
                const selfMember = conversation.direct_conversation_members?.find(
                  (item) => item.user_id === user.id,
                );
                const person = member?.profiles;
                const latest = previewByConversation.get(conversation.id);
                const unread =
                  latest &&
                  latest.sender_id !== user.id &&
                  new Date(latest.created_at) > new Date(selfMember?.last_read_at ?? 0);
                return (
                  <div
                    key={conversation.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openConversation(conversation.id)}
                    onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openConversation(conversation.id); } }}
                    className={"group relative mb-1 flex w-full cursor-pointer items-center gap-3 rounded-xl p-2.5 pr-10 text-left transition " + (conversation.id === activeConversation?.id ? "bg-primary/10 ring-1 ring-primary/20" : "hover:bg-secondary/70")}
                  >
                    <div className="relative shrink-0">
                      <Avatar className="h-12 w-12">
                        <AvatarImage src={person?.avatar_url ?? undefined} />
                        <AvatarFallback>{initials(personName(person))}</AvatarFallback>
                      </Avatar>
                      <span className={"absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-background " + (onlineIds.includes(person?.id ?? "") ? "bg-emerald-500" : "bg-slate-500")} />
                    </div>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold">{personName(person)}</span>
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          {shortTime(conversation.last_message_at)}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-[10px] text-muted-foreground/80">
                        @{person?.username || "member"}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {latest ? latest.body || attachmentLabel(latest.media_path) : "Start a conversation"}
                      </span>
                    </span>
                    {unread && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-primary" />}
                    <span className="absolute right-1 top-1/2 -translate-y-1/2" onClick={(event) => event.stopPropagation()}>
                      <Button type="button" size="icon" variant="ghost" aria-label="Conversation options" title="Conversation options" className="h-8 w-8 transition focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100" onClick={() => setMenuConversationId((current) => current === conversation.id ? null : conversation.id)}><MoreVertical className="h-4 w-4" /></Button>
                      {menuConversationId === conversation.id && <div className="absolute right-0 top-9 z-40 w-44 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl"><button type="button" className="w-full rounded-md px-3 py-2 text-left text-xs hover:bg-secondary" onClick={() => { setMenuConversationId(null); deleteConversation.mutate(conversation.id); }}>Close conversation</button></div>}
                    </span>
                  </div>
                );
              })}

            </div>
          </aside>

          <div
            className={`absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col overflow-hidden bg-background transition-[transform,opacity] duration-200 ease-out md:relative md:inset-auto md:z-auto md:translate-x-0 md:opacity-100 ${mobileChatOpen ? "translate-x-0 opacity-100" : "translate-x-full opacity-0 pointer-events-none md:pointer-events-auto"}`}
          >
            {activeConversation && recipient ? (
              <>
                <header className="flex min-h-[68px] shrink-0 items-center justify-between border-b border-border/70 bg-background px-3 sm:px-5">
                  <div className="flex min-w-0 items-center gap-3">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="md:hidden"
                      aria-label="Back to inbox"
                      onClick={() => setMobileChatOpen(false)}
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </Button>
                    <div className="relative shrink-0">
                      <Avatar className="h-11 w-11">
                        <AvatarImage src={recipient.avatar_url ?? undefined} />
                        <AvatarFallback>{initials(personName(recipient))}</AvatarFallback>
                      </Avatar>
                      <span className={"absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-background " + (onlineIds.includes(recipient.id) ? "bg-emerald-500" : "bg-slate-500")} />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold">{personName(recipient)}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {recipient.username ? "@" + recipient.username + " · " : ""}
                        {typing ? "Typing…" : onlineIds.includes(recipient.id) ? "Active now" : "Offline"}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button variant="ghost" size="icon" aria-label="View profile details" title="View profile details" onClick={() => setProfileOpen((open) => !open)} className={profileOpen ? "bg-secondary text-primary" : ""}><UserRound className="h-4 w-4" /></Button>
                    <span className="mx-1 h-5 w-px bg-border" />
                    <Button variant="ghost" size="icon" aria-label="Start voice call" title="Start voice call" onClick={() => void startVoiceCall()} disabled={callState !== "idle"}><Phone className="h-4 w-4" /></Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Start video call"
                      title="Start video call"
                      onClick={() => void startVideoCall()}
                      disabled={callState !== "idle"}
                    >
                      <Video className="h-4 w-4" />
                    </Button>
                  </div>
                </header>
                {callState !== "idle" && (
                  <div className="shrink-0 border-b border-border/70 bg-card/90 p-3">
                    {callState === "incoming" ? (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold">Incoming {callMode} call</p>
                          <p className="text-xs text-muted-foreground">
                            {personName(recipient)} is calling you.
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => void acceptVideoCall()}>
                            Accept
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              void sendCallSignal("reject").catch(() => undefined);
                              void endCall(false);
                            }}
                          >
                            Decline
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className={callMode === "voice" ? "hidden" : "grid grid-cols-2 gap-2"}>
                          <div className="relative overflow-hidden rounded-xl bg-black">
                            <video
                              ref={localVideoRef}
                              autoPlay
                              muted
                              playsInline
                              className="aspect-video w-full object-cover"
                            />
                            <span className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-[10px] text-white">
                              You
                            </span>
                          </div>
                          <div className="relative overflow-hidden rounded-xl bg-black">
                            <video
                              ref={remoteVideoRef}
                              autoPlay
                              playsInline
                              className="aspect-video w-full object-cover"
                            />
                            {!remoteStream && (
                              <span className="absolute inset-0 grid place-items-center text-xs text-white/70">
                                Connecting…
                              </span>
                            )}
                            <span className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-[10px] text-white">
                              {personName(recipient)}
                            </span>
                          </div>
                        </div>
                        {callMode === "voice" && (
                          <div className="flex items-center gap-3 rounded-xl bg-secondary/70 p-4">
                            <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
                            <Avatar className="h-12 w-12"><AvatarImage src={recipient.avatar_url ?? undefined} /><AvatarFallback>{initials(personName(recipient))}</AvatarFallback></Avatar>
                            <div><p className="text-sm font-semibold">Voice call with {personName(recipient)}</p><p className="text-xs text-muted-foreground">{callState === "connected" ? "Connected" : "Calling…"}</p></div>
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-muted-foreground">
                            {callState === "connected" ? "Connected" : "Calling…"}
                          </span>
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant={muted ? "secondary" : "outline"}
                              onClick={() => {
                                const next = !muted;
                                localStream?.getAudioTracks().forEach((track) => {
                                  track.enabled = !next;
                                });
                                setMuted(next);
                              }}
                            >
                              {muted ? "Unmute" : "Mute"}
                            </Button>
                            <Button
                              size="sm"
                              className={callMode === "voice" ? "hidden" : ""} variant={cameraOff ? "secondary" : "outline"}
                              onClick={() => {
                                const next = !cameraOff;
                                localStream?.getVideoTracks().forEach((track) => {
                                  track.enabled = !next;
                                });
                                setCameraOff(next);
                              }}
                            >
                              {cameraOff ? (
                                <Video className="mr-1 h-3.5 w-3.5" />
                              ) : (
                                <VideoOff className="mr-1 h-3.5 w-3.5" />
                              )}{" "}
                              Camera
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => void endCall(true)}
                            >
                              <PhoneOff className="mr-1 h-3.5 w-3.5" /> End
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                <div className="et-messages-history min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-3 py-4 sm:px-7">
                  {messagesLoading && (
                    <p className="text-center text-xs text-muted-foreground">
                      Loading conversation…
                    </p>
                  )}
                  {!messagesLoading && messages.length === 0 && (
                    <div className="et-message-empty-state mx-auto max-w-md py-8 text-center">
                      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-border bg-secondary/70 text-lg font-bold text-foreground">{initials(personName(recipient))}</div>
                      <p className="text-base font-semibold">This is the beginning of your direct message history with {personName(recipient)}</p>
                      <p className="mt-2 text-xs text-muted-foreground">Say hello, share a file, or start a voice or video conversation.</p>
                      <Button type="button" variant="outline" size="sm" className="mt-4" onClick={() => setProfileOpen(true)}>View profile</Button>
                    </div>
                  )}
                  {messages.map((message) => {
                    const mine = message.sender_id === user.id;
                    return (
                      <div
                        key={message.id}
                        className={`flex ${mine ? "justify-end" : "justify-start"}`}
                      >
                        <div
                          className={`et-message-bubble max-w-[min(82%,520px)] rounded-2xl px-4 py-3 ${mine ? "rounded-br-md bg-primary text-primary-foreground" : "et-message-bubble-incoming rounded-bl-md"}`}
                        >
                          {message.media_url &&
                            (message.media_path?.match(/\.(webm|ogg|m4a|mp3|wav)$/i) ? (
                              <audio
                                controls
                                preload="metadata"
                                src={message.media_url}
                                className="mb-2 max-w-full"
                              />
                            ) : message.media_path?.match(/\.(png|jpe?g|webp|gif|avif)$/i) ? (
                              <a href={message.media_url} target="_blank" rel="noreferrer"><img src={message.media_url} alt="Shared attachment" className="mb-2 max-h-80 rounded-2xl object-cover" /></a>
                            ) : (
                              <a href={message.media_url} target="_blank" rel="noreferrer" className="mb-2 inline-flex items-center gap-2 rounded-lg border border-current/15 px-3 py-2 text-xs underline underline-offset-2"><Paperclip className="h-3.5 w-3.5" /> {message.media_path?.split("/").pop() || "Download attachment"}</a>
                            ))}
                          {message.body && (
                            <p className="whitespace-pre-wrap break-words text-sm leading-6">
                              {message.body}
                            </p>
                          )}
                          <div className="mt-1 flex items-center justify-end gap-2">
                            <span
                              className={`flex items-center gap-1 text-[10px] ${mine ? "text-primary-foreground/70" : "text-muted-foreground"}`}
                            >
                              {shortTime(message.created_at)}{" "}
                              {mine && <Check className="h-3 w-3" />}
                            </span>
                            {mine && (
                              <button
                                type="button"
                                aria-label="Unsend message"
                                title="Unsend message"
                                onClick={async () => {
                                  if (await confirmDialog({ title: "Unsend this message?", description: "It disappears for both of you.", action: "Unsend", danger: true })) unsendMessage.mutate(message);
                                }}
                                disabled={unsendMessage.isPending}
                                className="rounded p-1 opacity-70 transition hover:bg-black/10 hover:opacity-100"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {typing && (
                    <div className="flex">
                      <div className="rounded-2xl rounded-bl-md border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
                        Typing…
                      </div>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!sendMessage.isPending) sendMessage.mutate();
                  }}
                  className="et-message-composer shrink-0 border-t border-border/70 bg-background p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:p-4"
                >
                  {attachmentPreview && (
                    <div className="mb-3 flex items-center gap-3 rounded-xl border border-border bg-card p-2">
                      {attachment?.type.startsWith("audio/") ? (
                        <audio controls src={attachmentPreview} className="min-w-0 flex-1" />
                      ) : attachment?.type.startsWith("image/") ? (
                        <img src={attachmentPreview} alt="Attachment preview" className="h-14 w-14 rounded-lg object-cover" />
                      ) : (
                        <div className="grid h-14 w-14 shrink-0 place-items-center rounded-lg bg-secondary"><Paperclip className="h-5 w-5" /></div>
                      )}
                      <span className="min-w-0 flex-1 truncate text-xs">{attachment?.name}</span>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label="Remove attachment"
                        onClick={() => {
                          setAttachment(null);
                          setAttachmentPreview("");
                        }}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                  <div className="et-message-input-row flex items-end gap-1.5 border border-border p-1.5 sm:gap-2 sm:p-2">
                    <div className="relative">
                      <Button type="button" size="icon" variant="ghost" className="h-10 w-10 shrink-0 rounded-xl" aria-label="Attachment options" title="Attach a file" onClick={() => setComposerMenuOpen((open) => !open)}><Paperclip className="h-5 w-5" /></Button>
                      {composerMenuOpen && <div className="absolute bottom-12 left-0 z-30 w-52 rounded-xl border border-border bg-popover p-2 shadow-xl">
                        <label className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-xs hover:bg-secondary"><ImagePlus className="h-4 w-4" /> Photo, audio or file<input type="file" accept="image/*,audio/*,.txt,.md,.json,.js,.jsx,.ts,.tsx,.css,.html,.sql,.py,.java,.c,.cpp,.sh,.yml,.yaml,.xml,.csv" className="sr-only" onChange={(event) => { chooseAttachment(event.target.files?.[0]); event.currentTarget.value = ""; setComposerMenuOpen(false); }} /></label>
                        <button type="button" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-secondary" onClick={() => { updateDraft(draft + (draft.endsWith("\n") || !draft ? "" : "\n") + "```\n\n```"); setComposerMenuOpen(false); }}><Code2 className="h-4 w-4" /> Insert code snippet</button>
                      </div>}
                    </div>
                    <div className="relative">
                      <Button type="button" size="icon" variant="ghost" className="h-10 w-10 shrink-0 rounded-xl" aria-label="Emoji" title="Emoji" onClick={() => setEmojiPickerOpen((open) => !open)}><Smile className="h-5 w-5" /></Button>
                      {emojiPickerOpen && <div className="absolute bottom-12 left-0 z-30 grid w-56 grid-cols-6 gap-1 rounded-xl border border-border bg-popover p-2 shadow-xl">
                        {["😀","😄","😂","🥹","😍","😎","🤝","👍","🔥","🎉","💡","🚀","❤️","🙏","✨","👀","💻","🧑‍💻","🎯","🙌","😅","🤔","👏","💯"].map((emoji) => <button key={emoji} type="button" className="rounded-lg p-2 text-lg hover:bg-secondary" aria-label={"Insert " + emoji} onClick={() => { updateDraft(draft + emoji); setEmojiPickerOpen(false); }}>{emoji}</button>)}
                      </div>}
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant={recording ? "destructive" : "ghost"}
                      className="h-10 w-10 shrink-0 rounded-xl"
                      aria-label={recording ? "Stop voice recording" : "Record voice message"}
                      title={recording ? "Stop recording" : "Record voice message"}
                      onClick={() =>
                        recording ? stopVoiceRecording() : void startVoiceRecording()
                      }
                      disabled={sendMessage.isPending || Boolean(attachment && !recording)}
                    >
                      {recording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                    </Button>
                    <textarea
                      value={draft}
                      onChange={(event) => updateDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          if (!sendMessage.isPending) sendMessage.mutate();
                        }
                      }}
                      rows={1}
                      maxLength={5000}
                      aria-label="Message"
                      placeholder="Message…"
                      className="max-h-32 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-sm outline-none placeholder:text-muted-foreground"
                    />
                    <Button
                      type="submit"
                      size="icon"
                      aria-label="Send message"
                      disabled={
                        sendMessage.isPending || (!draft.trim() && !attachment) || recording
                      }
                      className="h-10 w-10 shrink-0 rounded-xl"
                    >
                      <Send className="h-4 w-4" />
                    </Button>
                  </div>
                  <p className="mt-2 px-2 text-[10px] text-muted-foreground">
                    Enter to send · Shift + Enter for a new line
                  </p>
                </form>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
                <div className="grid h-20 w-20 place-items-center rounded-3xl bg-gradient-to-br from-primary/20 to-violet-500/10 text-primary ring-1 ring-primary/15">
                  <MessageCircle className="h-9 w-9" />
                </div>
                <h2 className="mt-5 text-xl font-bold">Your conversations, together</h2>
                <p className="mt-2 max-w-sm text-sm text-muted-foreground">
                  Choose a conversation or start a new one with a creator, learner or builder from
                  the community.
                </p>
                <Button
                  className="mt-5 rounded-xl"
                  onClick={() => {
                    setPeopleOpen(true);
                    setSearch("");
                  }}
                >
                  <Sparkles className="mr-2 h-4 w-4" /> Start a conversation
                </Button>
              </div>
            )}
          </div>
          {profileOpen && activeConversation && recipient && (
            <aside className="absolute inset-y-0 right-0 z-30 flex w-[min(84vw,270px)] min-h-0 flex-col overflow-y-auto border-l border-border/70 bg-background p-4 shadow-2xl md:relative md:inset-auto md:z-auto md:w-auto md:shadow-none">
              <div className="mb-5 flex items-center justify-between"><p className="text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">Profile</p><Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Close profile panel" onClick={() => setProfileOpen(false)}><X className="h-4 w-4" /></Button></div>
              <div className="text-center">
                <div className="relative mx-auto mb-3 w-fit"><Avatar className="h-20 w-20"><AvatarImage src={recipient.avatar_url ?? undefined} /><AvatarFallback>{initials(personName(recipient))}</AvatarFallback></Avatar><span className={"absolute bottom-1 right-1 h-3.5 w-3.5 rounded-full border-2 border-background " + (onlineIds.includes(recipient.id) ? "bg-emerald-500" : "bg-slate-500")} /></div>
                <p className="text-sm font-bold">{personName(recipient)}</p><p className="text-xs text-muted-foreground">@{recipient.username || "member"}</p>
              </div>
              <div className="mt-6 space-y-5">
                <section><p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">About</p><p className="text-xs leading-5 text-foreground/85">{recipient.bio?.trim() || "This member hasn’t added a bio yet."}</p></section>
                <section><p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Member since</p><p className="text-xs text-foreground/85">{recipient.created_at ? new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(new Date(recipient.created_at)) : "Not available"}</p></section>
                <section><p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Mutual spaces</p><p className="text-xs text-muted-foreground">{profileDetails?.spaces.length ? profileDetails.spaces.join(", ") : "No mutual spaces found."}</p></section>
                <section><p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Shared roles</p><p className="text-xs text-muted-foreground">{profileDetails?.roles.length ? profileDetails.roles.join(", ") : "No shared roles found."}</p></section>
              </div>
            </aside>
          )}
        </section>
      </section>
    </PageShell>
  );
}
