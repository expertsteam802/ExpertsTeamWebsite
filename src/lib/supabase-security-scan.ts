export type SupabaseRlsPolicy = {
  name: string;
  command: string;
  roles: string[];
  usingExpression: string;
  checkExpression: string;
};

export type SupabaseRlsTable = {
  schemaName: string;
  tableName: string;
  rlsEnabled: boolean;
  rlsForced: boolean;
  policies: SupabaseRlsPolicy[];
};

export type SupabaseSecurityFinding = {
  id: string;
  severity: "critical" | "high" | "medium" | "low";
  category: "rls" | "policy" | "advisor";
  title: string;
  detail: string;
  recommendation: string;
  table?: string;
};

export type SupabaseSecurityReport = {
  tablesScanned: number;
  findings: SupabaseSecurityFinding[];
  counts: Record<"critical" | "high" | "medium" | "low", number>;
};

function safeString(value: unknown, max = 500): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function parseBoolean(value: unknown): boolean {
  return value === true || value === "true" || value === 1 || value === "1";
}

function parsePolicies(value: unknown): SupabaseRlsPolicy[] {
  let parsed = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value); } catch { return []; }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.slice(0, 100).flatMap((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    const item = raw as Record<string, unknown>;
    const rolesValue = Array.isArray(item.roles) ? item.roles : [];
    return [{
      name: safeString(item.name, 120) || "Unnamed policy",
      command: safeString(item.command, 20).toUpperCase() || "ALL",
      roles: rolesValue.map((role) => safeString(role, 80).toLowerCase()).filter(Boolean),
      usingExpression: safeString(item.using ?? item.using_expression, 500),
      checkExpression: safeString(item.with_check ?? item.check_expression, 500),
    }];
  });
}

function isAlwaysTrue(expression: string): boolean {
  const normalized = expression.toLowerCase().replace(/[()\s]/g, "");
  return normalized === "true" || normalized === "1=1";
}

export function analyzeSupabaseRlsSnapshot(payload: unknown): SupabaseSecurityReport {
  const rows = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray((payload as { data?: unknown }).data)
      ? (payload as { data: unknown[] }).data
      : [];
  const findings: SupabaseSecurityFinding[] = [];
  const seenTables = new Set<string>();

  for (const raw of rows.slice(0, 500)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const schemaName = safeString(row.schema_name ?? row.schema, 80);
    const tableName = safeString(row.table_name ?? row.table, 120);
    if (!schemaName || !tableName || schemaName !== "public") continue;
    const tableKey = schemaName + "." + tableName;
    if (seenTables.has(tableKey)) continue;
    seenTables.add(tableKey);
    const rlsEnabled = parseBoolean(row.rls_enabled ?? row.relrowsecurity);
    const policies = parsePolicies(row.policies);

    if (!rlsEnabled) {
      findings.push({
        id: "rls-disabled:" + tableKey,
        severity: "high",
        category: "rls",
        title: "Row-level security is disabled",
        table: tableKey,
        detail: tableKey + " is in the exposed public schema and has RLS disabled. Client roles may access rows according to the grants on this table.",
        recommendation: "Enable RLS and add narrowly scoped policies for the intended anon/authenticated operations.",
      });
      continue;
    }

    for (const policy of policies) {
      const publicRole = policy.roles.some((role) => role === "public" || role === "anon");
      const broadRead = ["SELECT", "ALL", "*"].includes(policy.command) && isAlwaysTrue(policy.usingExpression);
      const broadWrite = ["INSERT", "UPDATE", "DELETE", "ALL", "*"].includes(policy.command) && isAlwaysTrue(policy.checkExpression || policy.usingExpression);
      if (!broadRead && !broadWrite) continue;
      findings.push({
        id: "broad-policy:" + tableKey + ":" + policy.name,
        severity: publicRole ? "high" : "medium",
        category: "policy",
        title: publicRole ? "Broad public database policy" : "Unrestricted authenticated policy",
        table: tableKey,
        detail: policy.name + " on " + tableKey + " grants " + policy.command + " access with an always-true condition for " + (policy.roles.join(", ") || "unspecified roles") + ".",
        recommendation: "Replace the unconditional expression with ownership, tenant, membership or other row-specific authorization checks. Keep only the operations and roles the app needs.",
      });
    }

    if (policies.length === 0) {
      findings.push({
        id: "rls-no-policies:" + tableKey,
        severity: "low",
        category: "rls",
        title: "RLS is enabled but no policies exist",
        table: tableKey,
        detail: tableKey + " denies ordinary client access until policies are added. This is restrictive, but may cause expected app queries to fail.",
        recommendation: "Confirm that server-only access is intended; otherwise add explicit policies for the required user operations.",
      });
    }
  }

  const counts = {
    critical: findings.filter((item) => item.severity === "critical").length,
    high: findings.filter((item) => item.severity === "high").length,
    medium: findings.filter((item) => item.severity === "medium").length,
    low: findings.filter((item) => item.severity === "low").length,
  };
  return { tablesScanned: seenTables.size, findings, counts };
}

export function normalizeSupabaseAdvisorFindings(payload: unknown): SupabaseSecurityFinding[] {
  const lints = payload && typeof payload === "object" && Array.isArray((payload as { lints?: unknown }).lints)
    ? (payload as { lints: unknown[] }).lints
    : [];
  return lints.slice(0, 100).flatMap((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    const lint = raw as Record<string, unknown>;
    const level = safeString(lint.level, 30).toUpperCase();
    const severity = level === "ERROR" || level === "CRITICAL" ? "high"
      : level === "WARN" || level === "WARNING" ? "medium" : "low";
    const metadata = lint.metadata && typeof lint.metadata === "object"
      ? lint.metadata as Record<string, unknown>
      : {};
    const entity = safeString(metadata.entity ?? metadata.name, 180);
    const name = safeString(lint.name, 120) || "supabase-advisor";
    return [{
      id: "advisor:" + name + ":" + entity,
      severity,
      category: "advisor" as const,
      title: safeString(lint.title, 180) || name,
      ...(entity ? { table: entity } : {}),
      detail: safeString(lint.detail ?? lint.description, 700) || "Supabase Security Advisor reported a finding.",
      recommendation: safeString(lint.remediation, 700) || "Review the Supabase Security Advisor guidance and apply a scoped fix.",
    }];
  });
}
