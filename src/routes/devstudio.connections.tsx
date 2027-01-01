import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";

import { ServiceLogo } from "@/components/studio/service-logo";
import { studioFocus } from "@/components/studio/studio-ui";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/devstudio/connections")({
  head: () => ({
    meta: [
      { title: "DevStudio connection guide | ExpertsTeam" },
      { name: "description", content: "How to connect InstaBox, Upstash Box, GitHub, Supabase, Vercel, Netlify and your own AI key to ExpertsTeam DevStudio." },
    ],
  }),
  component: DevStudioConnectionGuide,
});

const linkClass = cn("rounded text-[#93C5FD] underline underline-offset-2 hover:text-white", studioFocus);
function Ext({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer" className={linkClass}>{children}</a>;
}

type Guide = { id: string; name: string; intro: string; steps?: ReactNode[]; notes?: ReactNode[]; docs?: { label: string; href: string } };
const GROUPS: Array<{ title: string; guides: Guide[] }> = [
  { title: "Agent machine", guides: [
    { id: "instabox", name: "InstaBox", intro: "Your own machine for the agent and its terminal. It is deleted when you end the session.",
      steps: ["In Connections, select Connect next to InstaBox.", "Sign in to InstaBox and approve access to machines.", "Back in your project, open the Agent panel and select Launch agent under InstaBox."],
      notes: ["InstaBox bills its machines to your InstaBox account.", "Your project files stay saved in DevStudio. Anything else on the machine is deleted with it."],
      docs: { label: "InstaBox", href: "https://instabox.io/" } },
    { id: "upstash", name: "Upstash Box", intro: "A cloud machine that pauses when you end the session and keeps its workspace.",
      steps: [<>Open the <Ext href="https://console.upstash.com/box">Upstash Box console</Ext> and go to Settings, then Box API Keys.</>, "Create a full-access key and copy it.", "In Connections, select Add key next to Upstash Box, paste the key and select Connect."],
      notes: ["A read-only key passes the first check but cannot start a machine.", "A Redis URL or Redis token does not work here.", "Removing the key does not delete your boxes. Delete them in Upstash."],
      docs: { label: "Upstash Box quickstart", href: "https://upstash.com/docs/box/overall/quickstart" } },
    { id: "daytona", name: "Daytona", intro: "A temporary machine shared by ExpertsTeam. You do not need an account or a key.",
      steps: ["Open a project and go to the Agent panel.", "If Daytona is available, select Launch agent under it."],
      notes: ["When it says Not available, use InstaBox or Upstash Box instead."] },
  ] },
  { title: "Code", guides: [
    { id: "github", name: "GitHub", intro: "Import repositories, sync files and commit from your project.",
      steps: ["In Connections, select Connect next to GitHub.", "Sign in and approve access. If GitHub asks, choose the repositories to share.", "Open your project, then open GitHub from its menu to link a repository."],
      notes: [<>To use a token instead, create one in <Ext href="https://github.com/settings/tokens">GitHub token settings</Ext> with access to the repositories you need, then select Use an access token instead.</>, "You can import a public repository without connecting an account."],
      docs: { label: "GitHub token docs", href: "https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens" } },
  ] },
  { title: "Database", guides: [
    { id: "supabase", name: "Supabase", intro: "Give your project a database, sign-in and storage.",
      steps: ["In Connections, select Connect next to Supabase.", "Sign in to Supabase and approve access to your organization.", "Open your project, then open Database from its menu and attach a Supabase project."],
      notes: [<>To use a token instead, create one in <Ext href="https://supabase.com/dashboard/account/tokens">Supabase account tokens</Ext>.</>, <>If you only have a project URL and keys, add them on the <a href="/connections" className={linkClass}>project credentials page</a>.</>, "In an attached project, the agent can read and change data and tables. Deleting a table asks you first."],
      docs: { label: "Supabase docs", href: "https://supabase.com/docs" } },
  ] },
  { title: "Hosting", guides: [
    { id: "vercel", name: "Vercel", intro: "Publish your project and manage its domains.",
      steps: ["In Connections, select Connect next to Vercel.", "Choose the Vercel account or team and approve access.", "Open your project, select Deploy and choose Vercel."],
      notes: [<>To use a token instead, create one in <Ext href="https://vercel.com/account/settings/tokens">Vercel account tokens</Ext>. For a team, enter its team ID too.</>],
      docs: { label: "Vercel docs", href: "https://vercel.com/docs" } },
    { id: "netlify", name: "Netlify", intro: "Publish your project as a Netlify site.",
      steps: ["In Connections, select Connect next to Netlify.", "Sign in to Netlify and approve access.", "Open your project, select Deploy and choose Netlify."],
      docs: { label: "Netlify docs", href: "https://docs.netlify.com/" } },
  ] },
  { title: "AI model", guides: [
    { id: "ai", name: "Your own AI key", intro: "Optional. Use your own account with OpenAI, Anthropic, Google Gemini or another provider.",
      steps: ["Create an API key in your AI provider's console.", "In Connections, select Add key next to Your own AI key.", "Choose the provider, check the model name and paste the key.", "Select Test key, then Save key."],
      notes: ["Your provider bills you for what you use.", "For a provider that is not listed, choose Other and enter its API address."] },
  ] },
];

const PROBLEMS: Array<[string, ReactNode]> = [
  ["It says Reconnect needed", "The access expired or was removed at the provider. Select Reconnect and sign in again, or paste a new token."],
  ["The key or token is refused", "Copy the whole value again, without spaces. Then check that it has not expired and has the access listed in its guide."],
  ["It says Could not check", "DevStudio could not reach its server. Check your internet connection and select Try again."],
];

function DevStudioConnectionGuide() {
  return (
    <main className="min-h-screen bg-[#0B0F17] text-[#E2E8F0]">
      <header className="sticky top-0 z-20 border-b border-[#1E293B] bg-[#0B0F17]">
        <div className="mx-auto flex h-[52px] max-w-[1080px] items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/devstudio" className={cn("inline-flex items-center gap-2 rounded text-[13px] text-[#94A3B8] hover:text-white", studioFocus)}><ArrowLeft size={15}/> DevStudio</Link>
          <a href="/devstudio?connections=1" className={cn("inline-flex h-8 shrink-0 items-center rounded-lg bg-[#2563EB] px-3 text-xs font-medium text-white hover:bg-[#3B82F6]", studioFocus)}>Open Connections</a>
        </div>
      </header>
      <div className="mx-auto max-w-[1080px] gap-14 px-4 pb-24 pt-10 sm:px-6 sm:pt-14 lg:grid lg:grid-cols-[180px_minmax(0,1fr)]">
        <nav aria-label="Guides" className="mb-10 lg:sticky lg:top-24 lg:mb-0 lg:self-start">
          <ul className="flex flex-wrap gap-x-5 gap-y-1 lg:block">
            {[...GROUPS.flatMap((group) => group.guides), { id: "problems", name: "Fix a problem" }].map((guide) => (
              <li key={guide.id}><a href={"#" + guide.id} className={cn("inline-block rounded py-1.5 text-[13px] text-[#94A3B8] hover:text-white", studioFocus)}>{guide.name}</a></li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 max-w-[680px]">
          <h1 className="text-3xl font-semibold tracking-tight text-white">Connect your tools</h1>
          <p className="mt-3 text-[15px] leading-7 text-[#94A3B8]">Open Connections from the DevStudio home page or from any project. Connect only what you need. Keys are checked on the server and stored encrypted.</p>
          {GROUPS.map((group) => (
            <section key={group.title} className="mt-12">
              <h2 className="text-xs font-medium text-[#94A3B8]">{group.title}</h2>
              <div className="mt-3 divide-y divide-[#1E293B] border-y border-[#1E293B]">
                {group.guides.map((guide) => (
                  <article key={guide.id} id={guide.id} className="scroll-mt-[52px] py-7">
                    <div className="flex items-start gap-3.5">
                      <ServiceLogo service={guide.id}/>
                      <div className="min-w-0"><h3 className="text-base font-semibold text-white">{guide.name}</h3><p className="mt-0.5 text-sm leading-6 text-[#94A3B8]">{guide.intro}</p></div>
                    </div>
                    <div className="mt-5 text-sm leading-6 sm:pl-[50px]">
                      {guide.steps && <ol className="list-decimal space-y-2 pl-5 text-[#E2E8F0] marker:text-[#7C8BA1]">{guide.steps.map((step, index) => <li key={index} className="pl-1">{step}</li>)}</ol>}
                      {guide.notes && <div className="mt-5"><h4 className="text-[13px] font-medium text-[#CBD5E1]">Good to know</h4><ul className="mt-1.5 list-disc space-y-1.5 pl-5 text-[13px] text-[#94A3B8] marker:text-[#475569]">{guide.notes.map((note, index) => <li key={index} className="pl-1">{note}</li>)}</ul></div>}
                      {guide.docs && <a href={guide.docs.href} target="_blank" rel="noreferrer" className={cn("mt-4 inline-flex items-center gap-1 rounded text-[13px] text-[#93C5FD] hover:underline", studioFocus)}>{guide.docs.label} <ArrowUpRight size={13}/></a>}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ))}
          <section id="problems" className="mt-12 scroll-mt-[76px]">
            <h2 className="text-lg font-semibold text-white">Fix a problem</h2>
            <dl className="mt-4 space-y-5">{PROBLEMS.map(([title, answer]) => <div key={title}><dt className="text-sm font-medium text-[#E2E8F0]">{title}</dt><dd className="mt-1 text-sm leading-6 text-[#94A3B8]">{answer}</dd></div>)}</dl>
          </section>
        </div>
      </div>
    </main>
  );
}
