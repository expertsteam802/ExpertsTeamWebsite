import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Session, User } from "@supabase/supabase-js";
import { createContext, useContext, useLayoutEffect, useMemo, useState } from "react";

import { supabase } from "@/integrations/supabase/client";

export type Profile = {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  theme: string;
  storage_quota_bytes: number;
  is_subscribed: boolean;
  ai_subscribed: boolean;
  ai_credits: number;
  ai_subscription_expires_at: string | null;
  created_at: string;
};

type AuthContextValue = {
  user: User | null;
  session: Session | null;
  loading: boolean;
  profile: Profile | null;
  roles: string[];
  isAdmin: boolean;
  isCreator: boolean;
  isDeveloper: boolean;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Supabase persists its session under sb-<project-ref>-auth-token.
 * Read that same-origin cache synchronously so the first React render already
 * knows whether this visitor is signed in. Supabase remains authoritative and
 * its INITIAL_SESSION / refresh events replace this provisional value.
 */
function readCachedSession(): Session | null {
  if (typeof window === "undefined") return null;
  try {
    const supabaseUrl =
      import.meta.env["VITE_SUPABASE_URL"] || process.env["SUPABASE_URL"];
    if (!supabaseUrl) return null;
    const projectRef = new URL(supabaseUrl).hostname.split(".")[0];
    if (!projectRef) return null;
    const raw = window.localStorage.getItem(`sb-${projectRef}-auth-token`);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("access_token" in parsed) ||
      typeof parsed.access_token !== "string" ||
      !("user" in parsed) ||
      typeof parsed.user !== "object" ||
      parsed.user === null ||
      !("id" in parsed.user) ||
      typeof parsed.user.id !== "string"
    ) return null;
    return parsed as Session;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Do not render a false signed-out state while Supabase asynchronously
  // initializes. A cached session is available synchronously from localStorage.
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();

  useLayoutEffect(() => {
    const { data: subscription } = supabase.auth.onAuthStateChange((event, nextSession) => {
      // Keep this callback synchronous: Supabase holds its auth lock while
      // notifying listeners. Network requests inside it can stall initialization.
      setSession(nextSession);
      setLoading(false);

      if (event === "SIGNED_IN" && nextSession?.user) {
        const userId = nextSession.user.id;
        window.setTimeout(() => {
          void supabase.from("auth_events").insert({
            user_id: userId,
            event: "signed_in",
            user_agent: navigator.userAgent,
          });
        }, 0);
      }

      // Queries are already keyed by user ID and will fetch for a new account.
      // Avoid invalidating the entire application cache on every auth event.
      if (event === "USER_UPDATED" && nextSession?.user) {
        void queryClient.invalidateQueries({ queryKey: ["profile", nextSession.user.id] });
      }
    });

    // localStorage is synchronous on the production origin. Hydrate it in a
    // layout effect: this runs before paint but after SSR hydration, avoiding
    // both a signed-out flash and a server/client markup mismatch.
    setSession(readCachedSession());
    setLoading(false);

    return () => subscription.subscription.unsubscribe();
  }, [queryClient]);

  const userId = session?.user?.id ?? null;

  const { data: profile } = useQuery({
    queryKey: ["profile", userId],
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId!)
        .maybeSingle();
      if (error) throw error;
      return data as Profile | null;
    },
  });

  const { data: roles } = useQuery({
    queryKey: ["roles", userId],
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", userId!);
      if (error) throw error;
      return data.map((row) => row.role as string);
    },
  });

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session?.user ?? null,
      session,
      loading,
      profile: profile ?? null,
      roles: roles ?? [],
      isAdmin: (roles ?? []).includes("admin") || (roles ?? []).includes("creator"),
      isCreator: (roles ?? []).includes("creator"),
      isDeveloper: (roles ?? []).includes("developer"),
      signOut: async () => {
        const id = session?.user?.id;
        if (id) {
          await supabase.from("auth_events").insert({
            user_id: id,
            event: "signed_out",
            user_agent: navigator.userAgent,
          });
        }
        await queryClient.cancelQueries();
        queryClient.clear();
        await supabase.auth.signOut();
      },
    }),
    [session, loading, profile, roles, queryClient],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
