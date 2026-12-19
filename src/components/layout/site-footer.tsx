import { Link } from "@tanstack/react-router";
import { useSiteSettings } from "@/hooks/use-site-settings";

const footerGroups = [
  {
    title: "Platform",
    links: [
      { label: "Learn to Code", to: "/learn" as const },
      { label: "Community", to: "/community" as const },
      { label: "Project Showcase", to: "/showcase" as const },
      { label: "Expert Intelligence Studio", to: "/devstudio" as const },
    ],
  },
  {
    title: "Explore",
    links: [
      { label: "Explore", to: "/explore" as const },
      { label: "Projects", to: "/projects" as const },
      { label: "Videos", to: "/videos" as const },
      { label: "Games, Apps & Files", to: "/entertainment" as const },
    ],
  },
  {
    title: "Company",
    links: [
      { label: "About ExpertsTeam", to: "/about" as const },
      { label: "Contact & Support", to: "/contact" as const },
      { label: "Plans", to: "/pricing" as const },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy Policy", to: "/privacy" as const },
      { label: "Terms of Use", to: "/terms" as const },
      { label: "Cookie Notice", to: "/cookies" as const },
    ],
  },
] as const;

export function SiteFooter() {
  const settings = useSiteSettings();
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-border bg-background text-foreground">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-8 sm:py-12">
        <div className="grid grid-cols-2 gap-x-6 gap-y-9 sm:grid-cols-3 lg:grid-cols-[minmax(220px,1.5fr)_repeat(4,minmax(0,1fr))] lg:gap-8">
          <div className="col-span-2 flex min-w-0 items-start gap-3 sm:col-span-1">
            <img
              src={settings.logo_url || "/logo.svg?v=20261218-1"}
              alt="ExpertsTeam logo"
              loading="lazy"
              width={40}
              height={40}
              className="h-10 w-10 shrink-0 rounded-full object-contain"
            />
            <div className="min-w-0">
              <p className="truncate font-display text-base font-bold">{settings.site_name}</p>
              <p className="mt-1 max-w-xs text-sm leading-6 text-muted-foreground">
                Learn. Build. Connect.
              </p>
            </div>
          </div>

          {footerGroups.map((group) => (
            <nav key={group.title} aria-label={`Footer ${group.title}`} className="min-w-0">
              <h2 className="text-sm font-semibold">{group.title}</h2>
              <ul className="mt-3 space-y-2.5">
                {group.links.map((link) => (
                  <li key={link.to}>
                    <Link
                      to={link.to}
                      className="text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-9 flex flex-col gap-2 border-t border-border pt-5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>© {year} {settings.site_name}. All rights reserved.</p>
          <p>Built for people who learn, create and collaborate. · ChrisExpert</p>
        </div>
      </div>
    </footer>
  );
}
