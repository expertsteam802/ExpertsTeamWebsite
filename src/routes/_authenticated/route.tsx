import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      // Come back to the page that was asked for after signing in.
      throw redirect({ href: "/auth?next=" + encodeURIComponent(location.href) });
    };
    return { user: data.user };
  },
  component: () => <Outlet />,
});
