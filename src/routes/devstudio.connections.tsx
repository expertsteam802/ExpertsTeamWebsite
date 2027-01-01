import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink, KeyRound, Database, TerminalSquare, Github, ShieldCheck, Copy } from "lucide-react";
import { useState, type ReactNode } from "react";

export const Route = createFileRoute("/devstudio/connections")({
  head: () => ({
    meta: [
      { title: "DevStudio Connection Guides | ExpertsTeam" },
      { name: "description", content: "Step-by-step setup for Daytona, Upstash Box, InstaBox, GitHub and deployment connections in ExpertsTeam DevStudio." },
    ],
  }),
  component: DevStudioConnectionGuides,
});

function CodeLine({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-[#070B12] px-3 py-2">
      <code className="min-w-0 flex-1 overflow-x-auto text-xs text-blue-200">{value}</code>
      <button type="button" onClick={() => { void navigator.clipboard.writeText(value).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1400); }); }} className="shrink-0 rounded-md p-1.5 text-slate-400 hover:bg-white/5 hover:text-white" aria-label="Copy command">
        <Copy className="h-3.5 w-3.5" />
      </button>
      {copied && <span className="text-[10px] text-emerald-300">Copied</span>}
    </div>
  );
}

function GuideCard({ id, icon: Icon, title, description, children }: { id: string; icon: typeof TerminalSquare; title: string; description: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 rounded-2xl border border-slate-800 bg-[#101722] p-5 sm:p-7">
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-blue-400/20 bg-blue-400/10 text-blue-300"><Icon className="h-5 w-5" /></div>
        <div><h2 className="text-lg font-semibold text-white">{title}</h2><p className="mt-1 text-sm leading-6 text-slate-400">{description}</p></div>
      </div>
      <div className="mt-5 space-y-4 text-sm leading-6 text-slate-300">{children}</div>
    </section>
  );
}

function DevStudioConnectionGuides() {
  return (
    <main className="min-h-screen bg-[#080B12] text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-[#080B12]/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <Link to="/devstudio" className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white"><ArrowLeft className="h-4 w-4" /> Back to DevStudio</Link>
          <span className="text-xs font-semibold tracking-[0.18em] text-blue-300">DEVSTUDIO DOCS</span>
        </div>
      </header>
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:py-14">
        <div className="max-w-3xl">
          <p className="text-xs font-semibold tracking-[0.2em] text-cyan-300">CONNECTION SETUP</p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-white sm:text-5xl">Connect your tools</h1>
          <p className="mt-4 text-base leading-7 text-slate-400">Follow these guides to connect a coding runtime, database, source control and deployment provider. API keys stay server-side and are never added to your browser bundle.</p>
        </div>
        <nav aria-label="Connection guide sections" className="flex flex-wrap gap-2">
          {["daytona","upstash","instabox","github","deploy"].map((id) => <a key={id} href={"#"+id} className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 hover:border-blue-400/50 hover:text-white">{id === "github" ? "GitHub" : id.charAt(0).toUpperCase()+id.slice(1)}</a>)}
        </nav>
        <GuideCard id="daytona" icon={TerminalSquare} title="Daytona · shared coding runtime" description="Runs the CLI Agent in an isolated, temporary cloud sandbox.">
          <ol className="list-decimal space-y-2 pl-5">
            <li>Open the <a className="text-blue-300 underline" href="https://app.daytona.io/dashboard/keys" target="_blank" rel="noreferrer">Daytona API keys dashboard</a> and create an API key in the organization that owns your sandboxes.</li>
            <li>Grant the key permissions to create and delete sandboxes. If you create a current Daytona v2 key, enable <strong>Also allow this key on Daytona v0</strong> because DevStudio's existing terminal adapter uses the v0 API. Keep it private; do not paste it into chat or project source files.</li>
            <li>In Vercel, open the ExpertsTeam project → Settings → Environment Variables. Add the key below for Production and Preview, then redeploy.</li>
          </ol>
          <CodeLine value="DAYTONA_API_KEY=your_daytona_api_key" />
          <p className="text-xs text-slate-400">Optional: set DAYTONA_TARGET only when Daytona support has confirmed your organization's region. Do not guess a region.</p>
          <div className="flex flex-wrap gap-3"><a className="inline-flex items-center gap-1 text-xs font-medium text-blue-300 underline" href="https://www.daytona.io/docs/en/authentication/" target="_blank" rel="noreferrer">Authentication docs <ExternalLink className="h-3 w-3" /></a><a className="inline-flex items-center gap-1 text-xs font-medium text-blue-300 underline" href="https://www.daytona.io/docs/en/api-keys/" target="_blank" rel="noreferrer">API key permissions <ExternalLink className="h-3 w-3" /></a></div>
          <div className="rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-xs leading-5 text-amber-100"><strong>Key works elsewhere but DevStudio rejects it?</strong> A v2-only key can authenticate successfully while the legacy v0 runtime rejects it. Recreate the key with <strong>Also allow this key on Daytona v0</strong> enabled, then replace DAYTONA_API_KEY in Vercel and redeploy. DevStudio now checks v2 separately so it can identify this compatibility case.</div>
        </GuideCard>
        <GuideCard id="upstash" icon={TerminalSquare} title="Upstash Box · cloud terminal" description="Connect your Box API key for isolated cloud terminals.">
          <ol className="list-decimal space-y-2 pl-5">
            <li>Open <a className="text-blue-300 underline" href="https://console.upstash.com/box" target="_blank" rel="noreferrer">Upstash Box Console</a> and go to Box → Settings → Box API Keys.</li>
            <li>Create a <strong>full-access</strong> Box API key and copy it. A read-only key can pass the list check but cannot launch or manage a runtime. Do not use a Redis database REST URL or token.</li>
            <li>In DevStudio → Agent → Runtime · Upstash Box, paste the key and select Connect Box API.</li>
          </ol>
          <p className="text-xs text-slate-400">No Vercel environment variable is required. DevStudio stores the key encrypted in your account and loads it only on the server.</p>
          <p className="text-xs text-slate-400">DevStudio validates the key with a read-only Box list request. It does not create a temporary Box or consume Box quota just to test your connection. A full-access key is still required for box creation, file writes, pause/resume and deletion.</p>
          <a className="inline-flex items-center gap-1 text-xs font-medium text-blue-300 underline" href="https://upstash.com/docs/box/overall/quickstart" target="_blank" rel="noreferrer">Upstash Box quickstart <ExternalLink className="h-3 w-3" /></a>
        </GuideCard>
        <GuideCard id="instabox" icon={TerminalSquare} title="InstaBox · managed runtime" description="Connect your InstaBox account to launch the CLI workspace.">
          <ol className="list-decimal space-y-2 pl-5">
            <li>Open DevStudio → Agent → Runtime and choose Connect InstaBox.</li>
            <li>Sign in to InstaBox and approve the requested workspace permissions.</li>
            <li>Return to DevStudio. When the connection shows Connected, choose Launch.</li>
          </ol>
          <p className="text-xs text-slate-400">InstaBox manages its own machine billing. ExpertsTeam does not ask for your card details.</p>
          <a className="inline-flex items-center gap-1 text-xs font-medium text-blue-300 underline" href="https://instabox.io/" target="_blank" rel="noreferrer">Open InstaBox <ExternalLink className="h-3 w-3" /></a>
        </GuideCard>
        <GuideCard id="github" icon={Github} title="GitHub · source control" description="Authorize repository access for import, sync and commits.">
          <ol className="list-decimal space-y-2 pl-5">
            <li>Open DevStudio → Connections and select Connect next to GitHub.</li>
            <li>Authorize ExpertsTeam and choose the repositories you want to share.</li>
            <li>Return to the project and use the GitHub panel to link a repository, sync files or create commits.</li>
          </ol>
          <p className="text-xs text-slate-400">GitHub connects source control; it is not a terminal runtime.</p>
          <a className="inline-flex items-center gap-1 text-xs font-medium text-blue-300 underline" href="https://docs.github.com/en/apps/oauth-apps" target="_blank" rel="noreferrer">GitHub OAuth docs <ExternalLink className="h-3 w-3" /></a>
        </GuideCard>
        <GuideCard id="deploy" icon={ShieldCheck} title="Deploy · Vercel and Netlify" description="Authorize a hosting provider to publish your project.">
          <ol className="list-decimal space-y-2 pl-5">
            <li>Open DevStudio → Connections and find Hosting.</li>
            <li>Choose Vercel or Netlify and select Connect.</li>
            <li>Authorize the provider, then return to the project and open Deploy project to configure a deployment.</li>
          </ol>
          <div className="flex flex-wrap gap-3"><a className="inline-flex items-center gap-1 text-xs font-medium text-blue-300 underline" href="https://vercel.com/docs" target="_blank" rel="noreferrer">Vercel docs <ExternalLink className="h-3 w-3" /></a><a className="inline-flex items-center gap-1 text-xs font-medium text-blue-300 underline" href="https://docs.netlify.com/" target="_blank" rel="noreferrer">Netlify docs <ExternalLink className="h-3 w-3" /></a></div>
        </GuideCard>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-6 text-xs text-slate-500"><span>Keep API keys private. Revoke credentials you no longer use.</span><Link to="/devstudio" className="text-blue-300 hover:text-white">Return to workspace</Link></footer>
      </div>
    </main>
  );
}
