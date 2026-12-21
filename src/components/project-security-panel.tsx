import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, CheckCircle2, ShieldCheck } from "lucide-react";
import { scanProjectSecurity } from "@/lib/project-security-scan";
import { scanProjectDependencyAdvisories } from "@/lib/agent.functions";
import { scanProjectSupabaseSecurity } from "@/lib/supabase-project-link.functions";

type DependencyScanResult = {
  status: "complete" | "unsupported";
  lockfileType: "npm" | "pnpm" | "yarn" | "bun" | null;
  message: string;
  packagesScanned: number;
  totalPackages: number;
  truncated: boolean;
  findings: Array<{
    id: string;
    packageName: string;
    installedVersion: string;
    severity: "critical" | "high" | "medium" | "low" | "unknown";
    summary: string;
    fixedVersions: string[];
  }>;
  checkedAt: string;
};


type SupabaseScanResult = {
  status: "complete" | "partial" | "not_connected";
  message: string;
  projectName: string;
  projectRef: string;
  tablesScanned: number;
  findings: Array<{
    id: string;
    severity: "critical" | "high" | "medium" | "low";
    category: "rls" | "policy" | "advisor";
    title: string;
    detail: string;
    recommendation: string;
    table?: string;
  }>;
  counts: { critical: number; high: number; medium: number; low: number };
  errors?: string[];
  checkedAt: string;
};

export function ProjectSecurityPanel({ projectId, files }: { projectId: string; files: Record<string, string> }) {
  const report = useMemo(() => scanProjectSecurity(files), [files]);
  const { critical, high, medium } = report.counts;
  const runDependencyScan = useServerFn(scanProjectDependencyAdvisories);
  const runSupabaseScan = useServerFn(scanProjectSupabaseSecurity);
  const [dependencyScan, setDependencyScan] = useState<DependencyScanResult | null>(null);
  const [dependencyScanning, setDependencyScanning] = useState(false);
  const [dependencyError, setDependencyError] = useState("");
  const [supabaseScan, setSupabaseScan] = useState<SupabaseScanResult | null>(null);
  const [supabaseScanning, setSupabaseScanning] = useState(false);
  const [supabaseError, setSupabaseError] = useState("");
  const scanDependencies = async () => {
    if (dependencyScanning) return;
    setDependencyScanning(true);
    setDependencyError("");
    try {
      const result = await runDependencyScan({ data: { projectId } });
      setDependencyScan(result as DependencyScanResult);
    } catch (error) {
      setDependencyError(error instanceof Error ? error.message : "Dependency advisory scan failed.");
    } finally {
      setDependencyScanning(false);
    }
  };


  const scanSupabase = async () => {
    if (supabaseScanning) return;
    setSupabaseScanning(true);
    setSupabaseError("");
    try {
      const result = await runSupabaseScan({ data: { projectId } });
      setSupabaseScan(result as SupabaseScanResult);
    } catch (error) {
      setSupabaseError(error instanceof Error ? error.message : "Supabase security scan failed.");
    } finally {
      setSupabaseScanning(false);
    }
  };

  return (
    <section className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4" aria-labelledby="project-security-title">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldCheck size={16} className="text-[#60A5FA]" />
          <div>
            <h3 id="project-security-title" className="text-sm font-semibold text-[#E2E8F0]">Project security checks</h3>
            <p className="mt-1 text-[11px] text-[#94A3B8]">{report.scannedFiles} text files reviewed · offline source scan</p>
          </div>
        </div>
        {report.blocked
          ? <span className="rounded-full bg-rose-500/10 px-2 py-1 text-[10px] font-semibold text-rose-300">Publish blocked</span>
          : <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-300">No critical secrets found</span>}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-rose-500/20 bg-rose-500/[0.04] p-2"><p className="text-[9px] uppercase tracking-wide text-rose-300">Critical</p><p className="mt-1 text-lg font-semibold text-[#E2E8F0]">{critical}</p></div>
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/[0.04] p-2"><p className="text-[9px] uppercase tracking-wide text-amber-300">High</p><p className="mt-1 text-lg font-semibold text-[#E2E8F0]">{high}</p></div>
        <div className="rounded-lg border border-[#334155] bg-[#0D1322] p-2"><p className="text-[9px] uppercase tracking-wide text-[#94A3B8]">Review</p><p className="mt-1 text-lg font-semibold text-[#E2E8F0]">{medium}</p></div>
      </div>
      {report.blocked ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-500/20 bg-rose-500/[0.05] p-3 text-[11px] leading-5 text-rose-200">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <div>{critical} critical issue(s) must be fixed before publishing. Remove environment files or hard-coded credentials; the scan never displays credential values.</div>
        </div>
      ) : (
        <p className="mt-3 flex items-center gap-2 text-[11px] leading-5 text-[#94A3B8]"><CheckCircle2 size={13} className="text-emerald-400" /> Critical-secret gate passed. Review remaining findings before release.</p>
      )}
      {report.findings.length > 0 && (
        <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
          {report.findings.slice(0, 20).map((item) => (
            <article key={item.id} className="rounded-lg border border-[#1E293B] bg-[#0D1322] p-2.5">
              <div className="flex items-center justify-between gap-2"><p className="text-[11px] font-semibold text-[#E2E8F0]">{item.title}</p><span className={item.severity === "critical" || item.severity === "high" ? "text-[9px] font-semibold uppercase text-rose-300" : "text-[9px] font-semibold uppercase text-amber-300"}>{item.severity}</span></div>
              <p className="mt-1 break-all font-mono text-[10px] text-[#93C5FD]">{item.file}:{item.line}</p>
              <p className="mt-1 text-[10px] leading-4 text-[#94A3B8]">{item.detail}</p>
              <p className="mt-1 text-[10px] leading-4 text-[#CBD5E1]">Fix: {item.recommendation}</p>
            </article>
          ))}
          {report.findings.length > 20 && <p className="text-[10px] text-[#94A3B8]">Showing 20 of {report.findings.length} findings.</p>}
        </div>
      )}
      <div className="mt-4 rounded-lg border border-[#1E293B] bg-[#0D1322] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h4 className="text-[11px] font-semibold text-[#E2E8F0]">Dependency vulnerability scan</h4><p className="mt-1 text-[10px] text-[#94A3B8]">Checks exact npm, pnpm, Yarn and Bun lockfile versions against OSV.dev when requested.</p></div>
          <button type="button" disabled={dependencyScanning} onClick={() => void scanDependencies()} className="rounded-md border border-[#334155] bg-[#111827] px-3 py-2 text-[10px] font-semibold text-[#E2E8F0] hover:border-blue-400/40 disabled:opacity-50">{dependencyScanning ? "Scanning…" : dependencyScan ? "Scan again" : "Scan dependencies"}</button>
        </div>
        {dependencyError && <p role="alert" className="mt-2 text-[10px] leading-4 text-rose-300">{dependencyError}</p>}
        {dependencyScan && <>
          <p className="mt-2 text-[10px] leading-4 text-[#94A3B8]">{dependencyScan.message}</p>
          {dependencyScan.status === "complete" && <p className="mt-1 text-[10px] text-[#94A3B8]">{dependencyScan.lockfileType?.toUpperCase()} lockfile · {dependencyScan.findings.length} advisory result(s) · {dependencyScan.packagesScanned}/{dependencyScan.totalPackages} locked packages · checked {new Date(dependencyScan.checkedAt).toLocaleString()}</p>}
          {dependencyScan.status === "complete" && dependencyScan.findings.length === 0 && <p className="mt-2 text-[10px] font-medium text-emerald-300">No known OSV advisories found for the scanned npm package versions.</p>}
          {dependencyScan.findings.slice(0, 12).map((item, index) => <article key={item.id + item.packageName + item.installedVersion + index} className="mt-2 rounded-md border border-[#334155] bg-[#070B14] p-2">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[10px] font-semibold text-[#E2E8F0]">{item.packageName}@{item.installedVersion}</p><span className={item.severity === "critical" || item.severity === "high" ? "text-[9px] font-semibold uppercase text-rose-300" : "text-[9px] font-semibold uppercase text-amber-300"}>{item.severity}</span></div>
            <p className="mt-1 text-[10px] leading-4 text-[#CBD5E1]">{item.id} · {item.summary}</p>
            {item.fixedVersions.length > 0 && <p className="mt-1 text-[9px] text-emerald-300">Fixed in: {item.fixedVersions.join(", ")}</p>}
          </article>)}
          {dependencyScan.findings.length > 12 && <p className="mt-2 text-[10px] text-[#94A3B8]">Showing 12 of {dependencyScan.findings.length} advisories.</p>}
        </>}
      </div>
      <div className="mt-4 rounded-lg border border-[#1E293B] bg-[#0D1322] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h4 className="text-[11px] font-semibold text-[#E2E8F0]">Live Supabase security scan</h4><p className="mt-1 text-[10px] text-[#94A3B8]">Read-only Security Advisor and public-schema RLS checks for the connected database.</p></div>
          <button type="button" disabled={supabaseScanning} onClick={() => void scanSupabase()} className="rounded-md border border-[#334155] bg-[#111827] px-3 py-2 text-[10px] font-semibold text-[#E2E8F0] hover:border-blue-400/40 disabled:opacity-50">{supabaseScanning ? "Scanning…" : supabaseScan ? "Scan again" : "Scan Supabase"}</button>
        </div>
        {supabaseError && <p role="alert" className="mt-2 text-[10px] leading-4 text-rose-300">{supabaseError}</p>}
        {supabaseScan && <>
          <p className="mt-2 text-[10px] leading-4 text-[#94A3B8]">{supabaseScan.message}</p>
          {supabaseScan.status !== "not_connected" && <p className="mt-1 text-[10px] text-[#94A3B8]">{supabaseScan.projectName || supabaseScan.projectRef} · {supabaseScan.tablesScanned} public tables checked · {supabaseScan.findings.length} finding(s) · {new Date(supabaseScan.checkedAt).toLocaleString()}</p>}
          {supabaseScan.errors?.map((error, index) => <p key={index} className="mt-1 text-[10px] text-amber-300">{error}</p>)}
          {supabaseScan.findings.length === 0 && supabaseScan.status !== "not_connected" && <p className="mt-2 text-[10px] font-medium text-emerald-300">No findings were returned by the checks that completed.</p>}
          {supabaseScan.findings.slice(0, 12).map((item) => <article key={item.id} className="mt-2 rounded-md border border-[#334155] bg-[#070B14] p-2">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[10px] font-semibold text-[#E2E8F0]">{item.title}</p><span className={item.severity === "critical" || item.severity === "high" ? "text-[9px] font-semibold uppercase text-rose-300" : item.severity === "medium" ? "text-[9px] font-semibold uppercase text-amber-300" : "text-[9px] font-semibold uppercase text-[#94A3B8]"}>{item.severity}</span></div>
            {item.table && <p className="mt-1 font-mono text-[9px] text-[#93C5FD]">{item.table}</p>}
            <p className="mt-1 text-[10px] leading-4 text-[#94A3B8]">{item.detail}</p>
            <p className="mt-1 text-[10px] leading-4 text-[#CBD5E1]">Fix: {item.recommendation}</p>
          </article>)}
          {supabaseScan.findings.length > 12 && <p className="mt-2 text-[10px] text-[#94A3B8]">Showing 12 of {supabaseScan.findings.length} findings.</p>}
        </>}
      </div>
      <p className="mt-3 text-[9px] leading-4 text-[#64748B]">Source checks run offline. OSV and Supabase scans run only when requested. Supabase checks use the project's connected Management account and read-only database queries. These checks are not a penetration test or a guarantee of application security.</p>
    </section>
  );
}
