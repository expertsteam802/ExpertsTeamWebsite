import { useQuery } from "@tanstack/react-query";

import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { parseStudioUsage } from "@/lib/studio-plans";

export const studioUsageKey = (userId: string | undefined) => ["studio-usage", userId] as const;

/** Credits and shared machine time of the signed-in member. */
export function useStudioUsage() {
  const { user } = useAuth();
  return useQuery({
    queryKey: studioUsageKey(user?.id),
    enabled: Boolean(user),
    staleTime: 20_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_my_studio_usage");
      if (error) throw error;
      return parseStudioUsage(data);
    },
  });
}
