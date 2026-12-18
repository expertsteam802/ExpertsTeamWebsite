import { Link } from "@tanstack/react-router";
import { useSiteSettings } from "@/hooks/use-site-settings";

export function SiteFooter() {
  const settings = useSiteSettings();
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-border bg-background text-foreground">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-7 sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <div className="flex min-w-0 items-center gap-3">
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
            <p className="text-xs text-muted-foreground">Learn. Build. Connect.</p>
          </div>
        </div>

        <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <Link to="/explore" className="text-muted-foreground transition hover:text-foreground">Explore</Link>
          <Link to="/learn" className="text-muted-foreground transition hover:text-foreground">Learn</Link>
          <Link to="/community" className="text-muted-foreground transition hover:text-foreground">Community</Link>
          <Link to="/ai" className="text-muted-foreground transition hover:text-foreground">Dev Studio</Link>
          <Link to="/pricing" className="text-muted-foreground transition hover:text-foreground">Plans</Link>
        </nav>

        <p className="shrink-0 text-xs text-muted-foreground">© {year} {settings.site_name} · ChrisExpert</p>
      </div>
    </footer>
  );
}
