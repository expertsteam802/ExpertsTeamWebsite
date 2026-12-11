import { createFileRoute } from "@tanstack/react-router";

import { PageShell } from "@/components/layout/page-shell";
import { PluginCenterPanel } from "@/components/plugin-center";

export const Route = createFileRoute("/_authenticated/connections")({
  head: () => ({
    meta: [
      { title: "Connect Accounts | ExpertsTeam" },
      { name: "description", content: "Manage your GitHub, Netlify and Supabase account connections." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: ConnectionsPage,
});

function ConnectionsPage() {
  return (
    <PageShell>
      <main className="mx-auto w-full max-w-4xl space-y-5 px-4 py-8 sm:py-10">
        <PluginCenterPanel />
      </main>
    </PageShell>
  );
}
