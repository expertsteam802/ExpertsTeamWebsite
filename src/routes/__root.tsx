import { appUrl } from "@/lib/app-url";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { Bot } from "lucide-react";

import { SiteTextEditor } from "@/components/site-text-editor";
import { GlobalMessageNotifications } from "@/components/global-message-notifications";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/hooks/use-auth";
import { ThemeProvider } from "@/hooks/use-theme";
import { useSiteSettings } from "@/hooks/use-site-settings";
import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();

  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  const dialogEnabled = (() => {
    if (typeof window === "undefined") return true;
    try {
      return window.localStorage.getItem("expertsteam.error-dialog-enabled") !== "false";
    } catch {
      return true;
    }
  })();

  return dialogEnabled ? (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl"
      >
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong. The error has been recorded for the site owner. You can retry or
          return home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  ) : (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <p className="text-sm text-muted-foreground">
          This section couldn't load. Please refresh the page.
        </p>
        <button
          onClick={() => window.location.reload()}
          className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          Refresh page
        </button>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#080B12" },
      // YouTube requires a Referer header for embedded playback (error 153).
      { name: "referrer", content: "strict-origin-when-cross-origin" },
      { title: "ExpertsTeam Technologies | Digital Products, Software & Community" },
      {
        name: "description",
        content:
          "ExpertsTeam Technologies is a technology company building digital products, software solutions and online experiences, while bringing people together through learning, community and creative tools.",
      },

      {
        name: "google-site-verification",
        content: "YdY2ygzprZLok7-Cvwg_j29cI4ycK480HDQmh0d-JIg",
      },
      { name: "google-adsense-account", content: "ca-pub-4535524305819415" },
      { property: "og:site_name", content: "ExpertsTeam Technologies" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:title", content: "ExpertsTeam Technologies | Digital Products, Software & Community" },
      { name: "twitter:title", content: "ExpertsTeam Technologies | Digital Products, Software & Community" },
      {
        property: "og:description",
        content:
          "Discover digital products, software solutions, learning resources, community spaces and creative tools from ExpertsTeam Technologies.",
      },
      {
        name: "twitter:description",
        content:
          "Explore digital products, software, learning resources, community and creative technology from ExpertsTeam Technologies.",
      },
      { property: "og:image", content: appUrl("/experts-team-brand.svg?v=20261222-1") },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "670" },
      { property: "og:image:alt", content: "ExpertsTeam logo" },
      { name: "twitter:image", content: appUrl("/experts-team-brand.svg?v=20261222-1") },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", type: "image/svg+xml", sizes: "any", href: "/favicon.svg?v=20261222-1" },
      { rel: "icon", type: "image/svg+xml", href: "/logo.svg?v=20261222-1" },
      { rel: "icon", type: "image/png", sizes: "180x180", href: "/favicon.png?v=20261222-1" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png?v=20261222-1" },
      { rel: "shortcut icon", type: "image/svg+xml", href: "/favicon.svg?v=20261222-1" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=DM+Sans:wght@400;500;600&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

const ADSENSE_PUBLIC_CONTENT_PATHS = new Set(["/", "/about", "/learn"]);

function RootShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isLearningVideoPage = pathname.startsWith("/videoplayer/") || pathname.startsWith("/learn/video/");
  const shouldLoadAdsense = ADSENSE_PUBLIC_CONTENT_PATHS.has(pathname) || isLearningVideoPage;

  // Remove legacy Monetag scripts and unregister its old service worker for
  // visitors upgrading from a release that installed it.
  useEffect(() => {
    const removeLegacyMonetag = () => {
      document.querySelectorAll(
        'script[src*="n6wxm.com"], script[src*="nap5k.com"], script[src*="5gvci.com"], iframe[src*="monetag"], [id*="monetag"], [class*="monetag"]',
      ).forEach((element) => element.remove());
    };
    removeLegacyMonetag();
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const registration of registrations) {
          const scriptUrl = registration.active?.scriptURL ?? registration.waiting?.scriptURL ?? registration.installing?.scriptURL ?? "";
          // Keep the ExpertsTeam root service worker: it powers offline support and Web Push.
          // Only unregister service workers still hosted by the retired Monetag domains.
          if (/5gvci\.com|n6wxm\.com|nap5k\.com/i.test(scriptUrl)) {
            void registration.unregister();
          }
        }
      }).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    if (shouldLoadAdsense) return;
    const removeAdsense = () => {
      document.querySelectorAll(
        'script[src*="googlesyndication.com"], script[src*="doubleclick.net"], script[src*="googleadservices.com"], iframe[src*="googlesyndication.com"], iframe[src*="googleadservices.com"], iframe[src*="doubleclick.net"], iframe[id^="google_ads_iframe"], ins.adsbygoogle, .google-auto-placed',
      ).forEach((element) => element.remove());
    };
    removeAdsense();
  }, [shouldLoadAdsense]);

  return (
    <html lang="en" className="theme-dark dark">
      <head>
        <HeadContent />
        {shouldLoadAdsense && (
          <script
            async
            src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-4535524305819415"
            crossOrigin="anonymous"
          />
        )}
        {pathname === "/" && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "Organization",
                name: "ExpertsTeam Technologies",
                alternateName: ["ExpertsTeam", "Experts Team"],
                description: "A technology company building digital products, software solutions and online experiences, with learning resources, community spaces and creative tools.",
                url: appUrl("/"),
                logo: appUrl("/logo.svg?v=20261222-1"),
              }),
            }}
          />
        )}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "WebSite",
              name: "ExpertsTeam Technologies",
              alternateName: ["ExpertsTeam", "Experts Team"],
              url: appUrl("/"),
              description: "ExpertsTeam Technologies is a technology company building digital products, software solutions and online experiences, with learning resources, community spaces and creative tools.",
            }),
          }}
        />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <RootContent />
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

function RootContent() {
  const currentPathname = useRouterState({ select: (state) => state.location.pathname });

  // Every navigation to a different page/tab starts at the top instead of
  // restoring the previous page's scroll position. Preserve independent
  // scrolling inside editors, terminals, and other workspace panes.
  useEffect(() => {
    const resetPageScroll = () => {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
      document.querySelectorAll<HTMLElement>("main, [role='main']").forEach((element) => {
        const overflowY = window.getComputedStyle(element).overflowY;
        if ((overflowY === "auto" || overflowY === "scroll") && element.scrollHeight > element.clientHeight) {
          element.scrollTop = 0;
        }
      });
    };

    resetPageScroll();
    const frame = window.requestAnimationFrame(resetPageScroll);
    return () => window.cancelAnimationFrame(frame);
  }, [currentPathname]);

  useEffect(() => {
    if (!window.isSecureContext || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error: unknown) => {
      console.warn("[ExpertsTeam PWA] Service worker registration failed:", error);
    });
  }, []);
  const siteSettings = useSiteSettings();
  const isPublishedApp = currentPathname.startsWith("/apps/");

  // Apply the platform's flat, page-first visual language consistently on every
  // internal route. Published user apps keep their own authored styling.
  useEffect(() => {
    document.documentElement.classList.toggle("platform-flat-ui", !isPublishedApp);
    return () => document.documentElement.classList.remove("platform-flat-ui");
  }, [isPublishedApp]);


  // Keep browser icons, social previews and cinematic backdrops tied to the
  // single logo/background uploaded from Admin -> Site settings.
  useEffect(() => {
    const logo = siteSettings.logo_url || "/logo.svg?v=20261121-3";
    const background = siteSettings.background_image_url || "/experts-team-background.svg?v=20261205-1";
    document.querySelectorAll<HTMLMetaElement>('meta[property="og:image"], meta[name="twitter:image"]').forEach((meta) => {
      meta.content = logo;
    });
    document.querySelectorAll<HTMLScriptElement>('script[type="application/ld+json"]').forEach((script) => {
      try {
        const data = JSON.parse(script.textContent || "null");
        if (data && typeof data === "object" && data["@type"] === "Organization") {
          data.logo = logo;
          script.textContent = JSON.stringify(data);
        }
      } catch {
        // Ignore unrelated structured data blocks.
      }
    });
    const safeBackground = background.replace(/["\\\\]/g, "");
    document.documentElement.style.setProperty("--et-site-background-image", `url("${safeBackground}")`);
  }, [siteSettings.logo_url, siteSettings.background_image_url]);

  // Record unexpected browser errors for debugging without interrupting a page
  // that has already rendered. Background rejections must never open a modal.
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      reportLovableError(
        event.error instanceof Error ? event.error : new Error(event.message),
        { boundary: "window_error" },
      );
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      reportLovableError(
        event.reason instanceof Error ? event.reason : new Error(String(event.reason)),
        { boundary: "unhandled_rejection" },
      );
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return (
    <>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <GlobalMessageNotifications />
      <Toaster richColors position="top-center" />
      {currentPathname !== "/ai" && <SiteTextEditor />}

      {!isPublishedApp && currentPathname !== "/chat" && currentPathname !== "/messages" && currentPathname !== "/devstudio" && !currentPathname.startsWith("/studio/") && (
        <Link
          to="/chat"
          aria-label="Open ExpertsTeam Chat"
          title="Chat with ExpertsTeam"
          className="fixed bottom-6 right-5 z-40 inline-flex h-12 items-center justify-center gap-2 rounded-full border border-primary/40 bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-xl shadow-primary/20 transition-all hover:-translate-y-0.5 hover:scale-[1.02] hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 sm:bottom-7 sm:right-7"
        >
          <Bot className="h-5 w-5 shrink-0" />
          <span>Chat with ExpertsTeam</span>
        </Link>
      )}
    </>
  );
}
