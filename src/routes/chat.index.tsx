import { appUrl } from "@/lib/app-url";
import { createFileRoute } from "@tanstack/react-router";

import { ChrisAiChat } from "@/components/chris-ai";

export const Route = createFileRoute("/chat/")({
  head: () => ({
    meta: [
      { name: "robots", content: "noindex, nofollow" },
      { title: "Expert Chat — Coding & Technology Help | ExpertsTeam" },
      {
        name: "description",
        content:
          "Get help exploring coding questions, software concepts, learning topics and technology ideas with the ExpertsTeam chat assistant.",
      },
      { property: "og:title", content: "Expert Chat — ExpertsTeam" },
      {
        property: "og:description",
        content:
          "Explore coding, software, learning and technology questions with the ExpertsTeam chat assistant.",
      },
      { property: "og:url", content: appUrl("/chat") },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: appUrl("/chat") }],
  }),
  component: ChatPage,
});

function ChatPage() {
  return (
    <main className="expert-ai-page fixed inset-0 z-40 flex h-[100dvh] w-full flex-col overflow-hidden bg-background text-foreground">
      <section className="relative min-h-0 flex-1 overflow-hidden">
        <div aria-hidden="true" className="et-ai-cinematic-backdrop pointer-events-none absolute inset-0" />
        <div aria-hidden="true" className="et-ai-cinematic-atmosphere pointer-events-none absolute inset-0" />
        <div className="relative z-10 h-full min-h-0 overflow-hidden">
          <ChrisAiChat />
        </div>
      </section>
    </main>
  );
}
