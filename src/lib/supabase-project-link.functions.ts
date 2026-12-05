import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

async function management<T>(url:string,token:string):Promise<T>{
 const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},signal:AbortSignal.timeout(25000)});
 const body=await response.json().catch(()=>({})) as {message?:string};
 if(!response.ok)throw new Error("Supabase Management API "+response.status+": "+(body.message||"Request failed"));
 return body as T;
}
export const listOwnSupabaseProjects=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
 .validator((input:unknown)=>z.object({}).parse(input))
 .handler(async({context})=>{
  const {data:connection}=await context.supabase.from("user_plugin_connections").select("id").eq("user_id",context.userId).eq("provider","supabase").eq("status","connected").order("connected_at",{ascending:false}).limit(1).maybeSingle();
  if(!connection)throw new Error("Connect Supabase Management in Connections first.");
  const {data:secret,error}=await supabaseAdmin.rpc("get_user_plugin_connection_secret",{p_connection_id:connection.id,p_user_id:context.userId});
  if(error||typeof secret?.token_payload?.access_token!=="string")throw new Error("Supabase Management credential unavailable. Reconnect Supabase.");
  const projects=await management<Array<{id:string;name:string;region?:string;status?:string}>>("https://api.supabase.com/v1/projects",secret.token_payload.access_token);
  return projects.map(p=>({id:p.id,name:p.name,region:p.region??"",status:p.status??""}));
 });
export const attachOwnSupabaseProject=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
 .validator((input:unknown)=>z.object({projectId:z.string().uuid(),supabaseProjectRef:z.string().min(3).max(64)}).parse(input))
 .handler(async({data,context})=>{
  const {data:project,error:projectError}=await context.supabase.from("agent_projects").select("id").eq("id",data.projectId).eq("user_id",context.userId).single();
  if(projectError||!project)throw new Error("ExpertsTeam project not found.");
  const {data:connection}=await context.supabase.from("user_plugin_connections").select("id").eq("user_id",context.userId).eq("provider","supabase").eq("status","connected").order("connected_at",{ascending:false}).limit(1).maybeSingle();
  if(!connection)throw new Error("Connect Supabase Management first.");
  const {data:secret,error:secretError}=await supabaseAdmin.rpc("get_user_plugin_connection_secret",{p_connection_id:connection.id,p_user_id:context.userId});
  if(secretError||typeof secret?.token_payload?.access_token!=="string")throw new Error("Supabase credential unavailable.");
  const token=secret.token_payload.access_token as string;
  const [details,keys]=await Promise.all([
   management<{id:string;name:string}>("https://api.supabase.com/v1/projects/"+encodeURIComponent(data.supabaseProjectRef),token),
   management<Array<{name:string;api_key:string}>>("https://api.supabase.com/v1/projects/"+encodeURIComponent(data.supabaseProjectRef)+"/api-keys",token)
  ]);
  const publicKey=keys.find(k=>k.name==="anon"||k.name==="publishable")?.api_key;
  if(!publicKey)throw new Error("Supabase did not return a publishable/anon API key for this project.");
  const projectUrl="https://"+data.supabaseProjectRef+".supabase.co";
  const {error:saveError}=await context.supabase.rpc("save_user_supabase_connection",{p_display_name:details.name,p_project_url:projectUrl,p_project_ref:data.supabaseProjectRef,p_publishable_key:publicKey,p_secret_key:null});
  if(saveError)throw new Error("Could not attach the Supabase runtime connection: "+saveError.message);
  const {error:linkError}=await supabaseAdmin.from("project_supabase_links").upsert({project_id:data.projectId,user_id:context.userId,plugin_connection_id:connection.id,supabase_project_ref:data.supabaseProjectRef,supabase_project_name:details.name,project_url:projectUrl,updated_at:new Date().toISOString()},{onConflict:"project_id"});
  if(linkError)throw new Error("Database connection saved, but project link failed: "+linkError.message);
  return {projectName:details.name,projectUrl,projectRef:data.supabaseProjectRef,publishableKey};
 });
