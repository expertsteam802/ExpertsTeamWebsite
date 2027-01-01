import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { verifyPluginOAuthState } from "@/lib/plugin-oauth.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";

function callbackPage(): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Netlify connection</title></head><body><p id="status">Finishing Netlify connection…</p><script>
(async function(){
  const status=document.getElementById("status");
  let returnTo="/devstudio";
  try {
    const params=new URLSearchParams(location.hash.slice(1));
    const token=params.get("access_token");
    const state=params.get("state");
    const error=params.get("error_description")||params.get("error");
    history.replaceState(null,"",location.pathname);
    if(error) throw new Error(error);
    if(!token||!state) throw new Error("Netlify did not return an access token.");
    const response=await fetch(location.pathname,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token,state})});
    const result=await response.json();
    if(typeof result.returnTo==="string") returnTo=result.returnTo;
    if(!response.ok||!result.success) throw new Error(result.error||"Could not save Netlify connection.");
    status.textContent="Netlify connected. You can close this window.";
    if(window.opener&&!window.opener.closed){window.opener.postMessage({type:"experts-plugin-oauth",provider:"netlify",success:true},location.origin);window.close();}
    else location.replace(returnTo+"?plugin_connected=netlify");
  } catch(error) {
    const message=error instanceof Error?error.message:"Netlify connection failed";
    status.textContent=message;
    if(window.opener&&!window.opener.closed){window.opener.postMessage({type:"experts-plugin-oauth",provider:"netlify",success:false,error:message},location.origin);}
    else location.replace(returnTo+"?plugin_error="+encodeURIComponent(message));
  }
})();
</script></body></html>`;
  return new Response(html,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'"}});
}

export const Route = createFileRoute("/api/plugins/netlify/callback")({
  server: { handlers: {
    GET: async () => callbackPage(),
    POST: async ({ request }) => {
      // Only ever a path that createPluginOAuthState has already validated.
      let returnTo = "/devstudio";
      try {
        const body = await request.json() as { token?: string; state?: string };
        if (typeof body.token !== "string" || body.token.length < 20 || body.token.length > 5000 || typeof body.state !== "string") {
          return Response.json({ success:false,error:"Invalid Netlify authorization response." },{status:400});
        }
        const signed = verifyPluginOAuthState(body.state,"netlify");
        returnTo = signed.returnTo ?? returnTo;
        await assertPluginConnectionAllowed("netlify", signed.userId);
        const profileResponse = await fetch("https://api.netlify.com/api/v1/user",{
          headers:{Authorization:"Bearer "+body.token,Accept:"application/json"},
          signal:AbortSignal.timeout(20000),
        });
        const profile = await profileResponse.json().catch(()=>({})) as {id?:string|number;slug?:string;full_name?:string;email?:string};
        if(!profileResponse.ok||!profile.id) throw new Error("Netlify token validation failed. Reconnect your account.");
        await assertPluginConnectionAllowed("netlify", signed.userId, String(profile.id));
        const {error} = await supabaseAdmin.rpc("store_plugin_oauth_connection",{
          p_user_id:signed.userId,p_provider:"netlify",
          p_display_name:profile.full_name||profile.slug||"Netlify",
          p_provider_account_id:String(profile.id),
          p_provider_username:profile.slug||profile.email||String(profile.id),
          p_scopes:["sites:read","sites:write","deploys:write"],
          p_token_payload:{access_token:body.token,token_type:"Bearer"},
        });
        if(error) throw new Error("Could not securely save the Netlify connection: "+error.message);
        return Response.json({success:true,returnTo});
      } catch(error) {
        const message=error instanceof Error?error.message:"Netlify connection failed";
        return Response.json({success:false,error:message,returnTo},{status:400});
      }
    },
  }},
});
