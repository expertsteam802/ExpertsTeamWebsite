import { createHash } from "node:crypto";
import { getGitHubAppInstallationToken } from "@/lib/github-token.server";

export type ExpertAgentEngine = "kilo" | "opencode";

type ReleaseAsset = {
  id: number;
  name: string;
  size: number;
  digest?: string | null;
};

type Release = {
  tag_name?: string;
  assets?: ReleaseAsset[];
};

type AssetPayload = { url?: string; buffer?: Buffer };

const REPOSITORY = "expertsteam802/Expert-Agent";
const MAX_ARCHIVE_BYTES = 300 * 1024 * 1024;

function headers(token: string, accept = "application/vnd.github+json") {
  return {
    Authorization: "Bearer " + token,
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ExpertsTeam-DevStudio",
  };
}

function validateSignedUrl(value: string | null): string {
  if (!value) throw new Error("GitHub did not provide a temporary download URL for the Expert Agent engine.");
  const url = new URL(value);
  if (url.protocol !== "https:" || !(url.hostname.endsWith(".githubusercontent.com") || url.hostname === "github.com")) {
    throw new Error("GitHub returned an unexpected host for the private Expert Agent engine download.");
  }
  return url.toString();
}

async function readAsset(token: string, asset: ReleaseAsset): Promise<AssetPayload> {
  const response = await fetch(
    "https://api.github.com/repos/" + REPOSITORY + "/releases/assets/" + asset.id,
    { headers: headers(token, "application/octet-stream"), redirect: "manual", signal: AbortSignal.timeout(30_000) },
  );
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    return { url: validateSignedUrl(response.headers.get("location")) };
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error("Could not access private Expert Agent asset " + asset.name + " (HTTP " + response.status + "). " +
      detail.slice(0, 400));
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_ARCHIVE_BYTES) throw new Error("Expert Agent engine archive exceeds the allowed size.");
  return { buffer };
}

async function assetText(token: string, asset: ReleaseAsset): Promise<string> {
  const payload = await readAsset(token, asset);
  if (payload.buffer) return payload.buffer.toString("utf8");
  const response = await fetch(payload.url!, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error("Could not read the Expert Agent release checksum manifest (HTTP " + response.status + ").");
  return response.text();
}

export async function getExpertAgentEngineDownload(engine: ExpertAgentEngine): Promise<{
  version: string;
  url?: string;
  buffer?: Buffer;
  sha256: string;
}> {
  const installationId = process.env.EXPERT_AGENT_GITHUB_APP_INSTALLATION_ID?.trim();
  if (!installationId) {
    throw new Error("The private Expert Agent build is not connected to DevStudio yet. Install the DevStudio GitHub App on the expertsteam802 account with access to the private Expert-Agent repository, then add EXPERT_AGENT_GITHUB_APP_INSTALLATION_ID in Vercel.");
  }
  const token = await getGitHubAppInstallationToken(installationId);
  const releaseResponse = await fetch("https://api.github.com/repos/" + REPOSITORY + "/releases/latest", {
    headers: headers(token),
    signal: AbortSignal.timeout(20_000),
  });
  if (!releaseResponse.ok) {
    const detail = await releaseResponse.text().catch(() => "");
    throw new Error("Could not read the private Expert Agent release (HTTP " + releaseResponse.status + "). Confirm that the GitHub App installation can access " + REPOSITORY + ". " + detail.slice(0, 400));
  }
  const release = await releaseResponse.json() as Release;
  const filename = "expert-agent-" + engine + "-linux-x64.tar.gz";
  const archive = release.assets?.find((item) => item.name === filename);
  const checksums = release.assets?.find((item) => item.name === "SHA256SUMS.txt");
  if (!archive || !checksums) throw new Error("The latest Expert Agent release is missing " + filename + " or its SHA-256 manifest.");
  if (archive.size <= 0 || archive.size > MAX_ARCHIVE_BYTES) throw new Error("The private Expert Agent engine archive has an invalid size.");
  const digest = archive.digest?.match(/^sha256:([a-f0-9]{64})$/i)?.[1]?.toLowerCase();
  const manifest = digest ? "" : await assetText(token, checksums);
  const manifestDigest = manifest.split(/\r?\n/).map((line) => /^([a-f0-9]{64})\s+\*?(.+)$/.exec(line.trim()))
    .find((match) => match?.[2] === filename)?.[1]?.toLowerCase();
  const sha256 = digest || manifestDigest;
  if (!sha256) throw new Error("The Expert Agent release does not contain a valid SHA-256 checksum for " + filename + ".");
  const payload = await readAsset(token, archive);
  if (payload.buffer) {
    const actual = createHash("sha256").update(payload.buffer).digest("hex");
    if (actual !== sha256) throw new Error("The downloaded Expert Agent engine failed its SHA-256 integrity check.");
  }
  return { version: release.tag_name || "latest", ...payload, sha256 };
}
