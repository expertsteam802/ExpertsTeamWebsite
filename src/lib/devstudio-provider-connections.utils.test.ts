import assert from "node:assert/strict";
import test from "node:test";
import { parseUpstashRestUrl } from "./devstudio-provider-connections.utils";

test("accepts and normalizes an Upstash HTTPS REST endpoint", () => {
  assert.equal(parseUpstashRestUrl("https://region-db-123.upstash.io/"), "https://region-db-123.upstash.io");
});

test("rejects non-HTTPS and non-Upstash endpoints", () => {
  assert.throws(() => parseUpstashRestUrl("http://region-db.upstash.io"), /HTTPS REST URL/);
  assert.throws(() => parseUpstashRestUrl("https://example.com"), /Upstash Console/);
});

test("rejects credential-bearing URLs, ports, paths, query strings and fragments", () => {
  for (const value of [
    "https://user:pass@region-db.upstash.io",
    "https://region-db.upstash.io:8443",
    "https://region-db.upstash.io/custom",
    "https://region-db.upstash.io/?token=secret",
    "https://region-db.upstash.io/#fragment",
  ]) {
    assert.throws(() => parseUpstashRestUrl(value), /Upstash Console/);
  }
});
