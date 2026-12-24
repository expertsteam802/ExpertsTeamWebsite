import { supabaseAdmin } from "@/integrations/supabase/client.server";

export type GitHubOAuthClientKind = "github_app" | "oauth_app";

export type GitHubOAuthClientConfig = {
  clientId: string;
  clientSecret: string;
  kind: GitHubOAuthClientKind;
};

/**
 * Use the GitHub App user flow for platform owners, who need the App's
 * Administration permission to transfer repositories out of the source org.
 * Keep ordinary users on the existing OAuth App flow so their personal
 * repository access does not depend on installing the platform GitHub App.
 */
export async function resolveGitHubOAuthClient(userId: string): Promise<GitHubOAuthClientConfig> {
  const { data: roles, error } = await supabaseAdmin
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (error) throw new Error("Could not verify your GitHub authorization type.");

  const isPlatformOwner = (roles ?? []).some((row) => row.role === "creator" || row.role === "admin");
  const appClientId = process.env["GITHUB_APP_CLIENT_ID"];
  const appClientSecret = process.env["GITHUB_APP_CLIENT_SECRET"];
  const oauthClientId = process.env["GITHUB_OAUTH_CLIENT_ID"];
  const oauthClientSecret = process.env["GITHUB_OAUTH_CLIENT_SECRET"];

  const appConfig = appClientId && appClientSecret
    ? { clientId: appClientId, clientSecret: appClientSecret, kind: "github_app" as const }
    : null;
  const oauthConfig = oauthClientId && oauthClientSecret
    ? { clientId: oauthClientId, clientSecret: oauthClientSecret, kind: "oauth_app" as const }
    : null;
  const selected = isPlatformOwner ? appConfig ?? oauthConfig : oauthConfig ?? appConfig;
  if (!selected) {
    throw new Error("GitHub OAuth is not configured. Add GITHUB_OAUTH_CLIENT_ID/SECRET for user connections and GITHUB_APP_CLIENT_ID/SECRET for platform repository transfers.");
  }
  return selected;
}
