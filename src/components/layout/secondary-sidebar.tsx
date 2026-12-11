import { useEffect, useRef, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  Archive, BriefcaseBusiness, ChevronLeft, ChevronRight, Code2, FileVideo,
  FolderKanban, Gamepad2, LayoutDashboard, MessageCircle, Shield, Gift, Cloud,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";

const PERSONAL_LINKS = [
  { to: "/messages", label: "Messages", icon: MessageCircle },
  { to: "/dashboard", label: "My dashboard", icon: LayoutDashboard },
  { to: "/vault", label: "Personal Vault", icon: Archive },
  { to: "/earn", label: "Earn AI credits", icon: Gift },
  { to: "/connections", label: "Connections", icon: Cloud },
] as const;

const MORE_LINKS = [
  { to: "/software", label: "Request software", icon: BriefcaseBusiness },
  { to: "/projects", label: "Developer Apply", icon: Code2 },
  { to: "/videos", label: "Video library", icon: FileVideo },
  { to: "/entertainment", label: "Games & downloads", icon: Gamepad2 },
  { to: "/showcase", label: "Project showcase", icon: FolderKanban },
] as const;

export function SecondarySidebar() {
  const [collapsed, setCollapsed] = useState(true);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const sidebarRef = useRef<HTMLElement | null>(null);
  const previousPathRef = useRef(pathname);
  const { user, isAdmin, isCreator, isDeveloper } = useAuth();
  const active = (to: string) => pathname === to || pathname.startsWith(to + "/");

  useEffect(() => {
    if (previousPathRef.current !== pathname) {
      previousPathRef.current = pathname;
      setCollapsed(true);
    }
  }, [pathname]);
  const linkClass = (to: string) => cn(
    "group flex min-h-10 items-center gap-3 rounded-xl px-3 text-[12px] font-semibold transition-[background-color,color,transform] duration-200 ease-out hover:translate-x-0.5",
    active(to) ? "bg-muted text-foreground ring-1 ring-inset ring-border" : "text-muted-foreground hover:bg-muted hover:text-foreground",
  );
  return (
    <>
      <aside ref={sidebarRef} onMouseEnter={() => setCollapsed(false)} onMouseLeave={() => setCollapsed(true)} onFocusCapture={() => setCollapsed(false)} onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setCollapsed(true); }} className="et-secondary-sidebar relative z-20 hidden w-[68px] shrink-0 border-r border-border bg-background/75 transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[width] lg:flex lg:flex-col" style={{ width: collapsed ? 68 : 224 }}>
        <div className="flex h-12 items-center justify-between overflow-hidden border-b border-border px-3">
          <span className={cn("inline-block overflow-hidden whitespace-nowrap text-[10px] font-bold uppercase tracking-[.18em] text-muted-foreground transition-[max-width,opacity,transform] duration-300 ease-out", collapsed ? "max-w-0 -translate-x-1 opacity-0" : "max-w-32 translate-x-0 opacity-100")}>Your space</span>
          <button type="button" onClick={() => setCollapsed((v) => !v)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground">
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>
        <div className={cn("flex-1 space-y-5 overflow-x-hidden overflow-y-auto py-4 transition-[padding] duration-300 ease-out", collapsed ? "px-2" : "px-3")}>
          {user && <section className="space-y-1">
            <p className={cn("mb-2 overflow-hidden whitespace-nowrap px-2 text-[9px] font-bold uppercase tracking-[.16em] text-muted-foreground transition-[max-height,opacity,margin] duration-300 ease-out", collapsed ? "mb-0 max-h-0 opacity-0" : "max-h-6 opacity-100")}>Personal</p>
            {PERSONAL_LINKS.map((item) => <Link key={item.to} to={item.to} title={collapsed ? item.label : undefined} aria-current={active(item.to) ? "page" : undefined} className={linkClass(item.to)}>
              <item.icon className="h-4 w-4 shrink-0" /><span className={cn("inline-block min-w-0 overflow-hidden whitespace-nowrap transition-[max-width,opacity,transform] duration-300 ease-out", collapsed ? "max-w-0 -translate-x-1 opacity-0" : "max-w-40 translate-x-0 opacity-100")}>{item.label}</span>
            </Link>)}
          </section>}
          <section className="space-y-1">
            <p className={cn("mb-2 overflow-hidden whitespace-nowrap px-2 text-[9px] font-bold uppercase tracking-[.16em] text-white/30 transition-[max-height,opacity,margin] duration-300 ease-out", collapsed ? "mb-0 max-h-0 opacity-0" : "max-h-6 opacity-100")}>More</p>
            {MORE_LINKS.map((item) => <Link key={item.to} to={item.to} title={collapsed ? item.label : undefined} aria-current={active(item.to) ? "page" : undefined} className={linkClass(item.to)}>
              <item.icon className="h-4 w-4 shrink-0" /><span className={cn("inline-block min-w-0 overflow-hidden whitespace-nowrap transition-[max-width,opacity,transform] duration-300 ease-out", collapsed ? "max-w-0 -translate-x-1 opacity-0" : "max-w-40 translate-x-0 opacity-100")}>{item.label}</span>
            </Link>)}
          </section>
          {(isDeveloper || isAdmin) && <section className="space-y-1">
            <p className={cn("mb-2 overflow-hidden whitespace-nowrap px-2 text-[9px] font-bold uppercase tracking-[.16em] text-white/30 transition-[max-height,opacity,margin] duration-300 ease-out", collapsed ? "mb-0 max-h-0 opacity-0" : "max-h-6 opacity-100")}>Developer</p>
            <a href="/projects?tab=vault" title={collapsed ? "Developer Vault" : undefined} className={linkClass("/projects?tab=vault")}>
              <Archive className="h-4 w-4 shrink-0" /><span className={cn("inline-block min-w-0 overflow-hidden whitespace-nowrap transition-[max-width,opacity,transform] duration-300 ease-out", collapsed ? "max-w-0 -translate-x-1 opacity-0" : "max-w-40 translate-x-0 opacity-100")}>Developer Vault</span>
            </a>
          </section>}
          {isCreator && <section className="space-y-1">
            <p className={cn("mb-2 overflow-hidden whitespace-nowrap px-2 text-[9px] font-bold uppercase tracking-[.16em] text-amber-300/70 transition-[max-height,opacity,margin] duration-300 ease-out", collapsed ? "mb-0 max-h-0 opacity-0" : "max-h-6 opacity-100")}>Owner</p>
            <Link to="/creator" title={collapsed ? "Creator dashboard" : undefined} className={linkClass("/creator")}>
              <Shield className="h-4 w-4 shrink-0 text-amber-300" /><span className={cn("inline-block min-w-0 overflow-hidden whitespace-nowrap transition-[max-width,opacity,transform] duration-300 ease-out", collapsed ? "max-w-0 -translate-x-1 opacity-0" : "max-w-40 translate-x-0 opacity-100")}>Creator dashboard</span>
            </Link>
          </section>}
          {isAdmin && <section className="space-y-1">
            <p className={cn("mb-2 overflow-hidden whitespace-nowrap px-2 text-[9px] font-bold uppercase tracking-[.16em] text-white/30 transition-[max-height,opacity,margin] duration-300 ease-out", collapsed ? "mb-0 max-h-0 opacity-0" : "max-h-6 opacity-100")}>Management</p>
            <Link to="/admin" title={collapsed ? "Admin panel" : undefined} className={linkClass("/admin")}>
              <Shield className="h-4 w-4 shrink-0" /><span className={cn("inline-block min-w-0 overflow-hidden whitespace-nowrap transition-[max-width,opacity,transform] duration-300 ease-out", collapsed ? "max-w-0 -translate-x-1 opacity-0" : "max-w-40 translate-x-0 opacity-100")}>Admin panel</span>
            </Link>
          </section>}
        </div>
        <div className={cn("overflow-hidden border-t border-white/[.07] px-4 py-3 text-[9px] text-muted-foreground transition-[max-height,opacity,padding] duration-300 ease-out", collapsed ? "max-h-0 py-0 opacity-0" : "max-h-12 opacity-100")}>ExpertsTeam workspace</div>
      </aside>
    </>
  );
}
