import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Bot, MessageSquare, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ChatMarkdown } from "@/components/chat/chat-markdown-view";
import { splitAttachments } from "@/lib/chat-format";
import { Button } from "@/components/ui/button";

type SharedMessage = { role: "user" | "ai"; content: string };

export const Route = createFileRoute("/chat/share/$token")({
  head: () => ({ meta: [{ title: "Shared conversation | ExpertsTeam" }, { name: "robots", content: "noindex, nofollow" }] }),
  component: SharedConversationPage,
});

function SharedConversationPage() {
  const { token } = Route.useParams();
  const [share, setShare] = useState<{ title: string; messages: SharedMessage[]; created_at: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    void supabase.rpc("get_public_ai_chat_share", { p_token: token }).then(({ data, error }) => {
      if (!active) return;
      const row = data?.[0];
      if (error || !row || !Array.isArray(row.messages)) {
        setUnavailable(true);
      } else {
        const messages = row.messages.filter((item): item is SharedMessage =>
          Boolean(item) && typeof item === "object" &&
          ((item as SharedMessage).role === "user" || (item as SharedMessage).role === "ai") &&
          typeof (item as SharedMessage).content === "string",
        );
        setShare({ title: row.title, messages, created_at: row.created_at });
      }
      setLoading(false);
    }, () => { if (active) { setUnavailable(true); setLoading(false); } });
    return () => { active = false; };
  }, [token]);

  return (
    <main className="min-h-screen bg-[#090e17] text-slate-100">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-800 bg-[#0b111b]/95 px-4 py-3 backdrop-blur">
        <Link to="/chat" className="inline-flex items-center gap-2 text-sm text-slate-300 hover:text-white"><ArrowLeft className="h-4 w-4" /> Expert Intelligence</Link>
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-400"><ShieldCheck className="h-3.5 w-3.5" /> Shared read-only snapshot</span>
      </header>
      <section className="mx-auto max-w-4xl px-4 py-10">
        {loading ? <p className="text-sm text-slate-400">Loading shared conversation…</p> : unavailable || !share ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center"><MessageSquare className="mx-auto mb-3 h-8 w-8 text-slate-500" /><h1 className="text-lg font-semibold">This shared conversation is unavailable</h1><p className="mt-2 text-sm text-slate-400">The link may be invalid or the owner may have revoked it.</p><Button asChild className="mt-5"><Link to="/chat">Start a conversation</Link></Button></div>
        ) : (
          <>
            <div className="mb-8"><p className="text-xs uppercase tracking-widest text-blue-300">ExpertsTeam · Shared conversation</p><h1 className="mt-2 text-2xl font-semibold">{share.title}</h1><p className="mt-2 text-xs text-slate-500">Shared on {new Date(share.created_at).toLocaleDateString()}</p></div>
            <div className="space-y-5">{share.messages.map((message, index) => <article key={index} className={`rounded-2xl border p-5 ${message.role === "user" ? "border-blue-400/20 bg-blue-950/30" : "border-slate-800 bg-slate-900/70"}`}><div className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-400">{message.role === "user" ? "You" : <><Bot className="h-3.5 w-3.5 text-blue-300" /> Expert Intelligence</>}</div>{message.role === "ai" ? <ChatMarkdown content={message.content} /> : <div className="whitespace-pre-wrap break-words text-sm leading-7 text-slate-200">{splitAttachments(message.content).text}{splitAttachments(message.content).files.map((file, fileIndex) => <span key={fileIndex} className="mt-2 block text-xs text-slate-400">Attached: {file.name}</span>)}</div>}</article>)}</div>
            <p className="mt-8 text-center text-xs text-slate-500">This is a snapshot. New messages and edits are not included.</p>
          </>
        )}
      </section>
    </main>
  );
}
