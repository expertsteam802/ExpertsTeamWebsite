import assert from "node:assert/strict";
import test from "node:test";
import { scanProjectSecurity } from "./project-security-scan";

test("blocks environment secret files but allows documented templates", () => {
  const report = scanProjectSecurity({
    ".env": "PRIVATE_KEY=never-print-this-value",
    ".env.production": "TOKEN=private",
    ".env.example": "API_KEY=replace-me",
  });
  assert.equal(report.blocked, true);
  assert.equal(report.counts.critical, 2);
  assert.equal(report.findings.some((item) => item.file === ".env.example"), false);
});

test("detects likely hard-coded credentials without echoing values", () => {
  const report = scanProjectSecurity({
    "src/config.ts": 'const apiKey = "sk_live_1234567890abcdefghijkl";',
  });
  assert.equal(report.counts.critical, 1);
  assert.equal(report.findings[0]?.detail.includes("sk_live_"), false);
});

test("reports risky code and wildcard CORS as non-blocking findings", () => {
  const report = scanProjectSecurity({
    "src/route.ts": [
      'const output = eval(userInput);',
      'element.innerHTML = untrusted;',
      'headers.set("Access-Control-Allow-Origin", "*");',
    ].join("\n"),
  });
  assert.equal(report.counts.high, 1);
  assert.equal(report.counts.medium, 2);
  assert.equal(report.blocked, false);
});

test("ignores binary and oversized source entries", () => {
  const report = scanProjectSecurity({
    "assets/image.png": "abc\0def",
    "src/large.ts": "x".repeat(5_000_001),
  });
  assert.equal(report.scannedFiles, 0);
  assert.equal(report.findings.length, 0);
});

test("detects package registry credentials and private key material", () => {
  const report = scanProjectSecurity({
    ".npmrc": "//registry.npmjs.org/:_authToken=private-token-value",
    "keys/deploy.pem": "-----BEGIN PRIVATE KEY-----\\nredacted\\n-----END PRIVATE KEY-----",
  });
  assert.equal(report.counts.critical, 2);
  assert.equal(report.findings.some((item) => item.detail.includes("private-token-value")), false);
});

test("flags wildcard and latest dependency versions", () => {
  const report = scanProjectSecurity({
    "package.json": JSON.stringify({ dependencies: { unsafe: "*", floating: "latest" } }),
  });
  assert.equal(report.counts.medium, 1);
  assert.equal(report.blocked, false);
});

test("does not block normal environment references or placeholders", () => {
  const report = scanProjectSecurity({
    "src/config.ts": [
      'const apiKey = process.env.API_KEY;',
      'const example = "your-api-key-goes-here";',
    ].join("\n"),
  });
  assert.equal(report.blocked, false);
  assert.equal(report.counts.critical, 0);
});
