import assert from "node:assert/strict";
import test from "node:test";
import { getNetlifyDeployFailureMessage, resolveNetlifySiteUrl } from "./netlify-deployment";

test("prefers the stable Netlify site URL over a unique deploy preview URL", () => {
  assert.equal(
    resolveNetlifySiteUrl(
      { ssl_url: "https://my-app.netlify.app", url: "http://my-app.netlify.app" },
      { deploy_url: "https://deploy-123--my-app.netlify.app" },
    ),
    "https://my-app.netlify.app/",
  );
});

test("uses the stable site URL while SSL is provisioning and safely falls back to deploy URL", () => {
  assert.equal(
    resolveNetlifySiteUrl(
      { ssl_url: null, url: "https://my-app.netlify.app" },
      { deploy_url: "https://deploy-123--my-app.netlify.app" },
    ),
    "https://my-app.netlify.app/",
  );
  assert.equal(
    resolveNetlifySiteUrl({}, { deploy_url: "https://deploy-123--my-app.netlify.app" }),
    "https://deploy-123--my-app.netlify.app/",
  );
});

test("rejects insecure or credential-bearing Netlify URLs", () => {
  assert.equal(resolveNetlifySiteUrl({ url: "http://my-app.netlify.app" }, {}), "");
  assert.equal(resolveNetlifySiteUrl({ ssl_url: "https://user:pass@my-app.netlify.app" }, {}), "");
});

test("reports failed Netlify deploy state instead of treating it as a successful publish", async () => {
  assert.match(getNetlifyDeployFailureMessage({ state: "error", error_message: "Build command failed" }) ?? "", /Build command failed/);
  assert.match(getNetlifyDeployFailureMessage({ state: "failed" }) ?? "", /deploy logs/);
  assert.match(getNetlifyDeployFailureMessage({ state: "canceled" }) ?? "", /was canceled/);
  assert.match(getNetlifyDeployFailureMessage({ state: "cancelled" }) ?? "", /was canceled/);
  assert.equal(getNetlifyDeployFailureMessage({ state: "ready" }), null);
  assert.equal(getNetlifyDeployFailureMessage({ state: "building" }), null);
});
