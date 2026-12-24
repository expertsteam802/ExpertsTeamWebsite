import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireIntegrationManager, type PluginProvider } from "@/lib/plugin-access-policy.server";

const providerSchema = z.enum(["github","supabase","vercel","netlify","stripe","figma","google_drive","instabox"]);
const scopeSchema = z.enum(["provider","user","account"]);

export const getPluginAccessControls = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).parse(input))
  .handler(async ({ context }) => {
    await requireIntegrationManager(context.userId);
    const { data, error } = await supabaseAdmin.from("plugin_connection_blocks")
      .select("id,provider,scope,target_id,reason,created_by,created_at")
      .order("created_at", { ascending: false });
    if (error) throw new Error("Could not load integration controls: " + error.message);
    const { data: connections, error: connectionError } = await supabaseAdmin.from("user_plugin_connections")
      .select("provider,provider_account_id,provider_username,display_name,user_id,status,updated_at")
      .order("updated_at", { ascending: false }).limit(500);
    if (connectionError) throw new Error("Could not load connected account overview.");
    return { blocks: data ?? [], connections: connections ?? [] };
  });

export const setPluginAccessBlock = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    provider: providerSchema,
    scope: scopeSchema,
    targetId: z.string().trim().min(1).max(200).nullable().optional(),
    reason: z.string().trim().max(500).optional(),
    blocked: z.boolean(),
  }).superRefine((value, ctx) => {
    if (value.scope === "provider" && value.targetId) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Provider-wide controls do not use a target ID." });
    if (value.scope !== "provider" && !value.targetId) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "A user ID or provider account ID is required." });
  }).parse(input))
  .handler(async ({ data, context }) => {
    await requireIntegrationManager(context.userId);
    const targetId = data.scope === "provider" ? null : data.targetId!;
    if (data.scope === "user") {
      const { data: user, error } = await supabaseAdmin.from("profiles").select("id").eq("id", data.targetId!).maybeSingle();
      if (error || !user) throw new Error("The selected ExpertsTeam user could not be found.");
    }
    const lookup = supabaseAdmin.from("plugin_connection_blocks").select("id")
      .eq("provider", data.provider).eq("scope", data.scope);
    const { data: existing, error: lookupError } = targetId === null
      ? await lookup.is("target_id", null).maybeSingle()
      : await lookup.eq("target_id", targetId).maybeSingle();
    if (lookupError) throw new Error("Could not check the existing integration rule.");
    if (data.blocked) {
      if (!existing) {
        const { error } = await supabaseAdmin.from("plugin_connection_blocks").insert({
          provider: data.provider, scope: data.scope, target_id: targetId,
          reason: data.reason ?? "", created_by: context.userId,
        });
        if (error) throw new Error("Could not save integration restriction: " + error.message);
      } else {
        const { error } = await supabaseAdmin.from("plugin_connection_blocks")
          .update({ reason: data.reason ?? "" }).eq("id", existing.id);
        if (error) throw new Error("Could not update integration restriction.");
      }
    } else if (existing) {
      const { error } = await supabaseAdmin.from("plugin_connection_blocks").delete().eq("id", existing.id);
      if (error) throw new Error("Could not remove integration restriction.");
    }
    return { provider: data.provider as PluginProvider, scope: data.scope, targetId, blocked: data.blocked };
  });
