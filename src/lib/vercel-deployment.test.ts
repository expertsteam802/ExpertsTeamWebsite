import assert from "node:assert/strict";
import test from "node:test";
import { resolveVercelProjectDeploymentLinkState } from "./vercel-deployment";

test("updates the production link only after a ready Vercel deployment", () => {
  assert.deepEqual(
    resolveVercelProjectDeploymentLinkState("READY", "https://new-deploy.vercel.app", {
      production_url: "https://previous.vercel.app",
      last_deployed_at: "2026-12-20T12:00:00.000Z",
    }, "2026-12-22T12:00:00.000Z"),
    {
      production_url: "https://new-deploy.vercel.app",
      last_deployed_at: "2026-12-22T12:00:00.000Z",
    },
  );
});

test("preserves last known-good production URL and timestamp after failed or pending deploys", () => {
  const previous = {
    production_url: "https://previous.vercel.app",
    last_deployed_at: "2026-12-20T12:00:00.000Z",
  };
  for (const state of ["ERROR", "CANCELED", "BUILDING", "QUEUED"]) {
    assert.deepEqual(
      resolveVercelProjectDeploymentLinkState(state, "https://broken.vercel.app", previous, "2026-12-22T12:00:00.000Z"),
      previous,
    );
  }
});
