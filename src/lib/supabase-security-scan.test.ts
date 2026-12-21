import assert from "node:assert/strict";
import test from "node:test";
import { analyzeSupabaseRlsSnapshot, normalizeSupabaseAdvisorFindings } from "./supabase-security-scan";

test("flags public tables with RLS disabled", () => {
  const report = analyzeSupabaseRlsSnapshot([
    { schema_name: "public", table_name: "profiles", rls_enabled: false, policies: [] },
    { schema_name: "auth", table_name: "users", rls_enabled: false, policies: [] },
  ]);
  assert.equal(report.tablesScanned, 1);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0]?.severity, "high");
  assert.match(report.findings[0]?.detail ?? "", /profiles/);
});

test("detects unconditional public read and write policies", () => {
  const report = analyzeSupabaseRlsSnapshot([
    {
      schema_name: "public",
      table_name: "posts",
      rls_enabled: true,
      policies: [
        { name: "anyone can read", command: "SELECT", roles: ["anon"], using: "true" },
        { name: "anyone can write", command: "INSERT", roles: ["public"], with_check: "( true )" },
      ],
    },
  ]);
  assert.equal(report.findings.length, 2);
  assert.ok(report.findings.every((finding) => finding.severity === "high"));
});

test("detects unconditional public delete policies", () => {
  const report = analyzeSupabaseRlsSnapshot([{
    schema_name: "public",
    table_name: "accounts",
    rls_enabled: true,
    policies: [{ name: "delete all", command: "DELETE", roles: ["authenticated"], using: "true" }],
  }]);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0]?.severity, "medium");
  assert.match(report.findings[0]?.detail ?? "", /DELETE/);
});

test("does not treat scoped policies as unrestricted and flags RLS with no policies as low", () => {
  const report = analyzeSupabaseRlsSnapshot([
    {
      schema_name: "public",
      table_name: "tenant_rows",
      rls_enabled: true,
      policies: [{ name: "own rows", command: "SELECT", roles: ["authenticated"], using: "auth.uid() = user_id" }],
    },
    { schema_name: "public", table_name: "server_only", rls_enabled: true, policies: [] },
  ]);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0]?.severity, "low");
  assert.match(report.findings[0]?.table ?? "", /server_only/);
});

test("normalizes Supabase Security Advisor lints without exposing raw metadata", () => {
  const findings = normalizeSupabaseAdvisorFindings({
    lints: [{
      name: "rls_disabled_in_public",
      title: "RLS disabled",
      level: "ERROR",
      detail: "Public table has RLS disabled",
      remediation: "Enable row level security",
      metadata: { entity: "public.profiles", internal: "ignore" },
    }],
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.severity, "high");
  assert.equal(findings[0]?.table, "public.profiles");
});
