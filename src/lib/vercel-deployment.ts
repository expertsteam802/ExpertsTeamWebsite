export type PreviousVercelDeploymentLink = {
  production_url?: string | null;
  last_deployed_at?: string | null;
};

export function resolveVercelProjectDeploymentLinkState(
  readyState: string,
  deploymentUrl: string,
  previous: PreviousVercelDeploymentLink | null | undefined,
  deployedAt: string,
): { production_url: string | null; last_deployed_at: string | null } {
  if (readyState === "READY") {
    return { production_url: deploymentUrl, last_deployed_at: deployedAt };
  }
  return {
    production_url: previous?.production_url ?? null,
    last_deployed_at: previous?.last_deployed_at ?? null,
  };
}
