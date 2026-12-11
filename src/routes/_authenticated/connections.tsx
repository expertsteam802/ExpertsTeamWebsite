import { createFileRoute } from "@tanstack/react-router";

import { PageShell } from "@/components/layout/page-shell";
import { PluginCenterPanel } from "@/components/plugin-center";

export const Route = createFileRoute("/_authenticated/connections")({
  head: () => ({
    meta: [
      { title: "Connect Accounts | ExpertsTeam" },
      { name: "description", content: "Connect the accounts used by your ExpertsTeam projects." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: ConnectionsPage,
});

function ConnectionsPage() {
  return (
    <PageShell>
      <main className="mx-auto max-w-5xl px-4 py-8 sm:py-12">
        <PluginCenterPanel />
      </main>
    </PageShell>
  );
}
