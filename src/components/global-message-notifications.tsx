import { useEffect, useRef, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { MessageCircle, Phone, PhoneOff } from "lucide-react";
import { toast } from "sonner";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";

type IncomingCall = {
  id: string;
  conversation_id: string;
  from_user_id: string;
  name: string;
  avatar_url: string | null;
};

type MemberReadState = { conversation_id: string; last_read_at: string | null };

function decodeVapidPublicKey(value: string) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

async function enableWebPushForUser(userId: string) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    throw new Error("This browser does not support desktop push notifications.");
  }
  const { data: pushConfig, error: configError } = await supabase.functions.invoke("web-push-delivery", {
    body: { action: "public-key" },
  });
  if (configError || typeof pushConfig?.publicKey !== "string") {
    throw new Error(configError?.message || "Could not initialize desktop notifications.");
  }
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription()
    ?? await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeVapidPublicKey(pushConfig.publicKey),
    });
  const serialized = subscription.toJSON();
  const p256dh = serialized.keys?.p256dh;
  const auth = serialized.keys?.auth;
  if (!subscription.endpoint || !p256dh || !auth) {
    throw new Error("The browser returned an incomplete push subscription.");
  }
  const { error } = await supabase.from("web_push_subscriptions").upsert({
    user_id: userId,
    endpoint: subscription.endpoint,
    p256dh,
    auth,
    expiration_time: subscription.expirationTime
      ? new Date(subscription.expirationTime).toISOString()
      : null,
    updated_at: new Date().toISOString(),
  }, { onConflict: "endpoint" });
  if (error) throw error;
}

export function MessageNotificationBadge() {
  const { user } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (!user?.id) {
      setUnreadCount(0);
      return;
    }
    let disposed = false;
    let unreadGraceTimer: number | null = null;
    const refreshUnread = async () => {
      const { data: memberships, error: memberError } = await supabase
        .from("direct_conversation_members")
        .select("conversation_id,last_read_at")
        .eq("user_id", user.id)
        .limit(500);
      if (memberError || disposed) return;
      const reads = (memberships ?? []) as MemberReadState[];
      if (!reads.length) {
        setUnreadCount(0);
        return;
      }
      const { data: hiddenRows, error: hiddenError } = await supabase
        .from("direct_conversation_hidden")
        .select("conversation_id")
        .eq("user_id", user.id);
      if (hiddenError || disposed) return;
      const hiddenIds = new Set((hiddenRows ?? []).map((row) => row.conversation_id));
      const visibleReads = reads.filter((row) => !hiddenIds.has(row.conversation_id));
      if (!visibleReads.length) {
        setUnreadCount(0);
        return;
      }
      const readAtByConversation = new Map(visibleReads.map((row) => [row.conversation_id, row.last_read_at ? new Date(row.last_read_at).getTime() : 0]));
      const { data: messages, error: messageError } = await supabase
        .from("direct_messages")
        .select("conversation_id,sender_id,created_at")
        .in("conversation_id", visibleReads.map((row) => row.conversation_id))
        .neq("sender_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1000);
      if (messageError || disposed) return;
      const now = Date.now();
      const unreadConversations = new Set((messages ?? [])
        .filter((message) => {
          const lastReadAt = readAtByConversation.get(message.conversation_id) ?? 0;
          return now - lastReadAt > 25_000 && new Date(message.created_at).getTime() > lastReadAt;
        })
        .map((message) => message.conversation_id));
      setUnreadCount(unreadConversations.size);
      if (unreadGraceTimer !== null) window.clearTimeout(unreadGraceTimer);
      const nextGraceExpiry = (messages ?? []).reduce((earliest, message) => {
        const lastReadAt = readAtByConversation.get(message.conversation_id) ?? 0;
        if (new Date(message.created_at).getTime() <= lastReadAt || now - lastReadAt > 25_000) return earliest;
        return Math.min(earliest, lastReadAt + 25_001);
      }, Number.POSITIVE_INFINITY);
      if (Number.isFinite(nextGraceExpiry)) {
        unreadGraceTimer = window.setTimeout(
          () => void refreshUnread(),
          Math.max(1, nextGraceExpiry - now),
        );
      }
    };

    void refreshUnread();
    const channel = supabase
      .channel("message-unread-badge-" + user.id)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages" }, () => void refreshUnread())
      .on("postgres_changes", {
        event: "UPDATE", schema: "public", table: "direct_conversation_members",
        filter: "user_id=eq." + user.id,
      }, () => void refreshUnread())
      .subscribe();
    const onFocus = () => void refreshUnread();
    const onInboxChanged = () => void refreshUnread();
    window.addEventListener("focus", onFocus);
    window.addEventListener("expertsteam-inbox-changed", onInboxChanged);
    return () => {
      disposed = true;
      if (unreadGraceTimer !== null) window.clearTimeout(unreadGraceTimer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("expertsteam-inbox-changed", onInboxChanged);
      void supabase.removeChannel(channel);
    };
  }, [user?.id]);

  if (!user) return null;
  return (
    <Link
      to="/messages"
      aria-label={unreadCount ? "Messages, " + unreadCount + " unread" : "Messages"}
      title="Messages"
      className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground transition hover:bg-muted hover:text-foreground"
    >
      <MessageCircle className="h-4 w-4" />
      {unreadCount > 0 && (
        <span className="absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-background bg-rose-500 px-1 text-[9px] font-bold leading-none text-white">
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      )}
    </Link>
  );
}

export function GlobalMessageNotifications() {
  const { user } = useAuth();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const pendingMessagesRef = useRef(0);
  const messageToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenCallIdsRef = useRef(new Set<string>());
  const audioContextRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!user?.id) return;
    const presenceChannel = supabase.channel("expertsteam-live-presence", {
      config: { presence: { key: user.id } },
    });
    presenceChannel.subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        await presenceChannel.track({ user_id: user.id, online_at: new Date().toISOString() });
      }
    });
    return () => {
      void supabase.removeChannel(presenceChannel);
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    const unlockAudio = () => {
      const AudioContextConstructor = window.AudioContext;
      if (!AudioContextConstructor) return;
      if (!audioContextRef.current) audioContextRef.current = new AudioContextConstructor();
      if (audioContextRef.current.state === "suspended") void audioContextRef.current.resume();
    };
    window.addEventListener("pointerdown", unlockAudio, { passive: true });
    window.addEventListener("keydown", unlockAudio);
    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !("Notification" in window)) return;
    let cancelled = false;
    if (Notification.permission === "granted") {
      void enableWebPushForUser(user.id).catch((error: unknown) => {
        console.warn("[ExpertsTeam Push] Could not restore push subscription:", error);
      });
      return;
    }
    if (Notification.permission !== "default" || !("PushManager" in window)) return;
    const promptKey = "expertsteam-notification-permission-prompted-" + user.id;
    if (window.sessionStorage.getItem(promptKey)) return;
    window.sessionStorage.setItem(promptKey, "1");
    const promptTimer = window.setTimeout(() => {
      if (cancelled) return;
      toast("Turn on message alerts?", {
        description: "Get message and call alerts even when ExpertsTeam is closed.",
        duration: 14000,
        action: {
          label: "Enable",
          onClick: async () => {
            try {
              const permission = await Notification.requestPermission();
              if (permission !== "granted") {
                toast.message("Desktop alerts are blocked. Enable notifications in Chrome site settings.");
                return;
              }
              await enableWebPushForUser(user.id);
              toast.success("Desktop message and call alerts enabled.");
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Could not enable desktop alerts.");
            }
          },
        },
      });
    }, 1400);
    return () => {
      cancelled = true;
      window.clearTimeout(promptTimer);
    };
  }, [user?.id]);

  const playAlertSound = () => {
    const context = audioContextRef.current;
    if (!context || context.state !== "running") return;
    const now = context.currentTime;
    [0, 0.16].forEach((offset, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(index === 0 ? 880 : 1174, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.12, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.13);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(now + offset);
      oscillator.stop(now + offset + 0.14);
    });
  };

  useEffect(() => {
    if (!user?.id) {
      setIncomingCall(null);
      return;
    }
    let disposed = false;
    const channel = supabase
      .channel("global-message-notifications-" + user.id)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages" }, async (payload) => {
        const row = payload.new as { conversation_id?: string; sender_id?: string; created_at?: string };
        if (!row.conversation_id || !row.sender_id || row.sender_id === user.id || !row.created_at) return;
        const currentConversation = pathname === "/messages"
          ? new URLSearchParams(window.location.search).get("conversation")
          : null;
        if (currentConversation === row.conversation_id) return;
        const [{ data: readState }, { data: hiddenState }, { data: sender }] = await Promise.all([
          supabase.from("direct_conversation_members").select("last_read_at")
            .eq("conversation_id", row.conversation_id).eq("user_id", user.id).maybeSingle(),
          supabase.from("direct_conversation_hidden").select("conversation_id")
            .eq("conversation_id", row.conversation_id).eq("user_id", user.id).maybeSingle(),
          supabase.from("profiles").select("username,display_name")
            .eq("id", row.sender_id).maybeSingle(),
        ]);
        const lastReadAt = readState?.last_read_at ? new Date(readState.last_read_at).getTime() : 0;
        if (disposed || hiddenState || !readState ||
            lastReadAt >= new Date(row.created_at).getTime() ||
            Date.now() - lastReadAt <= 25_000) return;
        const senderName = sender?.display_name?.trim() || sender?.username?.trim() || "Community member";
        pendingMessagesRef.current += 1;
        if (messageToastTimerRef.current) clearTimeout(messageToastTimerRef.current);
        messageToastTimerRef.current = setTimeout(() => {
          const count = pendingMessagesRef.current;
          pendingMessagesRef.current = 0;
          toast.message(count === 1 ? "Message from " + senderName : count + " new messages", {
            description: count === 1 ? "You have an unread message." : "You have unread messages in your inbox.",
            action: { label: "Open", onClick: () => { window.location.href = "/messages"; } },
            id: "expertsteam-incoming-messages",
            duration: 5000,
          });
          if (document.visibilityState === "hidden" && (!( "Notification" in window) || Notification.permission !== "granted")) {
            playAlertSound();
          }
        }, 1800);
      })
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "direct_call_signals",
        filter: "to_user_id=eq." + user.id,
      }, async (payload) => {
        const signal = payload.new as { id: string; conversation_id: string; from_user_id: string; signal_type: string };
        if (signal.signal_type !== "offer" || seenCallIdsRef.current.has(signal.id)) return;
        seenCallIdsRef.current.add(signal.id);
        if (document.visibilityState === "hidden" && (!("Notification" in window) || Notification.permission !== "granted")) {
          playAlertSound();
        }
        const activeConversation = pathname === "/messages"
          ? new URLSearchParams(window.location.search).get("conversation")
          : null;
        if (activeConversation === signal.conversation_id) return;
        const { data: caller } = await supabase
          .from("profiles")
          .select("id,username,display_name,avatar_url")
          .eq("id", signal.from_user_id)
          .maybeSingle();
        if (disposed) return;
        setIncomingCall({
          id: signal.id,
          conversation_id: signal.conversation_id,
          from_user_id: signal.from_user_id,
          name: caller?.display_name || caller?.username || "Community member",
          avatar_url: caller?.avatar_url ?? null,
        });
      })
      .subscribe();

    return () => {
      disposed = true;
      if (messageToastTimerRef.current) clearTimeout(messageToastTimerRef.current);
      void supabase.removeChannel(channel);
    };
  }, [user?.id, pathname]);

  async function declineCall() {
    if (!incomingCall || !user) return;
    const call = incomingCall;
    setIncomingCall(null);
    await supabase.from("direct_call_signals").insert({
      conversation_id: call.conversation_id,
      from_user_id: user.id,
      to_user_id: call.from_user_id,
      signal_type: "reject",
      payload: {},
    });
    await supabase.from("direct_call_signals").delete().eq("id", call.id);
  }

  if (!user || !incomingCall) return null;
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm" role="presentation">
      <section role="alertdialog" aria-modal="true" aria-labelledby="incoming-call-title" className="w-full max-w-sm overflow-hidden rounded-3xl border border-primary/30 bg-card p-6 text-center shadow-2xl shadow-black/40">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full bg-primary/15 text-primary animate-pulse">
          <Phone className="h-6 w-6" />
        </div>
        <p className="text-xs font-bold uppercase tracking-[.18em] text-primary">Incoming video call</p>
        <div className="mt-4 flex flex-col items-center gap-2">
          <Avatar className="h-16 w-16">
            <AvatarImage src={incomingCall.avatar_url ?? undefined} />
            <AvatarFallback>{incomingCall.name.slice(0, 1).toUpperCase()}</AvatarFallback>
          </Avatar>
          <h2 id="incoming-call-title" className="text-xl font-semibold">{incomingCall.name}</h2>
          <p className="text-sm text-muted-foreground">is calling you on ExpertsTeam</p>
        </div>
        <div className="mt-7 grid grid-cols-2 gap-3">
          <Button variant="destructive" className="h-11 rounded-xl" onClick={() => void declineCall()}>
            <PhoneOff className="mr-2 h-4 w-4" /> Decline
          </Button>
          <Button className="h-11 rounded-xl" onClick={() => { const conversationId = incomingCall.conversation_id; setIncomingCall(null); window.location.href = "/messages?conversation=" + encodeURIComponent(conversationId); }}>
            <Phone className="mr-2 h-4 w-4" /> Open call
          </Button>
        </div>
        <button type="button" onClick={() => setIncomingCall(null)} aria-label="Dismiss call alert" className="mt-4 text-xs text-muted-foreground hover:text-foreground">
          Dismiss alert
        </button>
      </section>
    </div>
  );
}
