import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Globe2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { executePluginAction } from "@/lib/plugin-center.functions";

type VercelDomain = { name?: string; verified?: boolean; configuredBy?: string; verification?: Array<{ type?: string; domain?: string; value?: string; reason?: string }> };

export function VercelCustomDomainPanel({ projectId }: { projectId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [domain, setDomain] = useState("");
  const runAction = useServerFn(executePluginAction);
  const state = useQuery({
    queryKey: ["vercel-domain-connection", projectId],
    enabled: Boolean(user && projectId),
    queryFn: async () => {
      const { data: link, error: linkError } = await supabase.from("project_vercel_links")
        .select("connection_id,vercel_project_id,vercel_project_name,team_id,production_url")
        .eq("project_id", projectId).eq("user_id", user!.id).maybeSingle();
      if (linkError) throw linkError;
      if (!link?.connection_id) return { link, connection: null };
      const { data: connection, error: connectionError } = await supabase.from("user_plugin_connections")
        .select("id").eq("id", link.connection_id).eq("user_id", user!.id)
        .eq("provider", "vercel").eq("status", "connected").maybeSingle();
      if (connectionError) throw connectionError;
      return { link, connection };
    },
  });
  const link = state.data?.link;
  const connectionId = state.data?.connection?.id;
  const domains = useQuery({
    queryKey: ["vercel-project-domains", projectId, link?.vercel_project_id, connectionId],
    enabled: Boolean(link?.vercel_project_id && connectionId),
    queryFn: async () => {
      const response = await runAction({ data: {
        connectionId: connectionId!, projectId, action: "domains.read",
        payload: { projectId: link!.vercel_project_id },
      } }) as unknown as { result?: { domains?: VercelDomain[] } };
      const result = response.result;
      return Array.isArray(result?.domains) ? result.domains : [];
    },
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["vercel-project-domains", projectId] });
  const add = useMutation({
    mutationFn: async () => {
      if (!connectionId || !link?.vercel_project_id) throw new Error("Deploy this project to Vercel first.");
      if (!window.confirm("Add " + domain.trim().toLowerCase() + " to this Vercel project?")) throw new Error("Domain addition cancelled.");
      return runAction({ data: {
        connectionId, projectId, action: "domains.manage", approved: true,
        payload: { projectId: link.vercel_project_id, domain: domain.trim().toLowerCase(), operation: "add" },
      } });
    },
    onSuccess: () => { toast.success("Domain added to Vercel. Complete any DNS verification Vercel requests."); setDomain(""); refresh(); },
    onError: (error: Error) => { if (error.message !== "Domain addition cancelled.") toast.error(error.message); },
  });
  const remove = useMutation({
    mutationFn: async (name: string) => {
      if (!connectionId || !link?.vercel_project_id) throw new Error("Vercel project is not connected.");
      if (!window.confirm("Remove " + name + " from this Vercel project?")) throw new Error("Domain removal cancelled.");
      return runAction({ data: {
        connectionId, projectId, action: "domains.manage", approved: true,
        payload: { projectId: link.vercel_project_id, domain: name, operation: "remove" },
      } });
    },
    onSuccess: () => { toast.success("Domain removed from Vercel."); refresh(); },
    onError: (error: Error) => { if (error.message !== "Domain removal cancelled.") toast.error(error.message); },
  });

  if (!user) return null;
  return (
    <Card className="space-y-3 border-slate-700 bg-slate-950/80 p-4 text-slate-100">
      <div className="flex items-center gap-2"><Globe2 className="h-4 w-4 text-cyan-300" /><p className="text-sm font-semibold">Vercel custom domains</p></div>
      {state.isLoading ? <p className="text-xs text-slate-400">Checking Vercel project…</p> :
        state.isError ? <p className="text-xs text-rose-300">Could not load the Vercel connection.</p> :
        !connectionId ? <p className="text-xs text-slate-400">Connect Vercel in Plugin Center first.</p> :
        !link?.vercel_project_id ? <p className="text-xs text-slate-400">Deploy this Studio project to Vercel before attaching a domain.</p> :
        <>
          <p className="text-[11px] text-slate-400">Project: {link.vercel_project_name} · Manage domains on your own Vercel project.</p>
          <div className="flex gap-2">
            <Input value={domain} onChange={(event) => setDomain(event.target.value)} placeholder="www.yourdomain.com" className="border-slate-700 bg-slate-900 text-white" />
            <Button type="button" size="sm" disabled={add.isPending || domain.trim().length < 4} onClick={() => add.mutate()}><Plus className="h-4 w-4" /> Add</Button>
          </div>
          {domains.isError && <p className="text-xs text-amber-300">Could not list domains. Enable “Read project domains” and “Manage project domains” in Plugin Center permissions.</p>}
          {domains.isLoading ? <p className="text-xs text-slate-400">Loading domains…</p> : (domains.data ?? []).map((item) => (
            <div key={item.name} className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 p-2">
              <div className="min-w-0"><p className="truncate text-xs font-medium">{item.name}</p><p className="text-[10px] text-slate-400">{item.verified ? "Verified" : "DNS verification pending"}</p></div>
              <Button type="button" size="sm" variant="ghost" disabled={remove.isPending} onClick={() => item.name && remove.mutate(item.name)}><Trash2 className="h-3.5 w-3.5 text-rose-300" /></Button>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" className="w-full border-slate-700" disabled={domains.isFetching} onClick={() => void domains.refetch()}><RefreshCw className="mr-1 h-3 w-3" /> Refresh Vercel domains</Button>
          <p className="text-[10px] text-slate-500">Adding and removing a domain requires an explicit confirmation. DNS records and SSL provisioning are managed by Vercel.</p>
        </>
      }
    </Card>
  );
}
