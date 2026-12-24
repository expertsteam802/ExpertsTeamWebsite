import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { ShieldCheck, ShieldOff, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getPluginAccessControls, setPluginAccessBlock } from "@/lib/plugin-access.functions";

const PROVIDERS = [
  ["github","GitHub"],["supabase","Supabase"],["vercel","Vercel"],["netlify","Netlify"],
  ["instabox","InstaBox"],["google_drive","Google Drive"],["stripe","Stripe"],["figma","Figma"],
] as const;

type Provider = typeof PROVIDERS[number][0];
type Scope = "provider" | "user" | "account";

export function IntegrationAccessPanel() {
  const queryClient = useQueryClient();
  const getControls = useServerFn(getPluginAccessControls);
  const setBlock = useServerFn(setPluginAccessBlock);
  const [userId, setUserId] = useState("");
  const [provider, setProvider] = useState<Provider>("vercel");
  const [accountId, setAccountId] = useState("");
  const [reason, setReason] = useState("");
  const query = useQuery({ queryKey: ["integration-access-controls"], queryFn: () => getControls({ data: {} }) });
  const mutation = useMutation({
    mutationFn: (input: { provider: Provider; scope: Scope; targetId?: string | null; blocked: boolean }) =>
      setBlock({ data: { ...input, reason } }),
    onSuccess: (_result, input) => {
      toast.success(input.blocked ? "Integration restriction saved." : "Integration restriction removed.");
      void queryClient.invalidateQueries({ queryKey: ["integration-access-controls"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const blocks = query.data?.blocks ?? [];
  const connections = query.data?.connections ?? [];
  const isBlocked = (providerName: string, scope: Scope, targetId: string | null = null) =>
    blocks.some((item: any) => item.provider === providerName && item.scope === scope && (item.target_id ?? null) === targetId);
  const toggle = (providerName: Provider, scope: Scope, targetId: string | null = null) =>
    mutation.mutate({ provider: providerName, scope, targetId, blocked: !isBlocked(providerName, scope, targetId) });
  return <section className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-xl font-semibold">Integration access controls</h2><p className="mt-1 max-w-2xl text-sm text-muted-foreground">Manage which services can be connected, which ExpertsTeam accounts can use them, and which provider accounts are restricted. Rules are enforced on the server.</p></div>
      <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw className={`mr-2 h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`}/>Refresh</Button>
    </div>
    {query.isError && <Card className="p-4 text-sm text-destructive">Could not load integration controls: {(query.error as Error).message}</Card>}
    <Card className="gap-3 p-4">
      <div><h3 className="font-semibold">Provider-wide access</h3><p className="text-xs text-muted-foreground">Block or allow a service for all users. This does not disconnect existing provider accounts.</p></div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {PROVIDERS.map(([key,label]) => {
          const blocked = isBlocked(key,"provider");
          return <div key={key} className="flex items-center justify-between gap-2 rounded-lg border border-border p-3">
            <div className="min-w-0"><p className="text-sm font-medium">{label}</p><p className={`text-[11px] ${blocked?"text-destructive":"text-emerald-600"}`}>{blocked?"Blocked for everyone":"Available"}</p></div>
            <Button size="sm" variant={blocked?"outline":"destructive"} disabled={mutation.isPending} onClick={() => toggle(key,"provider")}>{blocked?<><ShieldCheck className="mr-1 h-3.5 w-3.5"/>Allow</>:<><ShieldOff className="mr-1 h-3.5 w-3.5"/>Block</>}</Button>
          </div>;
        })}
      </div>
    </Card>
    <Card className="gap-3 p-4">
      <div><h3 className="font-semibold">Restrict a specific user or provider account</h3><p className="text-xs text-muted-foreground">Use an ExpertsTeam user ID or a provider account ID / Vercel installation ID. For Vercel, installation IDs begin with <code>icfg_</code>.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs"><span className="font-medium">Service</span><select value={provider} onChange={e=>setProvider(e.target.value as Provider)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">{PROVIDERS.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <label className="space-y-1 text-xs"><span className="font-medium">Restriction type</span><select id="integration-scope" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" defaultValue="user"><option value="user">ExpertsTeam user</option><option value="account">Provider account</option></select></label>
        <label className="space-y-1 text-xs sm:col-span-2"><span className="font-medium">Target ID</span><Input value={userId} onChange={e=>setUserId(e.target.value)} placeholder="Paste the user ID or provider account ID"/></label>
        <label className="space-y-1 text-xs sm:col-span-2"><span className="font-medium">Reason (optional)</span><Input value={reason} onChange={e=>setReason(e.target.value)} placeholder="Why is this connection restricted?"/></label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="destructive" disabled={!userId.trim()||mutation.isPending} onClick={() => { const scope=(document.getElementById("integration-scope") as HTMLSelectElement | null)?.value as "user"|"account"|"provider"||"user"; mutation.mutate({provider,scope,targetId:userId.trim(),blocked:true}); }}>Block target</Button>
        <Button size="sm" variant="outline" disabled={!userId.trim()||mutation.isPending} onClick={() => { const scope=(document.getElementById("integration-scope") as HTMLSelectElement | null)?.value as "user"|"account"|"provider"||"user"; mutation.mutate({provider,scope,targetId:userId.trim(),blocked:false}); }}>Unblock target</Button>
      </div>
    </Card>
    <Card className="gap-3 p-4">
      <div><h3 className="font-semibold">Connected provider accounts</h3><p className="text-xs text-muted-foreground">Recent connection records. Block an account to prevent any ExpertsTeam user from using that provider identity.</p></div>
      {query.isLoading?<p className="text-sm text-muted-foreground">Loading connections…</p>:connections.length===0?<p className="text-sm text-muted-foreground">No connected accounts found.</p>:<div className="space-y-2">{connections.map((item:any,index:number)=>{
        const accountKey=String(item.provider_account_id??"");
        const blocked=isBlocked(item.provider,"account",accountKey);
        return <div key={String(item.user_id)+":"+String(item.provider)+":"+accountKey+":"+index} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
          <div className="min-w-0"><p className="text-sm font-medium">{item.display_name||item.provider}</p><p className="break-all font-mono text-[10px] text-muted-foreground">{item.provider} · {accountKey||"unknown account"}</p><p className="text-[10px] text-muted-foreground">ExpertsTeam user: {item.user_id} · {item.status}</p></div>
          <Button size="sm" variant={blocked?"outline":"destructive"} disabled={mutation.isPending||!accountKey} onClick={()=>toggle(item.provider as Provider,"account",accountKey)}>{blocked?"Unblock account":"Block account"}</Button>
        </div>;
      })}</div>}
    </Card>
  </section>;
}
